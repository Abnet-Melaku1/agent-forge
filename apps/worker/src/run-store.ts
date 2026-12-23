import {
  and,
  asc,
  type Database,
  eq,
  inArray,
  isNotNull,
  lt,
  nodeExecutions,
  or,
  runs,
  workflowVersions,
} from "@agentforge/db";
import {
  backoffSeconds,
  clampDelay,
  type CompiledGraph,
  type CompiledNode,
  compileGraph,
  GraphError,
  type NodeRegistry,
} from "@agentforge/engine";
import type { NodeJob } from "@agentforge/queue";
import {
  graphSchema,
  type JsonValue,
  type RunEvent,
  type TerminalNodeStatus,
  type TerminalRunStatus,
} from "@agentforge/schemas";
import { Inject, Injectable } from "@nestjs/common";
import { ZodError } from "zod";

import { DATABASE, REGISTRY } from "./dependencies.ts";
import { planRun, type RunPlan } from "./plan.ts";

/** What to announce and to queue once a change is committed. */
export interface Changes {
  events: RunEvent[];
  jobs: { job: NodeJob; at: Date | null }[];
}

export interface Work {
  node: CompiledNode;
  inputs: Record<string, JsonValue>;
}

export interface AttemptResult {
  status: Exclude<TerminalNodeStatus, "skipped">;
  output: JsonValue;
  error: string | null;
  tokens_in: number;
  tokens_out: number;
  cost_cents: number;
  latency_ms: number;
}

type AttemptRow = typeof nodeExecutions.$inferSelect;
interface LockedRun {
  tx: Database;
  id: string;
  startedAt: Date | null;
  cancelRequested: boolean;
  graph: CompiledGraph;
}

const noChanges = (): Changes => ({ events: [], jobs: [] });
const noUsage = { tokens_in: 0, tokens_out: 0, cost_cents: 0, latency_ms: 0 };

/** Long enough for the API to queue a run it has just stored. */
const FORGOTTEN_AFTER_MS = 60_000;

/**
 * Every change to a run. Each one locks the run, so parallel nodes finish one after the other and
 * whatever follows is worked out exactly once. Callers act on the returned changes after commit.
 */
@Injectable()
export class RunStore {
  readonly #db: Database;
  readonly #registry: NodeRegistry;

  constructor(@Inject(DATABASE) db: Database, @Inject(REGISTRY) registry: NodeRegistry) {
    this.#db = db;
    this.#registry = registry;
  }

  /** Starts a queued run. For a run that has already started, returns what it still needs. */
  async start(runId: string): Promise<Changes> {
    const started = await this.#db
      .update(runs)
      .set({ status: "running", startedAt: new Date() })
      .where(and(eq(runs.id, runId), eq(runs.status, "queued")))
      .returning({ id: runs.id });
    try {
      const changes = await this.settle(runId);
      if (started.length > 0) changes.events.unshift({ kind: "run_started" });
      return changes;
    } catch (error) {
      if (error instanceof GraphError || error instanceof ZodError) return this.#abandon(runId);
      throw error;
    }
  }

  /** Returns what a run needs next, finishing it if nothing is left. */
  settle(runId: string, options: { includeRunning?: boolean } = {}): Promise<Changes> {
    return this.#change(runId, async (run) => {
      const changes = noChanges();
      const { running } = await this.#advance(run, changes);
      if (options.includeRunning) this.#queue(run, running, changes);
      return changes;
    });
  }

  /** Records that an attempt begins. Returns no work if it may not run, for example again. */
  claim({ runId, nodeId, attempt }: NodeJob): Promise<Changes & { work?: Work }> {
    return this.#change(runId, async (run) => {
      const changes = noChanges();
      const plan = this.#plan(run, await this.#attempts(run));
      const isThis = (other: { nodeId: string; attempt: number }): boolean =>
        other.nodeId === nodeId && other.attempt === attempt;
      const node = run.graph.nodes.get(nodeId);

      if (node && plan.due.some(isThis)) {
        const input = plan.inputs(nodeId);
        await run.tx
          .insert(nodeExecutions)
          .values({ runId, nodeId, attempt, status: "running", input });
        return { ...changes, work: { node, inputs: input } };
      }
      if (plan.running.some(isThis)) {
        // A job is delivered again only when the worker that had it is gone.
        const error = "the worker stopped while this attempt was running";
        const status = run.cancelRequested ? "cancelled" : "failed";
        const result = { status, output: null, error, ...noUsage } as const;
        await this.#record(run, { runId, nodeId, attempt }, result, true, changes);
      }
      await this.#advance(run, changes);
      return changes;
    });
  }

  /** Stores the result of an attempt, unless it was given up on in the meantime. */
  finish(job: NodeJob, result: AttemptResult, retryable: boolean): Promise<Changes> {
    return this.#change(job.runId, async (run) => {
      const changes = noChanges();
      if (await this.#record(run, job, result, retryable, changes)) {
        await this.#advance(run, changes);
      }
      return changes;
    });
  }

  /** Which of these runs someone asked to cancel. */
  async cancelRequested(runIds: string[]): Promise<string[]> {
    if (runIds.length === 0) return [];
    const rows = await this.#db
      .select({ id: runs.id })
      .from(runs)
      .where(and(inArray(runs.id, runIds), isNotNull(runs.cancelRequestedAt)));
    return rows.map(({ id }) => id);
  }

  /** Runs that are under way, and queued ones that should have started long ago. */
  async unfinished(): Promise<{ id: string; status: "queued" | "running" }[]> {
    const forgotten = lt(runs.createdAt, new Date(Date.now() - FORGOTTEN_AFTER_MS));
    const rows = await this.#db
      .select({ id: runs.id, status: runs.status })
      .from(runs)
      .where(or(eq(runs.status, "running"), and(eq(runs.status, "queued"), forgotten)))
      .orderBy(asc(runs.createdAt));
    return rows.map(({ id, status }) => ({ id, status: status === "queued" ? status : "running" }));
  }

  /** Runs `change` with the run locked, or returns no changes if the run is not under way. */
  #change<T extends Changes>(
    runId: string,
    change: (run: LockedRun) => Promise<T>,
  ): Promise<T | Changes> {
    return this.#db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          startedAt: runs.startedAt,
          cancelRequestedAt: runs.cancelRequestedAt,
          graph: workflowVersions.graph,
        })
        .from(runs)
        .innerJoin(workflowVersions, eq(workflowVersions.id, runs.workflowVersionId))
        .where(and(eq(runs.id, runId), eq(runs.status, "running")))
        .for("update", { of: runs });
      if (!row) return noChanges();
      return change({
        tx,
        id: runId,
        startedAt: row.startedAt,
        cancelRequested: row.cancelRequestedAt !== null,
        graph: compileGraph(graphSchema.parse(row.graph)),
      });
    });
  }

  #attempts({ tx, id }: LockedRun): Promise<AttemptRow[]> {
    return tx.select().from(nodeExecutions).where(eq(nodeExecutions.runId, id));
  }

  #plan({ graph, cancelRequested }: LockedRun, attempts: AttemptRow[]): RunPlan {
    const isRouter = (nodeId: string): boolean => {
      const type = graph.nodes.get(nodeId)?.node.type;
      return type !== undefined && this.#registry.get(type).role === "router";
    };
    return planRun({ graph, isRouter, attempts, cancelRequested });
  }

  /** Records skipped nodes, queues what is due, and ends the run if it is over. */
  async #advance(run: LockedRun, changes: Changes): Promise<RunPlan> {
    const attempts = await this.#attempts(run);
    const plan = this.#plan(run, attempts);
    if (plan.skipped.length > 0) {
      await run.tx
        .insert(nodeExecutions)
        .values(
          plan.skipped.map((nodeId) => ({ runId: run.id, nodeId, status: "skipped" as const })),
        );
      for (const node_id of plan.skipped) {
        const result = { status: "skipped", output: null, error: null, ...noUsage } as const;
        changes.events.push({ kind: "node_finished", node_id, attempt: 1, ...result });
      }
    }
    this.#queue(run, plan.due, changes);
    if (plan.finish) await this.#finishRun(run, plan.finish, attempts, changes);
    return plan;
  }

  #queue({ id }: LockedRun, attempts: RunPlan["due"], changes: Changes): void {
    for (const { nodeId, attempt, at } of attempts) {
      changes.jobs.push({ job: { runId: id, nodeId, attempt }, at });
    }
  }

  /** Returns false if the attempt is not running any more. */
  async #record(
    run: LockedRun,
    { nodeId, attempt }: NodeJob,
    result: AttemptResult,
    retryable: boolean,
    changes: Changes,
  ): Promise<boolean> {
    const node = run.graph.nodes.get(nodeId)?.node;
    const again = result.status === "failed" && retryable && attempt <= (node?.retry_attempts ?? 0);
    // Postgres text cannot hold NUL characters.
    const error = result.error?.replaceAll("\0", "") ?? null;
    const updated = await run.tx
      .update(nodeExecutions)
      .set({
        status: result.status,
        output: result.output,
        error,
        tokensIn: result.tokens_in,
        tokensOut: result.tokens_out,
        costCents: result.cost_cents,
        latencyMs: result.latency_ms,
        retryAt:
          node && again
            ? new Date(Date.now() + clampDelay(backoffSeconds(node, attempt) * 1000))
            : null,
      })
      .where(
        and(
          eq(nodeExecutions.runId, run.id),
          eq(nodeExecutions.nodeId, nodeId),
          eq(nodeExecutions.attempt, attempt),
          eq(nodeExecutions.status, "running"),
        ),
      )
      .returning({ id: nodeExecutions.id });
    if (updated.length === 0) return false;
    changes.events.push({ kind: "node_finished", node_id: nodeId, attempt, ...result, error });
    return true;
  }

  async #finishRun(
    run: LockedRun,
    status: TerminalRunStatus,
    attempts: AttemptRow[],
    changes: Changes,
  ): Promise<void> {
    const sum = (field: "tokensIn" | "tokensOut" | "costCents"): number =>
      attempts.reduce((total, row) => total + row[field], 0);
    const finishedAt = new Date();
    await run.tx
      .update(runs)
      .set({
        status,
        finishedAt,
        tokensIn: sum("tokensIn"),
        tokensOut: sum("tokensOut"),
        costCents: Number(sum("costCents").toFixed(6)),
        latencyMs: finishedAt.getTime() - (run.startedAt ?? finishedAt).getTime(),
      })
      .where(eq(runs.id, run.id));
    changes.events.push({ kind: "run_finished", status });
  }

  /** Ends a run that can never execute. */
  async #abandon(runId: string): Promise<Changes> {
    const status = "failed";
    await this.#db
      .update(runs)
      .set({ status, finishedAt: new Date() })
      .where(and(eq(runs.id, runId), eq(runs.status, "running")));
    return { events: [{ kind: "run_finished", status }], jobs: [] };
  }
}

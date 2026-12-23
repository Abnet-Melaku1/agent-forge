import {
  and,
  asc,
  type Database,
  eq,
  nodeExecutions,
  runs,
  workflowVersions,
} from "@agentforge/db";
import type { RunEventBus, RunQueue } from "@agentforge/queue";
import type {
  NodeExecutionResponse,
  RunDetailResponse,
  RunResponse,
  RunStatus,
} from "@agentforge/schemas";
import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";

import { DATABASE, EVENT_BUS, RUN_QUEUE_CLIENT } from "./dependencies.ts";

@Injectable()
export class RunsService {
  readonly #logger = new Logger(RunsService.name);
  readonly #db: Database;
  readonly #queue: RunQueue;
  readonly #bus: RunEventBus;

  constructor(
    @Inject(DATABASE) db: Database,
    @Inject(RUN_QUEUE_CLIENT) queue: RunQueue,
    @Inject(EVENT_BUS) bus: RunEventBus,
  ) {
    this.#db = db;
    this.#queue = queue;
    this.#bus = bus;
  }

  /** Records a queued run and hands it to the workers. Nothing executes in this process. */
  async create(versionId: string): Promise<RunResponse> {
    const version = await this.#db.query.workflowVersions.findFirst({
      columns: { id: true },
      where: eq(workflowVersions.id, versionId),
    });
    if (!version) throw new NotFoundException("workflow version not found");

    const id = crypto.randomUUID();
    await this.#db.insert(runs).values({ id, workflowVersionId: versionId, status: "queued" });
    try {
      await this.#queue.startRun(id);
    } catch (error) {
      this.#logger.error(`could not enqueue run ${id}: ${String(error)}`);
      await this.#finishQueued(id, "failed");
      throw new ServiceUnavailableException("the run could not be queued; try again later");
    }
    return { id, status: "queued" };
  }

  async find(id: string): Promise<RunDetailResponse | undefined> {
    // One snapshot for both queries, so the run and its nodes always match.
    return this.#db.transaction(
      async (tx) => {
        const run = await tx.query.runs.findFirst({ where: eq(runs.id, id) });
        if (!run) return undefined;
        const attempts = await tx
          .select()
          .from(nodeExecutions)
          .where(eq(nodeExecutions.runId, id))
          .orderBy(asc(nodeExecutions.nodeId), asc(nodeExecutions.attempt));

        const latest = new Map<string, NodeExecutionResponse>();
        const total = { tokens_in: 0, tokens_out: 0, cost_cents: 0 };
        for (const row of attempts) {
          total.tokens_in += row.tokensIn;
          total.tokens_out += row.tokensOut;
          total.cost_cents += row.costCents;
          latest.set(row.nodeId, {
            node_id: row.nodeId,
            status: row.status,
            output: row.output,
            error: row.error,
            attempt: row.attempt,
            tokens_in: row.tokensIn,
            tokens_out: row.tokensOut,
            cost_cents: row.costCents,
            latency_ms: row.latencyMs,
          });
        }
        return {
          id,
          status: run.status,
          ...total,
          cost_cents: Number(total.cost_cents.toFixed(6)),
          latency_ms: run.latencyMs,
          created_at: run.createdAt.toISOString(),
          started_at: run.startedAt?.toISOString() ?? null,
          finished_at: run.finishedAt?.toISOString() ?? null,
          nodes: [...latest.values()],
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  async status(id: string): Promise<RunStatus | undefined> {
    const run = await this.#db.query.runs.findFirst({
      columns: { status: true },
      where: eq(runs.id, id),
    });
    return run?.status;
  }

  /** Cancels a queued run directly and asks the workers to stop a running one. */
  async cancel(id: string): Promise<RunResponse> {
    if (await this.#finishQueued(id, "cancelled")) {
      await this.#announce(
        id,
        this.#bus.publish(id, { kind: "run_finished", status: "cancelled" }),
      );
      return { id, status: "cancelled" };
    }
    const [running] = await this.#db
      .update(runs)
      .set({ cancelRequestedAt: new Date() })
      .where(and(eq(runs.id, id), eq(runs.status, "running")))
      .returning({ status: runs.status });
    if (running) {
      await this.#announce(id, this.#bus.requestCancel(id));
      return { id, status: running.status };
    }
    const status = await this.status(id);
    if (!status) throw new NotFoundException("run not found");
    return { id, status };
  }

  /** Waits for a message about stored state. Losing it only delays whoever is listening. */
  async #announce(id: string, message: Promise<void>): Promise<void> {
    try {
      await message;
    } catch (error) {
      this.#logger.warn(`could not announce the cancellation of run ${id}: ${String(error)}`);
    }
  }

  /** Ends a run that no worker has started. The status check settles a race with a worker. */
  async #finishQueued(id: string, status: "failed" | "cancelled"): Promise<boolean> {
    const updated = await this.#db
      .update(runs)
      .set({ status, finishedAt: new Date() })
      .where(and(eq(runs.id, id), eq(runs.status, "queued")))
      .returning({ id: runs.id });
    return updated.length > 0;
  }
}

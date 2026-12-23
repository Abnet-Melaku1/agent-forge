import {
  asc,
  type DatabaseClient,
  nodeExecutions,
  runs,
  workflows,
  workflowVersions,
} from "@agentforge/db";
import { createTestDatabase, type TestDatabase } from "@agentforge/db/testing";
import { type NodeExecutor, NodeRegistry, NonRetryableError } from "@agentforge/engine";
import type { NodeJob, NodeQueue, RunEventBus, RunQueue } from "@agentforge/queue";
import { graphSchema, type RunEvent } from "@agentforge/schemas";
import { Logger } from "@nestjs/common";
import { z } from "zod";

import { RunProcessor } from "../src/run-processor.ts";
import { RunStore } from "../src/run-store.ts";

// Expected failures would otherwise fill the test output.
Logger.overrideLogger(false);

type Graph = z.input<typeof graphSchema>;
type NodeInput = Partial<Graph["nodes"][number]> & { id: string };

/** Builds a graph from node ids or partial nodes, and "a>b" edge strings. */
export function graph(nodes: (string | NodeInput)[], edges: string[] = []): Graph {
  return {
    nodes: nodes.map((node) => ({
      type: "collect",
      role: "tool",
      ...(typeof node === "string" ? { id: node } : node),
    })),
    edges: edges.map((edge) => {
      const [source = "", target = ""] = edge.split(">");
      return { source, target };
    }),
  };
}

const executor = (
  type: string,
  execute: NodeExecutor<Record<string, never>>["execute"],
): NodeExecutor<Record<string, never>> => ({
  type,
  role: "tool",
  configSchema: z.strictObject({}),
  execute,
});

/* eslint-disable @typescript-eslint/require-await -- executors are async by contract */

/** Executors for tests, counting how often each node ran. */
export function createTestRegistry(): { registry: NodeRegistry; calls: Map<string, number> } {
  const calls = new Map<string, number>();
  const count = (nodeId: string): number => {
    const next = (calls.get(nodeId) ?? 0) + 1;
    calls.set(nodeId, next);
    return next;
  };
  const registry = new NodeRegistry();
  registry.register(
    executor("collect", async function* ({ nodeId, inputs }) {
      count(nodeId);
      yield { kind: "output", value: inputs };
    }),
  );
  registry.register(
    executor("talk", async function* () {
      yield { kind: "token", text: "hi" };
      yield { kind: "usage", tokens_in: 3, tokens_out: 2, cost_cents: 0.25 };
      yield { kind: "output", value: "hi" };
    }),
  );
  registry.register(
    // Costs something, then fails on its first attempt.
    executor("flaky", async function* ({ nodeId }) {
      yield { kind: "usage", tokens_in: 1, tokens_out: 1, cost_cents: 0.1 };
      if (count(nodeId) === 1) throw new Error("first\u0000 try");
      yield { kind: "output", value: "ok" };
    }),
  );
  registry.register(
    // eslint-disable-next-line require-yield
    executor("reject", async function* ({ nodeId }) {
      count(nodeId);
      throw new NonRetryableError("no");
    }),
  );
  registry.register(
    executor("hang", async function* ({ nodeId, signal }) {
      count(nodeId);
      yield { kind: "usage", tokens_in: 5, tokens_out: 0, cost_cents: 0.5 };
      await new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(signal.reason as Error);
        });
      });
    }),
  );
  registry.register({
    type: "route",
    role: "router",
    configSchema: z.strictObject({ to: z.string() }),
    async *execute({ config }) {
      yield { kind: "output", value: { selected_route: config.to } };
    },
  });
  return { registry, calls };
}
/* eslint-enable @typescript-eslint/require-await */

const never = new AbortController().signal;

/** Delivers jobs in this process. Like the real queue, it ignores a job it already holds. */
export class FakeQueue implements NodeQueue, RunQueue {
  readonly held = new Map<string, { job: NodeJob; delayMs: number; active: boolean }>();
  readonly started: string[] = [];
  failWith: Error | undefined;

  startRun(runId: string): Promise<void> {
    this.started.push(runId);
    return Promise.resolve();
  }

  enqueue(job: NodeJob, delayMs: number): Promise<void> {
    if (this.failWith) return Promise.reject(this.failWith);
    const key = JSON.stringify(job);
    if (!this.held.has(key)) this.held.set(key, { job, delayMs, active: false });
    return Promise.resolve();
  }

  waiting(): string[] {
    return [...this.held.values()]
      .filter(({ active }) => !active)
      .map(({ job }) => `${job.nodeId}#${String(job.attempt)}`);
  }

  /** Delivers waiting jobs, all at once, until none are left. Delays are not awaited. */
  async drain(processor: RunProcessor): Promise<void> {
    for (;;) {
      const jobs = [...this.held].filter(([, { active }]) => !active);
      if (jobs.length === 0) return;
      await Promise.all(
        jobs.map(async ([key, entry]) => {
          entry.active = true;
          try {
            await processor.runNode(entry.job, never);
          } finally {
            this.held.delete(key);
          }
        }),
      );
    }
  }
}

export class FakeBus implements RunEventBus {
  readonly events: RunEvent[] = [];
  failWith: Error | undefined;

  publish(_runId: string, event: RunEvent): Promise<void> {
    if (this.failWith) return Promise.reject(this.failWith);
    this.events.push(event);
    return Promise.resolve();
  }
  subscribe(): Promise<() => Promise<void>> {
    return Promise.reject(new Error("not used by the worker"));
  }
  requestCancel(): Promise<void> {
    return Promise.reject(new Error("not used by the worker"));
  }

  /** Compact trace, e.g. "a#1:started". */
  trace(): string[] {
    return this.events.map((event) => {
      switch (event.kind) {
        case "run_started":
          return "run:started";
        case "run_finished":
          return `run:${event.status}`;
        case "node_started":
          return `${event.node_id}#${String(event.attempt)}:started`;
        case "node_token":
          return `${event.node_id}:token`;
        case "node_finished":
          return `${event.node_id}#${String(event.attempt)}:${event.status}`;
      }
    });
  }
}

export interface Harness {
  database: TestDatabase;
  store: RunStore;
  processor: RunProcessor;
  queue: FakeQueue;
  bus: FakeBus;
  calls: Map<string, number>;
}

export async function createHarness(database?: TestDatabase): Promise<Harness> {
  const target = database ?? (await createTestDatabase());
  const { registry, calls } = createTestRegistry();
  const store = new RunStore(target.db, registry);
  const queue = new FakeQueue();
  const bus = new FakeBus();
  const processor = new RunProcessor(store, registry, queue, queue, bus);
  return { database: target, store, processor, queue, bus, calls };
}

export async function seedRun(
  { database }: { database: DatabaseClient },
  input: Graph,
): Promise<string> {
  const workflowId = crypto.randomUUID();
  const workflowVersionId = crypto.randomUUID();
  const id = crypto.randomUUID();
  await database.db.insert(workflows).values({ id: workflowId, name: "test" });
  await database.db.insert(workflowVersions).values({
    id: workflowVersionId,
    workflowId,
    version: 1,
    // Stored as given, so tests can seed graphs that publishing would reject.
    graph: {
      ...input,
      nodes: input.nodes.map((node) => graphSchema.shape.nodes.element.parse(node)),
    },
  });
  await database.db.insert(runs).values({ id, workflowVersionId, status: "queued" });
  return id;
}

export async function getRun({
  database,
}: Pick<Harness, "database">): Promise<typeof runs.$inferSelect> {
  const run = await database.db.query.runs.findFirst();
  if (!run) throw new Error("no run");
  return run;
}

export const getNodes = ({
  database,
}: Pick<Harness, "database">): Promise<(typeof nodeExecutions.$inferSelect)[]> =>
  database.db
    .select()
    .from(nodeExecutions)
    .orderBy(asc(nodeExecutions.nodeId), asc(nodeExecutions.attempt));

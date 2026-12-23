import { runs } from "@agentforge/db";
import { createTestDatabase, type TestDatabase } from "@agentforge/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createHarness, getNodes, getRun, graph, type Harness, seedRun } from "./support.ts";

let database: TestDatabase;
let worker: Harness;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.close());
beforeEach(async () => {
  await database.reset();
  worker = await createHarness(database);
});

/** Starts a run and processes every job it leads to. */
async function execute(...args: Parameters<typeof graph>): Promise<string> {
  const id = await seedRun(worker, graph(...args));
  await worker.processor.startRun(id);
  await worker.queue.drain(worker.processor);
  return id;
}
const summary = async (): Promise<string[]> =>
  (await getNodes(worker)).map((row) => `${row.nodeId}#${String(row.attempt)}:${row.status}`);

const never = new AbortController().signal;

describe("running a workflow", () => {
  it("runs a diamond once, joining parallel branches", async () => {
    // Both branches finish together, and the join must still be started exactly once.
    await execute(["a", "b", "c", "d"], ["a>b", "a>c", "b>d", "c>d"]);
    expect((await getRun(worker)).status).toBe("succeeded");
    expect(Object.fromEntries(worker.calls)).toEqual({ a: 1, b: 1, c: 1, d: 1 });
    expect((await getNodes(worker)).at(-1)?.input).toEqual({ b: { a: {} }, c: { a: {} } });
    const trace = worker.bus.trace();
    expect([trace[0], trace.at(-1)]).toEqual(["run:started", "run:succeeded"]);
  });

  it("stores usage, totals and times", async () => {
    // The run's totals are what users see and pay for.
    await execute([
      { id: "a", type: "talk" },
      { id: "b", type: "talk" },
    ]);
    const run = await getRun(worker);
    expect(run).toMatchObject({ tokensIn: 6, tokensOut: 4, costCents: 0.5 });
    expect(run.latencyMs).toBe(Number(run.finishedAt) - Number(run.startedAt));
    expect(worker.bus.trace()).toContain("a:token");
  });

  it("skips what a failed node leads to and still runs the rest", async () => {
    // One broken branch does not stop independent work.
    await execute([{ id: "a", type: "reject" }, "b", "c", "x", "y"], ["a>b", "b>c", "x>y"]);
    expect((await getRun(worker)).status).toBe("failed");
    expect(await summary()).toEqual([
      "a#1:failed",
      "b#1:skipped",
      "c#1:skipped",
      "x#1:succeeded",
      "y#1:succeeded",
    ]);
  });

  it("follows only the branch a router selects, then rejoins", async () => {
    // The join runs because one of its branches was taken.
    await execute(
      [{ id: "r", type: "route", role: "router", config: { to: "b" } }, "b", "c", "d"],
      ["r>b", "r>c", "b>d", "c>d"],
    );
    expect(await summary()).toEqual([
      "b#1:succeeded",
      "c#1:skipped",
      "d#1:succeeded",
      "r#1:succeeded",
    ]);
    expect((await getRun(worker)).status).toBe("succeeded");
  });

  it("finishes an empty graph at once", async () => {
    // No node will ever report back, so starting must also finish it.
    await execute([]);
    expect(worker.bus.trace()).toEqual(["run:started", "run:succeeded"]);
  });

  it("fails a run whose stored graph cannot be compiled", async () => {
    // Otherwise it would be retried for ever.
    await execute(["a", "b"], ["a>b", "b>a"]);
    expect((await getRun(worker)).status).toBe("failed");
    expect(worker.bus.trace()).toEqual(["run:failed"]);
  });
});

describe("retries", () => {
  it("retries as a new attempt after a delay and bills both", async () => {
    // Failed attempts cost money too.
    const id = await seedRun(
      worker,
      graph([{ id: "a", type: "flaky", retry_attempts: 1, retry_backoff_factor: 3 }]),
    );
    await worker.processor.startRun(id);
    await worker.processor.runNode({ runId: id, nodeId: "a", attempt: 1 }, never);
    const retry = [...worker.queue.held.values()].find(({ job }) => job.attempt === 2);
    expect(retry?.delayMs).toBeGreaterThan(500);
    expect(retry?.delayMs).toBeLessThanOrEqual(1000);
    await worker.queue.drain(worker.processor);
    expect(await summary()).toEqual(["a#1:failed", "a#2:succeeded"]);
    expect(await getRun(worker)).toMatchObject({
      status: "succeeded",
      tokensIn: 2,
      costCents: 0.2,
    });
  });

  it("does not retry an error that would repeat", async () => {
    // A rejected request stays rejected.
    await execute([{ id: "a", type: "reject", retry_attempts: 3 }]);
    expect(await summary()).toEqual(["a#1:failed"]);
  });
});

describe("repeated and lost deliveries", () => {
  it("ignores jobs that were already done", async () => {
    // The queue may deliver twice; nothing may run or be billed twice.
    const id = await execute(["a", "b"], ["a>b"]);
    const before = [worker.bus.events.length, await getNodes(worker)];
    await worker.processor.startRun(id);
    await worker.processor.runNode({ runId: id, nodeId: "a", attempt: 1 }, never);
    await worker.queue.drain(worker.processor);
    expect([worker.bus.events.length, await getNodes(worker)]).toEqual(before);
    expect(worker.calls.get("a")).toBe(1);
  });

  it("ignores jobs for nodes that are not due", async () => {
    // A stray job must not overtake the nodes it depends on.
    const id = await seedRun(worker, graph(["a", "b"], ["a>b"]));
    await worker.processor.startRun(id);
    await worker.processor.runNode({ runId: id, nodeId: "b", attempt: 1 }, never);
    expect(worker.calls.has("b")).toBe(false);
  });

  it("continues when a worker stopped between storing a result and queueing what follows", async () => {
    // The redelivered job finds its attempt done and queues the next nodes.
    const id = await seedRun(worker, graph(["a", "b"], ["a>b"]));
    await worker.processor.startRun(id);
    worker.queue.failWith = new Error("redis is down");
    const job = { runId: id, nodeId: "a", attempt: 1 };
    await expect(worker.processor.runNode(job, never)).rejects.toThrow("redis is down");
    worker.queue.failWith = undefined;
    await worker.processor.runNode(job, never);
    expect(worker.queue.waiting()).toContain("b#1");
  });

  it.each([
    [0, ["a#1:failed", "b#1:skipped"], "failed"],
    [1, ["a#1:failed", "a#2:succeeded", "b#1:succeeded"], "succeeded"],
  ])("treats a crashed attempt as failed (retries: %i)", async (retries, nodes, status) => {
    // It may have had effects, so it is repeated only if the node allows retries.
    const id = await seedRun(worker, graph([{ id: "a", retry_attempts: retries }, "b"], ["a>b"]));
    await worker.processor.startRun(id);
    await worker.store.claim({ runId: id, nodeId: "a", attempt: 1 });
    await worker.queue.drain(worker.processor);
    expect(await summary()).toEqual(nodes);
    expect((await getRun(worker)).status).toBe(status);
    expect((await getNodes(worker))[0]?.error).toMatch(/worker stopped/);
  });

  it("drops the result of an attempt whose job was given to another worker", async () => {
    // The new owner decides what happens next.
    const id = await seedRun(worker, graph([{ id: "a", type: "hang" }]));
    await worker.processor.startRun(id);
    const lost = new AbortController();
    const running = worker.processor.runNode({ runId: id, nodeId: "a", attempt: 1 }, lost.signal);
    await vi.waitFor(() => {
      expect(worker.calls.get("a")).toBe(1);
    });
    lost.abort(new Error("lock lost"));
    await expect(running).rejects.toThrow("lock lost");
    expect(await summary()).toEqual(["a#1:running"]);
  });

  it("queues lost work again when sweeping", async () => {
    // Redis may lose its data; Postgres knows what was still to do.
    const id = await seedRun(
      worker,
      graph([{ id: "a" }, "b", { id: "c", type: "flaky", retry_attempts: 1 }], []),
    );
    await worker.processor.startRun(id);
    await worker.store.claim({ runId: id, nodeId: "a", attempt: 1 });
    await worker.processor.runNode({ runId: id, nodeId: "c", attempt: 1 }, never);
    worker.queue.held.clear();
    await worker.processor.sweep();
    expect(worker.queue.waiting().sort()).toEqual(["a#1", "b#1", "c#2"]);
  });

  it("starts queued runs that were forgotten, but not new ones", async () => {
    // The API may have stopped before queueing the run.
    const old = await seedRun(worker, graph(["a"]));
    await database.db.update(runs).set({ createdAt: new Date(Date.now() - 120_000) });
    await seedRun(worker, graph(["a"]));
    await worker.processor.sweep();
    expect(worker.queue.started).toEqual([old]);
  });

  it("keeps working when live events cannot be sent", async () => {
    // Events are a convenience; the stored state is what counts.
    worker.bus.failWith = new Error("redis is down");
    await execute([{ id: "a", type: "talk" }]);
    expect((await getRun(worker)).status).toBe("succeeded");
  });
});

describe("cancelling", () => {
  const requestCancel = async (): Promise<void> => {
    await database.db.update(runs).set({ cancelRequestedAt: new Date() });
  };

  it.each([
    ["message", (id: string) => worker.processor.cancelRun(id)],
    ["regular check, if the message is lost", () => worker.processor.checkCancelled()],
  ])("stops running nodes on a %s", async (_label, notify) => {
    // Work in progress stops, is billed for what it used, and nothing new starts.
    const id = await seedRun(worker, graph([{ id: "a", type: "hang" }, "b"], ["a>b"]));
    await worker.processor.startRun(id);
    const running = worker.queue.drain(worker.processor);
    await vi.waitFor(() => {
      expect(worker.calls.get("a")).toBe(1);
    });
    await requestCancel();
    await notify(id);
    await running;
    expect(await summary()).toEqual(["a#1:cancelled", "b#1:skipped"]);
    expect(await getRun(worker)).toMatchObject({ status: "cancelled", costCents: 0.5 });
    expect(worker.bus.trace().at(-1)).toBe("run:cancelled");
  });

  it("finishes a run that is only waiting", async () => {
    // No node is running that could report the end.
    const id = await seedRun(worker, graph([{ id: "a", type: "flaky", retry_attempts: 1 }]));
    await worker.processor.startRun(id);
    await worker.processor.runNode({ runId: id, nodeId: "a", attempt: 1 }, never);
    await requestCancel();
    await worker.processor.cancelRun(id);
    expect((await getRun(worker)).status).toBe("cancelled");
    await worker.queue.drain(worker.processor);
    expect(await summary()).toEqual(["a#1:failed"]);
  });

  it("does not start a run that was cancelled while queued", async () => {
    // The start job can arrive after the API ended the run.
    const id = await seedRun(worker, graph(["a"]));
    await database.db.update(runs).set({ status: "cancelled" });
    await worker.processor.startRun(id);
    expect([worker.queue.waiting(), worker.bus.events]).toEqual([[], []]);
  });

  it("keeps the result of a run that finished before the request arrived", async () => {
    // Nothing was cancelled, so it did not end as cancelled.
    const id = await seedRun(worker, graph([{ id: "a", type: "talk" }]));
    await worker.processor.startRun(id);
    await worker.store.claim({ runId: id, nodeId: "a", attempt: 1 });
    await requestCancel();
    const usage = { tokens_in: 0, tokens_out: 0, cost_cents: 0, latency_ms: 0 };
    await worker.store.finish(
      { runId: id, nodeId: "a", attempt: 1 },
      { status: "succeeded", output: 1, error: null, ...usage },
      false,
    );
    expect((await getRun(worker)).status).toBe("succeeded");
  });
});

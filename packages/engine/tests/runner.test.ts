import type { RunEvent } from "@agentforge/schemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GraphCycleError, NonRetryableError, runGraph, streamRun } from "../src/index.ts";
import { collect, drain, flaky, graph, registryOf, spend, trace } from "./support.ts";

const statuses = async (...args: Parameters<typeof runGraph>): Promise<Record<string, string>> => {
  const { status, nodes } = await runGraph(...args);
  return { run: status, ...Object.fromEntries([...nodes].map(([id, node]) => [id, node.status])) };
};

describe("streamRun", () => {
  it("passes outputs downstream and reports the final result", async () => {
    // Each node receives its parents' outputs keyed by node id.
    const result = await runGraph(graph(["a", "b", "c"], ["a>c", "b>c"]), registryOf());
    expect(result.status).toBe("succeeded");
    expect(result.nodes.get("c")?.output).toEqual({ a: {}, b: {} });
  });

  it("brackets the run and starts dependents after their dependencies", async () => {
    // Events arrive in causal order.
    const events = await drain(streamRun(graph(["a", "b"], ["a>b"]), registryOf()));
    expect(trace(events)).toEqual([
      "run:started",
      "a:started",
      "a:succeeded",
      "b:started",
      "b:succeeded",
      "run:succeeded",
    ]);
  });

  it("forwards tokens and usage", async () => {
    // Token deltas stream before the finished event that carries the totals.
    const events = await drain(streamRun(graph([{ id: "a", type: "talk" }]), registryOf()));
    expect(events.flatMap((e) => (e.kind === "node_token" ? [e.text] : []))).toEqual(["he", "y"]);
    expect(events.at(-2)).toMatchObject({
      kind: "node_finished",
      output: "hey",
      tokens_in: 3,
      tokens_out: 2,
      cost_cents: 0.25,
    });
  });

  it("isolates a failure to its own branch", async () => {
    // Siblings of a failed node still run; its dependents are skipped.
    const mixed = graph(
      [{ id: "bad", type: "boom" }, "after", "ok", "ok2"],
      ["bad>after", "ok>ok2"],
    );
    expect(await statuses(mixed, registryOf())).toEqual({
      run: "failed",
      bad: "failed",
      after: "skipped",
      ok: "succeeded",
      ok2: "succeeded",
    });
  });

  it("does not hold a branch back for an unrelated slow node", async () => {
    // Regression: nodes ran in waves, so "b" waited for "slow" to finish.
    const abort = new AbortController();
    const seen: string[] = [];
    const slow = graph([{ id: "slow", type: "hang" }, "a", "b"], ["a>b"]);
    for await (const event of streamRun(slow, registryOf(), { signal: abort.signal })) {
      seen.push(...trace([event]));
      if (seen.at(-1) === "b:succeeded") abort.abort();
    }
    expect(seen).toContain("b:succeeded");
  });

  it("runs a node where router branches rejoin", async () => {
    // Regression: the join runs, with only the live branch as input.
    const routed = graph(
      ["x", { id: "r", type: "route", config: { to: "a" } }, "a", "b", "join"],
      ["x>r", "r>a", "r>b", "a>join", "b>join"],
    );
    const result = await runGraph(routed, registryOf());
    expect(result.nodes.get("b")?.status).toBe("skipped");
    expect(result.nodes.get("join")?.output).toEqual({ a: { x: {} } });
  });

  it("hands a router's inputs to the branch it selects", async () => {
    // Regression: the branch received only the router's decision, never the data being routed.
    const chained = graph(
      [
        "x",
        "y",
        { id: "r1", type: "route", config: { to: "r2" } },
        { id: "r2", type: "route", config: { to: "end" } },
        "end",
      ],
      ["x>r1", "r1>r2", "y>r2", "r2>end", "x>end"],
    );
    const result = await runGraph(chained, registryOf());
    expect(result.nodes.get("end")?.output).toEqual({ x: {}, y: {} });
    expect(result.nodes.get("r1")?.output).toEqual({ selected_route: "r2" });
  });

  it.each([["ghost"], [42]])("fails a router that selects %j", async (to) => {
    // Regression: selecting something that is not downstream silently skipped every branch.
    const routed = graph([{ id: "r", type: "route", config: { to } }, "a"], ["r>a"]);
    expect(await statuses(routed, registryOf())).toEqual({
      run: "failed",
      r: "failed",
      a: "skipped",
    });
  });

  it.each([
    ["an unknown type", { type: "ghost" }],
    ["an invalid config", { config: { typo: true } }],
  ])("fails %s without retrying", async (_label, override) => {
    // Regression: configs are checked before execution, and retrying cannot fix them.
    const events = await drain(
      streamRun(graph([{ id: "a", retry_attempts: 3, ...override }]), registryOf()),
    );
    expect(trace(events)).toEqual(["run:started", "a:started", "a:failed", "run:failed"]);
  });

  it("rejects a cyclic graph before emitting anything", async () => {
    // Structural errors surface as exceptions, not as a failed run.
    await expect(drain(streamRun(graph(["a", "b"], ["a>b", "b>a"]), registryOf()))).rejects.toThrow(
      GraphCycleError,
    );
  });
});

describe("reliability", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries with exponential backoff", async () => {
    // Attempts are numbered, and the waits are factor^0 then factor^1 seconds.
    const node = { id: "a", type: "flaky", retry_attempts: 2, retry_backoff_factor: 3 };
    const events: RunEvent[] = [];
    const done = (async (): Promise<void> => {
      for await (const event of streamRun(graph([node]), registryOf(flaky(3)))) events.push(event);
    })();
    const attempts = (): number => events.filter((e) => e.kind === "node_started").length;
    await vi.advanceTimersByTimeAsync(999);
    expect(attempts()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts()).toBe(2);
    await vi.advanceTimersByTimeAsync(2999);
    expect(attempts()).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(events.at(-2)).toMatchObject({ status: "succeeded", attempt: 3, output: 3 });
  });

  it("fails after its last attempt", async () => {
    // One retry means exactly two attempts, and the run fails.
    const events = drain(
      streamRun(graph([{ id: "a", type: "boom", retry_attempts: 1 }]), registryOf()),
    );
    await vi.runAllTimersAsync();
    expect(trace(await events)).toEqual([
      "run:started",
      "a:started",
      "a:failed",
      "a:started",
      "a:failed",
      "run:failed",
    ]);
  });

  it("times out a node that ignores its abort signal", async () => {
    // The run moves on even when the executor never cooperates.
    const result = runGraph(graph([{ id: "a", type: "hang", timeout_seconds: 5 }]), registryOf());
    await vi.advanceTimersByTimeAsync(5000);
    expect((await result).nodes.get("a")).toMatchObject({
      status: "failed",
      error: "node timed out after 5s",
    });
  });

  it("does not overflow the timer for a very long timeout", async () => {
    // setTimeout fires at once above 2^31 ms, which would fail the node instantly.
    const abort = new AbortController();
    const node = { id: "a", type: "hang", timeout_seconds: 10_000_000 };
    const result = statuses(graph([node]), registryOf(), { signal: abort.signal });
    await vi.advanceTimersByTimeAsync(60_000);
    abort.abort();
    expect(await result).toEqual({ run: "cancelled", a: "cancelled" });
  });

  it("cancels in-flight nodes and never starts the rest", async () => {
    // Cancellation settles every node without waiting on uncooperative executors.
    const abort = new AbortController();
    const result = statuses(graph([{ id: "a", type: "hang" }, "b"], ["a>b"]), registryOf(), {
      signal: abort.signal,
    });
    await vi.advanceTimersByTimeAsync(1);
    abort.abort();
    expect(await result).toEqual({ run: "cancelled", a: "cancelled", b: "skipped" });
  });

  it("cancels during a retry backoff", async () => {
    // A pending retry is dropped as soon as the run is cancelled.
    const abort = new AbortController();
    const events = drain(
      streamRun(graph([{ id: "a", type: "boom", retry_attempts: 5 }]), registryOf(), {
        signal: abort.signal,
      }),
    );
    await vi.advanceTimersByTimeAsync(500);
    abort.abort();
    expect(trace(await events)).toEqual(["run:started", "a:started", "a:failed", "run:cancelled"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts nothing when already cancelled", async () => {
    // A run cancelled while queued goes straight to its terminal state.
    const events = await drain(
      streamRun(graph(["a"]), registryOf(), { signal: AbortSignal.abort() }),
    );
    expect(trace(events)).toEqual(["run:started", "a:skipped", "run:cancelled"]);
  });

  it("aborts in-flight nodes when the consumer stops reading", async () => {
    // Abandoning the stream must not leave work running in the background.
    let signal: AbortSignal | undefined;
    const spy = {
      ...collect,
      type: "spy",
      async *execute(ctx: Parameters<typeof collect.execute>[0]) {
        signal = ctx.signal;
        yield { kind: "token", text: "x" } as const;
        await new Promise(() => undefined);
      },
    };
    for await (const event of streamRun(graph([{ id: "a", type: "spy" }]), registryOf(spy))) {
      if (event.kind === "node_token") break;
    }
    expect(signal?.aborted).toBe(true);
  });

  it("does not retry a non-retryable error", async () => {
    // Executors can say that trying again is pointless.
    const rejected = spend(() => Promise.reject(new NonRetryableError("bad request")));
    const node = { id: "a", type: "spend", retry_attempts: 3 };
    const events = await drain(streamRun(graph([node]), registryOf(rejected)));
    expect(trace(events)).toEqual(["run:started", "a:started", "a:failed", "run:failed"]);
  });

  it("reports what a failed attempt spent", async () => {
    // Regression: failed attempts reported zero usage although the provider had billed them.
    const failing = spend(() => Promise.reject(new Error("dropped")));
    const events = await drain(streamRun(graph([{ id: "a", type: "spend" }]), registryOf(failing)));
    expect(events.at(-2)).toMatchObject({
      status: "failed",
      tokens_in: 9,
      tokens_out: 4,
      cost_cents: 1.5,
    });
  });

  it("reports what a cancelled node spent", async () => {
    // Usage known before the cancellation is still billed.
    const abort = new AbortController();
    const stuck = spend(() => new Promise<never>(() => undefined));
    const events = drain(
      streamRun(graph([{ id: "a", type: "spend" }]), registryOf(stuck), { signal: abort.signal }),
    );
    await vi.advanceTimersByTimeAsync(1);
    abort.abort();
    expect((await events).at(-2)).toMatchObject({ status: "cancelled", cost_cents: 1.5 });
  });
});

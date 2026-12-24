import type {
  NodeExecutionResponse,
  RunDetailResponse,
  RunStreamMessage,
} from "@agentforge/schemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useRunStore } from "@/stores/run-store";

const RUN_ID = "0b0f8e5e-6d53-4c7e-9a43-6f1c3a1f0001";
const usage = { tokens_in: 0, tokens_out: 0, cost_cents: 0, latency_ms: 0 };

const snapshot = (
  status: RunDetailResponse["status"],
  nodes: (Partial<NodeExecutionResponse> & { node_id: string })[] = [],
  totals: Partial<RunDetailResponse> = {},
): RunStreamMessage => ({
  kind: "run_snapshot",
  run: {
    id: RUN_ID,
    status,
    ...usage,
    created_at: "2026-01-01T00:00:00.000Z",
    started_at: null,
    finished_at: null,
    nodes: nodes.map((node) => ({
      status: "succeeded",
      output: null,
      error: null,
      attempt: 1,
      ...usage,
      ...node,
    })),
    ...totals,
  },
});
const finished = (
  node_id: string,
  values: Partial<Extract<RunStreamMessage, { kind: "node_finished" }>> = {},
): RunStreamMessage => ({
  kind: "node_finished",
  node_id,
  status: "succeeded",
  output: "ok",
  error: null,
  attempt: 1,
  ...usage,
  ...values,
});
const started = (node_id: string, attempt = 1): RunStreamMessage => ({
  kind: "node_started",
  node_id,
  attempt,
});

class FakeSocket {
  static all: FakeSocket[] = [];
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  closed = false;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  close(): void {
    this.closed = true;
  }
  send(...messages: RunStreamMessage[]): void {
    for (const message of messages) this.onmessage?.({ data: JSON.stringify(message) });
  }
}

const requests: { url: string; body: unknown }[] = [];
let failure: { path: string; status: number; body: object } | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  requests.length = 0;
  failure = undefined;
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    requests.push({ url, body: init.body ? JSON.parse(init.body as string) : undefined });
    if (failure && url.endsWith(failure.path)) {
      return Promise.resolve(Response.json(failure.body, { status: failure.status }));
    }
    const id = RUN_ID;
    if (url.endsWith("/versions"))
      return Promise.resolve(Response.json({ version_id: id, order: [] }));
    return Promise.resolve(Response.json({ id, status: "queued" }));
  });
  useRunStore.getState().reset();
});
afterEach(() => {
  useRunStore.getState().reset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const WORKFLOW_ID = "0b0f8e5e-6d53-4c7e-9a43-6f1c3a1f0002";
const save = (): Promise<string> => Promise.resolve(WORKFLOW_ID);
const state = () => useRunStore.getState();
const logText = (): string[] => state().log.map((line) => `${line.node}: ${line.text}`);

async function start(): Promise<FakeSocket> {
  await state().startRun(save);
  const socket = FakeSocket.all.at(-1);
  if (!socket) throw new Error("no socket was opened");
  return socket;
}

describe("run store", () => {
  it("publishes the saved workflow and follows the run", async () => {
    // What is on the canvas is what runs.
    const socket = await start();
    expect(requests.map(({ url }) => url)).toEqual([
      `http://localhost:8000/workflows/${WORKFLOW_ID}/versions`,
      `http://localhost:8000/versions/${RUN_ID}/runs`,
    ]);
    expect(socket.url).toBe(`ws://localhost:8000/runs/${RUN_ID}/events`);
    socket.send(snapshot("queued"), { kind: "run_started" }, started("A"));
    expect(state()).toMatchObject({ phase: "running", nodeStatus: { A: "running" } });
  });

  it("shows the real usage of a run", async () => {
    // Regression: totals were made up from a fixed table.
    const socket = await start();
    socket.send(
      snapshot("running"),
      started("A"),
      finished("A", { tokens_in: 10, tokens_out: 5, cost_cents: 0.25 }),
    );
    expect(state().totals).toMatchObject({ tokens: 15, costCents: 0.25 });
    const end = { tokens_in: 12, tokens_out: 6, cost_cents: 0.3, latency_ms: 900 };
    socket.send(snapshot("succeeded", [{ node_id: "A" }], end), {
      kind: "run_finished",
      status: "succeeded",
    });
    expect(state().phase).toBe("succeeded");
    expect(state().totals).toEqual({ tokens: 18, costCents: 0.3, latencyMs: 900 });
    expect(socket.closed).toBe(true);
  });

  it("takes over nodes that finished before the stream opened", async () => {
    // Fast nodes are done before the browser connects.
    const socket = await start();
    socket.send(
      snapshot("running", [
        { node_id: "A", output: "hi", latency_ms: 5 },
        { node_id: "B", status: "running" },
      ]),
    );
    expect(state().nodeStatus).toEqual({ A: "succeeded", B: "running" });
    expect(Object.keys(state().timeline)).toEqual(["A", "B"]);
    expect(logText()).toContain('A: Succeeded: "hi"');
  });

  it("logs each result once although snapshots repeat it", async () => {
    // The final snapshot contains every node again.
    const socket = await start();
    socket.send(snapshot("running"), started("A"), finished("A"));
    socket.send(snapshot("succeeded", [{ node_id: "A", output: "ok" }]));
    expect(logText().filter((line) => line.startsWith("A: Succeeded"))).toHaveLength(1);
  });

  it("joins streamed tokens into one line per node", async () => {
    // Parallel agents stream at the same time and must not mix.
    const socket = await start();
    const token = (node_id: string, text: string): RunStreamMessage => ({
      kind: "node_token",
      node_id,
      text,
    });
    socket.send(snapshot("running"), started("A"), started("B"));
    socket.send(token("A", "He"), token("B", "Yo"), token("A", "llo"));
    expect(logText().slice(-2)).toEqual(["A: Hello", "B: Yo"]);
  });

  it("starts a new line when a node is retried", async () => {
    // The output of a failed attempt stays apart from the next one.
    const socket = await start();
    socket.send(snapshot("running"), started("A"));
    socket.send({ kind: "node_token", node_id: "A", text: "x" });
    socket.send(finished("A", { status: "failed", error: "overloaded" }), started("A", 2));
    socket.send({ kind: "node_token", node_id: "A", text: "y" });
    expect(logText().slice(-4)).toEqual([
      "A: x",
      "A: Failed: overloaded",
      "A: Started (attempt 2)",
      "A: y",
    ]);
    expect(state().nodeStatus.A).toBe("running");
  });

  it("asks the backend to cancel and waits for the outcome", async () => {
    // The run is over only when the backend says so.
    const socket = await start();
    socket.send(snapshot("running"), started("A"));
    await state().cancelRun();
    expect(requests.at(-1)?.url).toBe(`http://localhost:8000/runs/${RUN_ID}/cancel`);
    expect(state().phase).toBe("cancelling");
    socket.send(finished("A", { status: "cancelled" }), {
      kind: "run_finished",
      status: "cancelled",
    });
    expect(state()).toMatchObject({ phase: "cancelled", nodeStatus: { A: "cancelled" } });
  });

  it("explains why a graph was refused", async () => {
    // The reason comes from the backend's validation.
    failure = { path: "/versions", status: 422, body: { detail: 'node "A": bad config' } };
    await state().startRun(save);
    expect(state().phase).toBe("failed");
    expect(logText().at(-1)).toBe('SYSTEM: node "A": bad config');
    expect(FakeSocket.all).toHaveLength(0);
  });

  it("does not run a workflow that could not be saved", async () => {
    // It would run an older graph than the one on the canvas.
    await state().startRun(() => Promise.reject(new Error("offline")));
    expect(state().phase).toBe("failed");
    expect(logText().at(-1)).toBe("SYSTEM: offline");
    expect(requests).toEqual([]);
  });

  it("reconnects when the connection drops", async () => {
    // The snapshot brings the view up to date, so nothing is missed.
    const socket = await start();
    socket.send(snapshot("running"), started("A"));
    socket.onclose?.({ code: 1006 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1]?.send(snapshot("succeeded", [{ node_id: "A", output: "ok" }]));
    expect(state()).toMatchObject({ phase: "succeeded", nodeStatus: { A: "succeeded" } });
  });

  it("gives up after several failed connections", async () => {
    // The run may still be going, so it is not reported as failed.
    await start();
    for (let i = 0; i < 6; i += 1) {
      FakeSocket.all.at(-1)?.onclose?.({ code: 1006 });
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(FakeSocket.all).toHaveLength(6);
    expect(state().phase).toBe("disconnected");
  });

  it("ignores a run that was replaced by another", async () => {
    // A late message must not overwrite the new run.
    const first = await start();
    const second = await start();
    first.send(snapshot("failed"));
    expect(state().phase).toBe("running");
    expect(first.closed).toBe(true);
    second.send(snapshot("succeeded"));
    expect(state().phase).toBe("succeeded");
  });
});

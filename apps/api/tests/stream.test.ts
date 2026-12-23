import type { RunEvent } from "@agentforge/schemas";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createRun,
  type Harness,
  openStream,
  ORIGIN,
  recordNode,
  setRun,
  startApi,
} from "./support.ts";

let api: Harness;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api.close());
beforeEach(() => api.database.reset());
afterEach(() => {
  api.bus.onSubscribe = undefined;
});

const started = (node_id: string, attempt = 1): RunEvent => ({
  kind: "node_started",
  node_id,
  attempt,
});
const finished = (node_id: string, attempt = 1): RunEvent => ({
  kind: "node_finished",
  node_id,
  status: "succeeded",
  output: 1,
  error: null,
  attempt,
  tokens_in: 0,
  tokens_out: 0,
  cost_cents: 0,
  latency_ms: 0,
});
const token = (node_id: string): RunEvent => ({ kind: "node_token", node_id, text: "x" });
const done: RunEvent = { kind: "run_finished", status: "succeeded" };

describe("run event stream", () => {
  it("sends a snapshot, then live events, and closes when the run ends", async () => {
    // Clients never need a separate request to learn the current state.
    const id = await createRun(api);
    const stream = openStream(api, id, ORIGIN);
    await vi.waitFor(() => {
      expect(stream.messages).toHaveLength(1);
    });
    expect(stream.messages[0]).toMatchObject({
      kind: "run_snapshot",
      run: { id, status: "queued", nodes: [] },
    });
    const events = [{ kind: "run_started" } as const, started("a"), token("a"), finished("a")];
    for (const event of events) await api.bus.publish(id, event);
    await setRun(api, { status: "succeeded" });
    await api.bus.publish(id, done);
    expect(await stream.closed).toBe(1000);
    expect(stream.messages.slice(1, -2)).toEqual(events);
    expect(stream.messages.slice(-2)).toMatchObject([
      { kind: "run_snapshot", run: { status: "succeeded" } },
      done,
    ]);
    expect(api.bus.subscriberCount(id)).toBe(0);
  });

  it("ends with the full state, including events that arrive too late", async () => {
    // Workers publish independently, so the end can overtake another worker's last event.
    const id = await createRun(api);
    const stream = openStream(api, id);
    await vi.waitFor(() => {
      expect(stream.messages).toHaveLength(1);
    });
    await setRun(api, { status: "succeeded" });
    await recordNode(api, id, { nodeId: "a" });
    await Promise.all([api.bus.publish(id, done), api.bus.publish(id, finished("a"))]);
    await stream.closed;
    expect(stream.messages.slice(1)).toMatchObject([
      { kind: "run_snapshot", run: { nodes: [{ node_id: "a", status: "succeeded" }] } },
      done,
    ]);
  });

  it("does not lose or repeat events that arrive while connecting", async () => {
    // Regression: events sent before the client subscribed were lost. Those already in the
    // snapshot are dropped, so clients can add up totals safely.
    const id = await createRun(api);
    api.bus.onSubscribe = async () => {
      await setRun(api, { status: "running" });
      await recordNode(api, id, { nodeId: "a" });
      await recordNode(api, id, { nodeId: "b", status: "running" });
      for (const event of [
        { kind: "run_started" } as const,
        started("a"),
        token("a"),
        finished("a"),
        started("b"),
        token("b"),
        finished("b"),
      ]) {
        await api.bus.publish(id, event);
      }
    };
    const stream = openStream(api, id);
    await vi.waitFor(() => {
      expect(stream.messages).toHaveLength(3);
    });
    expect(stream.messages.slice(1)).toEqual([token("b"), finished("b")]);
    stream.socket.close();
  });

  it("passes on later attempts of a node that already failed", async () => {
    // Only the attempts contained in the snapshot are duplicates.
    const id = await createRun(api);
    await setRun(api, { status: "running" });
    await recordNode(api, id, { status: "failed", error: "x", attempt: 1 });
    const stream = openStream(api, id);
    await vi.waitFor(() => {
      expect(stream.messages).toHaveLength(1);
    });
    const retry = [started("a", 2), token("a"), finished("a", 2)];
    for (const event of retry) await api.bus.publish(id, event);
    await vi.waitFor(() => {
      expect(stream.messages.slice(1)).toEqual(retry);
    });
    stream.socket.close();
  });

  it("sends the final state of a finished run and closes", async () => {
    // Opening an old run shows its result instead of hanging.
    const id = await createRun(api);
    await setRun(api, { status: "failed" });
    const stream = openStream(api, id);
    expect(await stream.closed).toBe(1000);
    expect(stream.messages).toMatchObject([{ kind: "run_snapshot", run: { status: "failed" } }]);
  });

  it("notices the end of a run even when the final event is lost", async () => {
    // Pub/sub gives no delivery guarantee, so the database is checked as well.
    const id = await createRun(api);
    const stream = openStream(api, id);
    await vi.waitFor(() => {
      expect(stream.messages).toHaveLength(1);
    });
    await setRun(api, { status: "succeeded" });
    expect(await stream.closed).toBe(1000);
    expect(stream.messages.at(-1)).toMatchObject({
      kind: "run_snapshot",
      run: { status: "succeeded" },
    });
  });

  it("releases its subscription when the client leaves", async () => {
    // Abandoned tabs must not pile up listeners.
    const id = await createRun(api);
    const stream = openStream(api, id);
    await vi.waitFor(() => {
      expect(api.bus.subscriberCount(id)).toBe(1);
    });
    stream.socket.close();
    await vi.waitFor(() => {
      expect(api.bus.subscriberCount(id)).toBe(0);
    });
  });

  it("closes with 4404 for an unknown run", async () => {
    // The code tells clients not to reconnect.
    expect(await openStream(api, crypto.randomUUID()).closed).toBe(4404);
  });

  it.each([
    ["another origin", () => crypto.randomUUID(), "http://evil.example", "403"],
    ["a malformed id", () => "42", undefined, "404"],
  ])("refuses %s", async (_label, id, origin, status) => {
    // Browsers do not apply CORS to WebSockets, so the server checks the origin itself.
    await expect(openStream(api, id(), origin).closed).rejects.toThrow(status);
  });
});

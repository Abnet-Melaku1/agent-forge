import { describe, expect, it } from "vitest";

import { nodeEventSchema, runEventSchema } from "../src/index.ts";

describe("runEventSchema", () => {
  it("parses the payload the Python worker publishes", () => {
    // The wire format stays snake_case, so existing publishers and new readers agree.
    const payload =
      '{"kind":"node_finished","node_id":"a","status":"succeeded","output":42,"error":null,' +
      '"attempt":1,"tokens_in":3,"tokens_out":4,"cost_cents":1,"latency_ms":9}';
    expect(runEventSchema.parse(JSON.parse(payload))).toEqual({
      kind: "node_finished",
      node_id: "a",
      status: "succeeded",
      output: 42,
      error: null,
      attempt: 1,
      tokens_in: 3,
      tokens_out: 4,
      cost_cents: 1,
      latency_ms: 9,
    });
  });

  it("fills in defaults for a skipped node", () => {
    // A node that never ran reports no output and zero usage.
    const event = { kind: "node_finished", node_id: "a", status: "skipped" };
    expect(runEventSchema.parse(event)).toEqual({
      ...event,
      output: null,
      error: null,
      attempt: 1,
      tokens_in: 0,
      tokens_out: 0,
      cost_cents: 0,
      latency_ms: 0,
    });
  });

  it("supports cancelled runs", () => {
    // Cancellation is a terminal run status.
    const event = { kind: "run_finished", status: "cancelled" };
    expect(runEventSchema.parse(event)).toEqual(event);
  });

  it.each([
    ["a camelCase node id", { kind: "node_started", nodeId: "a" }],
    ["an unknown kind", { kind: "node_exploded", node_id: "a" }],
    [
      "a finished node that is still running",
      { kind: "node_finished", node_id: "a", status: "running" },
    ],
    ["a finished run that is still queued", { kind: "run_finished", status: "queued" }],
  ])("rejects %s", (_label, event) => {
    // Events that do not match the contract are refused, not silently half-read.
    expect(runEventSchema.safeParse(event).success).toBe(false);
  });
});

describe("nodeEventSchema", () => {
  it("defaults usage to zero", () => {
    // Nodes that call no model report no usage.
    expect(nodeEventSchema.parse({ kind: "output", value: 1 })).toEqual({
      kind: "output",
      value: 1,
      tokens_in: 0,
      tokens_out: 0,
      cost_cents: 0,
    });
  });
});

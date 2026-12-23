import { describe, expect, it } from "vitest";

import { runStreamMessageSchema } from "../src/index.ts";

describe("runStreamMessageSchema", () => {
  it("accepts run events and snapshots", () => {
    // Both travel over the same socket and are told apart by kind.
    const run = {
      id: "7f3c1a52-9d1e-4c57-8a53-0f0a4b1f9c11",
      status: "queued",
      tokens_in: 0,
      tokens_out: 0,
      cost_cents: 0,
      latency_ms: 0,
      created_at: "2026-12-23T10:00:00.000Z",
      started_at: null,
      finished_at: null,
      nodes: [],
    };
    for (const message of [{ kind: "run_started" }, { kind: "run_snapshot", run }]) {
      expect(runStreamMessageSchema.parse(message)).toEqual(message);
    }
  });
});

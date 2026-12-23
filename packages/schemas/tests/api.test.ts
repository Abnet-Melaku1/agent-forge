import { describe, expect, it } from "vitest";

import { createWorkflowRequestSchema, runDetailResponseSchema } from "../src/index.ts";

describe("createWorkflowRequestSchema", () => {
  const draft = { nodes: [], edges: [] };

  it("accepts a named draft", () => {
    // A workflow needs a name and a draft graph.
    expect(createWorkflowRequestSchema.parse({ name: "demo", draft })).toEqual({
      name: "demo",
      draft,
    });
  });

  it.each([[""], ["x".repeat(256)]])("rejects a name that does not fit its column", (name) => {
    // Names are bounded by the database column rather than failing on insert.
    expect(createWorkflowRequestSchema.safeParse({ name, draft }).success).toBe(false);
  });
});

describe("runDetailResponseSchema", () => {
  it("parses a run whose node is still running", () => {
    // Run detail can be read mid-run, before every node has finished.
    const detail = {
      id: "7f3c1a52-9d1e-4c57-8a53-0f0a4b1f9c11",
      status: "running",
      nodes: [{ node_id: "a", status: "running", output: null, error: null }],
    };
    expect(runDetailResponseSchema.parse(detail)).toEqual(detail);
  });
});

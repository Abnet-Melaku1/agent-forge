import { describe, expect, it } from "vitest";

import { createWorkflowRequestSchema, workflowSummarySchema } from "../src/index.ts";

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

describe("workflowSummarySchema", () => {
  const summary = {
    id: "0b0f8e5e-6d53-4c7e-9a43-6f1c3a1f0001",
    name: "demo",
    created_at: "2026-01-01T00:00:00.000Z",
    node_counts: { agent: 2 },
    run_count: 0,
    cost_cents: 0,
    last_run: null,
  };

  it("accepts a workflow that has never run", () => {
    // Roles without nodes are left out rather than counted as zero.
    expect(workflowSummarySchema.parse(summary)).toEqual(summary);
  });

  it("rejects an unknown role", () => {
    // The client looks up a color for every role it receives.
    const wrong = { ...summary, node_counts: { wizard: 1 } };
    expect(workflowSummarySchema.safeParse(wrong).success).toBe(false);
  });
});

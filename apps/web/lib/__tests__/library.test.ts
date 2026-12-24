import type { WorkflowSummary } from "@agentforge/schemas";
import { describe, expect, it } from "vitest";

import { libraryTotals, nodeCount } from "@/lib/library";

const workflow = (values: Partial<WorkflowSummary>): WorkflowSummary => ({
  id: "0b0f8e5e-6d53-4c7e-9a43-6f1c3a1f0001",
  name: "demo",
  created_at: "2026-01-01T00:00:00.000Z",
  node_counts: {},
  run_count: 0,
  cost_cents: 0,
  last_run: null,
  ...values,
});

describe("library", () => {
  it("counts the nodes of a workflow", () => {
    // Roles without nodes are absent.
    expect(nodeCount(workflow({ node_counts: { agent: 2, output: 1 } }))).toBe(3);
    expect(nodeCount(workflow({}))).toBe(0);
  });

  it("adds up all workflows", () => {
    // The page's headline figures come from the same list as its table.
    const totals = libraryTotals([
      workflow({
        node_counts: { agent: 2 },
        run_count: 3,
        cost_cents: 0.5,
        last_run: { status: "running", created_at: "2026-01-03T00:00:00.000Z" },
      }),
      workflow({
        node_counts: { agent: 1, tool: 1 },
        run_count: 1,
        cost_cents: 0.25,
        last_run: { status: "failed", created_at: "2026-01-02T00:00:00.000Z" },
      }),
      workflow({}),
    ]);
    expect(totals).toEqual({
      runs: 4,
      running: 1,
      costCents: 0.75,
      lastRunAt: "2026-01-03T00:00:00.000Z",
      nodes: { agent: 3, tool: 1 },
    });
  });
});

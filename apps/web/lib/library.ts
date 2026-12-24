import type { NodeRole, WorkflowSummary } from "@agentforge/schemas";

export const nodeCount = ({ node_counts }: WorkflowSummary): number =>
  Object.values(node_counts).reduce((sum, count) => sum + count, 0);

export const isRunning = ({ last_run }: WorkflowSummary): boolean =>
  last_run?.status === "queued" || last_run?.status === "running";

export interface LibraryTotals {
  runs: number;
  running: number;
  costCents: number;
  /** Start of the latest run of any workflow. */
  lastRunAt: string | null;
  nodes: Partial<Record<NodeRole, number>>;
}

export function libraryTotals(workflows: WorkflowSummary[]): LibraryTotals {
  const totals: LibraryTotals = { runs: 0, running: 0, costCents: 0, lastRunAt: null, nodes: {} };
  for (const workflow of workflows) {
    totals.runs += workflow.run_count;
    totals.costCents += workflow.cost_cents;
    if (isRunning(workflow)) totals.running += 1;
    // ISO dates in the same time zone sort as text.
    const at = workflow.last_run?.created_at;
    if (at && at > (totals.lastRunAt ?? "")) totals.lastRunAt = at;
    for (const [role, count] of Object.entries(workflow.node_counts) as [NodeRole, number][]) {
      totals.nodes[role] = (totals.nodes[role] ?? 0) + count;
    }
  }
  return totals;
}

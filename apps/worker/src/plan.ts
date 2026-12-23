import { type CompiledGraph, RunScheduler, selectedTarget } from "@agentforge/engine";
import type { JsonValue, NodeStatus, TerminalRunStatus } from "@agentforge/schemas";

export interface StoredAttempt {
  nodeId: string;
  attempt: number;
  status: NodeStatus;
  output: JsonValue;
  /** When the next attempt is due, if there will be one. */
  retryAt: Date | null;
}

export interface DueAttempt {
  nodeId: string;
  attempt: number;
  /** Null means now. */
  at: Date | null;
}

export interface RunPlan {
  /** Attempts that should be queued. */
  due: DueAttempt[];
  /** Attempts some worker has started and not finished. */
  running: DueAttempt[];
  /** Nodes that will never run and are not recorded as such yet. */
  skipped: string[];
  /** How the run ended, or null while there is work left. */
  finish: TerminalRunStatus | null;
  /** Outputs of the upstream nodes that ran. */
  inputs: (nodeId: string) => Record<string, JsonValue>;
}

export interface RunState {
  graph: CompiledGraph;
  isRouter: (nodeId: string) => boolean;
  attempts: readonly StoredAttempt[];
  cancelRequested: boolean;
}

/**
 * Works out what a run needs next from nothing but its stored state. Every worker reaches the same
 * answer at any time, so a lost or repeated message never changes how a run proceeds.
 */
export function planRun({ graph, isRouter, attempts, cancelRequested }: RunState): RunPlan {
  const latest = new Map<string, StoredAttempt>();
  for (const row of attempts) {
    if (row.attempt > (latest.get(row.nodeId)?.attempt ?? 0)) latest.set(row.nodeId, row);
  }

  const scheduler = new RunScheduler(graph);
  const ready = new Set(scheduler.start());
  const unreachable = new Set<string>();
  // In topological order, so a node's inputs are settled before the node itself.
  for (const id of graph.order) {
    const row = latest.get(id);
    if (row?.status !== "succeeded" && (row?.status !== "failed" || row.retryAt)) continue;
    const advance = scheduler.complete(
      id,
      row.status === "failed"
        ? { status: "failed" }
        : { status: "succeeded", ...(isRouter(id) && { selectedTarget: target(graph, row) }) },
    );
    for (const next of advance.ready) ready.add(next);
    for (const next of advance.skipped) unreachable.add(next);
  }

  const due: DueAttempt[] = [];
  const running: DueAttempt[] = [];
  for (const nodeId of ready) {
    const row = latest.get(nodeId);
    if (!row) due.push({ nodeId, attempt: 1, at: null });
    else if (row.status === "running") running.push({ nodeId, attempt: row.attempt, at: null });
    else if (row.retryAt) due.push({ nodeId, attempt: row.attempt + 1, at: row.retryAt });
  }

  const inputs = (nodeId: string): Record<string, JsonValue> =>
    Object.fromEntries(
      scheduler.liveInputs(nodeId).map((id) => [id, latest.get(id)?.output ?? null]),
    );
  const unrecorded = (ids: Iterable<string>): string[] => [...ids].filter((id) => !latest.has(id));

  if (cancelRequested && running.length === 0 && !scheduler.isDone) {
    return { due: [], running, skipped: unrecorded(graph.order), finish: "cancelled", inputs };
  }
  const failed = [...latest.values()].some(({ status }) => status === "failed");
  return {
    due: cancelRequested ? [] : due,
    running,
    skipped: unrecorded(unreachable),
    finish: scheduler.isDone ? (failed ? "failed" : "succeeded") : null,
    inputs,
  };
}

const target = (graph: CompiledGraph, { nodeId, output }: StoredAttempt): string | null =>
  selectedTarget(output, graph.nodes.get(nodeId)?.downstream ?? new Set());

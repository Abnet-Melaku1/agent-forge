import type {
  Graph,
  JsonValue,
  RunEvent,
  TerminalNodeStatus,
  TerminalRunStatus,
} from "@agentforge/schemas";

import { compileGraph } from "./compile.ts";
import { UnknownNodeError } from "./errors.ts";
import { executeNode, type NodeOutcome } from "./execute-node.ts";
import type { NodeRegistry } from "./registry.ts";
import { RunScheduler } from "./scheduler.ts";

export interface RunOptions {
  /** Cancels the run when aborted. */
  signal?: AbortSignal;
}

export interface NodeResult {
  status: TerminalNodeStatus;
  output: JsonValue;
  error: string | null;
}

export interface RunResult {
  status: TerminalRunStatus;
  nodes: Map<string, NodeResult>;
}

interface Step {
  nodeId: string;
  result: IteratorResult<RunEvent, NodeOutcome>;
}

/**
 * Runs a whole graph in this process, yielding events as they happen. Each node starts as soon
 * as its own dependencies finish. Nodes only advance as events are read, so a consumer that
 * persists each event before reading the next is never overtaken.
 */
export async function* streamRun(
  graph: Graph,
  registry: NodeRegistry,
  options: RunOptions = {},
): AsyncGenerator<RunEvent, void> {
  const compiled = compileGraph(graph);
  const scheduler = new RunScheduler(compiled);
  const abandoned = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, abandoned.signal])
    : abandoned.signal;

  const outputs = new Map<string, JsonValue>();
  const unsettled = new Set(compiled.order);
  const generators = new Map<string, AsyncGenerator<RunEvent, NodeOutcome>>();
  const steps = new Map<string, Promise<Step>>();
  let failed = false;
  let cancelled = false;

  const advance = (nodeId: string): void => {
    const generator = generators.get(nodeId);
    if (!generator) return;
    // Re-inserting moves the node to the back, so chatty nodes cannot starve the others.
    steps.delete(nodeId);
    steps.set(
      nodeId,
      generator.next().then((result) => ({ nodeId, result })),
    );
  };

  const launch = (nodeId: string): void => {
    const entry = compiled.nodes.get(nodeId);
    if (!entry) throw new UnknownNodeError(`node "${nodeId}" is not in the graph`);
    const inputs = Object.fromEntries(
      scheduler.liveInputs(nodeId).map((id) => [id, outputs.get(id) ?? null]),
    );
    const { node, downstream } = entry;
    generators.set(nodeId, executeNode({ node, inputs, downstream, registry, signal }));
    advance(nodeId);
  };

  try {
    yield { kind: "run_started" };
    if (!signal.aborted) scheduler.start().forEach(launch);

    while (steps.size > 0) {
      const { nodeId, result } = await Promise.race(steps.values());
      if (!result.done) {
        yield result.value;
        advance(nodeId);
        continue;
      }

      const outcome = result.value;
      steps.delete(nodeId);
      generators.delete(nodeId);
      unsettled.delete(nodeId);
      if (outcome.status === "cancelled") {
        cancelled = true;
        continue;
      }
      if (outcome.status === "succeeded") outputs.set(nodeId, outcome.output);
      else failed = true;

      const { ready, skipped } = scheduler.complete(nodeId, outcome);
      for (const id of skipped) {
        unsettled.delete(id);
        yield skippedEvent(id);
      }
      if (!signal.aborted) ready.forEach(launch);
    }

    // Only cancellation leaves nodes that were never reached.
    for (const id of unsettled) {
      cancelled = true;
      yield skippedEvent(id);
    }
    yield {
      kind: "run_finished",
      status: cancelled ? "cancelled" : failed ? "failed" : "succeeded",
    };
  } finally {
    abandoned.abort();
    await Promise.allSettled(
      [...generators.values()].map((generator) => generator.return({ status: "cancelled" })),
    );
  }
}

/** Runs a graph to completion and collects each node's final result. */
export async function runGraph(
  graph: Graph,
  registry: NodeRegistry,
  options: RunOptions = {},
): Promise<RunResult> {
  const result: RunResult = { status: "failed", nodes: new Map() };
  for await (const event of streamRun(graph, registry, options)) {
    if (event.kind === "node_finished") {
      const { status, output, error } = event;
      result.nodes.set(event.node_id, { status, output, error });
    } else if (event.kind === "run_finished") {
      result.status = event.status;
    }
  }
  return result;
}

const skippedEvent = (node_id: string): RunEvent => ({
  kind: "node_finished",
  node_id,
  status: "skipped",
  output: null,
  error: null,
  attempt: 1,
  tokens_in: 0,
  tokens_out: 0,
  cost_cents: 0,
  latency_ms: 0,
});

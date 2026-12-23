import type { JsonValue, Node, NodeEvent, RunEvent } from "@agentforge/schemas";
import { z } from "zod";

import { clampDelay, orAbort, sleep } from "./abort.ts";
import {
  InvalidNodeConfigError,
  InvalidRouteError,
  NodeTimeoutError,
  NonRetryableError,
  UnknownNodeTypeError,
} from "./errors.ts";
import type { NodeRegistry } from "./registry.ts";

export interface NodeRequest {
  node: Node;
  inputs: Record<string, JsonValue>;
  /** Ids a router may select. */
  downstream: ReadonlySet<string>;
  registry: NodeRegistry;
  /** Aborts when the run is cancelled. */
  signal: AbortSignal;
}

export type NodeOutcome =
  | { status: "succeeded"; output: JsonValue; selectedTarget?: string | null }
  | { status: "failed"; retryable: boolean }
  | { status: "cancelled" };

const routerOutputSchema = z.object({ selected_route: z.string().nullable() });

/** Seconds to wait after the given failed attempt (1-based). */
export const backoffSeconds = (node: Node, attempt: number): number =>
  node.retry_backoff_factor ** (attempt - 1);

/** Runs a node, retrying with backoff, and returns how it ended. */
export async function* executeNode(request: NodeRequest): AsyncGenerator<RunEvent, NodeOutcome> {
  const { node, signal } = request;
  for (let attempt = 1; ; attempt += 1) {
    const outcome = yield* executeAttempt(request, attempt);
    if (outcome.status !== "failed") return outcome;
    if (!outcome.retryable || attempt > node.retry_attempts) return outcome;
    await sleep(backoffSeconds(node, attempt) * 1000, signal);
    if (signal.aborted) return { status: "cancelled" };
  }
}

/** Runs one attempt of a node. Never throws: failures become a `node_finished` event. */
export async function* executeAttempt(
  request: NodeRequest,
  attempt: number,
): AsyncGenerator<RunEvent, NodeOutcome> {
  const { node, inputs, downstream, registry, signal } = request;
  const node_id = node.id;
  const startedAt = performance.now();
  const latency = (): number => Math.round(performance.now() - startedAt);

  const attemptAbort = new AbortController();
  const attemptSignal = AbortSignal.any([signal, attemptAbort.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let iterator: AsyncIterator<NodeEvent> | undefined;
  let usage = { tokens_in: 0, tokens_out: 0, cost_cents: 0 };

  try {
    yield { kind: "node_started", node_id, attempt };

    const { executor, config } = registry.resolve(node);
    const timeout = node.timeout_seconds;
    if (timeout !== null) {
      timer = setTimeout(
        () => {
          attemptAbort.abort(new NodeTimeoutError(`node timed out after ${String(timeout)}s`));
        },
        clampDelay(timeout * 1000),
      );
    }

    let value: JsonValue = null;
    const events = executor.execute({ nodeId: node_id, config, inputs, signal: attemptSignal });
    iterator = events[Symbol.asyncIterator]();
    for (;;) {
      const next = await orAbort(iterator.next(), attemptSignal);
      if (next.done) break;
      const event = next.value;
      if (event.kind === "token") {
        yield { kind: "node_token", node_id, text: event.text };
      } else if (event.kind === "usage") {
        const { tokens_in, tokens_out, cost_cents } = event;
        usage = { tokens_in, tokens_out, cost_cents };
      } else {
        value = event.value;
      }
    }

    const outcome: NodeOutcome = { status: "succeeded", output: value };
    if (executor.role === "router") outcome.selectedTarget = selectedTarget(value, downstream);

    yield {
      kind: "node_finished",
      node_id,
      status: "succeeded",
      output: value,
      error: null,
      attempt,
      ...usage,
      latency_ms: latency(),
    };
    return outcome;
  } catch (error) {
    const status = signal.aborted ? "cancelled" : "failed";
    yield {
      kind: "node_finished",
      node_id,
      status,
      output: null,
      error: status === "failed" ? describe(error) : null,
      attempt,
      ...usage,
      latency_ms: latency(),
    };
    return status === "cancelled" ? { status } : { status, retryable: isRetryable(error) };
  } finally {
    clearTimeout(timer);
    attemptAbort.abort();
    // Not awaited: an executor that ignores its signal would never settle.
    iterator?.return?.().catch(() => undefined);
  }
}

/** Reads the target from a router's output. Throws if the router may not select it. */
export function selectedTarget(output: JsonValue, downstream: ReadonlySet<string>): string | null {
  const parsed = routerOutputSchema.safeParse(output);
  if (!parsed.success) throw new InvalidRouteError("router did not output a selected_route");
  const { selected_route: target } = parsed.data;
  if (target !== null && !downstream.has(target)) {
    throw new InvalidRouteError(`router selected "${target}", which is not downstream of it`);
  }
  return target;
}

const isRetryable = (error: unknown): boolean =>
  !(
    error instanceof NonRetryableError ||
    error instanceof UnknownNodeTypeError ||
    error instanceof InvalidNodeConfigError
  );

const describe = (error: unknown): string =>
  error instanceof Error ? error.message || error.name : String(error);

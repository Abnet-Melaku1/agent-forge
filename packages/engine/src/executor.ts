import type { JsonValue, NodeEvent, NodeRole } from "@agentforge/schemas";
import type { z } from "zod";

export interface NodeContext<C> {
  readonly nodeId: string;
  readonly config: C;
  /** Outputs of the upstream nodes that ran, keyed by node id. */
  readonly inputs: Record<string, JsonValue>;
  /** Aborts on timeout or cancellation; pass it to every I/O call. */
  readonly signal: AbortSignal;
}

/** Handles one node type. Routers must output `{ selected_route: <downstream node id> | null }`. */
export interface NodeExecutor<C> {
  readonly type: string;
  readonly role: NodeRole;
  readonly configSchema: z.ZodType<C>;
  execute(ctx: NodeContext<C>): AsyncIterable<NodeEvent>;
}

import type { JsonValue, NodeEvent, NodeRole } from "@agentforge/schemas";
import type { z } from "zod";

export interface NodeContext<C> {
  readonly nodeId: string;
  readonly config: C;
  /**
   * Outputs of the upstream nodes that ran, keyed by node id. In place of a router, the nodes that
   * fed the router appear.
   */
  readonly inputs: Record<string, JsonValue>;
  /** Aborts on timeout or cancellation; pass it to every I/O call. */
  readonly signal: AbortSignal;
}

export interface NodeWiring {
  /** Nodes that can appear in its inputs, looking through routers. */
  readonly upstream: ReadonlySet<string>;
  /** Nodes directly connected to its output. */
  readonly downstream: ReadonlySet<string>;
}

/** Handles one node type. Routers must output `{ selected_route: <downstream node id> | null }`. */
export interface NodeExecutor<C> {
  readonly type: string;
  readonly role: NodeRole;
  readonly configSchema: z.ZodType<C>;
  /** Problems the config schema cannot see, such as references to unconnected nodes. */
  check?(config: C, wiring: NodeWiring): string[];
  execute(ctx: NodeContext<C>): AsyncIterable<NodeEvent>;
}

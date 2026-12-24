import { z } from "zod";

export const nodeRoleSchema = z.enum(["source", "agent", "tool", "router", "output"]);
export type NodeRole = z.infer<typeof nodeRoleSchema>;

export const nodeSchema = z.object({
  id: z.string().min(1).max(255),
  type: z.string().min(1),
  role: nodeRoleSchema,
  // Validated against the node type's own schema by the registry, which fails closed.
  config: z.record(z.string(), z.json()).default({}),
  /** Where the canvas shows the node. Execution ignores it. */
  position: z.object({ x: z.number(), y: z.number() }).optional(),
  timeout_seconds: z.number().positive().nullable().default(null),
  retry_attempts: z.int().nonnegative().default(0),
  retry_backoff_factor: z.number().positive().default(2),
});
export type Node = z.infer<typeof nodeSchema>;

export const edgeSchema = z.object({
  source: z.string().min(1),
  target: z.string().min(1),
});
export type Edge = z.infer<typeof edgeSchema>;

export const graphSchema = z.object({
  nodes: z.array(nodeSchema),
  edges: z.array(edgeSchema),
});
export type Graph = z.infer<typeof graphSchema>;

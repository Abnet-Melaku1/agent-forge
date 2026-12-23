import { z } from "zod";

import { terminalNodeStatusSchema, terminalRunStatusSchema } from "./run.ts";

const count = z.int().nonnegative().default(0);
const usage = { tokens_in: count, tokens_out: count, cost_cents: count };
const attempt = z.int().positive().default(1);

/** What an executor yields while running a single node. */
export const nodeEventSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("token"), text: z.string() }),
  z.object({ kind: z.literal("output"), value: z.json(), ...usage }),
]);
export type NodeEvent = z.infer<typeof nodeEventSchema>;

/** What a run publishes to clients. */
export const runEventSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("run_started") }),
  z.object({ kind: z.literal("node_started"), node_id: z.string(), attempt }),
  z.object({ kind: z.literal("node_token"), node_id: z.string(), text: z.string() }),
  z.object({
    kind: z.literal("node_finished"),
    node_id: z.string(),
    status: terminalNodeStatusSchema,
    output: z.json().default(null),
    error: z.string().nullable().default(null),
    attempt,
    ...usage,
    latency_ms: count,
  }),
  z.object({ kind: z.literal("run_finished"), status: terminalRunStatusSchema }),
]);
export type RunEvent = z.infer<typeof runEventSchema>;

import { z } from "zod";

import { terminalNodeStatusSchema, terminalRunStatusSchema } from "./run.ts";

const count = z.int().nonnegative().default(0);
/** Fractional: a typical call costs far less than a cent. */
const cost = z.number().nonnegative();
const attempt = z.int().positive().default(1);

/** What an executor yields while running a single node. */
export const nodeEventSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("token"), text: z.string() }),
  // Running totals for the attempt so far; each one replaces the last. Yield early and often,
  // because a failed or cancelled attempt is billed by the latest totals.
  z.object({
    kind: z.literal("usage"),
    tokens_in: z.int().nonnegative(),
    tokens_out: z.int().nonnegative(),
    cost_cents: cost,
  }),
  z.object({ kind: z.literal("output"), value: z.json() }),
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
    tokens_in: count,
    tokens_out: count,
    cost_cents: cost.default(0),
    latency_ms: count,
  }),
  z.object({ kind: z.literal("run_finished"), status: terminalRunStatusSchema }),
]);
export type RunEvent = z.infer<typeof runEventSchema>;

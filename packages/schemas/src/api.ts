import { z } from "zod";

import { runEventSchema } from "./events.ts";
import { graphSchema, nodeRoleSchema } from "./graph.ts";
import { nodeStatusSchema, runStatusSchema } from "./run.ts";

export const validateResponseSchema = z.object({ order: z.array(z.string()) });
export type ValidateResponse = z.infer<typeof validateResponseSchema>;

export const createWorkflowRequestSchema = z.object({
  name: z.string().min(1).max(255),
  draft: graphSchema,
});
export type CreateWorkflowRequest = z.infer<typeof createWorkflowRequestSchema>;

export const workflowResponseSchema = z.object({ id: z.uuid() });
export type WorkflowResponse = z.infer<typeof workflowResponseSchema>;

export const workflowDetailResponseSchema = workflowResponseSchema.extend({
  name: z.string(),
  draft: graphSchema,
});
export type WorkflowDetailResponse = z.infer<typeof workflowDetailResponseSchema>;

export const workflowSummarySchema = workflowResponseSchema.extend({
  name: z.string(),
  created_at: z.iso.datetime(),
  /** How many nodes of each role the draft has. Absent roles have none. */
  node_counts: z.partialRecord(nodeRoleSchema, z.int()),
  run_count: z.int(),
  /** Cost of all its runs. */
  cost_cents: z.number(),
  last_run: z.object({ status: runStatusSchema, created_at: z.iso.datetime() }).nullable(),
});
export type WorkflowSummary = z.infer<typeof workflowSummarySchema>;

/** Newest first. */
export const listWorkflowsResponseSchema = z.object({ workflows: z.array(workflowSummarySchema) });
export type ListWorkflowsResponse = z.infer<typeof listWorkflowsResponseSchema>;

export const publishResponseSchema = z.object({
  version_id: z.uuid(),
  order: z.array(z.string()),
});
export type PublishResponse = z.infer<typeof publishResponseSchema>;

export const runResponseSchema = z.object({ id: z.uuid(), status: runStatusSchema });
export type RunResponse = z.infer<typeof runResponseSchema>;

const usage = {
  tokens_in: z.int(),
  tokens_out: z.int(),
  cost_cents: z.number(),
  latency_ms: z.int(),
};

/** A node's latest attempt. */
export const nodeExecutionResponseSchema = z.object({
  node_id: z.string(),
  status: nodeStatusSchema,
  output: z.json(),
  error: z.string().nullable(),
  attempt: z.int(),
  ...usage,
});
export type NodeExecutionResponse = z.infer<typeof nodeExecutionResponseSchema>;

export const runDetailResponseSchema = runResponseSchema.extend({
  /** Tokens and cost cover all attempts so far; latency is set when the run finishes. */
  ...usage,
  created_at: z.iso.datetime(),
  started_at: z.iso.datetime().nullable(),
  finished_at: z.iso.datetime().nullable(),
  nodes: z.array(nodeExecutionResponseSchema),
});
export type RunDetailResponse = z.infer<typeof runDetailResponseSchema>;

/**
 * What the run socket sends. A snapshot replaces everything the client knows about the run;
 * the events after it never repeat what it contains.
 */
export const runStreamMessageSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("run_snapshot"), run: runDetailResponseSchema }),
  ...runEventSchema.options,
]);
export type RunStreamMessage = z.infer<typeof runStreamMessageSchema>;

export const errorResponseSchema = z.object({
  detail: z.string(),
  /** Present when specific nodes are at fault. */
  issues: z.array(z.object({ node_id: z.string(), message: z.string() })).optional(),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

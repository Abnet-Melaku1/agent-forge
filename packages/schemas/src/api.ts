import { z } from "zod";

import { graphSchema } from "./graph.ts";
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

export const publishResponseSchema = z.object({
  version_id: z.uuid(),
  order: z.array(z.string()),
});
export type PublishResponse = z.infer<typeof publishResponseSchema>;

export const runResponseSchema = z.object({ id: z.uuid(), status: runStatusSchema });
export type RunResponse = z.infer<typeof runResponseSchema>;

export const nodeExecutionResponseSchema = z.object({
  node_id: z.string(),
  status: nodeStatusSchema,
  output: z.json(),
  error: z.string().nullable(),
});
export type NodeExecutionResponse = z.infer<typeof nodeExecutionResponseSchema>;

export const runDetailResponseSchema = runResponseSchema.extend({
  nodes: z.array(nodeExecutionResponseSchema),
});
export type RunDetailResponse = z.infer<typeof runDetailResponseSchema>;

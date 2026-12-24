import {
  type CreateWorkflowRequest,
  errorResponseSchema,
  listWorkflowsResponseSchema,
  publishResponseSchema,
  runResponseSchema,
  type WorkflowDetailResponse,
  workflowDetailResponseSchema,
  workflowResponseSchema,
  type WorkflowSummary,
} from "@agentforge/schemas";
import type { z } from "zod";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export class ApiError extends Error {
  override name = "ApiError";
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function listWorkflows(): Promise<WorkflowSummary[]> {
  return (await request("GET", "/workflows", listWorkflowsResponseSchema)).workflows;
}

export const getWorkflow = (id: string): Promise<WorkflowDetailResponse> =>
  request("GET", `/workflows/${id}`, workflowDetailResponseSchema);

export async function createWorkflow(workflow: CreateWorkflowRequest): Promise<string> {
  return (await request("POST", "/workflows", workflowResponseSchema, workflow)).id;
}

export async function updateWorkflow(id: string, workflow: CreateWorkflowRequest): Promise<void> {
  await request("PUT", `/workflows/${id}`, workflowResponseSchema, workflow);
}

export async function deleteWorkflow(id: string): Promise<void> {
  await request("DELETE", `/workflows/${id}`, workflowResponseSchema);
}

/** Freezes the saved draft as a version that can run. Returns the version's id. */
export async function publishWorkflow(id: string): Promise<string> {
  const version = await request("POST", `/workflows/${id}/versions`, publishResponseSchema);
  return version.version_id;
}

export async function createRun(versionId: string): Promise<string> {
  return (await request("POST", `/versions/${versionId}/runs`, runResponseSchema)).id;
}

export async function cancelRun(runId: string): Promise<void> {
  await request("POST", `/runs/${runId}/cancel`, runResponseSchema);
}

export const runStreamUrl = (runId: string): string =>
  `${API_URL.replace(/^http/, "ws")}/runs/${runId}/events`;

async function request<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API_URL + path, {
      method,
      ...(body !== undefined && {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new Error(`The API at ${API_URL} cannot be reached.`);
  }
  const payload: unknown = await response.json().catch(() => null);
  if (response.ok) return schema.parse(payload);
  const error = errorResponseSchema.safeParse(payload);
  throw new ApiError(
    error.data?.detail ?? `The API answered with status ${response.status}.`,
    response.status,
  );
}

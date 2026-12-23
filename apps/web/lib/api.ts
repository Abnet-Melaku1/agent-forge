import {
  type CreateWorkflowRequest,
  errorResponseSchema,
  publishResponseSchema,
  runResponseSchema,
  workflowResponseSchema,
} from "@agentforge/schemas";
import type { z } from "zod";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/** Saves a graph and freezes it as a version that can run. Returns the version's id. */
export async function publishWorkflow(workflow: CreateWorkflowRequest): Promise<string> {
  const { id } = await post("/workflows", workflowResponseSchema, workflow);
  const version = await post(`/workflows/${id}/versions`, publishResponseSchema);
  return version.version_id;
}

export async function createRun(versionId: string): Promise<string> {
  return (await post(`/versions/${versionId}/runs`, runResponseSchema)).id;
}

export async function cancelRun(runId: string): Promise<void> {
  await post(`/runs/${runId}/cancel`, runResponseSchema);
}

export const runStreamUrl = (runId: string): string =>
  `${API_URL.replace(/^http/, "ws")}/runs/${runId}/events`;

async function post<T>(path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API_URL + path, {
      method: "POST",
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
  throw new Error(error.data?.detail ?? `The API answered with status ${response.status}.`);
}

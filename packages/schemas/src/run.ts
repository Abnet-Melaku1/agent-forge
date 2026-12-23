import { z } from "zod";

export const terminalRunStatusSchema = z.enum(["succeeded", "failed", "cancelled"]);
export type TerminalRunStatus = z.infer<typeof terminalRunStatusSchema>;

export const runStatusSchema = z.enum(["queued", "running", ...terminalRunStatusSchema.options]);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const terminalNodeStatusSchema = z.enum(["succeeded", "failed", "skipped", "cancelled"]);
export type TerminalNodeStatus = z.infer<typeof terminalNodeStatusSchema>;

export const nodeStatusSchema = z.enum(["running", ...terminalNodeStatusSchema.options]);
export type NodeStatus = z.infer<typeof nodeStatusSchema>;

export const isTerminalRunStatus = (status: RunStatus): status is TerminalRunStatus =>
  terminalRunStatusSchema.safeParse(status).success;

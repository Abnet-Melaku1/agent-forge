import { Queue } from "bullmq";
import { z } from "zod";

import { inTime } from "./in-time.ts";
import { jobOptions, type RedisClientOptions } from "./run-queue.ts";

/** Jobs that execute one attempt of one node. */
export const NODE_QUEUE = "nodes";

export const nodeJobSchema = z.object({
  runId: z.uuid(),
  nodeId: z.string(),
  attempt: z.int().positive(),
});
export type NodeJob = z.infer<typeof nodeJobSchema>;

export interface NodeQueue {
  /** Does nothing if the job is already waiting or being worked on. */
  enqueue(job: NodeJob, delayMs: number): Promise<void>;
}

export interface NodeQueueClient extends NodeQueue {
  close: () => Promise<void>;
}

export function createNodeQueue(
  redisUrl: string,
  { onError }: RedisClientOptions,
): NodeQueueClient {
  const queue = new Queue<NodeJob>(NODE_QUEUE, {
    connection: { url: redisUrl },
    defaultJobOptions: jobOptions,
  });
  queue.on("error", onError);

  return {
    async enqueue(job, delayMs) {
      await inTime(queue.add("node", job, { jobId: jobId(job), delay: delayMs }));
    },
    close: () => queue.close(),
  };
}

/** Node ids can hold any character, but BullMQ rejects ids with a colon. */
const jobId = ({ runId, nodeId, attempt }: NodeJob): string =>
  `${runId}-${String(attempt)}-${Buffer.from(nodeId).toString("base64url")}`;

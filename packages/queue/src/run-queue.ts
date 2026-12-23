import { Queue } from "bullmq";
import { z } from "zod";

import { inTime } from "./in-time.ts";

/**
 * Finished jobs are removed at once: a kept job would block a later one with the same id, and
 * the state of a run is in the database.
 */
export const jobOptions = {
  removeOnComplete: true,
  removeOnFail: true,
  attempts: 5,
  backoff: { type: "exponential", delay: 1000 },
};

/** Jobs that start a run. */
export const RUN_QUEUE = "runs";

export const startRunJobSchema = z.object({ runId: z.uuid() });
export type StartRunJob = z.infer<typeof startRunJobSchema>;

export interface RunQueue {
  /** Hands a queued run to the workers. Rejects if the queue cannot be reached in time. */
  startRun(runId: string): Promise<void>;
}

export interface RunQueueClient extends RunQueue {
  close: () => Promise<void>;
}

export interface RedisClientOptions {
  /** Connection errors. The client keeps reconnecting by itself. */
  onError: (error: Error) => void;
}

export function createRunQueue(redisUrl: string, { onError }: RedisClientOptions): RunQueueClient {
  const queue = new Queue<StartRunJob>(RUN_QUEUE, {
    connection: { url: redisUrl },
    defaultJobOptions: jobOptions,
  });
  queue.on("error", onError);

  return {
    async startRun(runId) {
      // The run id doubles as the job id, so a repeated call cannot start the run twice.
      const added = queue.add("start", { runId }, { jobId: runId });
      await inTime(added);
    },
    close: () => queue.close(),
  };
}

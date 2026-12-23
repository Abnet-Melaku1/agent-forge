import { Queue } from "bullmq";
import { z } from "zod";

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

const ENQUEUE_TIMEOUT_MS = 5000;

export function createRunQueue(redisUrl: string, { onError }: RedisClientOptions): RunQueueClient {
  const queue = new Queue<StartRunJob>(RUN_QUEUE, {
    connection: { url: redisUrl },
    defaultJobOptions: { removeOnComplete: true, removeOnFail: 1000 },
  });
  queue.on("error", onError);

  return {
    async startRun(runId) {
      // The run id doubles as the job id, so a repeated call cannot start the run twice.
      const added = queue.add("start", { runId }, { jobId: runId });
      await withTimeout(added, ENQUEUE_TIMEOUT_MS);
    },
    close: () => queue.close(),
  };
}

/** While Redis is down, commands wait for it to return instead of failing. */
async function withTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`the queue did not respond within ${String(ms)} ms`));
    }, ms);
  });
  try {
    await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

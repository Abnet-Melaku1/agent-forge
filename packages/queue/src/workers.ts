import { type Job, Worker } from "bullmq";

import { NODE_QUEUE, type NodeJob, nodeJobSchema } from "./node-queue.ts";
import { RUN_QUEUE, type RedisClientOptions, startRunJobSchema } from "./run-queue.ts";

export interface JobHandlers {
  startRun(runId: string): Promise<void>;
  /** The signal fires when the job was given to another worker, so this one must stop. */
  runNode(job: NodeJob, lost: AbortSignal): Promise<void>;
}

export interface WorkersOptions extends RedisClientOptions {
  /** How many nodes run at the same time. */
  concurrency: number;
  /** How long a job stays reserved for a worker that has stopped responding. */
  lockMs?: number;
}

export interface Workers {
  /** Stops taking jobs and waits for the current ones, unless forced. */
  close(force?: boolean): Promise<void>;
}

const DEFAULT_LOCK_MS = 30_000;

/** Takes jobs from both queues. A job may be delivered again if its worker stops responding. */
export function createWorkers(
  redisUrl: string,
  handlers: JobHandlers,
  { concurrency, onError, lockMs = DEFAULT_LOCK_MS }: WorkersOptions,
): Workers {
  const options = {
    connection: { url: redisUrl },
    concurrency,
    lockDuration: lockMs,
    stalledInterval: lockMs,
  };
  const runs = new Worker(
    RUN_QUEUE,
    (job: Job<unknown>) => handlers.startRun(startRunJobSchema.parse(job.data).runId),
    options,
  );
  const nodes = new Worker(
    NODE_QUEUE,
    (job: Job<unknown>, _token?: string, signal?: AbortSignal) =>
      handlers.runNode(nodeJobSchema.parse(job.data), signal ?? new AbortController().signal),
    options,
  );
  nodes.on("lockRenewalFailed", (ids) => {
    for (const id of ids) nodes.cancelJob(id, "the job was given to another worker");
  });
  for (const worker of [runs, nodes]) {
    worker.on("error", onError);
    worker.on("failed", (job, error) => {
      onError(new Error(`job ${job?.id ?? "unknown"} failed: ${error.message}`, { cause: error }));
    });
  }

  return {
    async close(force = false) {
      await Promise.all([runs.close(force), nodes.close(force)]);
    },
  };
}

import { createDatabase } from "@agentforge/db";
import { type NodeExecutor, NodeRegistry } from "@agentforge/engine";
import { createNodeQueue, createRunEventBus, createRunQueue } from "@agentforge/queue";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

import { startWorker } from "../src/app.ts";

/** Short, so that the tests do not wait long for a takeover. */
const LOCK_MS = 1500;

export interface WorkerHandle {
  close: () => Promise<void>;
}

/** `slow` blocks until aborted when `hang` is set, and otherwise succeeds at once. */
function createRegistry(hang: boolean): NodeRegistry {
  const configSchema = z.strictObject({});
  const collect: NodeExecutor<Record<string, never>> = {
    type: "collect",
    role: "tool",
    configSchema,
    async *execute({ inputs }) {
      await sleep(Math.random() * 20);
      yield { kind: "output", value: Object.keys(inputs) };
    },
  };
  const slow: NodeExecutor<Record<string, never>> = {
    type: "slow",
    role: "tool",
    configSchema,
    async *execute({ signal }) {
      if (hang) await sleep(600_000, undefined, { signal });
      yield { kind: "output", value: "done" };
    },
  };
  const registry = new NodeRegistry();
  registry.register(collect);
  registry.register(slow);
  return registry;
}

export async function startTestWorker(
  databaseUrl: string,
  redisUrl: string,
  { hang = false } = {},
): Promise<WorkerHandle> {
  // Redis errors are expected while a test wipes or stops things.
  const onError = (): void => undefined;
  const database = createDatabase(databaseUrl);
  const nodeQueue = createNodeQueue(redisUrl, { onError });
  const runQueue = createRunQueue(redisUrl, { onError });
  const bus = createRunEventBus(redisUrl, { onError });
  const app = await startWorker({
    db: database.db,
    registry: createRegistry(hang),
    nodeQueue,
    runQueue,
    bus,
    consumer: { redisUrl, concurrency: 8, onError, lockMs: LOCK_MS, sweepMs: 500 },
  });
  return {
    close: async () => {
      await app.close();
      await Promise.all([nodeQueue.close(), runQueue.close(), bus.close(), database.close()]);
    },
  };
}

import { createDatabase } from "@agentforge/db";
import { createDefaultRegistry } from "@agentforge/nodes";
import {
  createAnthropicProvider,
  createOpenAiProvider,
  defaultPrices,
  PriceList,
} from "@agentforge/providers";
import { createNodeQueue, createRunEventBus, createRunQueue } from "@agentforge/queue";
import { Logger } from "@nestjs/common";

import { startWorker } from "./app.ts";
import { loadConfig } from "./config.ts";

const config = loadConfig(process.env);
const logger = new Logger("worker");
const onError = (error: Error): void => {
  logger.error(`queue: ${error.message}`);
};
const providerOptions = (apiKey: string | undefined): { apiKey?: string } =>
  apiKey === undefined ? {} : { apiKey };

const { db, close: closeDatabase } = createDatabase(config.DATABASE_URL);
const registry = createDefaultRegistry({
  providers: {
    anthropic: createAnthropicProvider(providerOptions(config.ANTHROPIC_API_KEY)),
    openai: createOpenAiProvider(providerOptions(config.OPENAI_API_KEY)),
  },
  prices: new PriceList(defaultPrices),
});
const nodeQueue = createNodeQueue(config.REDIS_URL, { onError });
const runQueue = createRunQueue(config.REDIS_URL, { onError });
const bus = createRunEventBus(config.REDIS_URL, { onError });

const app = await startWorker({
  db,
  registry,
  nodeQueue,
  runQueue,
  bus,
  consumer: {
    redisUrl: config.REDIS_URL,
    concurrency: config.WORKER_CONCURRENCY,
    onError,
  },
});
logger.log(`ready, running up to ${String(config.WORKER_CONCURRENCY)} nodes at a time`);

const shutdown = async (): Promise<void> => {
  logger.log("stopping after the nodes in progress; repeat the signal to stop now");
  await app.close();
  await Promise.all([nodeQueue.close(), runQueue.close(), bus.close(), closeDatabase()]);
};
// Handled once, so a second signal ends the process at once.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    shutdown().catch((error: unknown) => {
      logger.error(String(error));
      process.exitCode = 1;
    });
  });
}

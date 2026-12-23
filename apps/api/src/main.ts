import { createDatabase } from "@agentforge/db";
import { createRunEventBus, createRunQueue } from "@agentforge/queue";
import { Logger } from "@nestjs/common";

import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";

const config = loadConfig(process.env);
const logger = new Logger("api");
const onError = (error: Error): void => {
  logger.error(`redis: ${error.message}`);
};

const { db, close: closeDatabase } = createDatabase(config.DATABASE_URL);
const queue = createRunQueue(config.REDIS_URL, { onError });
const bus = createRunEventBus(config.REDIS_URL, { onError });
const app = await createApp({ db, queue, bus, corsOrigins: config.CORS_ORIGINS });
await app.listen(config.PORT);
logger.log(`listening on port ${String(config.PORT)}`);

const shutdown = async (): Promise<void> => {
  await app.close();
  await Promise.all([queue.close(), bus.close(), closeDatabase()]);
};
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    shutdown().catch((error: unknown) => {
      logger.error(String(error));
      process.exitCode = 1;
    });
  });
}

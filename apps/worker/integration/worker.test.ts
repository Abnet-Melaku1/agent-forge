import {
  createDatabase,
  type DatabaseClient,
  eq,
  migrateDatabase,
  nodeExecutions,
  runs,
} from "@agentforge/db";
import {
  createRunEventBus,
  createRunQueue,
  type RunEventBusClient,
  type RunQueueClient,
} from "@agentforge/queue";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GenericContainer, type StartedTestContainer, Wait } from "testcontainers";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { graph, seedRun } from "../tests/support.ts";
import { startTestWorker, type WorkerHandle } from "./support.ts";

let postgres: StartedPostgreSqlContainer;
let redis: StartedTestContainer;
let database: DatabaseClient;
let queue: RunQueueClient;
let bus: RunEventBusClient;
let databaseUrl: string;
let redisUrl: string;
let workers: WorkerHandle[] = [];

beforeAll(async () => {
  [postgres, redis] = await Promise.all([
    new PostgreSqlContainer("postgres:16").start(),
    new GenericContainer("redis:7")
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage("Ready to accept connections"))
      .start(),
  ]);
  databaseUrl = postgres.getConnectionUri();
  redisUrl = `redis://${redis.getHost()}:${String(redis.getMappedPort(6379))}`;
  await migrateDatabase(databaseUrl);
  database = createDatabase(databaseUrl);
  const onError = console.error;
  queue = createRunQueue(redisUrl, { onError });
  bus = createRunEventBus(redisUrl, { onError });
});
afterEach(async () => {
  await Promise.all(workers.map((worker) => worker.close()));
  workers = [];
});
afterAll(async () => {
  await Promise.all([queue.close(), bus.close(), database.close()]);
  await Promise.all([postgres.stop(), redis.stop()]);
});

const start = async (count: number, hang = false): Promise<void> => {
  const started = Array.from({ length: count }, () =>
    startTestWorker(databaseUrl, redisUrl, { hang }),
  );
  workers.push(...(await Promise.all(started)));
};
const seed = (...args: Parameters<typeof graph>): Promise<string> =>
  seedRun({ database }, graph(...args));
const getNodes = (runId: string): Promise<(typeof nodeExecutions.$inferSelect)[]> =>
  database.db
    .select()
    .from(nodeExecutions)
    .where(eq(nodeExecutions.runId, runId))
    .orderBy(nodeExecutions.nodeId, nodeExecutions.attempt);
const waitForStatus = async (runId: string, status: string): Promise<void> => {
  await vi.waitFor(
    async () => {
      const run = await database.db.query.runs.findFirst({ where: eq(runs.id, runId) });
      expect(run?.status).toBe(status);
    },
    { timeout: 20_000, interval: 100 },
  );
};
const waitForRunningNode = (runId: string): Promise<void> =>
  vi.waitFor(
    async () => {
      expect((await getNodes(runId)).map((row) => row.status)).toEqual(["running"]);
    },
    { timeout: 20_000, interval: 100 },
  );

describe("workers with real postgres and redis", () => {
  it("runs every node exactly once when many finish together", async () => {
    // Several workers race to complete the same joins.
    await start(3);
    const layer = (name: string): string[] =>
      Array.from({ length: 10 }, (_, i) => name + String(i));
    const edges = [
      ...layer("b").flatMap((b) => [`a>${b}`, `${b}>c`]),
      ...layer("d").flatMap((d) => [`c>${d}`, `${d}>e`]),
    ];
    const ids = await Promise.all(
      Array.from({ length: 6 }, () => seed(["a", ...layer("b"), "c", ...layer("d"), "e"], edges)),
    );
    await Promise.all(ids.map((id) => queue.startRun(id)));
    for (const id of ids) {
      await waitForStatus(id, "succeeded");
      const nodes = await getNodes(id);
      expect(nodes).toHaveLength(23);
      expect(nodes.every((row) => row.status === "succeeded" && row.attempt === 1)).toBe(true);
      expect(nodes.at(-1)?.output).toHaveLength(10);
    }
  });

  it("takes over from a worker process that was killed", async () => {
    // The run continues as a new attempt instead of hanging for ever.
    const id = await seed([{ id: "a", type: "slow", retry_attempts: 1 }, "b"], ["a>b"]);
    const script = fileURLToPath(new URL("hanging-worker.ts", import.meta.url));
    const child = spawn(process.execPath, ["--import", "tsx", script], {
      env: { ...process.env, DATABASE_URL: databaseUrl, REDIS_URL: redisUrl },
      stdio: "ignore",
    });
    try {
      await queue.startRun(id);
      await waitForRunningNode(id);
    } finally {
      child.kill("SIGKILL");
    }
    await start(1);
    await waitForStatus(id, "succeeded");
    expect((await getNodes(id)).map((row) => [row.nodeId, row.attempt, row.status])).toEqual([
      ["a", 1, "failed"],
      ["a", 2, "succeeded"],
      ["b", 1, "succeeded"],
    ]);
  });

  it("stops a running node when another process asks to cancel", async () => {
    // The API and the worker share nothing but Postgres and Redis.
    await start(2, true);
    const id = await seed([{ id: "a", type: "slow" }, "b"], ["a>b"]);
    await queue.startRun(id);
    await waitForRunningNode(id);
    await database.db.update(runs).set({ cancelRequestedAt: new Date() }).where(eq(runs.id, id));
    await bus.requestCancel(id);
    await waitForStatus(id, "cancelled");
    expect((await getNodes(id)).map((row) => row.status)).toEqual(["cancelled", "skipped"]);
  });

  it("finishes runs after redis has lost all jobs", async () => {
    // Everything needed to continue is in Postgres.
    const id = await seed(["a", "b"], ["a>b"]);
    await database.db
      .update(runs)
      .set({ status: "running", startedAt: new Date() })
      .where(eq(runs.id, id));
    await redis.exec(["redis-cli", "flushall"]);
    await start(1);
    await waitForStatus(id, "succeeded");
    expect((await getNodes(id)).map((row) => row.status)).toEqual(["succeeded", "succeeded"]);
  });
});

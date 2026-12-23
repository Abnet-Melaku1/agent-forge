import {
  createDatabase,
  type DatabaseClient,
  migrateDatabase,
  workflowVersions,
} from "@agentforge/db";
import {
  createRunEventBus,
  createRunQueue,
  RUN_QUEUE,
  type RunEventBusClient,
  type RunQueueClient,
} from "@agentforge/queue";
import type { RunEvent } from "@agentforge/schemas";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { Queue } from "bullmq";
import type { AddressInfo } from "node:net";
import { GenericContainer, type StartedTestContainer, Wait } from "testcontainers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

import { createApp } from "../src/app.ts";
import { validGraph } from "../tests/support.ts";

let containers: [StartedPostgreSqlContainer, StartedTestContainer];
let database: DatabaseClient;
let queue: RunQueueClient;
let bus: RunEventBusClient;
let app: NestExpressApplication;
let base: string;
let redis: { host: string; port: number };

const onError = (error: Error): void => {
  console.error(error);
};

beforeAll(async () => {
  containers = await Promise.all([
    new PostgreSqlContainer("postgres:16").start(),
    new GenericContainer("redis:7")
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage("Ready to accept connections"))
      .start(),
  ]);
  const [postgres, redisContainer] = containers;
  redis = { host: redisContainer.getHost(), port: redisContainer.getMappedPort(6379) };
  const redisUrl = `redis://${redis.host}:${String(redis.port)}`;
  await migrateDatabase(postgres.getConnectionUri());
  database = createDatabase(postgres.getConnectionUri());
  queue = createRunQueue(redisUrl, { onError });
  bus = createRunEventBus(redisUrl, { onError });
  app = await createApp({ db: database.db, queue, bus, corsOrigins: [] });
  await app.listen(0, "127.0.0.1");
  base = `127.0.0.1:${String((app.getHttpServer().address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await app.close();
  await Promise.all([queue.close(), bus.close(), database.close()]);
  await Promise.all(containers.map((container) => container.stop()));
});

async function post<T>(path: string, body: object = {}): Promise<T> {
  const response = await fetch(`http://${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(response.status).toBeLessThan(300);
  return (await response.json()) as T;
}
const createWorkflow = async (): Promise<string> =>
  (await post<{ id: string }>("/workflows", { name: "it", draft: validGraph })).id;

describe("api with real postgres and redis", () => {
  it("gives concurrent publishes consecutive versions", async () => {
    // Every publish succeeds, with no gaps and no duplicates.
    const id = await createWorkflow();
    await Promise.all(Array.from({ length: 8 }, () => post(`/workflows/${id}/versions`)));
    const rows = await database.db.select().from(workflowVersions);
    expect(rows.map((row) => row.version).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("puts a job on the queue and streams events published by another process", async () => {
    // Covers the path from the API through Redis to the browser.
    const id = await createWorkflow();
    const { version_id } = await post<{ version_id: string }>(`/workflows/${id}/versions`);
    const run = await post<{ id: string }>(`/versions/${version_id}/runs`);

    const inspector = new Queue(RUN_QUEUE, { connection: redis });
    const jobs = await inspector.getJobs(["waiting"]);
    await inspector.close();
    expect(jobs.map((job) => job.data as unknown)).toEqual([{ runId: run.id }]);

    const socket = new WebSocket(`ws://${base}/runs/${run.id}/events`);
    const kinds: string[] = [];
    socket.on("message", (data: Buffer) => {
      kinds.push((JSON.parse(data.toString()) as { kind: string }).kind);
    });
    const closed = new Promise((resolve) => socket.on("close", resolve));
    await vi.waitFor(() => {
      expect(kinds).toEqual(["run_snapshot"]);
    });

    const worker = createRunEventBus(`redis://${redis.host}:${String(redis.port)}`, { onError });
    const events: RunEvent[] = [
      { kind: "run_started" },
      { kind: "run_finished", status: "failed" },
    ];
    for (const event of events) await worker.publish(run.id, event);
    await closed;
    await worker.close();
    expect(kinds).toEqual(["run_snapshot", "run_started", "run_snapshot", "run_finished"]);
  });

  it("delivers cancel requests to every listener", async () => {
    // Any worker process may hold the run.
    const worker = createRunEventBus(`redis://${redis.host}:${String(redis.port)}`, { onError });
    const seen: string[] = [];
    await worker.onCancel((runId) => seen.push(runId));
    await bus.requestCancel("run-1");
    await vi.waitFor(() => {
      expect(seen).toEqual(["run-1"]);
    });
    await worker.close();
  });
});

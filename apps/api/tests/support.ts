import { nodeExecutions, runs } from "@agentforge/db";
import { createTestDatabase, type TestDatabase } from "@agentforge/db/testing";
import type { RunEventBus, RunQueue, Unsubscribe } from "@agentforge/queue";
import type { nodeSchema, RunEvent } from "@agentforge/schemas";
import { Logger } from "@nestjs/common";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import type { z } from "zod";

import { createApp } from "../src/app.ts";

export class FakeQueue implements RunQueue {
  readonly started: string[] = [];
  failWith: Error | undefined;

  startRun(runId: string): Promise<void> {
    if (this.failWith) return Promise.reject(this.failWith);
    this.started.push(runId);
    return Promise.resolve();
  }
}

/** Delivers events to subscribers in this process. */
export class FakeBus implements RunEventBus {
  readonly cancelled: string[] = [];
  readonly published: RunEvent[] = [];
  failWith: Error | undefined;
  /** Runs while a client is subscribing, to reproduce races. */
  onSubscribe: (() => Promise<void>) | undefined;
  readonly #listeners = new Map<string, Set<(event: RunEvent) => void>>();

  publish(runId: string, event: RunEvent): Promise<void> {
    if (this.failWith) return Promise.reject(this.failWith);
    this.published.push(event);
    for (const listener of this.#listeners.get(runId) ?? []) listener(event);
    return Promise.resolve();
  }

  async subscribe(runId: string, listener: (event: RunEvent) => void): Promise<Unsubscribe> {
    const listeners = this.#listeners.get(runId) ?? new Set();
    this.#listeners.set(runId, listeners.add(listener));
    await this.onSubscribe?.();
    return () => {
      listeners.delete(listener);
      return Promise.resolve();
    };
  }

  requestCancel(runId: string): Promise<void> {
    if (this.failWith) return Promise.reject(this.failWith);
    this.cancelled.push(runId);
    return Promise.resolve();
  }

  subscriberCount(runId: string): number {
    return this.#listeners.get(runId)?.size ?? 0;
  }
}

export interface Harness {
  database: TestDatabase;
  queue: FakeQueue;
  bus: FakeBus;
  url: string;
  request: (
    method: string,
    path: string,
    body?: unknown,
  ) => Promise<{ status: number; body: unknown }>;
  close: () => Promise<void>;
}

// Expected failures would otherwise fill the test output.
Logger.overrideLogger(false);

export const ORIGIN = "http://localhost:3000";

export async function startApi(): Promise<Harness> {
  const database = await createTestDatabase();
  const queue = new FakeQueue();
  const bus = new FakeBus();
  const app = await createApp({
    db: database.db,
    queue,
    bus,
    corsOrigins: [ORIGIN],
    streamCheckMs: 50,
  });
  await app.listen(0, "127.0.0.1");
  const { port } = app.getHttpServer().address() as AddressInfo;
  const url = `http://127.0.0.1:${String(port)}`;
  return {
    database,
    queue,
    bus,
    url,
    request: async (method, path, body) => {
      const response = await fetch(url + path, {
        method,
        ...(body !== undefined && {
          headers: { "content-type": "application/json" },
          body: typeof body === "string" ? body : JSON.stringify(body),
        }),
      });
      return { status: response.status, body: await response.json() };
    },
    close: async () => {
      await app.close();
      await database.close();
    },
  };
}

export const constant = (id: string): z.input<typeof nodeSchema> => ({
  id,
  type: "constant",
  role: "source",
  config: { value: 1 },
});
export const validGraph = {
  nodes: [constant("a"), { id: "b", type: "output", role: "output" }],
  edges: [{ source: "a", target: "b" }],
};

export async function createVersion(api: Harness): Promise<string> {
  const workflow = await api.request("POST", "/workflows", { name: "demo", draft: validGraph });
  const { id } = workflow.body as { id: string };
  const version = await api.request("POST", `/workflows/${id}/versions`);
  return (version.body as { version_id: string }).version_id;
}

export async function createRun(api: Harness): Promise<string> {
  const run = await api.request("POST", `/versions/${await createVersion(api)}/runs`);
  return (run.body as { id: string }).id;
}

/** Records a node execution the way the worker will. */
export async function recordNode(
  api: Harness,
  runId: string,
  values: Partial<typeof nodeExecutions.$inferInsert>,
): Promise<void> {
  await api.database.db
    .insert(nodeExecutions)
    .values({ runId, nodeId: "a", status: "succeeded", ...values });
}

export async function setRun(
  api: Harness,
  values: Partial<typeof runs.$inferInsert>,
): Promise<void> {
  await api.database.db.update(runs).set(values);
}

export interface Stream {
  socket: WebSocket;
  messages: Record<string, unknown>[];
  closed: Promise<number>;
}

/** Opens the event stream, collecting messages until it closes. */
export function openStream(api: Harness, runId: string, origin?: string): Stream {
  const socket = new WebSocket(`${api.url.replace("http", "ws")}/runs/${runId}/events`, { origin });
  const messages: Record<string, unknown>[] = [];
  socket.on("message", (data: Buffer) => {
    messages.push(JSON.parse(data.toString()) as Record<string, unknown>);
  });
  const closed = new Promise<number>((resolve, reject) => {
    socket.on("close", resolve);
    socket.on("error", reject);
  });
  return { socket, messages, closed };
}

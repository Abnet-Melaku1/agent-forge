import type { Database } from "@agentforge/db";
import type { NodeRegistry } from "@agentforge/engine";
import type { RunEventBus, RunQueue } from "@agentforge/queue";

/** Injection tokens. Everything is injected explicitly, so no type metadata is needed. */
export const DATABASE = Symbol("DATABASE");
export const RUN_QUEUE_CLIENT = Symbol("RUN_QUEUE_CLIENT");
export const EVENT_BUS = Symbol("EVENT_BUS");
export const REGISTRY = Symbol("REGISTRY");
export const STREAM_OPTIONS = Symbol("STREAM_OPTIONS");

export interface StreamOptions {
  allowedOrigins: ReadonlySet<string>;
  /** How often an open stream checks the database for a run that ended unnoticed. */
  checkMs: number;
}

export interface AppDependencies {
  db: Database;
  queue: RunQueue;
  bus: RunEventBus;
  registry: NodeRegistry;
  stream: StreamOptions;
}

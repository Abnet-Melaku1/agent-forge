import { type Graph, type JsonValue, type NodeStatus, type RunStatus } from "@agentforge/schemas";
import { sql } from "drizzle-orm";
import {
  index,
  integer,
  json,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

const primaryId = uuid("id")
  .primaryKey()
  .$defaultFn(() => crypto.randomUUID());
const createdAt = timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

const usage = {
  tokensIn: integer("tokens_in")
    .notNull()
    .$default(() => 0),
  tokensOut: integer("tokens_out")
    .notNull()
    .$default(() => 0),
  // Fractional, and exact when summed.
  costCents: numeric("cost_cents", { precision: 14, scale: 6, mode: "number" })
    .notNull()
    .$default(() => 0),
  latencyMs: integer("latency_ms")
    .notNull()
    .$default(() => 0),
};

export const workflows = pgTable("workflow", {
  id: primaryId,
  name: varchar("name", { length: 255 }).notNull(),
  draft: json("draft").$type<Graph>(),
  createdAt,
});

export const workflowVersions = pgTable(
  "workflow_version",
  {
    id: primaryId,
    workflowId: uuid("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    graph: json("graph").$type<Graph>().notNull(),
    createdAt,
  },
  // Concurrent publishes cannot both claim the same number.
  (table) => [unique("uq_workflow_version_number").on(table.workflowId, table.version)],
);

export const runs = pgTable(
  "run",
  {
    id: primaryId,
    workflowVersionId: uuid("workflow_version_id")
      .notNull()
      .references(() => workflowVersions.id, { onDelete: "cascade" }),
    status: varchar("status", { length: 32 }).$type<RunStatus>().notNull(),
    ...usage,
    createdAt,
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** Set when someone cancels a run that a worker has already picked up. */
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
  },
  // Workers regularly look for unfinished runs, which are few among many.
  (table) => [
    index("ix_run_version").on(table.workflowVersionId),
    index("ix_run_unfinished")
      .on(table.createdAt)
      .where(sql`${table.status} in ('queued', 'running')`),
  ],
);

export const nodeExecutions = pgTable(
  "node_execution",
  {
    id: primaryId,
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    nodeId: varchar("node_id", { length: 255 }).notNull(),
    status: varchar("status", { length: 32 }).$type<NodeStatus>().notNull(),
    input: json("input").$type<JsonValue>(),
    output: json("output").$type<JsonValue>(),
    ...usage,
    logs: json("logs").$type<JsonValue>(),
    error: text("error"),
    attempt: integer("attempt")
      .notNull()
      .$default(() => 1),
    /** Set on a failed attempt that will be followed by another, which is due at this time. */
    retryAt: timestamp("retry_at", { withTimezone: true }),
  },
  // Idempotency key: a retried job can never write the same attempt twice.
  (table) => [unique("uq_node_execution_attempt").on(table.runId, table.nodeId, table.attempt)],
);

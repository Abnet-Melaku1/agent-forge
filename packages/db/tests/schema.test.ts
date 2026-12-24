import { asc, eq, sum } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { nodeExecutions, runs, workflows, workflowVersions } from "../src/index.ts";
import { createTestDatabase, type TestDatabase } from "../src/testing.ts";

let test: TestDatabase;

beforeAll(async () => {
  test = await createTestDatabase();
});
afterAll(async () => {
  await test.close();
});
beforeEach(async () => {
  await test.reset();
});

const first = <T>([row]: T[]): T => {
  if (row === undefined) throw new Error("expected a row");
  return row;
};

const graph = { nodes: [], edges: [] };

async function seedVersion(): Promise<{ workflowId: string; versionId: string }> {
  const workflow = first(await test.db.insert(workflows).values({ name: "demo" }).returning());
  const version = first(
    await test.db
      .insert(workflowVersions)
      .values({ workflowId: workflow.id, version: 1, graph })
      .returning(),
  );
  return { workflowId: workflow.id, versionId: version.id };
}

async function seedRun(): Promise<string> {
  const { versionId } = await seedVersion();
  const run = await test.db
    .insert(runs)
    .values({ workflowVersionId: versionId, status: "queued" })
    .returning();
  return first(run).id;
}

/** Postgres error code of a rejected query. */
async function errorCode(query: PromiseLike<unknown>): Promise<unknown> {
  try {
    await query;
  } catch (error) {
    return (error as { cause?: { code?: unknown } }).cause?.code;
  }
  return "no error";
}

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

describe("runs", () => {
  it("starts with zero totals and no timestamps", async () => {
    // A queued run has used nothing and has neither started nor finished.
    const id = await seedRun();
    expect(first(await test.db.select().from(runs).where(eq(runs.id, id)))).toMatchObject({
      status: "queued",
      tokensIn: 0,
      tokensOut: 0,
      costCents: 0,
      latencyMs: 0,
      startedAt: null,
      finishedAt: null,
      createdAt: expect.any(Date) as Date,
    });
  });

  it("requires an existing workflow version", async () => {
    // Runs always execute a published version.
    const orphan = { workflowVersionId: crypto.randomUUID(), status: "queued" as const };
    expect(await errorCode(test.db.insert(runs).values(orphan))).toBe(FOREIGN_KEY_VIOLATION);
  });
});

describe("workflows", () => {
  it("take their versions, runs, and executions with them when deleted", async () => {
    // Nothing may be left behind that can no longer be reached.
    const runId = await seedRun();
    await test.db.insert(nodeExecutions).values({ runId, nodeId: "a", status: "succeeded" });
    await seedVersion();
    const [oldest] = await test.db.select().from(workflows).orderBy(asc(workflows.createdAt));
    await test.db.delete(workflows).where(eq(workflows.id, oldest?.id ?? ""));
    expect(await test.db.$count(workflows)).toBe(1);
    expect(await test.db.$count(workflowVersions)).toBe(1);
    expect(await test.db.$count(runs)).toBe(0);
    expect(await test.db.$count(nodeExecutions)).toBe(0);
  });
});

describe("workflow versions", () => {
  it("rejects a repeated version number within a workflow", async () => {
    // Two concurrent publishes cannot both become the same version.
    const { workflowId } = await seedVersion();
    const duplicate = test.db.insert(workflowVersions).values({ workflowId, version: 1, graph });
    expect(await errorCode(duplicate)).toBe(UNIQUE_VIOLATION);
  });

  it("allows the same version number in different workflows", async () => {
    // Version numbers count per workflow.
    await seedVersion();
    await seedVersion();
    expect(await test.db.$count(workflowVersions)).toBe(2);
  });

  it("returns the stored graph unchanged", async () => {
    // The frozen graph survives a round trip, including key order and nulls.
    const { workflowId } = await seedVersion();
    const stored = {
      nodes: [
        {
          id: "z",
          type: "constant",
          role: "source" as const,
          config: { value: { b: null, a: [1, "é"] } },
          timeout_seconds: null,
          retry_attempts: 0,
          retry_backoff_factor: 2,
        },
      ],
      edges: [],
    };
    await test.db.insert(workflowVersions).values({ workflowId, version: 2, graph: stored });
    const rows = await test.db
      .select()
      .from(workflowVersions)
      .orderBy(asc(workflowVersions.version));
    expect(JSON.stringify(rows[1]?.graph)).toBe(JSON.stringify(stored));
  });
});

describe("node executions", () => {
  it("allows one row per attempt", async () => {
    // Retries get their own row; writing the same attempt twice is refused.
    const runId = await seedRun();
    const execution = { runId, nodeId: "a", status: "failed" as const };
    await test.db.insert(nodeExecutions).values([
      { ...execution, attempt: 1 },
      { ...execution, attempt: 2 },
    ]);
    const repeat = test.db.insert(nodeExecutions).values({ ...execution, attempt: 2 });
    expect(await errorCode(repeat)).toBe(UNIQUE_VIOLATION);
  });

  it.each([[0], [false], ["text"], [[1, null]], [{ a: { b: 1 } }]])(
    "stores the output %j as is",
    async (output) => {
      // Any JSON value can be a node output, including falsy scalars.
      const runId = await seedRun();
      await test.db
        .insert(nodeExecutions)
        .values({ runId, nodeId: "a", status: "succeeded", output });
      expect(first(await test.db.select().from(nodeExecutions)).output).toEqual(output);
    },
  );

  it("adds up fractional costs exactly", async () => {
    // Costs are far below a cent, so neither rounding nor float drift is acceptable.
    const runId = await seedRun();
    const execution = { runId, nodeId: "a", status: "succeeded" as const };
    await test.db.insert(nodeExecutions).values([
      { ...execution, attempt: 1, costCents: 0.1 },
      { ...execution, attempt: 2, costCents: 0.2 },
      { ...execution, attempt: 3, costCents: 0.000015 },
    ]);
    const total = await test.db
      .select({ cost: sum(nodeExecutions.costCents) })
      .from(nodeExecutions);
    expect(total).toEqual([{ cost: "0.300015" }]);
    expect(first(await test.db.select().from(nodeExecutions)).costCents).toBe(0.1);
  });
});

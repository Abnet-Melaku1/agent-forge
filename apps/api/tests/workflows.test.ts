import { runs } from "@agentforge/db";
import { listWorkflowsResponseSchema, type RunStatus } from "@agentforge/schemas";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { constant, createVersion, type Harness, ORIGIN, startApi, validGraph } from "./support.ts";

let api: Harness;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api.close());
beforeEach(() => api.database.reset());

const cyclic = {
  nodes: [constant("a"), constant("b")],
  edges: [
    { source: "a", target: "b" },
    { source: "b", target: "a" },
  ],
};

describe("http basics", () => {
  it("reports health", async () => {
    // Load balancers poll this endpoint.
    expect(await api.request("GET", "/health")).toEqual({ status: 200, body: { status: "ok" } });
  });

  it("answers preflight requests from allowed origins only", async () => {
    // Regression: without CORS, the browser could not start a run.
    const preflight = async (origin: string) => {
      const response = await fetch(`${api.url}/workflows`, {
        method: "OPTIONS",
        headers: { origin, "access-control-request-method": "POST" },
      });
      return response.headers.get("access-control-allow-origin");
    };
    expect(await preflight(ORIGIN)).toBe(ORIGIN);
    expect(await preflight("http://evil.example")).toBeNull();
  });

  it.each([
    ["an unknown path", "GET", "/nope", undefined, 404],
    ["malformed json", "POST", "/workflows", "{", 400],
    ["a missing field", "POST", "/workflows", { name: "x" }, 422],
    ["a malformed id", "GET", "/runs/42", undefined, 422],
  ])("describes %s in `detail`", async (_label, method, path, body, status) => {
    // Clients can rely on one shape for every error.
    const response = await api.request(method, path, body);
    expect(response.status).toBe(status);
    expect(response.body).toEqual({ detail: expect.any(String) as string });
  });

  it("accepts a large graph", async () => {
    // Long prompts push graphs well past the framework's 100 kB default.
    const big = { ...constant("a"), config: { value: "x".repeat(500_000) } };
    const body = { name: "big", draft: { nodes: [big], edges: [] } };
    expect((await api.request("POST", "/workflows", body)).status).toBe(201);
  });
});

describe("POST /workflows/validate", () => {
  it("returns the execution order", async () => {
    // A valid graph yields its topological order.
    expect(await api.request("POST", "/workflows/validate", validGraph)).toEqual({
      status: 200,
      body: { order: ["a", "b"] },
    });
  });

  it("rejects a cycle", async () => {
    // Structural problems are the client's to fix.
    const response = await api.request("POST", "/workflows/validate", cyclic);
    expect(response).toEqual({
      status: 422,
      body: { detail: "graph contains a cycle; expected a DAG" },
    });
  });

  it("lists every invalid node", async () => {
    // The canvas can mark each broken node.
    const broken = {
      nodes: [
        { ...constant("a"), config: {} },
        { ...constant("b"), type: "x" },
      ],
      edges: [],
    };
    const { status, body } = await api.request("POST", "/workflows/validate", broken);
    expect(status).toBe(422);
    expect(body).toMatchObject({ issues: [{ node_id: "a" }, { node_id: "b" }] });
  });
});

describe("saving", () => {
  const draft = {
    nodes: [{ ...constant("a"), position: { x: 12.5, y: -40 } }],
    edges: [],
  };

  it("returns what was saved", async () => {
    // The editor restores the canvas, including where nodes were placed.
    const { body } = await api.request("POST", "/workflows", { name: "demo", draft });
    const { id } = body as { id: string };
    const loaded = await api.request("GET", `/workflows/${id}`);
    expect(loaded.status).toBe(200);
    expect(loaded.body).toMatchObject({ id, name: "demo", draft });
  });

  it("replaces the draft but not published versions", async () => {
    // Editing must never change what an earlier run executed.
    const { body } = await api.request("POST", "/workflows", { name: "demo", draft: validGraph });
    const { id } = body as { id: string };
    await api.request("POST", `/workflows/${id}/versions`);
    const updated = await api.request("PUT", `/workflows/${id}`, { name: "renamed", draft });
    expect(updated).toEqual({ status: 200, body: { id } });
    expect((await api.request("GET", `/workflows/${id}`)).body).toMatchObject({
      name: "renamed",
      draft,
    });
    const [version] = await api.database.db.query.workflowVersions.findMany();
    expect(version?.graph.nodes.map((node) => node.id)).toEqual(["a", "b"]);
  });

  it.each(["GET", "PUT"])("answers 404 to %s for an unknown workflow", async (method) => {
    // The editor then starts a new workflow.
    const body = method === "PUT" ? { name: "demo", draft } : undefined;
    const response = await api.request(method, `/workflows/${crypto.randomUUID()}`, body);
    expect(response).toEqual({ status: 404, body: { detail: "workflow not found" } });
  });
});

describe("GET /workflows", () => {
  const list = async () => {
    const { status, body } = await api.request("GET", "/workflows");
    expect(status).toBe(200);
    return listWorkflowsResponseSchema.parse(body).workflows;
  };

  it("lists nothing at first", async () => {
    // A new installation has no workflows.
    expect(await list()).toEqual([]);
  });

  it("sums up the nodes and runs of each workflow, newest first", async () => {
    // Runs belong to versions, but the library shows them per workflow.
    const versionId = await createVersion(api);
    const { db } = api.database;
    await db.insert(runs).values([
      {
        workflowVersionId: versionId,
        status: "failed",
        costCents: 0.25,
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
      {
        workflowVersionId: versionId,
        status: "succeeded",
        costCents: 0.5,
        createdAt: new Date("2026-01-02T00:00:00Z"),
      },
    ]);
    await api.request("POST", "/workflows", { name: "empty", draft: { nodes: [], edges: [] } });

    expect(await list()).toMatchObject([
      { name: "empty", node_counts: {}, run_count: 0, cost_cents: 0, last_run: null },
      {
        name: "demo",
        node_counts: { source: 1, output: 1 },
        run_count: 2,
        cost_cents: 0.75,
        last_run: { status: "succeeded", created_at: "2026-01-02T00:00:00.000Z" },
      },
    ]);
  });
});

describe("DELETE /workflows/:id", () => {
  const setup = async (status: RunStatus): Promise<string> => {
    const workflowVersionId = await createVersion(api);
    await api.database.db.insert(runs).values({ workflowVersionId, status });
    const workflow = await api.database.db.query.workflows.findFirst();
    return `/workflows/${workflow?.id ?? ""}`;
  };

  it("deletes a workflow and its history", async () => {
    // The library must not list it again.
    const path = await setup("succeeded");
    expect((await api.request("DELETE", path)).status).toBe(200);
    expect((await api.request("GET", path)).status).toBe(404);
    expect(await api.database.db.$count(runs)).toBe(0);
    expect((await api.request("DELETE", path)).status).toBe(404);
  });

  it.each(["queued", "running"] as const)("refuses while a run is %s", async (status) => {
    // A worker is, or soon will be, spending money on it and has to be able to record that.
    const path = await setup(status);
    const response = await api.request("DELETE", path);
    expect(response).toEqual({
      status: 409,
      body: { detail: "a run of this workflow is still in progress" },
    });
    expect((await api.request("GET", path)).status).toBe(200);
  });
});

describe("publishing", () => {
  const create = async (draft: unknown): Promise<string> => {
    const { status, body } = await api.request("POST", "/workflows", { name: "demo", draft });
    expect(status).toBe(201);
    return (body as { id: string }).id;
  };

  it("freezes the draft into numbered versions", async () => {
    // Each publish adds the next version.
    const id = await create(validGraph);
    for (const version of [1, 2]) {
      const { status, body } = await api.request("POST", `/workflows/${id}/versions`);
      expect(status).toBe(201);
      expect(body).toMatchObject({ order: ["a", "b"] });
      const { version_id } = body as { version_id: string };
      const row = await api.database.db.query.workflowVersions.findFirst({
        where: (table, { eq }) => eq(table.id, version_id),
      });
      expect(row?.version).toBe(version);
    }
  });

  it("saves an invalid draft but refuses to publish it", async () => {
    // Work in progress may be broken; published versions may not.
    const id = await create(cyclic);
    expect((await api.request("POST", `/workflows/${id}/versions`)).status).toBe(422);
  });

  it("returns 404 for an unknown workflow", async () => {
    // Nothing to publish.
    const path = `/workflows/${crypto.randomUUID()}/versions`;
    expect(await api.request("POST", path)).toEqual({
      status: 404,
      body: { detail: "workflow or draft not found" },
    });
  });
});

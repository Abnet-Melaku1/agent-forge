import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createRun, createVersion, type Harness, recordNode, setRun, startApi } from "./support.ts";

let api: Harness;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api.close());
beforeEach(async () => {
  await api.database.reset();
  api.queue.started.length = 0;
  api.queue.failWith = undefined;
  api.bus.cancelled.length = 0;
  api.bus.published.length = 0;
  api.bus.failWith = undefined;
});

describe("creating a run", () => {
  it("queues it without executing anything", async () => {
    // The API only records and enqueues; workers do the work.
    const { status, body } = await api.request(
      "POST",
      `/versions/${await createVersion(api)}/runs`,
    );
    expect(status).toBe(201);
    expect(body).toEqual({ id: expect.any(String) as string, status: "queued" });
    expect(api.queue.started).toEqual([(body as { id: string }).id]);
  });

  it("returns 404 for an unknown version", async () => {
    // Runs need a published version.
    const { status } = await api.request("POST", `/versions/${crypto.randomUUID()}/runs`);
    expect(status).toBe(404);
  });

  it("fails the run when the queue is unavailable", async () => {
    // Otherwise it would stay queued forever with no job behind it.
    api.queue.failWith = new Error("redis is down");
    const { status, body } = await api.request(
      "POST",
      `/versions/${await createVersion(api)}/runs`,
    );
    expect(status).toBe(503);
    expect(JSON.stringify(body)).not.toContain("redis is down");
    expect((await api.database.db.query.runs.findFirst())?.status).toBe("failed");
  });
});

describe("reading a run", () => {
  it("shows the latest attempt per node and totals over all attempts", async () => {
    // Retried nodes appear once, but every attempt was paid for.
    const id = await createRun(api);
    const spent = { tokensIn: 10, tokensOut: 1, costCents: 0.1 };
    await recordNode(api, id, { ...spent, attempt: 1, status: "failed", error: "x" });
    await recordNode(api, id, { ...spent, attempt: 2, output: "ok", costCents: 0.2 });
    await recordNode(api, id, { nodeId: "b", status: "running" });
    const { status, body } = await api.request("GET", `/runs/${id}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      id,
      status: "queued",
      tokens_in: 20,
      tokens_out: 2,
      cost_cents: 0.3,
      nodes: [
        { node_id: "a", status: "succeeded", output: "ok", error: null, attempt: 2 },
        { node_id: "b", status: "running", output: null, error: null, attempt: 1 },
      ],
    });
  });

  it("returns 404 for an unknown run", async () => {
    // Unknown ids are not empty runs.
    expect(await api.request("GET", `/runs/${crypto.randomUUID()}`)).toEqual({
      status: 404,
      body: { detail: "run not found" },
    });
  });
});

describe("cancelling a run", () => {
  it("finishes a queued run at once", async () => {
    // No worker has it yet, so nobody else would report the end.
    const id = await createRun(api);
    expect(await api.request("POST", `/runs/${id}/cancel`)).toEqual({
      status: 202,
      body: { id, status: "cancelled" },
    });
    expect(api.bus.published).toEqual([{ kind: "run_finished", status: "cancelled" }]);
    expect((await api.database.db.query.runs.findFirst())?.finishedAt).toBeInstanceOf(Date);
  });

  it("asks the worker to stop a running run", async () => {
    // The request is stored too, so it survives a missed message.
    const id = await createRun(api);
    await setRun(api, { status: "running" });
    expect((await api.request("POST", `/runs/${id}/cancel`)).body).toEqual({
      id,
      status: "running",
    });
    expect(api.bus.cancelled).toEqual([id]);
    expect((await api.database.db.query.runs.findFirst())?.cancelRequestedAt).toBeInstanceOf(Date);
  });

  it.each(["queued", "running"] as const)(
    "succeeds for a %s run even when live events are down",
    async (status) => {
      // The stored state is what counts; clients and workers also check the database.
      const id = await createRun(api);
      await setRun(api, { status });
      api.bus.failWith = new Error("redis is down");
      expect((await api.request("POST", `/runs/${id}/cancel`)).status).toBe(202);
    },
  );

  it("leaves a finished run alone", async () => {
    // Cancelling too late is harmless.
    const id = await createRun(api);
    await setRun(api, { status: "succeeded" });
    const { status, body } = await api.request("POST", `/runs/${id}/cancel`);
    expect([status, body]).toEqual([202, { id, status: "succeeded" }]);
    expect([api.bus.cancelled, api.bus.published]).toEqual([[], []]);
  });

  it("returns 404 for an unknown run", async () => {
    // There is nothing to cancel.
    expect((await api.request("POST", `/runs/${crypto.randomUUID()}/cancel`)).status).toBe(404);
  });
});

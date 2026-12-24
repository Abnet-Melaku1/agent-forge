import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useLibraryStore } from "@/stores/library-store";

const summary = {
  id: "0b0f8e5e-6d53-4c7e-9a43-6f1c3a1f0001",
  name: "demo",
  created_at: "2026-01-01T00:00:00.000Z",
  node_counts: { agent: 1 },
  run_count: 0,
  cost_cents: 0,
  last_run: null,
};
const state = () => useLibraryStore.getState();
let answer: (init: RequestInit) => Promise<Response>;

beforeEach(() => {
  useLibraryStore.setState({ workflows: null, error: null });
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => answer(init));
});
afterEach(() => vi.unstubAllGlobals());

describe("library store", () => {
  it("keeps showing workflows while the backend is away", async () => {
    // The page refreshes by itself, and one failure must not empty it.
    answer = () => Promise.resolve(Response.json({ workflows: [summary] }));
    await state().load();
    answer = () => Promise.reject(new TypeError("offline"));
    await state().load();
    expect(state().workflows).toEqual([summary]);
    expect(state().error).toContain("cannot be reached");
  });

  it("creates an empty workflow", async () => {
    // The canvas is where it gets its nodes.
    let body: unknown;
    answer = (init) => {
      body = JSON.parse(init.body as string);
      return Promise.resolve(Response.json({ id: summary.id }));
    };
    expect(await state().create()).toBe(summary.id);
    expect(body).toEqual({ name: "WORKFLOW_1", draft: { nodes: [], edges: [] } });
  });

  it("removes a deleted workflow from the list", async () => {
    // Without waiting for the next refresh.
    vi.stubGlobal("localStorage", { getItem: () => null });
    useLibraryStore.setState({ workflows: [summary] });
    answer = () => Promise.resolve(Response.json({ id: summary.id }));
    await state().remove(summary.id);
    expect(state()).toMatchObject({ workflows: [], error: null });
  });

  it("keeps a workflow that could not be deleted", async () => {
    // For example because it is running.
    useLibraryStore.setState({ workflows: [summary] });
    answer = () => Promise.resolve(Response.json({ detail: "in progress" }, { status: 409 }));
    await state().remove(summary.id);
    expect(state()).toMatchObject({ workflows: [summary], error: "in progress" });
  });

  it("reports why a workflow could not be created", async () => {
    // There is nothing to open then.
    answer = () => Promise.reject(new TypeError("offline"));
    expect(await state().create()).toBeNull();
    expect(state().error).toContain("cannot be reached");
  });
});

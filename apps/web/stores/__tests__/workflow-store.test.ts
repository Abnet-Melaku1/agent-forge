import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sampleGraph, toGraph } from "@/lib/workflow";
import { useCanvasStore } from "@/stores/canvas-store";
import { AUTOSAVE_MS, useWorkflowStore } from "@/stores/workflow-store";

const ID = "0b0f8e5e-6d53-4c7e-9a43-6f1c3a1f0001";
const OTHER = "0b0f8e5e-6d53-4c7e-9a43-6f1c3a1f0002";
const canvas = () => useCanvasStore.getState();
const workflow = () => useWorkflowStore.getState();
const move = (x: number): void => canvas().moveNode("USER_QUERY", { x, y: 0 });

interface Request {
  method: string;
  path: string;
  body?: { name: string; draft: { nodes: { position?: { x: number } }[] } };
}
const requests: Request[] = [];
const sent = (): string[] => requests.map(({ method, path }) => `${method} ${path}`);
let answer: (request: Request) => Response | Promise<Response>;
let stored: Map<string, string>;

beforeEach(() => {
  vi.useFakeTimers();
  requests.length = 0;
  answer = () => Response.json({ id: ID });
  stored = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const request = {
      method: init.method ?? "GET",
      path: new URL(url).pathname,
      body: init.body ? (JSON.parse(init.body as string) as Request["body"]) : undefined,
    };
    requests.push(request);
    return answer(request);
  });
  workflow().reset();
});
afterEach(() => {
  workflow().reset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("workflow store", () => {
  it("starts with the sample and saves nothing until it is edited", async () => {
    // Opening the editor must not fill the database with copies of the sample.
    await workflow().load();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 2);
    expect(workflow().status).toBe("ready");
    expect(canvas().nodes).toEqual(sampleGraph.nodes);
    expect(requests).toEqual([]);
  });

  it("saves edits once they pause, creating the workflow only once", async () => {
    // Dragging a node changes it many times per second.
    await workflow().load();
    move(1);
    move(2);
    expect(workflow().saveState).toBe("unsaved");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(sent()).toEqual(["POST /workflows"]);
    expect(requests[0]?.body?.draft.nodes[0]?.position?.x).toBe(2);
    expect(workflow().saveState).toBe("saved");

    move(3);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(sent()).toEqual(["POST /workflows", `PUT /workflows/${ID}`]);
  });

  it("does not save a mere selection", async () => {
    // Looking at a node changes nothing.
    await workflow().load();
    canvas().select("CRITIC_LM");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(requests).toEqual([]);
  });

  it("restores the workflow after a reload", async () => {
    // Regression: edits were lost on reload.
    await workflow().load();
    canvas().removeNode("CRITIC_LM");
    await workflow().save();
    const draft = requests[0]?.body?.draft;
    const edited = canvas().nodes;

    workflow().reset();
    requests.length = 0;
    answer = () => Response.json({ id: ID, name: "demo", draft });
    await workflow().load();
    expect(sent()).toEqual([`GET /workflows/${ID}`]);
    expect(canvas().nodes).toEqual(edited);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(requests).toHaveLength(1);
  });

  it("restores a node that is not finished yet", async () => {
    // Someone may close the editor before filling in every field.
    stored.set("agentforge.workflow", ID);
    const node = {
      id: "HTTP_1",
      type: "tool",
      role: "tool",
      position: { x: 0, y: 0 },
      config: {
        tool_type: "http",
        http_url: "",
        http_method: "GET",
        http_headers: {},
        http_body_template: null,
      },
    };
    answer = () => Response.json({ id: ID, name: "demo", draft: { nodes: [node], edges: [] } });
    await workflow().load();
    expect(workflow().status).toBe("ready");
    expect(canvas().nodes).toMatchObject([node]);
  });

  it("does not replace a workflow it cannot load", async () => {
    // Showing the sample instead would save it over the user's work.
    stored.set("agentforge.workflow", ID);
    answer = () => Promise.reject(new TypeError("offline"));
    await workflow().load();
    expect(workflow()).toMatchObject({
      status: "failed",
      error: expect.stringContaining("cannot be reached") as string,
    });

    answer = () => Response.json({ id: ID, name: "demo", draft: { nodes: [], edges: [] } });
    await workflow().load();
    expect(workflow()).toMatchObject({ status: "ready", error: null });
    expect(canvas().nodes).toEqual([]);
  });

  it("starts over when the workflow no longer exists", async () => {
    // For example after the development database was reset.
    stored.set("agentforge.workflow", ID);
    answer = ({ method }) =>
      method === "POST"
        ? Response.json({ id: ID })
        : Response.json({ detail: "workflow not found" }, { status: 404 });
    await workflow().load();
    expect(canvas().nodes).toEqual(sampleGraph.nodes);
    await workflow().save();
    move(5);
    await workflow().save();
    expect(sent()).toEqual([
      `GET /workflows/${ID}`,
      "POST /workflows",
      `PUT /workflows/${ID}`,
      "POST /workflows",
    ]);
  });

  it("keeps edits that could not be saved, and saves them later", async () => {
    // A failed save must be visible and must not lose anything.
    await workflow().load();
    answer = () => Promise.reject(new TypeError("offline"));
    move(7);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(workflow().saveState).toBe("failed");
    expect(workflow().error).toContain("cannot be reached");

    answer = () => Response.json({ id: ID });
    await expect(workflow().save()).resolves.toBe(ID);
    expect(requests.at(-1)?.body?.draft.nodes[0]?.position?.x).toBe(7);
    expect(workflow()).toMatchObject({ saveState: "saved", error: null });
  });

  it("saves edits made while an earlier save is under way", async () => {
    // The run that asked for the save must get the latest graph, in order.
    await workflow().load();
    let release = (): void => undefined;
    answer = () =>
      new Promise((resolve) => {
        release = () => resolve(Response.json({ id: ID }));
      });
    move(1);
    const first = workflow().save();
    move(2);
    const second = workflow().save();
    const third = workflow().save();
    expect(requests).toHaveLength(1);
    answer = () => Response.json({ id: ID });
    release();
    expect(await Promise.all([first, second, third])).toEqual([ID, ID, ID]);
    expect(sent()).toEqual(["POST /workflows", `PUT /workflows/${ID}`]);
    expect(requests[1]?.body?.draft.nodes[0]?.position?.x).toBe(2);
    expect(workflow().saveState).toBe("saved");
  });

  it("opens the workflow it is asked for", async () => {
    // Links from the library lead to a particular workflow, whatever was edited last.
    stored.set("agentforge.workflow", ID);
    answer = () => Response.json({ id: OTHER, name: "other", draft: { nodes: [], edges: [] } });
    await workflow().load(OTHER);
    expect(sent()).toEqual([`GET /workflows/${OTHER}`]);
    expect(workflow()).toMatchObject({ id: OTHER, name: "other", status: "ready" });
    expect(stored.get("agentforge.workflow")).toBe(OTHER);
    // Coming back without a link keeps what is open.
    await workflow().load();
    expect(requests).toHaveLength(1);
  });

  it("saves pending edits before opening another workflow", async () => {
    // They would be lost with the canvas that holds them.
    await workflow().load();
    move(9);
    answer = ({ method }) =>
      method === "GET"
        ? Response.json({ id: OTHER, name: "other", draft: { nodes: [], edges: [] } })
        : Response.json({ id: ID });
    await workflow().load(OTHER);
    expect(sent()).toEqual(["POST /workflows", `GET /workflows/${OTHER}`]);
    expect(requests[0]?.body?.draft.nodes[0]?.position?.x).toBe(9);
  });

  it("keeps the canvas when pending edits cannot be saved", async () => {
    // The user can go back to the workflow and still has everything.
    await workflow().load();
    await workflow().save();
    move(9);
    answer = () => Promise.reject(new TypeError("offline"));
    await workflow().load(OTHER);
    expect(workflow().status).toBe("failed");
    await workflow().load(ID);
    expect(workflow()).toMatchObject({ status: "ready", id: ID });
    expect(canvas().nodes[0]?.position.x).toBe(9);
  });

  it("does not show the sample for a link that leads nowhere", async () => {
    // Someone following a dead link has to know that it is dead.
    answer = () => Response.json({ detail: "workflow not found" }, { status: 404 });
    await workflow().load(OTHER);
    expect(workflow()).toMatchObject({ status: "failed", error: "workflow not found" });
  });

  it("shows the workflow asked for last, however slow the first one is", async () => {
    // Answers can arrive in any order.
    let release = (): void => undefined;
    const reply = (id: string): Response =>
      Response.json({ id, name: id, draft: { nodes: [], edges: [] } });
    answer = ({ path }) =>
      path.endsWith(ID)
        ? new Promise((resolve) => {
            release = () => resolve(reply(ID));
          })
        : reply(OTHER);
    const slow = workflow().load(ID);
    await workflow().load(OTHER);
    release();
    await slow;
    expect(workflow()).toMatchObject({ id: OTHER, name: OTHER, status: "ready" });
  });

  it("saves a new name", async () => {
    // Several workflows can only be told apart by their names.
    await workflow().load();
    workflow().rename("  My flow ");
    expect(workflow()).toMatchObject({ name: "My flow", saveState: "unsaved" });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(requests.map(({ body }) => body?.name)).toEqual(["My flow"]);
    expect(workflow().saveState).toBe("saved");
  });

  it("keeps the old name when the new one is blank", async () => {
    // The backend refuses workflows without a name.
    await workflow().load();
    const { name } = workflow();
    workflow().rename("   ");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(workflow().name).toBe(name);
    expect(requests).toEqual([]);
  });

  it("forgets a deleted workflow", async () => {
    // Otherwise the next edit would bring it back under a new id.
    await workflow().load();
    move(1);
    await workflow().save();
    move(2);
    await workflow().close(ID);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(sent()).toEqual(["POST /workflows"]);
    await workflow().load();
    expect(workflow()).toMatchObject({ id: null, status: "ready" });
    expect(canvas().nodes).toEqual(sampleGraph.nodes);
  });

  it("keeps the open workflow when another one is deleted", async () => {
    // Deleting happens on another page, where the open one is not visible.
    await workflow().load();
    await workflow().save();
    await workflow().close(OTHER);
    expect(workflow().id).toBe(ID);
    expect(stored.get("agentforge.workflow")).toBe(ID);
  });

  it("sends exactly what is on the canvas", async () => {
    // What is saved is what runs.
    await workflow().load();
    move(4);
    await workflow().save();
    expect(requests[0]?.body?.draft).toEqual(toGraph(canvas()));
  });
});

describe("undo and saving", () => {
  const settle = () => vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
  const lastX = (): number | undefined => requests.at(-1)?.body?.draft.nodes[0]?.position?.x;

  it("stores nothing when everything is undone", async () => {
    // The untouched sample is not stored, so there is nothing to save or warn about.
    await workflow().load();
    move(1);
    canvas().undo();
    expect(workflow().saveState).toBeNull();
    await settle();
    expect(requests).toEqual([]);
  });

  it("is saved again as soon as the stored graph is back", async () => {
    // Otherwise it would say "Saving..." and warn on leaving, for ever.
    await workflow().load();
    move(1);
    await settle();
    canvas().removeNode("CRITIC_LM");
    canvas().undo();
    expect(workflow().saveState).toBe("saved");
    await settle();
    expect(requests).toHaveLength(1);
  });

  it("saves an undo made while the undone change is being saved", async () => {
    // The backend would keep the undone change.
    await workflow().load();
    move(1);
    await settle();
    let release = (): void => undefined;
    answer = () =>
      new Promise((resolve) => {
        release = () => resolve(Response.json({ id: ID }));
      });
    await vi.advanceTimersByTimeAsync(1000);
    move(2);
    await settle();
    expect(lastX()).toBe(2);
    canvas().undo();
    expect(workflow().saveState).not.toBe("saved");
    answer = () => Response.json({ id: ID });
    release();
    await settle();
    expect(lastX()).toBe(1);
    expect(workflow().saveState).toBe("saved");
  });

  it("saves an undo after a save that failed", async () => {
    // The failed request may have been stored without its answer arriving.
    await workflow().load();
    move(1);
    await settle();
    await vi.advanceTimersByTimeAsync(1000);
    answer = () => Promise.reject(new TypeError("offline"));
    move(2);
    await settle();
    expect(workflow().saveState).toBe("failed");
    answer = () => Response.json({ id: ID });
    canvas().undo();
    await settle();
    expect(lastX()).toBe(1);
    expect(workflow().saveState).toBe("saved");
  });

  it("settles when a new name is changed back", async () => {
    // Regression: it kept saying "Saving...".
    await workflow().load();
    await workflow().save();
    const { name } = workflow();
    workflow().rename("OTHER");
    workflow().rename(name);
    await settle();
    expect(workflow().saveState).toBe("saved");
  });
});

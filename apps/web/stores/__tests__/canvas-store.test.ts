import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type CanvasNode, createNode, NODE_KINDS, sampleGraph } from "@/lib/workflow";
import { MERGE_MS, UNDO_LIMIT, useCanvasStore } from "@/stores/canvas-store";

const state = () => useCanvasStore.getState();
const ids = (): string[] => state().nodes.map((node) => node.id);
const find = (id: string): CanvasNode | undefined => state().nodes.find((node) => node.id === id);
const kind = (label: string) => {
  const found = NODE_KINDS.find((entry) => entry.label === label);
  if (!found) throw new Error(`no node kind ${label}`);
  return found;
};

beforeEach(() => {
  vi.useFakeTimers();
  state().load(sampleGraph);
});
afterEach(() => vi.useRealTimers());

describe("canvas store", () => {
  it("adds nodes with free ids and selects them", () => {
    // Ids name nodes in runs and templates, so they must be unique.
    state().addNode(kind("Agent"), { x: 0, y: 0 });
    state().addNode(kind("Agent"), { x: 0, y: 0 });
    expect(ids().slice(-2)).toEqual(["AGENT_1", "AGENT_2"]);
    expect(state().selectedNodeId).toBe("AGENT_2");
    // A node dropped on another one would hide it.
    expect(find("AGENT_2")?.position).not.toEqual(find("AGENT_1")?.position);
  });

  it("removes a node together with its connections", () => {
    // The backend refuses edges that lead nowhere.
    state().select("SEARCH_API");
    state().removeNode("SEARCH_API");
    expect(ids()).not.toContain("SEARCH_API");
    expect(state().edges).toEqual([{ source: "USER_QUERY", target: "PLANNER_LM" }]);
    expect(state().selectedNodeId).toBeNull();
  });

  it("connects and disconnects nodes", () => {
    // Edges decide the order of execution and which outputs a node receives.
    const edge = { source: "USER_QUERY", target: "CRITIC_LM" };
    state().connect(edge);
    expect(state().edges).toContainEqual(edge);
    state().disconnect(edge);
    expect(state().edges).not.toContainEqual(edge);
  });

  it.each([
    ["a node to itself", "PLANNER_LM", "PLANNER_LM"],
    ["the same nodes twice", "USER_QUERY", "PLANNER_LM"],
    ["a cycle", "CRITIC_LM", "PLANNER_LM"],
    ["anything into a source", "CRITIC_LM", "USER_QUERY"],
  ])("refuses to connect %s", (_label, source, target) => {
    // Such a graph could not be published.
    const before = state().edges;
    state().connect({ source, target });
    expect(state().edges).toBe(before);
  });

  it("renames a node everywhere it is mentioned", () => {
    // Otherwise templates and routers would silently lose their input.
    const router = createNode(kind("Router"), "ROUTER_1", { x: 0, y: 0 });
    if (router.type !== "router") throw new Error("expected a router");
    router.config = {
      rules: [
        { input: "PLANNER_LM", path: [], operator: "exists", target: "SEARCH_API" },
        { input: "SEARCH_API", path: [], operator: "exists", target: "PLANNER_LM" },
      ],
      default_target: "PLANNER_LM",
    };
    state().load({ nodes: [...sampleGraph.nodes, router], edges: sampleGraph.edges });
    state().select("PLANNER_LM");

    expect(state().renameNode("PLANNER_LM", "PLAN")).toBeNull();
    expect(ids()).toContain("PLAN");
    expect(state().selectedNodeId).toBe("PLAN");
    expect(state().edges.slice(0, 2)).toEqual([
      { source: "USER_QUERY", target: "PLAN" },
      { source: "PLAN", target: "SEARCH_API" },
    ]);
    expect(find("SEARCH_API")?.config).toMatchObject({ search_query_template: "{PLAN}" });
    expect(find("ROUTER_1")?.config).toMatchObject({
      rules: [
        { input: "PLAN", target: "SEARCH_API" },
        { input: "SEARCH_API", target: "PLAN" },
      ],
      default_target: "PLAN",
    });
  });

  it.each(["", "SEARCH_API", "a b", "{X}", "9LIVES"])("refuses the id %j", (id) => {
    // Ids must be unique and usable as a {PLACEHOLDER}.
    const before = state().nodes;
    expect(state().renameNode("PLANNER_LM", id)).toEqual(expect.any(String));
    expect(state().nodes).toBe(before);
  });
});

describe("undo", () => {
  const move = (id: string, x: number): void => state().moveNode(id, { x, y: 0 });
  const xOf = (id: string): number | undefined => find(id)?.position.x;

  it("brings back a removed node with its connections and settings", () => {
    // Regression: an accidental Delete lost a prompt for good.
    state().removeNode("PLANNER_LM");
    state().undo();
    expect(state().nodes).toBe(sampleGraph.nodes);
    expect(state().edges).toBe(sampleGraph.edges);
    state().redo();
    expect(ids()).not.toContain("PLANNER_LM");
  });

  it("covers every kind of change", () => {
    // Users expect one shortcut to work for all of them.
    const planner = find("PLANNER_LM");
    if (planner?.type !== "agent") throw new Error("the sample changed");
    const changes = [
      () => state().addNode(kind("Output"), { x: 0, y: 0 }),
      () => state().connect({ source: "CRITIC_LM", target: "OUTPUT_1" }),
      () => state().disconnect({ source: "CRITIC_LM", target: "OUTPUT_1" }),
      () => state().updateNode({ ...planner, config: { ...planner.config, max_tokens: 5 } }),
      () => state().renameNode("PLANNER_LM", "PLAN"),
      () => move("USER_QUERY", 7),
    ];
    const seen = changes.map((change) => {
      const { nodes, edges } = state();
      change();
      return { nodes, edges };
    });
    for (const before of seen.reverse()) {
      state().undo();
      expect(state()).toMatchObject(before);
    }
    expect(state().past).toEqual([]);
  });

  it("takes back a whole drag at once", () => {
    // A drag reports every pixel.
    const before = xOf("USER_QUERY");
    for (let x = 0; x < 50; x += 1) {
      move("USER_QUERY", x);
      vi.advanceTimersByTime(MERGE_MS / 10);
    }
    state().undo();
    expect(xOf("USER_QUERY")).toBe(before);
    state().redo();
    expect(xOf("USER_QUERY")).toBe(49);
  });

  it("separates changes to different nodes, and changes after a pause", () => {
    // Each of them is one step to the user.
    move("USER_QUERY", 1);
    move("CRITIC_LM", 1);
    vi.advanceTimersByTime(MERGE_MS + 1);
    move("CRITIC_LM", 2);
    state().undo();
    expect(xOf("CRITIC_LM")).toBe(1);
    state().undo();
    expect(xOf("CRITIC_LM")).toBe(910);
    expect(xOf("USER_QUERY")).toBe(1);
  });

  it("does not merge a change into the one before an undo", () => {
    // The step that was just undone must not come back with it.
    move("USER_QUERY", 1);
    state().undo();
    move("USER_QUERY", 2);
    expect(state().future).toEqual([]);
    state().undo();
    expect(state().nodes).toBe(sampleGraph.nodes);
  });

  it("deselects a node that no longer exists", () => {
    // The inspector would keep a node that is gone.
    state().addNode(kind("Agent"), { x: 0, y: 0 });
    state().undo();
    expect(state().selectedNodeId).toBeNull();
  });

  it("does nothing without anything to undo or redo", () => {
    // The shortcuts can be pressed at any time.
    state().undo();
    state().redo();
    expect(state().nodes).toBe(sampleGraph.nodes);
  });

  it("does not count what changes nothing as a step", () => {
    // Undo would seem broken: releasing a dragged node reports its position again.
    const position = find("USER_QUERY")?.position;
    if (!position) throw new Error("the sample changed");
    state().moveNode("USER_QUERY", { ...position });
    state().disconnect({ source: "CRITIC_LM", target: "USER_QUERY" });
    state().removeNode("MISSING");
    expect(state().past).toEqual([]);
  });

  it("starts over with another graph and forgets the oldest steps", () => {
    // Undo must not bring back another workflow or grow without end.
    for (let x = 0; x < UNDO_LIMIT + 5; x += 1) {
      move("USER_QUERY", x);
      vi.advanceTimersByTime(MERGE_MS + 1);
    }
    expect(state().past).toHaveLength(UNDO_LIMIT);
    state().load(sampleGraph);
    expect(state().past).toEqual([]);
  });
});

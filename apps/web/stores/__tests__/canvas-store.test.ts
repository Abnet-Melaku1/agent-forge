import { beforeEach, describe, expect, it } from "vitest";

import { type CanvasNode, createNode, NODE_KINDS, sampleGraph } from "@/lib/workflow";
import { useCanvasStore } from "@/stores/canvas-store";

const state = () => useCanvasStore.getState();
const ids = (): string[] => state().nodes.map((node) => node.id);
const find = (id: string): CanvasNode | undefined => state().nodes.find((node) => node.id === id);
const kind = (label: string) => {
  const found = NODE_KINDS.find((entry) => entry.label === label);
  if (!found) throw new Error(`no node kind ${label}`);
  return found;
};

beforeEach(() => state().load(sampleGraph));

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

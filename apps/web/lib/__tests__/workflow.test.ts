import {
  agentConfigSchema,
  constantConfigSchema,
  graphSchema,
  outputConfigSchema,
  routerConfigSchema,
  toolConfigSchema,
} from "@agentforge/schemas";
import { describe, expect, it } from "vitest";

import {
  changeModel,
  createNode,
  fromGraph,
  inputsOf,
  MODEL_OPTIONS,
  NODE_KINDS,
  sampleGraph,
  subtitle,
  toGraph,
} from "@/lib/workflow";

const { nodes: initialNodes } = sampleGraph;

const schemas = {
  agent: agentConfigSchema,
  constant: constantConfigSchema,
  tool: toolConfigSchema,
  router: routerConfigSchema,
  output: outputConfigSchema,
};

describe("workflow", () => {
  it("sends a graph the backend accepts", () => {
    // Configs are checked by the same schemas the backend uses when publishing.
    const graph = graphSchema.parse(toGraph(sampleGraph));
    expect(graph.nodes.map((node) => node.id)).toEqual([
      "USER_QUERY",
      "PLANNER_LM",
      "SEARCH_API",
      "CRITIC_LM",
    ]);
    for (const node of initialNodes) {
      expect(schemas[node.type].safeParse(node.config).error).toBeUndefined();
    }
  });

  it.each(MODEL_OPTIONS)("builds a valid config for %s", (model) => {
    // Providers accept different settings, so changing the model must not carry them over.
    const planner = initialNodes[1];
    if (planner?.type !== "agent") throw new Error("expected an agent");
    const config = changeModel(planner.config, model);
    expect(agentConfigSchema.parse(config)).toEqual(config);
    expect(config.provider).toBe(model.startsWith("claude") ? "anthropic" : "openai");
    expect(config.system_prompt).toBe(planner.config.system_prompt);
  });

  it("describes a node by its settings", () => {
    // The card must not keep naming a model that is no longer selected.
    expect(initialNodes.map(subtitle)).toEqual([
      "constant",
      "claude-haiku-5-5",
      "search",
      "claude-haiku-5-5",
    ]);
  });

  it.each(NODE_KINDS)("can save and reopen a new $label node", (kind) => {
    // New nodes may lack required settings, but the editor must always be able to open them.
    const node = createNode(kind, "NEW", { x: 3, y: 4 });
    const graph = graphSchema.parse(toGraph({ nodes: [node], edges: [] }));
    expect(fromGraph(graph)).toEqual({ nodes: [node], edges: [] });
  });

  it("looks through routers for the inputs of a node", () => {
    // The engine does the same, so a rule may only read these nodes.
    const [query, planner, , critic] = initialNodes;
    const kind = NODE_KINDS.find(({ role }) => role === "router");
    if (!query || !planner || !critic || !kind) throw new Error("the sample changed");
    const nodes = [query, planner, critic, createNode(kind, "R", { x: 0, y: 0 })];
    const edges = [
      { source: query.id, target: "R" },
      { source: planner.id, target: "R" },
      { source: "R", target: critic.id },
      { source: query.id, target: critic.id },
    ];
    expect(inputsOf({ nodes, edges }, critic.id)).toEqual([query.id, planner.id]);
  });

  it("offers only models that have a price", () => {
    // The backend refuses any other model.
    for (const kind of NODE_KINDS) {
      const { type, config } = kind.create();
      if (type === "agent") expect(MODEL_OPTIONS).toContain(config.model);
    }
  });

  it.each([
    ["an unknown type", { type: "wizard", config: {} }],
    ["a config of the wrong shape", { type: "agent", config: { model: 1 } }],
  ])("refuses to open %s", (_label, override) => {
    // Guessing would overwrite the stored settings with the next save.
    const node = { id: "A", role: "agent", ...override };
    expect(() => fromGraph(graphSchema.parse({ nodes: [node], edges: [] }))).toThrow('"A"');
  });
});

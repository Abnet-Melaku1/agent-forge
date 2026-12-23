import {
  agentConfigSchema,
  constantConfigSchema,
  graphSchema,
  toolConfigSchema,
} from "@agentforge/schemas";
import { describe, expect, it } from "vitest";

import { changeModel, initialNodes, MODEL_OPTIONS, subtitle, toGraph } from "@/lib/workflow";

const schemas = {
  agent: agentConfigSchema,
  constant: constantConfigSchema,
  tool: toolConfigSchema,
};

describe("workflow", () => {
  it("sends a graph the backend accepts", () => {
    // Configs are checked by the same schemas the backend uses when publishing.
    const graph = graphSchema.parse(toGraph(initialNodes));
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
    expect(initialNodes.map(subtitle)).toEqual(["constant", "gpt-4o", "search", "claude-sonnet-5"]);
  });
});

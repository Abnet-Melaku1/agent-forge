import { runGraph, validateGraph } from "@agentforge/engine";
import { type CompletionEvent, PriceList } from "@agentforge/providers";
import { graphSchema } from "@agentforge/schemas";
import { describe, expect, it } from "vitest";

import { createDefaultRegistry } from "../src/index.ts";

const stream = async function* (): AsyncGenerator<CompletionEvent> {
  await Promise.resolve();
  yield { kind: "text", text: "pass" };
};
const registry = createDefaultRegistry({
  providers: { anthropic: { stream }, openai: { stream } },
  prices: new PriceList({ m: { input: 1, output: 1 } }),
});

describe("default registry", () => {
  it("contains every built-in node type", () => {
    // These are the types a workflow can use.
    expect(registry.types()).toEqual(["agent", "constant", "output", "router", "tool"]);
  });

  it("runs a whole workflow through the engine", async () => {
    // Source, agent, router and rejoined branches work together.
    const node = (id: string, type: string, role: string, config: object) => ({
      id,
      type,
      role,
      config,
    });
    const rules = [{ input: "critic", operator: "equals", value: "pass", target: "good" }];
    const graph = graphSchema.parse({
      nodes: [
        node("query", "constant", "source", { value: "q" }),
        node("critic", "agent", "agent", { provider: "openai", model: "m" }),
        node("route", "router", "router", { rules, default_target: "bad" }),
        node("good", "constant", "source", { value: "published" }),
        node("bad", "constant", "source", { value: "rejected" }),
        node("end", "output", "output", {}),
      ],
      edges: [
        ["query", "critic"],
        ["critic", "route"],
        ["route", "good"],
        ["route", "bad"],
        ["good", "end"],
        ["bad", "end"],
      ].map(([source, target]) => ({ source, target })),
    });
    validateGraph(graph, registry);
    const result = await runGraph(graph, registry);
    expect(result.status).toBe("succeeded");
    expect(result.nodes.get("bad")?.status).toBe("skipped");
    expect(result.nodes.get("end")?.output).toBe("published");
  });
});

import { describe, expect, it } from "vitest";

import { graphSchema, nodeSchema } from "../src/index.ts";

describe("nodeSchema", () => {
  it("fills in reliability defaults", () => {
    // A minimal node gets no timeout, no retries and an empty config.
    expect(nodeSchema.parse({ id: "a", type: "constant", role: "source" })).toEqual({
      id: "a",
      type: "constant",
      role: "source",
      config: {},
      timeout_seconds: null,
      retry_attempts: 0,
      retry_backoff_factor: 2,
    });
  });

  it.each([
    ["an unknown role", { role: "wizard" }],
    ["an empty id", { id: "" }],
    ["an id longer than its database column", { id: "x".repeat(256) }],
    ["a zero timeout", { timeout_seconds: 0 }],
    ["negative retries", { retry_attempts: -1 }],
    ["fractional retries", { retry_attempts: 1.5 }],
    ["a config that is not an object", { config: "value" }],
  ])("rejects %s", (_label, override) => {
    // Out-of-range node fields never get past the boundary.
    const node = { id: "a", type: "constant", role: "source", ...override };
    expect(nodeSchema.safeParse(node).success).toBe(false);
  });
});

describe("graphSchema", () => {
  it("keeps the config of a type it does not know", () => {
    // Unknown types are the registry's job to reject, so their config survives parsing intact.
    const graph = graphSchema.parse({
      nodes: [{ id: "a", type: "custom", role: "tool", config: { nested: { list: [1, null] } } }],
      edges: [],
    });
    expect(graph.nodes[0]?.config).toEqual({ nested: { list: [1, null] } });
  });

  it("keeps where a node was placed", () => {
    // Positions are optional, because only the canvas needs them.
    const node = { id: "a", type: "constant", role: "source", position: { x: 1.5, y: -2 } };
    const graph = graphSchema.parse({ nodes: [node], edges: [] });
    expect(graph.nodes[0]?.position).toEqual({ x: 1.5, y: -2 });
  });

  it("rejects an edge without a target", () => {
    // Edges must name both endpoints.
    expect(graphSchema.safeParse({ nodes: [], edges: [{ source: "a" }] }).success).toBe(false);
  });
});

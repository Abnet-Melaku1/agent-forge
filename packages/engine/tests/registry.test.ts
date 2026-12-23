import { describe, expect, it } from "vitest";

import { DuplicateNodeTypeError, NodeRegistry, UnknownNodeTypeError } from "../src/index.ts";
import { boom, collect } from "./support.ts";

describe("NodeRegistry", () => {
  it("returns a registered executor by type", () => {
    // Lookup yields the same executor instance.
    const registry = new NodeRegistry();
    registry.register(collect);
    expect(registry.get("collect")).toBe(collect);
  });

  it("fails closed on an unknown type", () => {
    // Unregistered types throw instead of falling back to a default.
    expect(() => new NodeRegistry().get("ghost")).toThrow(UnknownNodeTypeError);
  });

  it("does not resolve inherited object properties", () => {
    // Names like "constructor" are not node types.
    expect(() => new NodeRegistry().get("constructor")).toThrow(UnknownNodeTypeError);
  });

  it("rejects a duplicate type", () => {
    // A type id maps to exactly one executor.
    const registry = new NodeRegistry();
    registry.register(collect);
    expect(() => {
      registry.register(collect);
    }).toThrow(DuplicateNodeTypeError);
  });

  it("lists its types and reports membership", () => {
    // Types are listed in a stable order.
    const registry = new NodeRegistry();
    registry.register(collect);
    registry.register(boom);
    expect(registry.types()).toEqual(["boom", "collect"]);
    expect([registry.has("boom"), registry.has("ghost")]).toEqual([true, false]);
  });
});

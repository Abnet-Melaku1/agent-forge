import { describe, expect, it } from "vitest";

import {
  compileGraph,
  DuplicateNodeError,
  GraphCycleError,
  GraphError,
  InvalidNodeConfigError,
  UnknownNodeError,
  validateGraph,
} from "../src/index.ts";
import { collect, graph, registryOf } from "./support.ts";

describe("compileGraph", () => {
  it("preserves the order of a linear chain", () => {
    // A chain compiles to its only valid order.
    expect(compileGraph(graph(["c", "b", "a"], ["a>b", "b>c"])).order).toEqual(["a", "b", "c"]);
  });

  it("orders a diamond's dependencies before its dependents", () => {
    // The join comes last and the fork first.
    const { order } = compileGraph(graph(["a", "b", "c", "d"], ["a>b", "a>c", "b>d", "c>d"]));
    expect(order).toEqual(["a", "b", "c", "d"]);
  });

  it("compiles an empty graph", () => {
    // No nodes is a valid, if pointless, DAG.
    expect(compileGraph(graph([])).order).toEqual([]);
  });

  it.each([
    ["a cycle", graph(["a", "b"], ["a>b", "b>a"]), GraphCycleError],
    ["a self-loop", graph(["a"], ["a>a"]), GraphCycleError],
    ["an edge to an unknown node", graph(["a"], ["a>ghost"]), UnknownNodeError],
    ["a duplicate node id", graph(["a", "a"]), DuplicateNodeError],
  ])("rejects %s", (_label, invalid, error) => {
    // Every structural error is a GraphError, so the API can map them all to 422.
    expect(() => compileGraph(invalid)).toThrow(error);
    expect(() => compileGraph(invalid)).toThrow(GraphError);
  });
});

describe("validateGraph", () => {
  it("accepts a graph whose configs all parse", () => {
    // Valid configs return the compiled graph.
    expect(validateGraph(graph(["a"]), registryOf()).order).toEqual(["a"]);
  });

  it("reports every node with a bad type or config", () => {
    // All problems surface at once, each tied to its node.
    const invalid = graph([{ id: "a", type: "nope" }, { id: "b", config: { typo: 1 } }, "c"]);
    let error: unknown;
    try {
      validateGraph(invalid, registryOf());
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidNodeConfigError);
    expect(error).toBeInstanceOf(GraphError);
    expect((error as InvalidNodeConfigError).issues.map((issue) => issue.nodeId)).toEqual([
      "a",
      "b",
    ]);
  });

  it("reports problems an executor finds in its config or wiring", () => {
    // Executors see their neighbours, so a router can reject targets that are not connected.
    const picky = {
      ...collect,
      type: "picky",
      check: (
        _config: unknown,
        wiring: { upstream: ReadonlySet<string>; downstream: ReadonlySet<string> },
      ) => [`sees ${[...wiring.upstream].join()} and ${[...wiring.downstream].join()}`],
    };
    const wired = graph(["a", { id: "p", type: "picky" }, "b"], ["a>p", "p>b"]);
    expect(() => validateGraph(wired, registryOf(picky))).toThrow('node "p": sees a and b');

    // Routers pass their inputs on, so those are what the next node can refer to.
    const routed = graph(
      ["a", { id: "r", type: "route", config: { to: "p" } }, { id: "p", type: "picky" }, "b"],
      ["a>r", "r>p", "p>b"],
    );
    expect(() => validateGraph(routed, registryOf(picky))).toThrow('node "p": sees a and b');
  });
});

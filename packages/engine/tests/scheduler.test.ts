import { describe, expect, it } from "vitest";

import {
  compileGraph,
  NodeAlreadyCompletedError,
  RunScheduler,
  UnknownNodeError,
} from "../src/index.ts";
import { graph } from "./support.ts";

const scheduler = (nodes: string[], edges: string[] = []): RunScheduler =>
  new RunScheduler(compileGraph(graph(nodes, edges)));
const ok = { status: "succeeded" } as const;
const failed = { status: "failed" } as const;

describe("RunScheduler", () => {
  it("starts with the nodes that have no dependencies", () => {
    // Roots are returned in a stable order.
    expect(scheduler(["b", "a", "c"], ["a>c"]).start()).toEqual(["a", "b"]);
  });

  it("releases a dependent only after all its upstream nodes finish", () => {
    // The join waits for both parents.
    const run = scheduler(["a", "b", "c"], ["a>c", "b>c"]);
    expect(run.complete("a", ok)).toEqual({ ready: [], skipped: [] });
    expect(run.complete("b", ok)).toEqual({ ready: ["c"], skipped: [] });
  });

  it("handles parallel edges between the same nodes", () => {
    // Two edges from one parent release the child exactly once.
    expect(scheduler(["a", "b"], ["a>b", "a>b"]).complete("a", ok).ready).toEqual(["b"]);
  });

  it("skips the whole subtree of a failed node", () => {
    // Failure cascades through every descendant.
    const run = scheduler(["a", "b", "c"], ["a>b", "b>c"]);
    expect(run.complete("a", failed)).toEqual({ ready: [], skipped: ["b", "c"] });
    expect(run.isDone).toBe(true);
  });

  it("skips a join when any of its parents failed", () => {
    // A join never runs with a failed input, whichever parent finishes last.
    const run = scheduler(["a", "b", "c"], ["a>c", "b>c"]);
    run.complete("a", failed);
    expect(run.complete("b", ok)).toEqual({ ready: [], skipped: ["c"] });
  });

  it("runs a node where router branches rejoin", () => {
    // Regression: Python skipped the join because one of its branches was disabled.
    const run = scheduler(["r", "a", "b", "join"], ["r>a", "r>b", "a>join", "b>join"]);
    expect(run.complete("r", { status: "succeeded", selectedTarget: "a" })).toEqual({
      ready: ["a"],
      skipped: ["b"],
    });
    expect(run.liveInputs("join")).toEqual([]);
    expect(run.complete("a", ok).ready).toEqual(["join"]);
    expect(run.liveInputs("join")).toEqual(["a"]);
  });

  it("skips a disabled branch all the way down", () => {
    // Nodes reachable only through the disabled branch never run.
    const run = scheduler(["r", "a", "b", "b2"], ["r>a", "r>b", "b>b2"]);
    expect(run.complete("r", { status: "succeeded", selectedTarget: "a" })).toEqual({
      ready: ["a"],
      skipped: ["b", "b2"],
    });
  });

  it("skips every branch when a router selects nothing", () => {
    // A null selection disables all outgoing edges.
    const run = scheduler(["r", "a", "b"], ["r>a", "r>b"]);
    expect(run.complete("r", { status: "succeeded", selectedTarget: null }).skipped).toEqual([
      "a",
      "b",
    ]);
  });

  it("skips a join fed by a disabled branch and a failed one", () => {
    // Failure wins over a merely disabled branch.
    const run = scheduler(["r", "a", "b", "join"], ["r>a", "r>b", "a>join", "b>join"]);
    run.complete("r", { status: "succeeded", selectedTarget: "a" });
    expect(run.complete("a", failed).skipped).toEqual(["join"]);
  });

  it("is done only once every node is settled", () => {
    // Completion is tracked across the whole graph.
    const run = scheduler(["a", "b"], ["a>b"]);
    run.complete("a", ok);
    expect(run.isDone).toBe(false);
    run.complete("b", ok);
    expect(run.isDone).toBe(true);
  });

  it("rejects unknown and repeated completions", () => {
    // Double-completing a node would release its dependents twice.
    const run = scheduler(["a"]);
    expect(() => run.complete("ghost", ok)).toThrow(UnknownNodeError);
    run.complete("a", ok);
    expect(() => run.complete("a", ok)).toThrow(NodeAlreadyCompletedError);
  });
});

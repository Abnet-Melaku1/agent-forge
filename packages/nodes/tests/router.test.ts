import type { JsonValue } from "@agentforge/schemas";
import { describe, expect, it } from "vitest";

import { routerExecutor } from "../src/index.ts";
import { run } from "./support.ts";

const matches = async (rule: object, value: JsonValue): Promise<boolean> => {
  const config = { rules: [{ input: "a", target: "yes", ...rule }], default_target: "no" };
  const { output } = await run(routerExecutor, config, { a: value });
  return (output as { selected_route: string }).selected_route === "yes";
};

describe("router", () => {
  it.each<[string, object, JsonValue, boolean]>([
    ["equals", { operator: "equals", value: "pass" }, "pass", true],
    ["equals", { operator: "equals", value: "pass" }, "fail", false],
    ["deep equals", { operator: "equals", value: { b: 1, a: [2] } }, { a: [2], b: 1 }, true],
    ["not_equals", { operator: "not_equals", value: 1 }, 2, true],
    ["contains in text", { operator: "contains", value: "ok" }, "all ok here", true],
    ["contains in a list", { operator: "contains", value: { x: 1 } }, [{ x: 1 }], true],
    ["contains in a number", { operator: "contains", value: 1 }, 123, false],
    ["greater_than", { operator: "greater_than", value: 5 }, 6, true],
    ["greater_than on numeric text", { operator: "greater_than", value: 5 }, " 6 ", true],
    ["greater_than on other text", { operator: "greater_than", value: -1 }, "", false],
    ["less_than", { operator: "less_than", value: 5 }, 5, false],
    ["exists", { operator: "exists" }, 0, true],
    ["exists on null", { operator: "exists" }, null, false],
    ["a nested path", { operator: "equals", value: 2, path: ["x", "1"] }, { x: [1, 2] }, true],
    ["a missing path", { operator: "exists", path: ["x", "y"] }, { x: 1 }, false],
    ["an inherited property", { operator: "exists", path: ["constructor"] }, {}, false],
  ])("evaluates %s %j against %j", async (_label, rule, value, expected) => {
    // Conditions are data, evaluated without running any code.
    expect(await matches(rule, value)).toBe(expected);
  });

  it("takes the first matching rule", async () => {
    // Order decides when several rules match.
    const rules = ["one", "two"].map((target) => ({ input: "a", operator: "exists", target }));
    expect((await run(routerExecutor, { rules }, { a: 1 })).output).toEqual({
      selected_route: "one",
    });
  });

  it("selects nothing without a match or default", async () => {
    // Every branch is disabled when no rule applies.
    const rules = [{ input: "a", operator: "equals", value: 1, target: "one" }];
    expect((await run(routerExecutor, { rules }, { a: 2 })).output).toEqual({
      selected_route: null,
    });
  });

  it("reports rules that refer to unconnected nodes", () => {
    // Such a rule could never match, or would fail the run once it did.
    const config = routerExecutor.configSchema.parse({
      rules: [{ input: "ghost", operator: "exists", target: "succeeded" }],
      default_target: "failed",
    });
    const wiring = { upstream: new Set(["a"]), downstream: new Set(["b"]) };
    expect(routerExecutor.check?.(config, wiring)).toEqual([
      'rule 1 reads "ghost", which is not connected to its input',
      'rule 1 targets "succeeded", which is not connected to its output',
      'default_target "failed" is not connected to its output',
    ]);
  });
});

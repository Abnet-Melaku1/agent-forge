import { type RouterRule, routerRuleSchema } from "@agentforge/schemas";
import { describe, expect, it } from "vitest";

import { changeOperator, formatValue, OPERATORS, parseNumber, parseValue } from "@/lib/rules";

const rule: RouterRule = {
  input: "A",
  path: ["status"],
  operator: "equals",
  value: "42",
  target: "B",
};

describe("router rules", () => {
  it.each(OPERATORS)("switches to %s with a valid value", (operator) => {
    // Each operator accepts different values, and the backend is strict about them.
    const changed = changeOperator(rule, operator);
    expect(routerRuleSchema.parse(changed)).toEqual(changed);
    expect(changed).toMatchObject({ input: "A", path: ["status"], operator, target: "B" });
  });

  it.each(["yes", "", "42", 42, true, null, '"quoted"', ["a"]])("round-trips %j", (value) => {
    // Text and numbers differ to the router, so the field must show which one it is.
    expect(parseValue(formatValue(value))).toEqual(value);
  });

  it("accepts only finite numbers for comparisons", () => {
    // Half-typed numbers must not become zero.
    expect(["1.5", "-2", "", "-", "x"].map(parseNumber)).toEqual([
      1.5,
      -2,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

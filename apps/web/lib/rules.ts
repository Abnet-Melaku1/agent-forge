import type { JsonValue, RouterRule } from "@agentforge/schemas";

export const OPERATORS = [
  "contains",
  "equals",
  "not_equals",
  "greater_than",
  "less_than",
  "exists",
] as const satisfies RouterRule["operator"][];

/** Changes a rule's operator, keeping its value where the new operator allows it. */
export function changeOperator(rule: RouterRule, name: string): RouterRule {
  const operator = OPERATORS.find((candidate) => candidate === name) ?? rule.operator;
  const { input, path, target } = rule;
  const base = { input, path, target };
  const value = "value" in rule ? rule.value : "";
  switch (operator) {
    case "exists":
      return { ...base, operator };
    case "greater_than":
    case "less_than":
      return { ...base, operator, value: parseNumber(formatValue(value)) ?? 0 };
    default:
      return { ...base, operator, value };
  }
}

export function parseNumber(text: string): number | undefined {
  const value = Number(text);
  return text.trim() !== "" && Number.isFinite(value) ? value : undefined;
}

/** Reads `42`, `true`, or `"42"` as JSON and any other text as it is. */
export function parseValue(text: string): JsonValue {
  try {
    return JSON.parse(text) as JsonValue;
  } catch {
    return text;
  }
}

/** The text that `parseValue` turns back into the value. */
export function formatValue(value: JsonValue): string {
  return typeof value === "string" && parseValue(value) === value ? value : JSON.stringify(value);
}

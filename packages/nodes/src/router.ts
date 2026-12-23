import type { NodeExecutor } from "@agentforge/engine";
import {
  type JsonValue,
  type RouterConfig,
  routerConfigSchema,
  type RouterRule,
} from "@agentforge/schemas";
import { isDeepStrictEqual } from "node:util";

/** Selects one downstream node by testing upstream outputs against rules. */
export const routerExecutor: NodeExecutor<RouterConfig> = {
  type: "router",
  role: "router",
  configSchema: routerConfigSchema,

  check({ rules, default_target }, { upstream, downstream }) {
    const issues: string[] = [];
    rules.forEach(({ input, target }, index) => {
      const rule = `rule ${String(index + 1)}`;
      if (!upstream.has(input)) {
        issues.push(`${rule} reads "${input}", which is not connected to its input`);
      }
      if (!downstream.has(target)) {
        issues.push(`${rule} targets "${target}", which is not connected to its output`);
      }
    });
    if (default_target !== null && !downstream.has(default_target)) {
      issues.push(`default_target "${default_target}" is not connected to its output`);
    }
    return issues;
  },

  // eslint-disable-next-line @typescript-eslint/require-await -- executors are async by contract
  async *execute({ config, inputs }) {
    const match = config.rules.find((rule) => matches(rule, lookUp(inputs, rule)));
    yield { kind: "output", value: { selected_route: match?.target ?? config.default_target } };
  },
};

/** Follows the rule's path into the inputs. Undefined when any step is missing. */
function lookUp(inputs: Record<string, JsonValue>, rule: RouterRule): JsonValue | undefined {
  let value: JsonValue | undefined = inputs;
  for (const key of [rule.input, ...rule.path]) {
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, JsonValue>)[key];
  }
  return value;
}

function matches(rule: RouterRule, actual: JsonValue | undefined): boolean {
  switch (rule.operator) {
    case "exists":
      return actual !== undefined && actual !== null;
    case "equals":
      return isDeepStrictEqual(actual, rule.value);
    case "not_equals":
      return !isDeepStrictEqual(actual, rule.value);
    case "contains":
      if (typeof actual === "string") {
        return typeof rule.value === "string" && actual.includes(rule.value);
      }
      return Array.isArray(actual) && actual.some((item) => isDeepStrictEqual(item, rule.value));
    // Comparisons with NaN are always false, so non-numbers never match.
    case "greater_than":
      return toNumber(actual) > rule.value;
    case "less_than":
      return toNumber(actual) < rule.value;
  }
}

/** Accepts numeric text too, because models answer in text. */
function toNumber(value: JsonValue | undefined): number {
  if (typeof value === "number") return value;
  return typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
}

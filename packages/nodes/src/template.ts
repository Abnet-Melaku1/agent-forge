import type { JsonValue } from "@agentforge/schemas";

/** Strings as they are, anything else as JSON. */
export const toText = (value: JsonValue): string =>
  typeof value === "string" ? value : JSON.stringify(value);

/**
 * Replaces `{node_id}` with that node's output and `{input}` with the first input. Works in a
 * single pass, so placeholders inside inserted values are never expanded.
 */
export function renderTemplate(template: string, inputs: Record<string, JsonValue>): string {
  const values = new Map(Object.entries(inputs));
  const [firstInput] = values.values();
  if (firstInput !== undefined && !values.has("input")) values.set("input", firstInput);
  return template.replace(/\{([^{}]+)\}/g, (placeholder, name: string) => {
    const value = values.get(name);
    return value === undefined ? placeholder : toText(value);
  });
}

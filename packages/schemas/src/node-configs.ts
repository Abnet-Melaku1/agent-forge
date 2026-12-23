import { z } from "zod";

export const constantConfigSchema = z.strictObject({ value: z.json() });
export type ConstantConfig = z.infer<typeof constantConfigSchema>;

export const agentConfigSchema = z.strictObject({
  provider: z.enum(["openai", "anthropic"]),
  model: z.string().min(1),
  system_prompt: z.string().nullable().default(null),
  temperature: z.number().min(0).max(1).default(0.7),
  max_tokens: z.int().positive().nullable().default(null),
});
export type AgentConfig = z.infer<typeof agentConfigSchema>;

const searchToolConfigSchema = z.strictObject({
  tool_type: z.literal("search"),
  search_query_template: z.string().min(1),
});

const httpToolConfigSchema = z.strictObject({
  tool_type: z.literal("http"),
  // A template: placeholders are resolved at run time, so it may not be a URL yet.
  http_url: z.string().min(1),
  http_method: z.enum(["GET", "POST", "PUT", "DELETE"]).default("GET"),
  http_headers: z.record(z.string(), z.string()).default({}),
  http_body_template: z.string().nullable().default(null),
});

/** The `code` tool is deliberately absent until it can run in an isolated sandbox. */
export const toolConfigSchema = z.discriminatedUnion("tool_type", [
  searchToolConfigSchema,
  httpToolConfigSchema,
]);
export type ToolConfig = z.infer<typeof toolConfigSchema>;

const ruleBase = {
  /** Upstream node whose output is tested. */
  input: z.string().min(1),
  /** Keys leading into that output; empty tests the whole value. */
  path: z.array(z.string()).default([]),
  /** Downstream node enabled when the rule matches. */
  target: z.string().min(1),
};

export const routerRuleSchema = z.discriminatedUnion("operator", [
  z.strictObject({
    ...ruleBase,
    operator: z.enum(["equals", "not_equals", "contains"]),
    value: z.json(),
  }),
  z.strictObject({
    ...ruleBase,
    operator: z.enum(["greater_than", "less_than"]),
    value: z.number(),
  }),
  z.strictObject({ ...ruleBase, operator: z.literal("exists") }),
]);
export type RouterRule = z.infer<typeof routerRuleSchema>;

/** Rules are tried in order; the first match wins, otherwise `default_target` applies. */
export const routerConfigSchema = z.strictObject({
  rules: z.array(routerRuleSchema).min(1),
  default_target: z.string().min(1).nullable().default(null),
});
export type RouterConfig = z.infer<typeof routerConfigSchema>;

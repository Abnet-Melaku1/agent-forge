import { describe, expect, it } from "vitest";

import {
  agentConfigSchema,
  constantConfigSchema,
  routerConfigSchema,
  toolConfigSchema,
} from "../src/index.ts";

describe("constantConfigSchema", () => {
  it.each([[null], [0], ["text"], [[1, { a: true }]]])("accepts the JSON value %j", (value) => {
    // Any JSON value, including null and zero, is a valid constant.
    expect(constantConfigSchema.parse({ value })).toEqual({ value });
  });

  it("rejects a missing value", () => {
    // Omitting the value is an error, unlike setting it to null.
    expect(constantConfigSchema.safeParse({}).success).toBe(false);
  });
});

describe("agentConfigSchema", () => {
  const anthropic = { provider: "anthropic", model: "some-model" };
  const openai = { provider: "openai", model: "some-model" };

  it("leaves optional settings to the provider's defaults", () => {
    // Only the provider and model are required; null means "do not send it".
    expect(agentConfigSchema.parse(anthropic)).toEqual({
      ...anthropic,
      system_prompt: null,
      max_tokens: null,
      effort: null,
    });
    expect(agentConfigSchema.parse(openai)).toEqual({
      ...openai,
      system_prompt: null,
      max_tokens: null,
      temperature: null,
    });
  });

  it.each([
    ["an empty model", { ...openai, model: "" }],
    ["an unknown provider", { ...openai, provider: "acme" }],
    ["zero max tokens", { ...openai, max_tokens: 0 }],
    ["a temperature above 2", { ...openai, temperature: 2.1 }],
    ["a misspelled field", { ...openai, temprature: 0.2 }],
    ["an unknown effort", { ...anthropic, effort: "heroic" }],
    // The Claude API no longer accepts sampling parameters on any model.
    ["a temperature for anthropic", { ...anthropic, temperature: 0.7 }],
  ])("rejects %s", (_label, config) => {
    // Bad agent settings fail here instead of reaching the provider.
    expect(agentConfigSchema.safeParse(config).success).toBe(false);
  });
});

describe("toolConfigSchema", () => {
  it("defaults an http tool to a bodyless GET", () => {
    // Only the URL is required for an http tool.
    expect(toolConfigSchema.parse({ tool_type: "http", http_url: "https://example.com" })).toEqual({
      tool_type: "http",
      http_url: "https://example.com",
      http_method: "GET",
      http_headers: {},
      http_body_template: null,
    });
  });

  it("accepts a url containing an upstream placeholder", () => {
    // URLs are templates, so they are not required to parse as URLs yet.
    const config = { tool_type: "http", http_url: "{lookup}/items" };
    expect(toolConfigSchema.safeParse(config).success).toBe(true);
  });

  it.each([
    ["an http tool without a url", { tool_type: "http" }],
    ["a GET with a body", { tool_type: "http", http_url: "https://a.b", http_body_template: "x" }],
    ["a search tool without a query", { tool_type: "search" }],
    [
      "a search tool with http fields",
      { tool_type: "search", search_query_template: "q", http_url: "x" },
    ],
  ])("rejects %s", (_label, config) => {
    // Each tool type demands its own fields and refuses the others'.
    expect(toolConfigSchema.safeParse(config).success).toBe(false);
  });

  it("rejects the code tool", () => {
    // Code nodes stay unavailable until an isolated sandbox exists.
    const config = { tool_type: "code", code_source: "output = 1" };
    expect(toolConfigSchema.safeParse(config).success).toBe(false);
  });
});

describe("routerConfigSchema", () => {
  const rule = { input: "critic", operator: "equals", value: "pass", target: "publish" };

  it("fills in the path and default target", () => {
    // A rule compares the whole upstream output unless a path narrows it.
    expect(routerConfigSchema.parse({ rules: [rule] })).toEqual({
      rules: [{ ...rule, path: [] }],
      default_target: null,
    });
  });

  it("accepts an exists rule without a value", () => {
    // Existence checks have nothing to compare against.
    const rules = [{ input: "critic", path: ["score"], operator: "exists", target: "publish" }];
    expect(routerConfigSchema.safeParse({ rules }).success).toBe(true);
  });

  it.each([
    ["no rules", { rules: [] }],
    ["a comparison without a value", { rules: [{ ...rule, value: undefined }] }],
    ["a numeric comparison against text", { rules: [{ ...rule, operator: "greater_than" }] }],
    ["an unknown operator", { rules: [{ ...rule, operator: "eval" }] }],
    ["a code expression", { expression: "1 == 1", routes: {} }],
  ])("rejects %s", (_label, config) => {
    // Routers accept only well-formed structured conditions, never code.
    expect(routerConfigSchema.safeParse(config).success).toBe(false);
  });
});

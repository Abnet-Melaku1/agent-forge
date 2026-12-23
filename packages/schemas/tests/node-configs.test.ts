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
  const valid = { provider: "anthropic", model: "some-model" };

  it("fills in defaults", () => {
    // Only the provider and model are required.
    expect(agentConfigSchema.parse(valid)).toEqual({
      ...valid,
      system_prompt: null,
      temperature: 0.7,
      max_tokens: null,
    });
  });

  it.each([
    ["an empty model", { model: "" }],
    ["a temperature above 1", { temperature: 1.1 }],
    ["a negative temperature", { temperature: -0.1 }],
    ["an unknown provider", { provider: "acme" }],
    ["zero max tokens", { max_tokens: 0 }],
    ["a misspelled field", { temprature: 0.2 }],
  ])("rejects %s", (_label, override) => {
    // Bad agent settings fail here instead of reaching the provider.
    expect(agentConfigSchema.safeParse({ ...valid, ...override }).success).toBe(false);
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

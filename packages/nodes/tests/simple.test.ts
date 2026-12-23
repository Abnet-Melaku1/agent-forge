import { describe, expect, it } from "vitest";

import { constantExecutor, outputExecutor, renderTemplate } from "../src/index.ts";
import { run } from "./support.ts";

describe("constant", () => {
  it.each([[5], [null], [{ a: [1] }]])("emits %j", async (value) => {
    // The configured value passes through unchanged.
    expect((await run(constantExecutor, { value })).output).toEqual(value);
  });
});

describe("output", () => {
  it("passes a single input through", async () => {
    // One upstream node means its value is the result.
    expect((await run(outputExecutor, {}, { a: "done" })).output).toBe("done");
  });

  it("keys several inputs by node", async () => {
    // With more than one source, each value keeps its origin.
    expect((await run(outputExecutor, {}, { a: 1, b: 2 })).output).toEqual({ a: 1, b: 2 });
  });
});

describe("renderTemplate", () => {
  it("fills in node outputs and the first input", () => {
    // Strings are inserted as is and other values as JSON.
    expect(renderTemplate("{a}|{b}|{input}", { a: "x", b: { n: 1 } })).toBe('x|{"n":1}|x');
  });

  it("does not expand placeholders inside inserted values", () => {
    // Regression: an upstream output containing "{b}" could pull in another node's data.
    expect(renderTemplate("{a}", { a: "{b}", b: "secret" })).toBe("{b}");
  });

  it("leaves unknown braces alone", () => {
    // JSON bodies are full of braces that are not placeholders.
    expect(renderTemplate('{"q": "{a}", "z": {}}', { a: "x" })).toBe('{"q": "x", "z": {}}');
  });
});

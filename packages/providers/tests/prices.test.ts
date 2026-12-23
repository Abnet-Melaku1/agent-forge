import { describe, expect, it } from "vitest";

import { defaultPrices, PriceList, UnknownModelPriceError } from "../src/index.ts";

const prices = new PriceList({
  flat: { input: 2, output: 10 },
  cached: { input: 2, cached_input: 0.5, output: 10 },
  tiered: { input: 1, output: 2, long: { above: 100, input: 5, output: 20 } },
});
const usage = { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 100 };

describe("PriceList", () => {
  it("prices input and output per million tokens", () => {
    // 1000 at $2/M plus 100 at $10/M is $0.003, or 0.3 cents.
    expect(prices.costCents("flat", usage)).toBe(0.3);
  });

  it("discounts cached input", () => {
    // 800 of the 1000 input tokens are billed at the cached rate.
    expect(prices.costCents("cached", { ...usage, cachedInputTokens: 800 })).toBe(0.18);
  });

  it("charges cached input in full when no cached price is known", () => {
    // Overstating a cost is safer than understating it.
    expect(prices.costCents("flat", { ...usage, cachedInputTokens: 800 })).toBe(0.3);
  });

  it("switches the whole request to long-context rates above the threshold", () => {
    // The threshold itself still gets the short rate.
    const at = (inputTokens: number) =>
      prices.costCents("tiered", { inputTokens, cachedInputTokens: 0, outputTokens: 100 });
    expect(at(100)).toBe(0.03);
    expect(at(101)).toBe(0.2505);
  });

  it("refuses to guess an unknown model's price", () => {
    // Recording zero would silently hide real spending.
    expect(() => prices.costCents("mystery", usage)).toThrow(UnknownModelPriceError);
    expect([prices.has("flat"), prices.has("mystery"), prices.has("toString")]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("rejects malformed prices", () => {
    // A broken price file fails at startup.
    expect(() => new PriceList({ bad: { input: -1, output: 1 } })).toThrow();
  });

  it("ships valid default prices", () => {
    // The bundled price file parses.
    expect(new PriceList(defaultPrices).has("claude-opus-5-6")).toBe(true);
  });
});

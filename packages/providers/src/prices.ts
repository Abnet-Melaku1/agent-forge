import { z } from "zod";

import type { TokenUsage } from "./provider.ts";

const rate = z.number().nonnegative();
const rates = { input: rate, cached_input: rate.optional(), output: rate };

/** US dollars per million tokens, keyed by model id. */
export const modelPricesSchema = z.record(
  z.string(),
  z.strictObject({
    ...rates,
    /** Rates for the whole request once its prompt is longer than `above` tokens. */
    long: z.strictObject({ above: z.int().positive(), ...rates }).optional(),
  }),
);
export type ModelPrices = z.infer<typeof modelPricesSchema>;

export class UnknownModelPriceError extends Error {
  override name = "UnknownModelPriceError";
}

export class PriceList {
  readonly #prices: ReadonlyMap<string, ModelPrices[string]>;

  /** Validates the prices, which usually come from a configuration file. */
  constructor(prices: unknown) {
    this.#prices = new Map(Object.entries(modelPricesSchema.parse(prices)));
  }

  has(model: string): boolean {
    return this.#prices.has(model);
  }

  costCents(model: string, usage: TokenUsage): number {
    const price = this.#prices.get(model);
    if (!price) throw new UnknownModelPriceError(`no price is configured for model "${model}"`);

    const { inputTokens, cachedInputTokens, outputTokens } = usage;
    const tier = price.long && inputTokens > price.long.above ? price.long : price;
    const dollarsPerMillion =
      (inputTokens - cachedInputTokens) * tier.input +
      cachedInputTokens * (tier.cached_input ?? tier.input) +
      outputTokens * tier.output;
    // Six decimals is what the database stores; rounding also removes float noise.
    return Number((dollarsPerMillion / 10_000).toFixed(6));
  }
}

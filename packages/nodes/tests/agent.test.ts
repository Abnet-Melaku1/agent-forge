import { NonRetryableError } from "@agentforge/engine";
import {
  type AnthropicRequest,
  type CompletionEvent,
  type OpenAiRequest,
  PriceList,
  ProviderRejectedError,
} from "@agentforge/providers";
import { describe, expect, it } from "vitest";

import { createAgentExecutor } from "../src/index.ts";
import { run } from "./support.ts";

const prices = new PriceList({ m: { input: 100, output: 1000 } });

function agentReturning(events: (CompletionEvent | Error)[]) {
  const requests: (AnthropicRequest | OpenAiRequest)[] = [];
  const stream = async function* (request: AnthropicRequest | OpenAiRequest) {
    requests.push(request);
    await Promise.resolve();
    for (const event of events) {
      if (event instanceof Error) throw event;
      yield event;
    }
  };
  const providers = { anthropic: { stream }, openai: { stream } };
  return { agent: createAgentExecutor({ providers, prices }), requests };
}

const usage = (outputTokens: number): CompletionEvent => ({
  kind: "usage",
  usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens },
});
const text = (value: string): CompletionEvent => ({ kind: "text", text: value });

describe("agent", () => {
  it("streams tokens, prices usage and outputs the full text", async () => {
    // 10 input and 2 output tokens cost 0.1 + 0.2 cents.
    const { agent } = agentReturning([text("Hel"), text("lo"), usage(2)]);
    expect((await run(agent, { provider: "openai", model: "m" })).events).toEqual([
      { kind: "token", text: "Hel" },
      { kind: "token", text: "lo" },
      { kind: "usage", tokens_in: 10, tokens_out: 2, cost_cents: 0.3 },
      { kind: "output", value: "Hello" },
    ]);
  });

  it("passes inputs and provider settings to the model", async () => {
    // Each upstream output is labelled with its node id.
    const { agent, requests } = agentReturning([text("x")]);
    const config = { provider: "anthropic", model: "m", system_prompt: "s", effort: "low" };
    await run(agent, config, { a: "one", b: { n: 2 } });
    expect(requests[0]).toMatchObject({
      model: "m",
      system: "s",
      effort: "low",
      maxTokens: null,
      prompt: 'Inputs from a:\none\n\nInputs from b:\n{"n":2}',
    });
  });

  it("fails when the model returns no text", async () => {
    // For example when the token limit was used up before any answer.
    const { agent } = agentReturning([usage(5)]);
    await expect(run(agent, { provider: "openai", model: "m" })).rejects.toThrow("no text");
  });

  it("marks permanent provider errors as non-retryable", async () => {
    // Retrying a rejected request only costs time and money.
    const rejected = agentReturning([new ProviderRejectedError("refused")]).agent;
    await expect(run(rejected, { provider: "openai", model: "m" })).rejects.toThrow(
      NonRetryableError,
    );
    const dropped = agentReturning([new Error("dropped")]).agent;
    await expect(run(dropped, { provider: "openai", model: "m" })).rejects.not.toThrow(
      NonRetryableError,
    );
  });

  it("never calls a model it cannot price", async () => {
    // The gap is reported at publish time and enforced before any spending.
    const { agent, requests } = agentReturning([text("x")]);
    const config = agent.configSchema.parse({ provider: "openai", model: "mystery" });
    const wiring = { upstream: new Set<string>(), downstream: new Set<string>() };
    expect(agent.check?.(config, wiring)).toEqual(['no price is configured for model "mystery"']);
    await expect(run(agent, config)).rejects.toThrow(NonRetryableError);
    expect(requests).toEqual([]);
  });
});

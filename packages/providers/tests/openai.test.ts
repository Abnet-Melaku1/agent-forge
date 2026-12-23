import { describe, expect, it } from "vitest";

import { createOpenAiProvider, ProviderRejectedError } from "../src/index.ts";
import { collect, failingApi, streamingApi } from "./support.ts";

const chunk = (delta: object, finish_reason: string | null = null) => ({
  id: "c",
  object: "chat.completion.chunk",
  created: 0,
  model: "m",
  choices: [{ index: 0, delta, finish_reason }],
});
const usage = {
  ...chunk({}),
  choices: [],
  usage: {
    prompt_tokens: 12,
    completion_tokens: 4,
    total_tokens: 16,
    prompt_tokens_details: { cached_tokens: 8 },
  },
};
const answer = [chunk({ content: "Hel" }), chunk({ content: "lo" }), chunk({}, "stop"), usage];

const request = {
  model: "m",
  system: null,
  prompt: "hi",
  maxTokens: null,
  temperature: null,
  signal: new AbortController().signal,
};
const provider = (fetch: typeof globalThis.fetch) =>
  createOpenAiProvider({ apiKey: "test", fetch, maxRetries: 0 });

describe("openai provider", () => {
  it("streams text and reads usage from the final chunk", async () => {
    // Cached tokens are part of the prompt total and reported separately for pricing.
    const { events, error } = await collect(provider(streamingApi(answer).fetch).stream(request));
    expect(error).toBeUndefined();
    expect(events).toEqual([
      { kind: "text", text: "Hel" },
      { kind: "text", text: "lo" },
      { kind: "usage", usage: { inputTokens: 12, cachedInputTokens: 8, outputTokens: 4 } },
    ]);
  });

  it("sends only the settings that were chosen", async () => {
    // Reasoning models reject a temperature, so it is sent only when set.
    const api = streamingApi(answer);
    await collect(provider(api.fetch).stream(request));
    await collect(
      provider(api.fetch).stream({ ...request, system: "be brief", maxTokens: 50, temperature: 0 }),
    );
    const base = { model: "m", stream: true, stream_options: { include_usage: true } };
    expect(api.requests).toEqual([
      { ...base, messages: [{ role: "user", content: "hi" }] },
      {
        ...base,
        messages: [
          { role: "system", content: "be brief" },
          { role: "user", content: "hi" },
        ],
        max_completion_tokens: 50,
        temperature: 0,
      },
    ]);
  });

  it("rejects filtered content but still reports its usage", async () => {
    // Filtered output is not an answer.
    const api = streamingApi([chunk({}, "content_filter"), usage]);
    const { events, error } = await collect(provider(api.fetch).stream(request));
    expect(error).toBeInstanceOf(ProviderRejectedError);
    expect(events).toHaveLength(1);
  });

  it.each([
    [400, true],
    [401, true],
    [429, false],
    [500, false],
  ])("treats HTTP %i as permanent: %s", async (status, permanent) => {
    // Bad requests and credentials cannot succeed on retry; overload can.
    const { error } = await collect(provider(failingApi(status)).stream(request));
    expect(error).toBeInstanceOf(Error);
    expect(error instanceof ProviderRejectedError).toBe(permanent);
  });
});

describe("credentials", () => {
  it("are needed only when a call is made", async () => {
    // The API process validates graphs without holding any provider key.
    const keyless = createOpenAiProvider({});
    const { error } = await collect(keyless.stream(request));
    expect(error).toBeInstanceOf(ProviderRejectedError);
    expect((error as Error).message).toContain("OpenAI API key");
  });
});

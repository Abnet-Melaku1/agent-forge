import { describe, expect, it } from "vitest";

import { createAnthropicProvider, ProviderRejectedError } from "../src/index.ts";
import { collect, failingApi, streamingApi } from "./support.ts";

const start = {
  type: "message_start",
  message: {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "m",
    content: [],
    stop_reason: null,
    usage: {
      input_tokens: 10,
      cache_creation_input_tokens: 2,
      cache_read_input_tokens: 3,
      output_tokens: 1,
    },
  },
};
const text = (value: string) => ({
  type: "content_block_delta",
  index: 0,
  delta: { type: "text_delta", text: value },
});
const answer = [
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  text("Hel"),
  text("lo"),
  { type: "content_block_stop", index: 0 },
];
const end = (stop_reason: string) => [
  { type: "message_delta", delta: { stop_reason }, usage: { output_tokens: 7 } },
  { type: "message_stop" },
];

const request = {
  model: "m",
  system: null,
  prompt: "hi",
  maxTokens: null,
  effort: null,
  signal: new AbortController().signal,
};
const provider = (fetch: typeof globalThis.fetch) =>
  createAnthropicProvider({ apiKey: "test", fetch, maxRetries: 0 });

describe("anthropic provider", () => {
  it("streams text and cumulative usage", async () => {
    // Input tokens include cached ones, and usage is known from the first event on.
    const api = streamingApi([start, ...answer, ...end("end_turn")]);
    const { events, error } = await collect(provider(api.fetch).stream(request));
    expect(error).toBeUndefined();
    expect(events).toEqual([
      { kind: "usage", usage: { inputTokens: 15, cachedInputTokens: 3, outputTokens: 1 } },
      { kind: "text", text: "Hel" },
      { kind: "text", text: "lo" },
      { kind: "usage", usage: { inputTokens: 15, cachedInputTokens: 3, outputTokens: 7 } },
    ]);
  });

  it("sends only the settings that were chosen", async () => {
    // Unset options are omitted, and sampling parameters are never sent.
    const api = streamingApi([start, ...answer, ...end("end_turn")]);
    await collect(provider(api.fetch).stream(request));
    await collect(
      provider(api.fetch).stream({ ...request, system: "be brief", maxTokens: 50, effort: "low" }),
    );
    const messages = [{ role: "user", content: "hi" }];
    expect(api.requests).toEqual([
      { model: "m", max_tokens: 64000, messages, stream: true },
      {
        model: "m",
        max_tokens: 50,
        messages,
        stream: true,
        system: "be brief",
        output_config: { effort: "low" },
      },
    ]);
  });

  it("rejects a refusal but still reports its usage", async () => {
    // A refusal arrives as HTTP 200 and must not pass as a normal answer.
    const api = streamingApi([start, ...end("refusal")]);
    const { events, error } = await collect(provider(api.fetch).stream(request));
    expect(error).toBeInstanceOf(ProviderRejectedError);
    expect(events.at(-1)).toMatchObject({ kind: "usage", usage: { outputTokens: 7 } });
  });

  it.each([
    [400, true],
    [401, true],
    [404, true],
    [429, false],
    [529, false],
  ])("treats HTTP %i as permanent: %s", async (status, permanent) => {
    // Bad requests and credentials cannot succeed on retry; overload can.
    const { error } = await collect(provider(failingApi(status)).stream(request));
    expect(error).toBeInstanceOf(Error);
    expect(error instanceof ProviderRejectedError).toBe(permanent);
  });

  it("keeps what it received when the connection drops", async () => {
    // Usage reported before a dropped connection has been billed.
    const api = streamingApi([start], { drop: true });
    const { events, error } = await collect(provider(api.fetch).stream(request));
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ProviderRejectedError);
    expect(events).toHaveLength(1);
  });
});

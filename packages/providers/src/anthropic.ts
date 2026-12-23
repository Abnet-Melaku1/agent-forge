import Anthropic from "@anthropic-ai/sdk";

import {
  type AnthropicRequest,
  classifyError,
  type CompletionEvent,
  type Provider,
  type ProviderOptions,
  ProviderRejectedError,
  type TokenUsage,
} from "./provider.ts";

/** The API requires a limit; this one is accepted by every current model. */
const DEFAULT_MAX_TOKENS = 64_000;

export function createAnthropicProvider(options: ProviderOptions): Provider<AnthropicRequest> {
  let client: Anthropic | undefined;
  const connect = (): Anthropic => {
    if (!options.apiKey) throw new ProviderRejectedError("no Anthropic API key is configured");
    return (client ??= new Anthropic(options));
  };

  return {
    async *stream(request): AsyncGenerator<CompletionEvent> {
      try {
        yield* streamMessage(connect(), request);
      } catch (error) {
        if (!(error instanceof Anthropic.APIError)) throw error;
        throw classifyError(error, error.status as number | undefined);
      }
    },
  };
}

async function* streamMessage(
  client: Anthropic,
  { model, system, prompt, maxTokens, effort, signal }: AnthropicRequest,
): AsyncGenerator<CompletionEvent> {
  const stream = client.messages.stream(
    {
      model,
      max_tokens: maxTokens ?? DEFAULT_MAX_TOKENS,
      messages: [{ role: "user", content: prompt }],
      ...(system && { system }),
      ...(effort && { output_config: { effort } }),
    },
    { signal },
  );

  let usage: TokenUsage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
  let refused = false;
  for await (const event of stream) {
    if (event.type === "message_start") {
      const reported = event.message.usage;
      const cached = reported.cache_read_input_tokens ?? 0;
      usage = {
        inputTokens: reported.input_tokens + (reported.cache_creation_input_tokens ?? 0) + cached,
        cachedInputTokens: cached,
        outputTokens: reported.output_tokens,
      };
      yield { kind: "usage", usage };
    } else if (event.type === "message_delta") {
      usage = { ...usage, outputTokens: event.usage.output_tokens };
      yield { kind: "usage", usage };
      refused = event.delta.stop_reason === "refusal";
    } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      yield { kind: "text", text: event.delta.text };
    }
  }
  if (refused) throw new ProviderRejectedError("the model refused this request");
}

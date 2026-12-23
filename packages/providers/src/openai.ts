import OpenAI from "openai";

import {
  classifyError,
  type CompletionEvent,
  type OpenAiRequest,
  type Provider,
  type ProviderOptions,
  ProviderRejectedError,
} from "./provider.ts";

export function createOpenAiProvider(options: ProviderOptions): Provider<OpenAiRequest> {
  let client: OpenAI | undefined;
  const connect = (): OpenAI => {
    if (!options.apiKey) throw new ProviderRejectedError("no OpenAI API key is configured");
    return (client ??= new OpenAI(options));
  };

  return {
    async *stream(request): AsyncGenerator<CompletionEvent> {
      try {
        yield* streamChat(connect(), request);
      } catch (error) {
        if (!(error instanceof OpenAI.APIError)) throw error;
        throw classifyError(error, error.status as number | undefined);
      }
    },
  };
}

/** Usage arrives only in the last chunk, so an interrupted request reports none. */
async function* streamChat(
  client: OpenAI,
  { model, system, prompt, maxTokens, temperature, signal }: OpenAiRequest,
): AsyncGenerator<CompletionEvent> {
  const stream = await client.chat.completions.create(
    {
      model,
      messages: [
        ...(system ? [{ role: "system" as const, content: system }] : []),
        { role: "user", content: prompt },
      ],
      stream: true,
      stream_options: { include_usage: true },
      ...(maxTokens !== null && { max_completion_tokens: maxTokens }),
      ...(temperature !== null && { temperature }),
    },
    { signal },
  );

  let filtered = false;
  for await (const { choices, usage } of stream) {
    const choice = choices[0];
    if (choice?.delta.content) yield { kind: "text", text: choice.delta.content };
    if (choice?.finish_reason === "content_filter") filtered = true;
    if (usage) {
      yield {
        kind: "usage",
        usage: {
          inputTokens: usage.prompt_tokens,
          cachedInputTokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
          outputTokens: usage.completion_tokens,
        },
      };
    }
  }
  if (filtered) throw new ProviderRejectedError("the response was blocked by the content filter");
}

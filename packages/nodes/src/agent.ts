import { type NodeExecutor, NonRetryableError } from "@agentforge/engine";
import {
  type CompletionEvent,
  type PriceList,
  ProviderRejectedError,
  type Providers,
} from "@agentforge/providers";
import { type AgentConfig, agentConfigSchema, type JsonValue } from "@agentforge/schemas";

import { toText } from "./template.ts";

export interface AgentDependencies {
  providers: Providers;
  prices: PriceList;
}

/** Sends its inputs to a language model and outputs the full reply. */
export function createAgentExecutor({
  providers,
  prices,
}: AgentDependencies): NodeExecutor<AgentConfig> {
  const priceIssues = (model: string): string[] =>
    prices.has(model) ? [] : [`no price is configured for model "${model}"`];

  return {
    type: "agent",
    role: "agent",
    configSchema: agentConfigSchema,
    check: ({ model }) => priceIssues(model),

    async *execute({ config, inputs, signal }) {
      const { model } = config;
      const [issue] = priceIssues(model);
      if (issue) throw new NonRetryableError(issue);

      let reply = "";
      try {
        for await (const event of complete(providers, config, buildPrompt(inputs), signal)) {
          if (event.kind === "text") {
            reply += event.text;
            yield { kind: "token", text: event.text };
          } else {
            const { usage } = event;
            yield {
              kind: "usage",
              tokens_in: usage.inputTokens,
              tokens_out: usage.outputTokens,
              cost_cents: prices.costCents(model, usage),
            };
          }
        }
      } catch (error) {
        if (!(error instanceof ProviderRejectedError)) throw error;
        throw new NonRetryableError(error.message, { cause: error });
      }

      if (!reply) throw new Error("the model returned no text; max_tokens may be too low");
      yield { kind: "output", value: reply };
    },
  };
}

function complete(
  providers: Providers,
  config: AgentConfig,
  prompt: string,
  signal: AbortSignal,
): AsyncIterable<CompletionEvent> {
  const { model, system_prompt: system, max_tokens: maxTokens } = config;
  const request = { model, system, prompt, maxTokens, signal };
  return config.provider === "anthropic"
    ? providers.anthropic.stream({ ...request, effort: config.effort })
    : providers.openai.stream({ ...request, temperature: config.temperature });
}

function buildPrompt(inputs: Record<string, JsonValue>): string {
  const parts = Object.entries(inputs).map(([id, value]) => `Inputs from ${id}:\n${toText(value)}`);
  return parts.join("\n\n") || "Execute step.";
}

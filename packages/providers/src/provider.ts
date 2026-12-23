export interface TokenUsage {
  /** All prompt tokens, cached ones included. */
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

export type CompletionEvent =
  | { kind: "text"; text: string }
  /** Totals so far. Each one replaces the last. */
  | { kind: "usage"; usage: TokenUsage };

export interface CompletionRequest {
  model: string;
  system: string | null;
  prompt: string;
  /** Null uses the provider's default. */
  maxTokens: number | null;
  signal: AbortSignal;
}

export interface AnthropicRequest extends CompletionRequest {
  effort: "low" | "medium" | "high" | "xhigh" | "max" | null;
}

export interface OpenAiRequest extends CompletionRequest {
  temperature: number | null;
}

/** Streams one completion. Usage is reported before any error, so billed tokens are not lost. */
export interface Provider<R extends CompletionRequest> {
  stream(request: R): AsyncIterable<CompletionEvent>;
}

export interface Providers {
  anthropic: Provider<AnthropicRequest>;
  openai: Provider<OpenAiRequest>;
}

export interface ProviderOptions {
  /** Checked on the first call, so processes that never call a model need no key. */
  apiKey?: string;
  fetch?: typeof fetch;
  maxRetries?: number;
}

/** The provider will not answer this request, however often it is sent. */
export class ProviderRejectedError extends Error {
  override name = "ProviderRejectedError";
}

const RETRYABLE_CLIENT_ERRORS = new Set([408, 409, 429]);

/** Turns permanent HTTP failures into a ProviderRejectedError and leaves other errors alone. */
export function classifyError(error: unknown, status: number | undefined): unknown {
  if (status === undefined || status < 400 || status >= 500) return error;
  if (RETRYABLE_CLIENT_ERRORS.has(status) || !(error instanceof Error)) return error;
  return new ProviderRejectedError(error.message, { cause: error });
}

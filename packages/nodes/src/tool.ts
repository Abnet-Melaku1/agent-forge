import { type NodeExecutor, NonRetryableError } from "@agentforge/engine";
import { type JsonValue, type ToolConfig, toolConfigSchema } from "@agentforge/schemas";
import { type Agent, fetch, type Response } from "undici";

import { createPublicOnlyAgent, PrivateAddressError } from "./private-network.ts";
import { renderTemplate } from "./template.ts";

export interface ToolOptions {
  /** Hosts the http tool may reach although they are private, for example in development. */
  allowedPrivateHosts?: Iterable<string>;
  /** Largest response the http tool accepts. */
  maxResponseBytes?: number;
}

type HttpConfig = Extract<ToolConfig, { tool_type: "http" }>;

const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

/** Performs a search or an HTTP request. */
export function createToolExecutor(options: ToolOptions): NodeExecutor<ToolConfig> {
  const agent = createPublicOnlyAgent(options.allowedPrivateHosts ?? []);
  const maxBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;

  return {
    type: "tool",
    role: "tool",
    configSchema: toolConfigSchema,
    async *execute({ config, inputs, signal }) {
      if (config.tool_type === "search") {
        const query = renderTemplate(config.search_query_template, inputs);
        const value = `Mock search results: no search provider is configured. Query: "${query}"`;
        yield { kind: "output", value };
        return;
      }
      const response = await send(config, inputs, signal, agent);
      yield { kind: "token", text: `HTTP ${String(response.status)}\n` };
      yield { kind: "output", value: await readBody(response, maxBytes) };
    },
  };
}

async function send(
  config: HttpConfig,
  inputs: Record<string, JsonValue>,
  signal: AbortSignal,
  dispatcher: Agent,
): Promise<Response> {
  const url = URL.parse(renderTemplate(config.http_url, inputs));
  if (!url || !["http:", "https:"].includes(url.protocol)) {
    throw new NonRetryableError("http_url did not produce a valid http or https URL");
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: config.http_method,
      headers: config.http_headers,
      body: config.http_body_template ? renderTemplate(config.http_body_template, inputs) : null,
      signal,
      dispatcher,
    });
  } catch (error) {
    signal.throwIfAborted();
    // fetch hides the actual problem in `cause`.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    if (cause instanceof PrivateAddressError) throw new NonRetryableError(cause.message);
    throw new Error(`request failed: ${cause instanceof Error ? cause.message : String(cause)}`, {
      cause: error,
    });
  }

  if (!response.ok) {
    await response.body?.cancel();
    const { status } = response;
    const temporary = status >= 500 || status === 408 || status === 429;
    throw new (temporary ? Error : NonRetryableError)(`HTTP ${String(status)}`);
  }
  return response;
}

async function readBody(response: Response, maxBytes: number): Promise<JsonValue> {
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for await (const chunk of response.body ?? []) {
    const bytes = chunk as Uint8Array;
    size += bytes.byteLength;
    if (size > maxBytes) {
      throw new NonRetryableError(`the response is larger than ${String(maxBytes)} bytes`);
    }
    text += decoder.decode(bytes, { stream: true });
  }
  text += decoder.decode();

  if (!/^application\/(.+\+)?json\b/i.test(response.headers.get("content-type") ?? "")) return text;
  try {
    return JSON.parse(text) as JsonValue;
  } catch {
    // Mislabelled content is still usable as text.
    return text;
  }
}

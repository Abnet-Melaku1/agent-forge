import type { CompletionEvent } from "../src/index.ts";

export interface FakeApi {
  fetch: typeof fetch;
  /** Parsed JSON bodies of the requests received. */
  requests: Record<string, unknown>[];
}

/** Answers every request with the given server-sent events, so no test touches the network. */
export function streamingApi(events: object[], options: { drop?: boolean } = {}): FakeApi {
  const requests: Record<string, unknown>[] = [];
  const encoder = new TextEncoder();
  return {
    requests,
    fetch: (_url, init) => {
      requests.push(JSON.parse(init?.body as string) as Record<string, unknown>);
      const queue = [...events];
      const body = new ReadableStream<Uint8Array>({
        // One event per read: failing the stream would discard anything still buffered.
        pull(controller) {
          const event = queue.shift();
          if (event) {
            const name = "type" in event ? `event: ${String(event.type)}\n` : "";
            controller.enqueue(encoder.encode(`${name}data: ${JSON.stringify(event)}\n\n`));
          } else if (options.drop) {
            controller.error(new Error("connection dropped"));
          } else {
            controller.close();
          }
        },
      });
      return Promise.resolve(
        new Response(body, { headers: { "content-type": "text/event-stream" } }),
      );
    },
  };
}

export const failingApi =
  (status: number): typeof fetch =>
  () =>
    Promise.resolve(Response.json({ error: { type: "x", message: "nope" } }, { status }));

/** Reads a stream to its end, keeping what arrived before any error. */
export async function collect(
  stream: AsyncIterable<CompletionEvent>,
): Promise<{ events: CompletionEvent[]; error: unknown }> {
  const events: CompletionEvent[] = [];
  try {
    for await (const event of stream) events.push(event);
  } catch (error) {
    return { events, error };
  }
  return { events, error: undefined };
}

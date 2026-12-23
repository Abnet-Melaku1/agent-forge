import { createServer, type Server } from "node:http";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

interface ModelRequest {
  messages: { content: string }[];
}

/**
 * Stands in for the OpenAI and Anthropic APIs, so the tests need no keys and cost nothing. The
 * answer repeats the prompt. "[hang]" in the prompt never finishes; "[refuse]" is rejected.
 */
export async function startFakeModels(port: number): Promise<Server> {
  const server = createServer((request, response) => {
    void (async () => {
      const { messages } = JSON.parse(await text(request)) as ModelRequest;
      const prompt = messages.at(-1)?.content ?? "";
      if (prompt.includes("[refuse]")) {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { type: "invalid", message: "prompt refused" } }));
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      const openai = request.url?.includes("chat/completions") ?? false;
      const send = (event: object): void => {
        const name = "type" in event ? `event: ${String(event.type)}\n` : "";
        response.write(`${name}data: ${JSON.stringify(event)}\n\n`);
      };
      const words = ["You ", "asked: ", prompt.slice(-60)];
      const reply = openai ? openAiReply(words) : anthropicReply(words);
      for (const event of reply) {
        send(event);
        await sleep(50);
        if (prompt.includes("[hang]")) await sleep(600_000, undefined, { ref: false });
      }
      if (openai) response.write("data: [DONE]\n\n");
      response.end();
    })();
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return server;
}

function openAiReply(words: string[]): object[] {
  const base = { id: "c", object: "chat.completion.chunk", created: 0, model: "fake" };
  const choice = (delta: object, finish_reason: string | null = null): object => ({
    ...base,
    choices: [{ index: 0, delta, finish_reason }],
  });
  const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
  return [
    ...words.map((content) => choice({ content })),
    choice({}, "stop"),
    { ...base, choices: [], usage },
  ];
}

function anthropicReply(words: string[]): object[] {
  const message = { id: "m", type: "message", role: "assistant", model: "fake", content: [] };
  return [
    {
      type: "message_start",
      message: { ...message, stop_reason: null, usage: { input_tokens: 200, output_tokens: 1 } },
    },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    ...words.map((word) => ({
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: word },
    })),
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 30 } },
    { type: "message_stop" },
  ];
}

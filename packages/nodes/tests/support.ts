import { type NodeContext, type NodeExecutor } from "@agentforge/engine";
import type { JsonValue, NodeEvent } from "@agentforge/schemas";

/** Parses the config and runs the executor, as the engine would. */
export async function run<C>(
  executor: NodeExecutor<C>,
  config: unknown,
  inputs: Record<string, JsonValue> = {},
  signal: AbortSignal = new AbortController().signal,
): Promise<{ events: NodeEvent[]; output: JsonValue | undefined }> {
  const ctx: NodeContext<C> = {
    nodeId: "n",
    config: executor.configSchema.parse(config),
    inputs,
    signal,
  };
  const events: NodeEvent[] = [];
  for await (const event of executor.execute(ctx)) events.push(event);
  const last = events.findLast((event) => event.kind === "output");
  return { events, output: last?.value };
}

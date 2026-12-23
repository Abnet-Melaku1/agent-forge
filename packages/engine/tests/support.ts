import {
  type Edge,
  graphSchema,
  type Graph,
  type NodeEvent,
  type RunEvent,
} from "@agentforge/schemas";
import { z } from "zod";

import { type NodeContext, type NodeExecutor, NodeRegistry } from "../src/index.ts";

type NodeInput = z.input<typeof graphSchema>["nodes"][number];

/** Builds a graph from node ids or partial nodes, and "a>b" edge strings. */
export function graph(
  nodes: (string | (Partial<NodeInput> & { id: string }))[],
  edges: string[] = [],
): Graph {
  return graphSchema.parse({
    nodes: nodes.map((node) => ({
      type: "collect",
      role: "tool",
      ...(typeof node === "string" ? { id: node } : node),
    })),
    edges: edges.map((edge): Edge => {
      const [source = "", target = ""] = edge.split(">");
      return { source, target };
    }),
  });
}

const output = (value: Extract<NodeEvent, { kind: "output" }>["value"]): NodeEvent => ({
  kind: "output",
  value,
});

function executor(
  type: string,
  execute: (ctx: NodeContext<Record<string, never>>) => AsyncIterable<NodeEvent>,
): NodeExecutor<Record<string, never>> {
  return { type, role: "tool", configSchema: z.strictObject({}), execute };
}

/** Emits its inputs as output. */
export const collect = executor("collect", async function* (ctx) {
  await Promise.resolve();
  yield output(ctx.inputs);
});

/** Always throws. */
// eslint-disable-next-line require-yield
export const boom = executor("boom", async function* () {
  await Promise.resolve();
  throw new Error("kaboom");
});

/** Never settles and ignores its abort signal. */
export const hang = executor("hang", async function* () {
  await new Promise(() => undefined);
  yield output(null);
});

/** Streams two tokens, then reports usage. */
export const talk = executor("talk", async function* () {
  await Promise.resolve();
  yield { kind: "token", text: "he" };
  yield { kind: "token", text: "y" };
  yield { kind: "usage", tokens_in: 3, tokens_out: 2, cost_cents: 0.25 };
  yield { kind: "output", value: "hey" };
});

/** Reports growing usage, then fails in the way it is told to. */
export function spend(fail: () => Promise<never>): NodeExecutor<Record<string, never>> {
  return executor("spend", async function* () {
    yield { kind: "usage", tokens_in: 9, tokens_out: 1, cost_cents: 0.5 };
    yield { kind: "usage", tokens_in: 9, tokens_out: 4, cost_cents: 1.5 };
    await fail();
  });
}

/** Fails until its nth attempt. */
export function flaky(succeedOn: number): NodeExecutor<Record<string, never>> {
  let calls = 0;
  return executor("flaky", async function* () {
    await Promise.resolve();
    calls += 1;
    if (calls < succeedOn) throw new Error(`fail ${String(calls)}`);
    yield output(calls);
  });
}

const routeConfigSchema = z.strictObject({ to: z.json() });

/** Selects the configured target. */
export const route: NodeExecutor<z.infer<typeof routeConfigSchema>> = {
  type: "route",
  role: "router",
  configSchema: routeConfigSchema,
  async *execute(ctx) {
    await Promise.resolve();
    yield output({ selected_route: ctx.config.to });
  },
};

export function registryOf(...extra: NodeExecutor<unknown>[]): NodeRegistry {
  const registry = new NodeRegistry();
  const all: NodeExecutor<unknown>[] = [collect, boom, hang, talk, route, ...extra];
  for (const item of all) registry.register(item);
  return registry;
}

export async function drain(events: AsyncIterable<RunEvent>): Promise<RunEvent[]> {
  const seen: RunEvent[] = [];
  for await (const event of events) seen.push(event);
  return seen;
}

/** Compact event trace, e.g. "a:started". */
export function trace(events: RunEvent[]): string[] {
  return events.map((event) => {
    switch (event.kind) {
      case "run_started":
        return "run:started";
      case "run_finished":
        return `run:${event.status}`;
      case "node_started":
        return `${event.node_id}:started`;
      case "node_token":
        return `${event.node_id}:token`;
      case "node_finished":
        return `${event.node_id}:${event.status}`;
    }
  });
}

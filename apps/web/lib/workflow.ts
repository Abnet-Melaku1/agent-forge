import prices from "@agentforge/providers/prices.json";
import {
  type AgentConfig,
  agentConfigSchema,
  type ConstantConfig,
  constantConfigSchema,
  type Edge,
  type Graph,
  type Node,
  type NodeRole,
  type OutputConfig,
  outputConfigSchema,
  type RouterConfig,
  routerConfigSchema,
  type ToolConfig,
  toolConfigSchema,
} from "@agentforge/schemas";

export interface Position {
  x: number;
  y: number;
}

type NodeBase = Omit<Node, "type" | "config" | "position"> & { position: Position };

type TypedConfig =
  | { type: "constant"; config: ConstantConfig }
  | { type: "agent"; config: AgentConfig }
  | { type: "tool"; config: ToolConfig }
  | { type: "router"; config: RouterConfig }
  | { type: "output"; config: OutputConfig };

/** A node on the canvas, with the config that is sent to the backend. */
export type CanvasNode = NodeBase & TypedConfig;

export interface CanvasGraph {
  nodes: CanvasNode[];
  edges: Edge[];
}

const RELIABILITY = { timeout_seconds: null, retry_attempts: 0, retry_backoff_factor: 2 };

export const WORKFLOW_NAME = "CORE_ORCHESTRATOR_V2";

/** The cheapest Claude model. Better ones are one click away in the inspector. */
const DEFAULT_MODEL = "claude-haiku-5-5";

const PLANNER_PROMPT = `You are a highly analytical orchestrator.
Your task is to decompose user queries into a set of sequential search steps.

CONSTRAINTS:
1. Always prioritize factual sources.
2. Cross-reference results from multiple search nodes.`;

const sampleNodes: CanvasNode[] = [
  {
    id: "USER_QUERY",
    ...RELIABILITY,
    position: { x: 40, y: 20 },
    role: "source",
    type: "constant",
    config: { value: "Summarize the main AI safety trends." },
  },
  {
    id: "PLANNER_LM",
    ...RELIABILITY,
    position: { x: 320, y: 200 },
    role: "agent",
    type: "agent",
    config: {
      provider: "anthropic",
      model: DEFAULT_MODEL,
      system_prompt: PLANNER_PROMPT,
      max_tokens: 1024,
      effort: "low",
    },
  },
  {
    id: "SEARCH_API",
    ...RELIABILITY,
    position: { x: 620, y: 200 },
    role: "tool",
    type: "tool",
    config: { tool_type: "search", search_query_template: "{PLANNER_LM}" },
  },
  {
    id: "CRITIC_LM",
    ...RELIABILITY,
    position: { x: 910, y: 300 },
    role: "agent",
    type: "agent",
    config: {
      provider: "anthropic",
      model: DEFAULT_MODEL,
      system_prompt:
        "Verification agent. Cross-check the plan against the retrieved sources and flag low-confidence claims.",
      max_tokens: 1024,
      effort: "low",
    },
  },
];

/** What a new user starts with. */
export const sampleGraph: CanvasGraph = {
  nodes: sampleNodes,
  edges: [
    { source: "USER_QUERY", target: "PLANNER_LM" },
    { source: "PLANNER_LM", target: "SEARCH_API" },
    { source: "SEARCH_API", target: "CRITIC_LM" },
  ],
};

/** The backend refuses models without a price, so only those are offered. */
export const MODEL_OPTIONS = Object.keys(prices);

/** Switches the model. Tuning settings are reset, because models do not accept the same ones. */
export function changeModel(config: AgentConfig, model: string): AgentConfig {
  const { system_prompt, max_tokens } = config;
  const base = { model, system_prompt, max_tokens };
  return model.startsWith("claude")
    ? { provider: "anthropic", ...base, effort: null }
    : { provider: "openai", ...base, temperature: null };
}

/** Something that can be added to the canvas. */
export interface NodeKind {
  label: string;
  role: NodeRole;
  /** Start of the generated node ids. */
  prefix: string;
  create: () => TypedConfig;
}

export const NODE_KINDS: readonly NodeKind[] = [
  {
    label: "Constant",
    role: "source",
    prefix: "SOURCE",
    create: () => ({ type: "constant", config: { value: "" } }),
  },
  {
    label: "Agent",
    role: "agent",
    prefix: "AGENT",
    create: () => ({
      type: "agent",
      config: {
        provider: "anthropic",
        model: DEFAULT_MODEL,
        system_prompt: null,
        max_tokens: 4096,
        effort: null,
      },
    }),
  },
  {
    label: "Search",
    role: "tool",
    prefix: "SEARCH",
    create: () => ({
      type: "tool",
      config: { tool_type: "search", search_query_template: "{input}" },
    }),
  },
  {
    label: "HTTP request",
    role: "tool",
    prefix: "HTTP",
    create: () => ({
      type: "tool",
      config: {
        tool_type: "http",
        http_url: "",
        http_method: "GET",
        http_headers: {},
        http_body_template: null,
      },
    }),
  },
  {
    label: "Router",
    role: "router",
    prefix: "ROUTER",
    create: () => ({ type: "router", config: { rules: [], default_target: null } }),
  },
  {
    label: "Output",
    role: "output",
    prefix: "OUTPUT",
    create: () => ({ type: "output", config: {} }),
  },
];

export const createNode = (kind: NodeKind, id: string, position: Position): CanvasNode => ({
  id,
  role: kind.role,
  position,
  ...RELIABILITY,
  ...kind.create(),
});

/** Whether an edge can be added. Refuses the cycles that the backend would refuse later. */
export function canConnect({ nodes, edges }: CanvasGraph, { source, target }: Edge): boolean {
  const from = nodes.find((node) => node.id === source);
  const to = nodes.find((node) => node.id === target);
  if (!from || !to || from.role === "output" || to.role === "source") return false;
  if (edges.some((edge) => edge.source === source && edge.target === target)) return false;
  // The edge closes a cycle if its source can already be reached from its target.
  const reached = new Set([target]);
  for (const id of reached) {
    for (const edge of edges) if (edge.source === id) reached.add(edge.target);
  }
  return !reached.has(source);
}

/** Nodes whose output this one can receive. Routers pass their own inputs on. */
export function inputsOf(graph: CanvasGraph, nodeId: string): string[] {
  const sources = graph.edges
    .filter((edge) => edge.target === nodeId)
    .flatMap(({ source }) =>
      graph.nodes.find((node) => node.id === source)?.role === "router"
        ? inputsOf(graph, source)
        : [source],
    );
  return [...new Set(sources)];
}

/** Why a node cannot have this id, or null if it can. */
export function idProblem(nodes: CanvasNode[], id: string): string | null {
  if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(id)) {
    return "Use up to 64 letters, digits, and underscores, starting with a letter.";
  }
  return nodes.some((node) => node.id === id) ? "Another node has this id." : null;
}

/** Renames a node in the edges, router rules, and templates that mention it, too. */
export function renameNode({ nodes, edges }: CanvasGraph, from: string, to: string): CanvasGraph {
  const rename = (id: string): string => (id === from ? to : id);
  const inTemplate = (text: string): string => text.replaceAll(`{${from}}`, `{${to}}`);

  const inConfig = (node: CanvasNode): CanvasNode => {
    if (node.type === "router") {
      const { rules, default_target } = node.config;
      return {
        ...node,
        config: {
          rules: rules.map((rule) => ({
            ...rule,
            input: rename(rule.input),
            target: rename(rule.target),
          })),
          default_target: default_target && rename(default_target),
        },
      };
    }
    if (node.type !== "tool") return node;
    const { config } = node;
    if (config.tool_type === "search") {
      const search_query_template = inTemplate(config.search_query_template);
      return { ...node, config: { ...config, search_query_template } };
    }
    return {
      ...node,
      config: {
        ...config,
        http_url: inTemplate(config.http_url),
        http_headers: Object.fromEntries(
          Object.entries(config.http_headers).map(([name, value]) => [name, inTemplate(value)]),
        ),
        http_body_template: config.http_body_template && inTemplate(config.http_body_template),
      },
    };
  };

  return {
    nodes: nodes.map((node) => ({ ...inConfig(node), id: rename(node.id) })),
    edges: edges.map(({ source, target }) => ({ source: rename(source), target: rename(target) })),
  };
}

/** Second line of a node card. */
export function subtitle(node: CanvasNode): string {
  switch (node.type) {
    case "agent":
      return node.config.model;
    case "tool":
      return node.config.tool_type;
    case "router": {
      const { length } = node.config.rules;
      return length === 1 ? "1 rule" : `${length} rules`;
    }
    case "constant":
    case "output":
      return node.type;
  }
}

export const toGraph = ({ nodes, edges }: CanvasGraph): Graph => ({
  nodes: nodes.map((node) => ({ ...node })),
  edges,
});

const configSchemas = {
  constant: constantConfigSchema,
  agent: agentConfigSchema,
  tool: toolConfigSchema,
  router: routerConfigSchema,
  output: outputConfigSchema,
};

/** Reads a saved draft. Fields that are still empty are fine; anything else invalid throws. */
export function fromGraph({ nodes, edges }: Graph): CanvasGraph {
  const parse = (node: Node, index: number): CanvasNode => {
    const { type, config, position = { x: index * 260, y: 40 } } = node;
    if (!Object.hasOwn(configSchemas, type)) {
      throw new Error(`Node "${node.id}" has the unknown type "${type}".`);
    }
    const result = configSchemas[type as CanvasNode["type"]].safeParse(config);
    if (!result.success && result.error.issues.some((issue) => issue.code !== "too_small")) {
      throw new Error(`Node "${node.id}" has settings the editor cannot read.`);
    }
    // The schema for this type has checked the config, so the pair matches.
    return { ...node, position, config: result.data ?? config } as CanvasNode;
  };
  return { nodes: nodes.map(parse), edges };
}

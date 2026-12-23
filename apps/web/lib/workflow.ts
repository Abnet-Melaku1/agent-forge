import prices from "@agentforge/providers/prices.json";
import type {
  AgentConfig,
  ConstantConfig,
  CreateWorkflowRequest,
  NodeRole,
  ToolConfig,
} from "@agentforge/schemas";

interface NodeBase {
  id: string;
  position: { x: number; y: number };
  role: NodeRole;
}

/** A node on the canvas, with the config that is sent to the backend. */
export type CanvasNode = NodeBase &
  (
    | { type: "constant"; config: ConstantConfig }
    | { type: "agent"; config: AgentConfig }
    | { type: "tool"; config: ToolConfig }
  );

export const WORKFLOW_NAME = "CORE_ORCHESTRATOR_V2";

const PLANNER_PROMPT = `You are a highly analytical orchestrator.
Your task is to decompose user queries into a set of sequential search steps.

CONSTRAINTS:
1. Always prioritize factual sources.
2. Cross-reference results from multiple search nodes.`;

export const initialNodes: CanvasNode[] = [
  {
    id: "USER_QUERY",
    position: { x: 40, y: 20 },
    role: "source",
    type: "constant",
    config: { value: "Summarize the main AI safety trends." },
  },
  {
    id: "PLANNER_LM",
    position: { x: 320, y: 200 },
    role: "agent",
    type: "agent",
    config: {
      provider: "openai",
      model: "gpt-4o",
      system_prompt: PLANNER_PROMPT,
      max_tokens: 1024,
      temperature: 0.7,
    },
  },
  {
    id: "SEARCH_API",
    position: { x: 620, y: 200 },
    role: "tool",
    type: "tool",
    config: { tool_type: "search", search_query_template: "{PLANNER_LM}" },
  },
  {
    id: "CRITIC_LM",
    position: { x: 910, y: 300 },
    role: "agent",
    type: "agent",
    config: {
      provider: "anthropic",
      model: "claude-sonnet-5",
      system_prompt:
        "Verification agent. Cross-check the plan against the retrieved sources and flag low-confidence claims.",
      max_tokens: 4096,
      effort: null,
    },
  },
];

export const edges = [
  { id: "e1", source: "USER_QUERY", target: "PLANNER_LM" },
  { id: "e2", source: "PLANNER_LM", target: "SEARCH_API" },
  { id: "e3", source: "SEARCH_API", target: "CRITIC_LM" },
];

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

/** Second line of a node card. */
export function subtitle(node: CanvasNode): string {
  switch (node.type) {
    case "agent":
      return node.config.model;
    case "tool":
      return node.config.tool_type;
    case "constant":
      return node.type;
  }
}

export function toGraph(nodes: CanvasNode[]): CreateWorkflowRequest["draft"] {
  return {
    nodes: nodes.map(({ id, type, role, config }) => ({
      id,
      type,
      role,
      config,
      timeout_seconds: null,
      retry_attempts: 0,
      retry_backoff_factor: 2,
    })),
    edges: edges.map(({ source, target }) => ({ source, target })),
  };
}

import { NodeRegistry } from "@agentforge/engine";

import { type AgentDependencies, createAgentExecutor } from "./agent.ts";
import { routerExecutor } from "./router.ts";
import { constantExecutor, outputExecutor } from "./simple.ts";
import { createToolExecutor, type ToolOptions } from "./tool.ts";

export interface RegistryDependencies extends AgentDependencies {
  tools?: ToolOptions;
}

/** A registry holding every built-in node type. */
export function createDefaultRegistry(dependencies: RegistryDependencies): NodeRegistry {
  const registry = new NodeRegistry();
  registry.register(constantExecutor);
  registry.register(createAgentExecutor(dependencies));
  registry.register(createToolExecutor(dependencies.tools ?? {}));
  registry.register(routerExecutor);
  registry.register(outputExecutor);
  return registry;
}

import type { Node } from "@agentforge/schemas";
import { z } from "zod";

import { DuplicateNodeTypeError, InvalidNodeConfigError, UnknownNodeTypeError } from "./errors.ts";
import type { NodeExecutor } from "./executor.ts";

/** Maps node type ids to executors. Lookups fail closed: unknown types throw. */
export class NodeRegistry {
  readonly #executors = new Map<string, NodeExecutor<unknown>>();

  register<C>(executor: NodeExecutor<C>): void {
    if (this.#executors.has(executor.type)) {
      throw new DuplicateNodeTypeError(`node type "${executor.type}" is already registered`);
    }
    this.#executors.set(executor.type, executor);
  }

  get(type: string): NodeExecutor<unknown> {
    const executor = this.#executors.get(type);
    if (!executor) throw new UnknownNodeTypeError(`no executor registered for node type "${type}"`);
    return executor;
  }

  /** Returns the node's executor together with its validated config. */
  resolve(node: Node): { executor: NodeExecutor<unknown>; config: unknown } {
    const executor = this.get(node.type);
    const parsed = executor.configSchema.safeParse(node.config);
    if (!parsed.success) {
      throw new InvalidNodeConfigError([
        { nodeId: node.id, message: z.prettifyError(parsed.error) },
      ]);
    }
    return { executor, config: parsed.data };
  }

  has(type: string): boolean {
    return this.#executors.has(type);
  }

  types(): string[] {
    return [...this.#executors.keys()].sort();
  }
}

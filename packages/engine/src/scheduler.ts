import type { CompiledGraph, CompiledNode } from "./compile.ts";
import { NodeAlreadyCompletedError, UnknownNodeError } from "./errors.ts";

export type Completion =
  /** `selectedTarget` is set by routers only: the one downstream node to enable, or null for none. */
  { status: "succeeded"; selectedTarget?: string | null } | { status: "failed" };

export interface Advance {
  /** Nodes that can run now. */
  ready: string[];
  /** Nodes that will never run, including everything skipped as a consequence. */
  skipped: string[];
}

/** What a settled node passes along an edge. `blocked` poisons a join; `disabled` does not. */
type EdgeState = "live" | "disabled" | "blocked";

/**
 * Tracks which nodes can run as others finish. It holds no I/O or timing state, so replaying
 * the same completions always rebuilds the same scheduler.
 */
export class RunScheduler {
  readonly #graph: CompiledGraph;
  readonly #settled = new Set<string>();
  readonly #routers = new Set<string>();
  /** For each node, the state of the incoming edges settled so far, keyed by upstream id. */
  readonly #incoming = new Map<string, Map<string, EdgeState>>();

  constructor(graph: CompiledGraph) {
    this.#graph = graph;
    for (const id of graph.order) this.#incoming.set(id, new Map());
  }

  start(): string[] {
    return this.#graph.order.filter((id) => this.#node(id).upstream.size === 0);
  }

  complete(nodeId: string, completion: Completion): Advance {
    this.#node(nodeId);
    if (this.#settled.has(nodeId)) {
      throw new NodeAlreadyCompletedError(`node "${nodeId}" was already completed`);
    }

    if (completion.status === "succeeded" && completion.selectedTarget !== undefined) {
      this.#routers.add(nodeId);
    }

    const advance: Advance = { ready: [], skipped: [] };
    this.#settle(nodeId, advance, (target) => {
      if (completion.status === "failed") return "blocked";
      const { selectedTarget } = completion;
      return selectedTarget === undefined || selectedTarget === target ? "live" : "disabled";
    });
    return advance;
  }

  /** Nodes whose output feeds this one. A router stands for its own inputs, which it passes on. */
  liveInputs(nodeId: string): string[] {
    const incoming = this.#incoming.get(nodeId) ?? new Map<string, EdgeState>();
    const live = [...this.#node(nodeId).upstream].filter((id) => incoming.get(id) === "live");
    return [...new Set(live.flatMap((id) => (this.#routers.has(id) ? this.liveInputs(id) : [id])))];
  }

  get isDone(): boolean {
    return this.#settled.size === this.#graph.nodes.size;
  }

  #settle(nodeId: string, advance: Advance, edgeState: (target: string) => EdgeState): void {
    const queue = [{ nodeId, edgeState }];
    for (const current of queue) {
      this.#settled.add(current.nodeId);
      for (const target of this.#node(current.nodeId).downstream) {
        const incoming = this.#incoming.get(target);
        incoming?.set(current.nodeId, current.edgeState(target));
        if (incoming?.size !== this.#node(target).upstream.size) continue;

        const states = [...incoming.values()];
        const blocked = states.includes("blocked");
        if (!blocked && states.includes("live")) {
          advance.ready.push(target);
        } else {
          advance.skipped.push(target);
          queue.push({ nodeId: target, edgeState: () => (blocked ? "blocked" : "disabled") });
        }
      }
    }
  }

  #node(nodeId: string): CompiledNode {
    const node = this.#graph.nodes.get(nodeId);
    if (!node) throw new UnknownNodeError(`node "${nodeId}" is not in the graph`);
    return node;
  }
}

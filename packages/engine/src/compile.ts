import type { Graph, Node } from "@agentforge/schemas";

import {
  DuplicateNodeError,
  GraphCycleError,
  InvalidNodeConfigError,
  type NodeConfigIssue,
  UnknownNodeError,
  UnknownNodeTypeError,
} from "./errors.ts";
import type { NodeRegistry } from "./registry.ts";

export interface CompiledNode {
  readonly node: Node;
  /** Distinct upstream node ids. */
  readonly upstream: ReadonlySet<string>;
  /** Distinct downstream node ids. */
  readonly downstream: ReadonlySet<string>;
}

export interface CompiledGraph {
  readonly nodes: ReadonlyMap<string, CompiledNode>;
  /** A deterministic topological order. */
  readonly order: readonly string[];
}

/** Checks the graph's structure and indexes it. Throws a GraphError if it is not a DAG. */
export function compileGraph(graph: Graph): CompiledGraph {
  const nodes = new Map<string, { node: Node; upstream: Set<string>; downstream: Set<string> }>();
  for (const node of graph.nodes) {
    if (nodes.has(node.id)) throw new DuplicateNodeError(`duplicate node id "${node.id}"`);
    nodes.set(node.id, { node, upstream: new Set(), downstream: new Set() });
  }

  for (const { source, target } of graph.edges) {
    const from = nodes.get(source);
    const to = nodes.get(target);
    if (!from || !to) {
      throw new UnknownNodeError(`edge "${source}" -> "${target}" references an unknown node`);
    }
    from.downstream.add(target);
    to.upstream.add(source);
  }

  // Kahn's algorithm; `order` doubles as the work queue.
  const pending = new Map([...nodes].map(([id, { upstream }]) => [id, upstream.size]));
  const order = [...nodes.keys()].filter((id) => pending.get(id) === 0).sort();
  for (const id of order) {
    for (const next of nodes.get(id)?.downstream ?? []) {
      const left = (pending.get(next) ?? 0) - 1;
      pending.set(next, left);
      if (left === 0) order.push(next);
    }
  }
  if (order.length !== nodes.size) {
    throw new GraphCycleError("graph contains a cycle; expected a DAG");
  }

  return { nodes, order };
}

/** Compiles a graph and checks every node's type and config, reporting all problems at once. */
export function validateGraph(graph: Graph, registry: NodeRegistry): CompiledGraph {
  const compiled = compileGraph(graph);
  const issues: NodeConfigIssue[] = [];
  const sourcesOf = (id: string): string[] =>
    [...(compiled.nodes.get(id)?.upstream ?? [])].flatMap((source) => {
      const type = compiled.nodes.get(source)?.node.type ?? "";
      const isRouter = registry.has(type) && registry.get(type).role === "router";
      return isRouter ? sourcesOf(source) : [source];
    });
  for (const { node, downstream } of compiled.nodes.values()) {
    try {
      const { executor, config } = registry.resolve(node);
      const wiring = { upstream: new Set(sourcesOf(node.id)), downstream };
      for (const message of executor.check?.(config, wiring) ?? []) {
        issues.push({ nodeId: node.id, message });
      }
    } catch (error) {
      if (error instanceof InvalidNodeConfigError) issues.push(...error.issues);
      else if (error instanceof UnknownNodeTypeError)
        issues.push({ nodeId: node.id, message: error.message });
      else throw error;
    }
  }
  if (issues.length > 0) throw new InvalidNodeConfigError(issues);
  return compiled;
}

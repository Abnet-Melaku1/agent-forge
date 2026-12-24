import type { Edge } from "@agentforge/schemas";
import { create } from "zustand";

import {
  canConnect,
  type CanvasGraph,
  type CanvasNode,
  createNode,
  idProblem,
  type NodeKind,
  type Position,
  renameNode,
  sampleGraph,
} from "@/lib/workflow";

/** Editor/canvas state. Kept separate from run/event state. */
interface CanvasState extends CanvasGraph {
  /** Graphs to go back to, latest last. */
  past: CanvasGraph[];
  /** Undone graphs, latest last. */
  future: CanvasGraph[];
  selectedNodeId: string | null;
  /** Shows another graph. */
  load: (graph: CanvasGraph) => void;
  select: (nodeId: string | null) => void;
  addNode: (kind: NodeKind, position: Position) => void;
  /** Replaces the node with the same id. */
  updateNode: (node: CanvasNode) => void;
  moveNode: (nodeId: string, position: Position) => void;
  /** Returns why the id cannot be used, or null if the node was renamed. */
  renameNode: (nodeId: string, newId: string) => string | null;
  removeNode: (nodeId: string) => void;
  /** Does nothing if the graph could not run with this edge. */
  connect: (edge: Edge) => void;
  disconnect: (edge: Edge) => void;
  undo: () => void;
  redo: () => void;
}

const STAGGER = 32;
export const UNDO_LIMIT = 100;
/** Changes of the same kind that follow each other this closely are undone together. */
export const MERGE_MS = 1000;

export const useCanvasStore = create<CanvasState>((set, get) => {
  let last = { kind: "", at: 0 };

  /** Applies a change that can be undone. Repeated ones, as in a drag, share a `kind`. */
  const change = (next: Partial<CanvasState>, kind = ""): void => {
    const { nodes, edges, past } = get();
    const merge = kind !== "" && kind === last.kind && Date.now() - last.at <= MERGE_MS;
    last = { kind, at: Date.now() };
    set({
      ...next,
      past: merge ? past : [...past, { nodes, edges }].slice(-UNDO_LIMIT),
      future: [],
    });
  };

  /** Shows a graph from the history. */
  const restore = (graph: CanvasGraph, history: Pick<CanvasState, "past" | "future">): void => {
    last = { kind: "", at: 0 };
    const { selectedNodeId } = get();
    const exists = graph.nodes.some((node) => node.id === selectedNodeId);
    set({ ...graph, ...history, selectedNodeId: exists ? selectedNodeId : null });
  };

  return {
    ...sampleGraph,
    past: [],
    future: [],
    selectedNodeId: null,
    load: ({ nodes, edges }) => restore({ nodes, edges }, { past: [], future: [] }),
    undo: () => {
      const { nodes, edges, past, future } = get();
      const graph = past.at(-1);
      if (graph) restore(graph, { past: past.slice(0, -1), future: [...future, { nodes, edges }] });
    },
    redo: () => {
      const { nodes, edges, past, future } = get();
      const graph = future.at(-1);
      if (graph) restore(graph, { past: [...past, { nodes, edges }], future: future.slice(0, -1) });
    },
    select: (nodeId) => set({ selectedNodeId: nodeId }),
    addNode: (kind, { x, y }) => {
      const { nodes } = get();
      let number = 1;
      while (nodes.some((node) => node.id === `${kind.prefix}_${number}`)) number += 1;
      const id = `${kind.prefix}_${number}`;
      let shift = 0;
      const taken = ({ position }: CanvasNode): boolean =>
        Math.abs(position.x - x - shift) < STAGGER && Math.abs(position.y - y - shift) < STAGGER;
      while (nodes.some(taken)) shift += STAGGER;
      const node = createNode(kind, id, { x: x + shift, y: y + shift });
      change({ nodes: [...nodes, node], selectedNodeId: id });
    },
    updateNode: (node) =>
      change(
        { nodes: get().nodes.map((other) => (other.id === node.id ? node : other)) },
        `edit ${node.id}`,
      ),
    moveNode: (nodeId, position) => {
      const current = get().nodes.find((node) => node.id === nodeId)?.position;
      if (!current || (current.x === position.x && current.y === position.y)) return;
      change(
        { nodes: get().nodes.map((node) => (node.id === nodeId ? { ...node, position } : node)) },
        `move ${nodeId}`,
      );
    },
    renameNode: (nodeId, newId) => {
      const { nodes, edges, selectedNodeId } = get();
      if (newId === nodeId) return null;
      const problem = idProblem(nodes, newId);
      if (problem) return problem;
      change({
        ...renameNode({ nodes, edges }, nodeId, newId),
        selectedNodeId: selectedNodeId === nodeId ? newId : selectedNodeId,
      });
      return null;
    },
    removeNode: (nodeId) => {
      const { nodes, edges, selectedNodeId } = get();
      if (!nodes.some((node) => node.id === nodeId)) return;
      change({
        nodes: nodes.filter((node) => node.id !== nodeId),
        edges: edges.filter(({ source, target }) => source !== nodeId && target !== nodeId),
        selectedNodeId: selectedNodeId === nodeId ? null : selectedNodeId,
      });
    },
    connect: ({ source, target }) => {
      const { edges } = get();
      if (canConnect(get(), { source, target })) change({ edges: [...edges, { source, target }] });
    },
    disconnect: ({ source, target }) => {
      const { edges } = get();
      const kept = edges.filter((edge) => edge.source !== source || edge.target !== target);
      if (kept.length < edges.length) change({ edges: kept });
    },
  };
});

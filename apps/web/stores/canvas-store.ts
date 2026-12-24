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
}

const STAGGER = 32;

export const useCanvasStore = create<CanvasState>((set, get) => ({
  ...sampleGraph,
  selectedNodeId: null,
  load: ({ nodes, edges }) => set({ nodes, edges, selectedNodeId: null }),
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
    set({ nodes: [...nodes, node], selectedNodeId: id });
  },
  updateNode: (node) =>
    set(({ nodes }) => ({ nodes: nodes.map((other) => (other.id === node.id ? node : other)) })),
  moveNode: (nodeId, position) =>
    set(({ nodes }) => ({
      nodes: nodes.map((node) => (node.id === nodeId ? { ...node, position } : node)),
    })),
  renameNode: (nodeId, newId) => {
    const { nodes, edges, selectedNodeId } = get();
    if (newId === nodeId) return null;
    const problem = idProblem(nodes, newId);
    if (problem) return problem;
    set({
      ...renameNode({ nodes, edges }, nodeId, newId),
      selectedNodeId: selectedNodeId === nodeId ? newId : selectedNodeId,
    });
    return null;
  },
  removeNode: (nodeId) =>
    set(({ nodes, edges, selectedNodeId }) => ({
      nodes: nodes.filter((node) => node.id !== nodeId),
      edges: edges.filter(({ source, target }) => source !== nodeId && target !== nodeId),
      selectedNodeId: selectedNodeId === nodeId ? null : selectedNodeId,
    })),
  connect: ({ source, target }) => {
    const { edges } = get();
    if (canConnect(get(), { source, target })) set({ edges: [...edges, { source, target }] });
  },
  disconnect: ({ source, target }) =>
    set(({ edges }) => ({
      edges: edges.filter((edge) => edge.source !== source || edge.target !== target),
    })),
}));

import { create } from "zustand";

import { type CanvasNode, initialNodes } from "@/lib/workflow";

/** Editor/canvas state. Kept separate from run/event state. */
interface CanvasState {
  nodes: CanvasNode[];
  selectedNodeId: string | null;
  select: (nodeId: string | null) => void;
  /** Replaces the node with the same id. */
  updateNode: (node: CanvasNode) => void;
}

export const useCanvasStore = create<CanvasState>((set) => ({
  nodes: initialNodes,
  selectedNodeId: "PLANNER_LM",
  select: (nodeId) => set({ selectedNodeId: nodeId }),
  updateNode: (node) =>
    set((state) => ({ nodes: state.nodes.map((other) => (other.id === node.id ? node : other)) })),
}));

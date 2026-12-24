"use client";

import type { Edge as WorkflowEdge } from "@agentforge/schemas";
import {
  Background,
  BackgroundVariant,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  ReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { type ReactElement, useCallback, useMemo, useState } from "react";

import { NodeCard } from "@/components/editor/node-card";
import { canConnect } from "@/lib/workflow";
import { useCanvasStore } from "@/stores/canvas-store";
import { useUiStore } from "@/stores/ui-store";

const nodeTypes = { afNode: NodeCard };
// Cards read their content from the canvas store, by id.
const NO_DATA = {};
const edgeId = ({ source, target }: WorkflowEdge): string => `${source}->${target}`;
const lineStyle = (selected: boolean): React.CSSProperties => ({
  stroke: selected ? "var(--af-accent)" : "var(--af-line-strong)",
  strokeWidth: selected ? 2 : 1.5,
});

/** Draws the graph in the canvas store, and turns gestures into changes to it. */
export function FlowCanvas(): ReactElement {
  const graphNodes = useCanvasStore((s) => s.nodes);
  const graphEdges = useCanvasStore((s) => s.edges);
  const selectedNodeId = useCanvasStore((s) => s.selectedNodeId);
  const showGrid = useUiStore((s) => s.showGrid);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  // React Flow hides a node until it gets back the size it measured.
  const [measured, setMeasured] = useState<Record<string, Node["measured"]>>({});

  const nodes = useMemo<Node[]>(
    () =>
      graphNodes.map(({ id, position }) => ({
        id,
        type: "afNode",
        position,
        data: NO_DATA,
        selected: id === selectedNodeId,
        measured: measured[id],
      })),
    [graphNodes, selectedNodeId, measured],
  );
  const edges = useMemo<Edge[]>(
    () =>
      graphEdges.map((edge) => {
        const id = edgeId(edge);
        return {
          ...edge,
          id,
          selected: id === selectedEdgeId,
          style: lineStyle(id === selectedEdgeId),
        };
      }),
    [graphEdges, selectedEdgeId],
  );

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    const canvas = useCanvasStore.getState();
    for (const change of changes) {
      switch (change.type) {
        case "position":
          if (change.position) canvas.moveNode(change.id, change.position);
          break;
        case "dimensions":
          setMeasured((sizes) => ({ ...sizes, [change.id]: change.dimensions }));
          break;
        case "select":
          if (change.selected) canvas.select(change.id);
          else if (useCanvasStore.getState().selectedNodeId === change.id) canvas.select(null);
          break;
        case "remove":
          canvas.removeNode(change.id);
      }
    }
  }, []);

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    const { edges: current, disconnect } = useCanvasStore.getState();
    for (const change of changes) {
      if (change.type === "select") {
        setSelectedEdgeId((id) => (change.selected ? change.id : id === change.id ? null : id));
      } else if (change.type === "remove") {
        const edge = current.find((candidate) => edgeId(candidate) === change.id);
        if (edge) disconnect(edge);
      }
    }
  }, []);

  return (
    <div className="h-full w-full bg-ink [&_.react-flow__node]:!cursor-pointer">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={(edge) => useCanvasStore.getState().connect(edge)}
        isValidConnection={(edge) => canConnect(useCanvasStore.getState(), edge)}
        connectionLineStyle={lineStyle(true)}
        connectionRadius={30}
        // Removing a node takes its connections with it, so that one undo brings back both.
        onBeforeDelete={({ nodes: removed, edges: lines }) =>
          Promise.resolve({ nodes: removed, edges: removed.length > 0 ? [] : lines })
        }
        deleteKeyCode={["Delete", "Backspace"]}
        // The inspector shows one node, so only one can be selected.
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        fitView
        fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
        proOptions={{ hideAttribution: true }}
      >
        {showGrid && (
          <Background variant={BackgroundVariant.Lines} gap={32} color="var(--af-grid-line)" />
        )}
      </ReactFlow>
    </div>
  );
}

"use client";

import { ExecutionLog } from "@/components/editor/execution-log";
import { FlowCanvas } from "@/components/editor/flow-canvas";
import { Inspector } from "@/components/editor/inspector";
import { LeftRail } from "@/components/left-rail";
import { RunContext, TopBar } from "@/components/top-bar";
import { formatCents } from "@/lib/format";
import { toGraph, WORKFLOW_NAME } from "@/lib/workflow";
import { useCanvasStore } from "@/stores/canvas-store";
import { useRunStore } from "@/stores/run-store";

export default function EditorPage(): React.ReactElement {
  const startRun = useRunStore((s) => s.startRun);
  const cancelRun = useRunStore((s) => s.cancelRun);
  const runId = useRunStore((s) => s.runId);
  const phase = useRunStore((s) => s.phase);
  const totals = useRunStore((s) => s.totals);

  const active = phase === "running" || phase === "cancelling";
  const cancellable = phase === "running" && runId !== null;
  const run = (): void => {
    void startRun(WORKFLOW_NAME, toGraph(useCanvasStore.getState().nodes));
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <TopBar
        onRun={run}
        onCancel={() => void cancelRun()}
        runState={!active ? "ready" : cancellable ? "running" : "busy"}
        center={
          <RunContext
            name={WORKFLOW_NAME}
            tokens={totals.tokens.toLocaleString("en-US")}
            cost={formatCents(totals.costCents)}
            latency={`${totals.latencyMs}ms`}
          />
        }
      />
      <div className="flex flex-1 overflow-hidden">
        <LeftRail active="agent" />
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 overflow-hidden">
            <FlowCanvas />
          </div>
          <ExecutionLog />
        </div>
        <Inspector />
      </div>
    </div>
  );
}

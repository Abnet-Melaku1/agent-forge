"use client";

import { Button } from "@agentforge/ui/button";
import { ReactFlowProvider } from "@xyflow/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

import { ExecutionLog } from "@/components/editor/execution-log";
import { FlowCanvas } from "@/components/editor/flow-canvas";
import { HistoryButtons } from "@/components/editor/history-buttons";
import { Inspector } from "@/components/editor/inspector";
import { NodePalette } from "@/components/editor/node-palette";
import { SaveStatus } from "@/components/editor/save-status";
import { LeftRail } from "@/components/left-rail";
import { RunContext, TopBar } from "@/components/top-bar";
import { formatCents } from "@/lib/format";
import { useRunStore } from "@/stores/run-store";
import { useWorkflowStore } from "@/stores/workflow-store";

/** Opens `?workflow=<id>`, or else the workflow last edited. */
export default function EditorPage(): React.ReactElement {
  // Next.js requires this around components that read the address.
  return (
    <Suspense>
      <Editor />
    </Suspense>
  );
}

function Editor(): React.ReactElement {
  const workflowId = useSearchParams().get("workflow");
  const startRun = useRunStore((s) => s.startRun);
  const cancelRun = useRunStore((s) => s.cancelRun);
  const runId = useRunStore((s) => s.runId);
  const phase = useRunStore((s) => s.phase);
  const totals = useRunStore((s) => s.totals);

  const active = phase === "running" || phase === "cancelling";
  const cancellable = phase === "running" && runId !== null;

  const name = useWorkflowStore((s) => s.name);
  const status = useWorkflowStore((s) => s.status);
  const load = useWorkflowStore((s) => s.load);
  const save = useWorkflowStore((s) => s.save);
  const rename = useWorkflowStore((s) => s.rename);
  useEffect(() => void load(workflowId), [load, workflowId]);
  useEffect(() => {
    // Leaving within a moment of an edit, or while saving fails, would lose it.
    const warn = (event: BeforeUnloadEvent): void => {
      const { saveState } = useWorkflowStore.getState();
      if (saveState && saveState !== "saved") event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  return (
    <ReactFlowProvider>
      <div className="flex h-screen flex-col overflow-hidden">
        <TopBar
          onRun={() => void startRun(save)}
          onCancel={() => void cancelRun()}
          runState={!active ? "ready" : cancellable ? "running" : "busy"}
          runDisabled={status !== "ready"}
          center={
            <>
              <RunContext
                name={name}
                onRename={rename}
                tokens={totals.tokens.toLocaleString("en-US")}
                cost={formatCents(totals.costCents)}
                latency={`${totals.latencyMs}ms`}
              />
              <HistoryButtons />
              <SaveStatus />
            </>
          }
        />
        <div className="flex flex-1 overflow-hidden">
          <LeftRail active="agent" newNode={<NodePalette />} />
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex-1 overflow-hidden">
              {status === "ready" ? <FlowCanvas /> : <LoadStatus workflowId={workflowId} />}
            </div>
            <ExecutionLog />
          </div>
          <Inspector />
        </div>
      </div>
    </ReactFlowProvider>
  );
}

function LoadStatus({ workflowId }: { workflowId: string | null }): React.ReactElement {
  const status = useWorkflowStore((s) => s.status);
  const error = useWorkflowStore((s) => s.error);
  const load = useWorkflowStore((s) => s.load);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 bg-ink px-6 text-center">
      {status === "failed" ? (
        <>
          <p className="font-mono text-xs text-error">Could not open the workflow. {error}</p>
          <Button onClick={() => void load(workflowId)}>Try again</Button>
        </>
      ) : (
        <p className="font-mono text-xs uppercase tracking-wider text-dim">Loading workflow...</p>
      )}
    </div>
  );
}

"use client";

import type { RunStatus, WorkflowSummary } from "@agentforge/schemas";
import { cn } from "@agentforge/ui/cn";
import { type LedTone, StatusLed } from "@agentforge/ui/status-led";
import Link from "next/link";
import { useEffect } from "react";

import { formatAge, formatCents, formatNodeCount } from "@/lib/format";
import { isRunning, nodeCount } from "@/lib/library";
import { useLibraryStore } from "@/stores/library-store";

const REFRESH_MS = 5000;

const states: Record<RunStatus, { label: string; tone: LedTone }> = {
  queued: { label: "Queued", tone: "active" },
  running: { label: "Executing", tone: "active" },
  succeeded: { label: "Succeeded", tone: "ok" },
  failed: { label: "Failed", tone: "error" },
  cancelled: { label: "Cancelled", tone: "idle" },
};
const NEVER_RUN = { label: "Never run", tone: "idle" } as const;

const columns = ["Name (ID)", "Status", "Nodes", "Last Run", "Total Cost"] as const;
const GRID = "grid grid-cols-[2.4fr_1.4fr_0.8fr_1.2fr_1fr] border-b border-line px-6";

export function WorkflowTable(): React.ReactElement {
  const workflows = useLibraryStore((s) => s.workflows);
  const loadedAt = useLibraryStore((s) => s.loadedAt);
  const error = useLibraryStore((s) => s.error);
  const load = useLibraryStore((s) => s.load);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <section className="mt-6 overflow-x-auto border border-line bg-surface">
      <div className="min-w-[720px]">
        <div className={cn(GRID, "py-3")}>
          {columns.map((column, index) => (
            <span
              key={column}
              className={cn(
                "font-mono text-[10px] uppercase tracking-wider text-dim",
                index >= 2 && "text-right",
              )}
            >
              {column}
            </span>
          ))}
        </div>
        {error && (
          <p className="border-b border-line px-6 py-4 font-mono text-xs text-error">{error}</p>
        )}
        {!workflows?.length && !error && (
          <p className="px-6 py-8 font-mono text-xs text-dim">
            {workflows ? "No workflows yet. Create one to get started." : "Loading workflows..."}
          </p>
        )}
        <ul>
          {workflows?.map((workflow) => (
            <li key={workflow.id}>
              <Row workflow={workflow} now={loadedAt} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Row({ workflow, now }: { workflow: WorkflowSummary; now: number }): React.ReactElement {
  const { id, name, last_run } = workflow;
  const { label, tone } = last_run ? states[last_run.status] : NEVER_RUN;
  return (
    <Link
      href={`/editor?workflow=${id}`}
      className={cn(GRID, "items-center py-4 transition-colors hover:bg-surface-raised")}
    >
      <div className="min-w-0 pr-4">
        <p className="truncate font-mono text-sm text-fg">{name}</p>
        <p className="truncate font-mono text-xs text-dim">UUID: {id}</p>
      </div>
      <div className="flex items-center gap-2.5">
        <StatusLed tone={tone} pulse={isRunning(workflow)} />
        <span
          className={cn(
            "font-mono text-xs uppercase tracking-wide",
            tone === "error" ? "text-error" : "text-muted",
          )}
        >
          {label}
        </span>
      </div>
      <span className="text-right font-mono text-sm text-fg">
        {formatNodeCount(nodeCount(workflow))}
      </span>
      <span className="text-right font-mono text-xs text-muted">
        {last_run ? formatAge(last_run.created_at, now) : "–"}
      </span>
      <span className="text-right font-mono text-sm text-accent">
        {formatCents(workflow.cost_cents)}
      </span>
    </Link>
  );
}

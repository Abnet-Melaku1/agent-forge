"use client";

import type { RunStatus, WorkflowSummary } from "@agentforge/schemas";
import { Button } from "@agentforge/ui/button";
import { cn } from "@agentforge/ui/cn";
import { type LedTone, StatusLed } from "@agentforge/ui/status-led";
import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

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
// The space on the right is for the delete button.
const GRID = "grid grid-cols-[2.4fr_1.4fr_0.8fr_1.2fr_1fr] border-b border-line pl-6 pr-16";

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
            <Row key={workflow.id} workflow={workflow} now={loadedAt} />
          ))}
        </ul>
      </div>
    </section>
  );
}

function Row({ workflow, now }: { workflow: WorkflowSummary; now: number }): React.ReactElement {
  const { id, name, last_run } = workflow;
  const [deleting, setDeleting] = useState(false);
  const { label, tone } = last_run ? states[last_run.status] : NEVER_RUN;
  if (deleting) return <ConfirmDelete workflow={workflow} onClose={() => setDeleting(false)} />;
  return (
    <li className="relative">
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
      <button
        type="button"
        aria-label={`Delete ${name}`}
        title="Delete workflow"
        onClick={() => setDeleting(true)}
        className="absolute inset-y-0 right-0 flex w-14 items-center justify-center text-dim transition-colors hover:text-error"
      >
        <Trash2 className="h-4 w-4" strokeWidth={1.5} />
      </button>
    </li>
  );
}

function ConfirmDelete({
  workflow: { id, name, run_count },
  onClose,
}: {
  workflow: WorkflowSummary;
  onClose: () => void;
}): React.ReactElement {
  const remove = useLibraryStore((s) => s.remove);
  const [busy, setBusy] = useState(false);
  const history = run_count === 1 ? "its run" : `its ${run_count} runs`;
  const confirm = async (): Promise<void> => {
    setBusy(true);
    await remove(id);
    // Still here if that failed. The reason is shown above the list.
    onClose();
  };
  return (
    <li className="flex items-center justify-between gap-4 border-b border-line bg-surface-raised px-6 py-4">
      <p className="min-w-0 break-words font-mono text-sm text-fg">
        Delete {name}
        {run_count > 0 && ` and ${history}`}? This cannot be undone.
      </p>
      <div className="flex shrink-0 gap-2">
        <Button autoFocus onClick={onClose} disabled={busy}>
          Keep
        </Button>
        <Button
          className="border-error text-error hover:border-error hover:text-fg"
          onClick={() => void confirm()}
          disabled={busy}
        >
          Delete
        </Button>
      </div>
    </li>
  );
}

"use client";

import type { ReactElement } from "react";

import { useWorkflowStore } from "@/stores/workflow-store";

/** Shows whether the canvas is stored. Edits are saved automatically. */
export function SaveStatus(): ReactElement | null {
  const saveState = useWorkflowStore((s) => s.saveState);
  const error = useWorkflowStore((s) => s.error);
  const save = useWorkflowStore((s) => s.save);
  if (!saveState) return null;
  if (saveState === "failed") {
    return (
      <button
        type="button"
        title={error ?? undefined}
        onClick={() => void save().catch(() => undefined)}
        className="whitespace-nowrap font-mono text-xs uppercase text-error hover:text-fg"
      >
        Not saved – retry
      </button>
    );
  }
  return (
    <span className="whitespace-nowrap font-mono text-xs uppercase text-dim">
      {saveState === "saved" ? "Saved" : "Saving..."}
    </span>
  );
}

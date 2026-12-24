"use client";

import { Redo2, Undo2 } from "lucide-react";
import { type ReactElement, useEffect } from "react";

import { useCanvasStore } from "@/stores/canvas-store";
import { useWorkflowStore } from "@/stores/workflow-store";

const BUTTON = "p-1 text-muted hover:text-fg disabled:pointer-events-none disabled:opacity-40";

/** Text fields have an undo of their own. */
const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

/** Undoes and redoes changes to the graph, also with the usual shortcuts. */
export function HistoryButtons(): ReactElement {
  const ready = useWorkflowStore((s) => s.status === "ready");
  const canUndo = useCanvasStore((s) => s.past.length > 0);
  const canRedo = useCanvasStore((s) => s.future.length > 0);
  const undo = useCanvasStore((s) => s.undo);
  const redo = useCanvasStore((s) => s.redo);

  useEffect(() => {
    if (!ready) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || isTyping(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "z") (event.shiftKey ? redo : undo)();
      else if (key === "y") redo();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [ready, undo, redo]);

  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        aria-label="Undo"
        title="Undo (Ctrl+Z)"
        disabled={!ready || !canUndo}
        onClick={undo}
        className={BUTTON}
      >
        <Undo2 className="h-4 w-4" strokeWidth={1.5} />
      </button>
      <button
        type="button"
        aria-label="Redo"
        title="Redo (Ctrl+Shift+Z)"
        disabled={!ready || !canRedo}
        onClick={redo}
        className={BUTTON}
      >
        <Redo2 className="h-4 w-4" strokeWidth={1.5} />
      </button>
    </div>
  );
}

"use client";

import { cn } from "@agentforge/ui/cn";
import { useStoreApi } from "@xyflow/react";
import { Plus } from "lucide-react";
import { type ReactElement, useCallback, useRef, useState } from "react";

import { roleStyles } from "@/lib/roles";
import { useDismiss } from "@/lib/use-dismiss";
import { NODE_KINDS, type NodeKind } from "@/lib/workflow";
import { useCanvasStore } from "@/stores/canvas-store";
import { useWorkflowStore } from "@/stores/workflow-store";

const CARD = { width: 200, height: 76 };

/** The "+" button of the editor's rail. Adds a node in the middle of the visible canvas. */
export function NodePalette(): ReactElement {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(rootRef, open, close);
  const flow = useStoreApi();
  const addNode = useCanvasStore((s) => s.addNode);
  const ready = useWorkflowStore((s) => s.status === "ready");

  const add = (kind: NodeKind): void => {
    const { width, height, transform } = flow.getState();
    const [left, top, zoom] = transform;
    addNode(kind, {
      x: Math.round((width / 2 - left) / zoom - CARD.width / 2),
      y: Math.round((height / 2 - top) / zoom - CARD.height / 2),
    });
    close();
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        title="New node"
        aria-label="New node"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={!ready}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "flex h-8 w-8 items-center justify-center border transition-colors disabled:opacity-50",
          open
            ? "border-accent text-accent"
            : "border-line-strong text-muted hover:border-accent hover:text-accent",
        )}
      >
        <Plus className="h-4 w-4" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="New node"
          className="absolute bottom-0 left-full z-50 ml-4 w-52 border border-line-strong bg-surface-raised shadow-node"
        >
          <p className="border-b border-line px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.14em] text-dim">
            New Node
          </p>
          <div className="p-1.5">
            {NODE_KINDS.map((kind) => (
              <button
                key={kind.label}
                type="button"
                role="menuitem"
                onClick={() => add(kind)}
                className="flex w-full items-center gap-3 px-2.5 py-2 font-mono text-xs text-fg transition-colors hover:bg-ink"
              >
                <span className={cn("h-2.5 w-2.5", roleStyles[kind.role].bg)} />
                {kind.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

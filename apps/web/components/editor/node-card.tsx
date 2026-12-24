"use client";

import { cn } from "@agentforge/ui/cn";
import { Handle, Position, type NodeProps } from "@xyflow/react";

import type { NodeStatus } from "@agentforge/schemas";

import { roleStyles } from "@/lib/roles";
import { subtitle } from "@/lib/workflow";
import { useCanvasStore } from "@/stores/canvas-store";
import { useRunStore } from "@/stores/run-store";

const HANDLE = "!h-2.5 !w-2.5 !rounded-[1px] !border-0 !bg-accent";

function statusDot(status: NodeStatus | undefined): string {
  if (status === "running") return "bg-ink animate-pulse";
  if (status === "succeeded") return "bg-ink/70";
  if (status === "failed") return "bg-error";
  return "bg-ink/40";
}

export function NodeCard({ id, selected }: NodeProps): React.ReactElement | null {
  const node = useCanvasStore((s) => s.nodes.find((n) => n.id === id));
  const status = useRunStore((s) => s.nodeStatus[id]);
  if (!node) return null;
  const role = roleStyles[node.role];
  const running = status === "running";

  return (
    <div
      data-status={status ?? "idle"}
      className={cn(
        "w-[200px] border bg-surface-raised shadow-node transition-colors",
        selected ? "border-accent" : "border-line",
        running && "border-role-agent",
      )}
    >
      {node.role !== "source" && (
        <Handle type="target" position={Position.Left} className={HANDLE} />
      )}

      {/* Role tab header */}
      <div className={cn("flex items-center justify-between px-3 py-1", role.bg)}>
        <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-ink">
          {role.label}
        </span>
        <span className={cn("h-2 w-2 rounded-full", statusDot(status))} />
      </div>

      {/* Body */}
      <div className="px-3 py-2.5">
        <p className="truncate font-mono text-[13px] text-fg">{node.id}</p>
        <p className="mt-0.5 font-mono text-[11px] uppercase tracking-wide text-dim">
          {subtitle(node)}
        </p>
      </div>

      {node.role !== "output" && (
        <Handle type="source" position={Position.Right} className={HANDLE} />
      )}
    </div>
  );
}

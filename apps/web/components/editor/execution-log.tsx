"use client";

import { type LedTone, StatusLed } from "@agentforge/ui/status-led";
import { PanelLabel } from "@agentforge/ui/panel";
import { Maximize2, Minimize2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { roleStyles } from "@/lib/roles";
import type { RunPhase } from "@/lib/run-view";
import { normalizeBar } from "@/lib/timeline";
import { useCanvasStore } from "@/stores/canvas-store";
import { useRunStore } from "@/stores/run-store";

const PHASES: Record<RunPhase, { label: string; tone: LedTone }> = {
  idle: { label: "Idle", tone: "idle" },
  running: { label: "Streaming...", tone: "active" },
  cancelling: { label: "Cancelling...", tone: "active" },
  succeeded: { label: "Complete", tone: "ok" },
  failed: { label: "Failed", tone: "error" },
  cancelled: { label: "Cancelled", tone: "idle" },
  disconnected: { label: "Disconnected", tone: "error" },
};

const LEVELS = { ok: "text-ok", error: "text-error" };

export function ExecutionLog(): React.ReactElement {
  const nodes = useCanvasStore((s) => s.nodes);
  const nodeTextClass = (id: string): string => {
    const role = nodes.find((node) => node.id === id)?.role;
    return role ? roleStyles[role].text : "text-muted";
  };
  const phase = useRunStore((s) => s.phase);
  const log = useRunStore((s) => s.log);
  const timeline = useRunStore((s) => s.timeline);
  const latencyMs = useRunStore((s) => s.totals.latencyMs);

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [log]);

  const [expanded, setExpanded] = useState(false);
  const { label, tone } = PHASES[phase];
  const running = tone === "active";
  // Bars are measured from the click on Run, a little before the backend starts counting.
  const end = Math.max(...Object.values(timeline).map((bar) => bar.end ?? 0), latencyMs);

  return (
    <section
      className={`flex shrink-0 flex-col border-t border-line bg-surface transition-[height] duration-300 ease-out ${
        expanded ? "h-[65vh]" : "h-[280px]"
      }`}
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-2.5">
        <div className="flex items-center gap-3">
          <PanelLabel className="text-muted">Execution_Log</PanelLabel>
          <span className="flex items-center gap-2">
            <StatusLed tone={tone} pulse={running} />
            <span className="font-mono text-[11px] uppercase tracking-wider text-muted">
              {label}
            </span>
          </span>
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px] text-muted">
          <span>
            TOTAL_RUNTIME: <span className="text-fg">{(latencyMs / 1000).toFixed(1)}s</span>
          </span>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? "Collapse log" : "Expand log"}
            aria-label={expanded ? "Collapse log" : "Expand log"}
            aria-pressed={expanded}
            className="text-dim transition-colors hover:text-accent"
          >
            {expanded ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      <div className="grid flex-1 grid-cols-2 overflow-hidden">
        {/* Terminal log */}
        <div ref={scrollRef} className="overflow-y-auto border-r border-line bg-ink px-4 py-3">
          {log.length === 0 && (
            <p className="font-mono text-xs text-dim">Awaiting run. Press ▶ Run to stream execution.</p>
          )}
          {log.map((line, i) => (
            <p key={i} className="break-words font-mono text-xs leading-relaxed">
              <span className="text-dim">[{line.time}]</span>{" "}
              <span className={nodeTextClass(line.node)}>{line.node}:</span>{" "}
              <span className={line.level ? LEVELS[line.level] : "text-muted"}>{line.text}</span>
            </p>
          ))}
          {running && <span className="inline-block h-3.5 w-2 animate-pulse bg-accent align-middle" />}
        </div>

        {/* Node execution timeline */}
        <div className="overflow-y-auto px-5 py-3">
          <PanelLabel className="text-dim">Node_Execution_Timeline</PanelLabel>
          <div className="mt-3 space-y-2.5">
            {nodes.map(({ id, role }) => {
              const bar = timeline[id];
              const [from, to] = bar ? normalizeBar(bar.start, bar.end, end) : [0, 0];
              return (
                <div key={id} className="flex items-center gap-3">
                  <span className="w-24 shrink-0 truncate font-mono text-[11px] uppercase text-muted">{id}</span>
                  <div className="relative h-4 flex-1 bg-ink">
                    {bar && (
                      <div
                        className={`absolute top-0 h-full ${roleStyles[role].bg}`}
                        // Even a very short node stays visible, inside the track.
                        style={{
                          left: `${Math.min(from * 100, 97)}%`,
                          width: `${Math.max((to - from) * 100, 3)}%`,
                        }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

"use client";

import { nodeRoleSchema } from "@agentforge/schemas";
import { PanelLabel } from "@agentforge/ui/panel";
import { Zap } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { formatCents } from "@/lib/format";
import { libraryTotals } from "@/lib/library";
import { roleStyles } from "@/lib/roles";
import { useLibraryStore } from "@/stores/library-store";

export function NodeDistributionCard(): React.ReactElement {
  const workflows = useLibraryStore((s) => s.workflows);
  const { nodes } = libraryTotals(workflows ?? []);
  const highest = Math.max(1, ...Object.values(nodes));
  return (
    <Card>
      <div className="flex items-center justify-between">
        <PanelLabel>Node_Distribution</PanelLabel>
        <span className="font-display text-sm font-semibold uppercase tracking-widest text-accent">
          By role
        </span>
      </div>
      <div className="mt-6 flex h-24 items-end gap-2.5">
        {nodeRoleSchema.options.map((role) => {
          const count = nodes[role] ?? 0;
          return (
            <div key={role} className="flex h-full flex-1 flex-col justify-end gap-1.5 text-center">
              <span className="font-mono text-[11px] text-fg">{count}</span>
              <div
                className={roleStyles[role].bg}
                style={{ height: `${Math.max((count / highest) * 60, 2)}%` }}
              />
              <span className="font-mono text-[9px] uppercase text-dim">{role}</span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export function CostAccumulationCard(): React.ReactElement {
  const workflows = useLibraryStore((s) => s.workflows);
  const { runs, costCents } = libraryTotals(workflows ?? []);
  return (
    <Card>
      <div className="flex items-center justify-between">
        <PanelLabel>Total_Cost_Accumulation</PanelLabel>
        <span className="font-display text-sm font-semibold uppercase tracking-widest text-muted">
          All time
        </span>
      </div>
      <p className="mt-6 font-mono text-3xl text-fg">{formatCents(costCents)}</p>
      <p className="mt-2 font-mono text-xs text-accent">
        {formatCents(runs ? costCents / runs : 0)} <span className="text-dim">PER RUN</span>
      </p>
    </Card>
  );
}

export function QuickActionCard(): React.ReactElement {
  const router = useRouter();
  const create = useLibraryStore((s) => s.create);
  const [creating, setCreating] = useState(false);
  const open = async (): Promise<void> => {
    setCreating(true);
    const id = await create();
    if (id) router.push(`/editor?workflow=${id}`);
    else setCreating(false);
  };
  return (
    <Card>
      <div className="flex items-center justify-between">
        <PanelLabel>Quick_Action</PanelLabel>
        <Zap className="h-3.5 w-3.5 text-accent" fill="currentColor" />
      </div>
      <button
        type="button"
        onClick={() => void open()}
        disabled={creating}
        className="mt-6 w-full disabled:opacity-50 border border-line-strong bg-surface-raised py-3 font-mono text-xs uppercase tracking-wider text-muted transition-colors hover:border-accent hover:text-accent"
      >
        New Workflow
      </button>
    </Card>
  );
}

function Card({ children }: { children: React.ReactNode }): React.ReactElement {
  return <div className="border border-line bg-surface p-5">{children}</div>;
}

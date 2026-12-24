"use client";

import { formatAge } from "@/lib/format";
import { libraryTotals } from "@/lib/library";
import { useLibraryStore } from "@/stores/library-store";

export function StatHero(): React.ReactElement {
  const workflows = useLibraryStore((s) => s.workflows);
  const loadedAt = useLibraryStore((s) => s.loadedAt);
  const { runs, running, lastRunAt } = libraryTotals(workflows ?? []);
  const show = (count: number): string => (workflows ? count.toLocaleString("en-US") : "–");
  return (
    <section className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4 border-b border-line pb-6">
      <div className="flex items-end gap-6">
        <span className="font-display text-6xl font-bold leading-[0.8] text-accent sm:text-[92px]">
          {show(workflows?.length ?? 0)}
        </span>
        <div className="pb-2">
          <h1 className="bench-heading text-2xl text-fg">Workflows</h1>
          <p className="mt-1 font-mono text-xs uppercase text-muted">
            Latest run:{" "}
            <span className="text-fg">{lastRunAt ? formatAge(lastRunAt, loadedAt) : "–"}</span>
          </p>
        </div>
      </div>
      <div className="flex gap-10 pt-3">
        <HeroMetric label="Running Now" value={show(running)} accent />
        <HeroMetric label="Total Runs" value={show(runs)} />
      </div>
    </section>
  );
}

function HeroMetric({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
}): React.ReactElement {
  return (
    <div className="text-right">
      <p className="font-mono text-[10px] uppercase tracking-wider text-dim">{label}</p>
      <p className={`mt-1 font-mono text-lg ${accent ? "text-accent" : "text-fg"}`}>{value}</p>
    </div>
  );
}

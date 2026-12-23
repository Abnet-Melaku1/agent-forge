"use client";

import type { AgentConfig } from "@agentforge/schemas";
import { Button } from "@agentforge/ui/button";
import { PanelLabel } from "@agentforge/ui/panel";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@agentforge/ui/select";
import { Slider } from "@agentforge/ui/slider";
import { Textarea } from "@agentforge/ui/textarea";
import { ChevronRight } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import { type CanvasNode, changeModel, MODEL_OPTIONS } from "@/lib/workflow";
import { useCanvasStore } from "@/stores/canvas-store";
import { useRunStore } from "@/stores/run-store";

export function Inspector(): ReactElement {
  const node = useCanvasStore((s) => s.nodes.find((n) => n.id === s.selectedNodeId));

  if (!node) {
    return (
      <aside className="hidden w-[340px] shrink-0 items-center justify-center border-l border-line bg-topbar xl:flex">
        <p className="font-mono text-xs uppercase tracking-wider text-dim">No node selected</p>
      </aside>
    );
  }

  return (
    <aside className="hidden w-[340px] shrink-0 flex-col border-l border-line bg-topbar xl:flex">
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <span className="font-mono text-xs uppercase tracking-wider text-muted">
          Inspector: <span className="text-fg">{node.id}</span>
        </span>
        <ChevronRight className="h-4 w-4 text-dim" />
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
        <ConfigForm node={node} />
        <LastRun nodeId={node.id} />
      </div>

      <div className="border-t border-line p-4">
        <Button variant="outline" className="w-full">
          Save Node Preset
        </Button>
      </div>
    </aside>
  );
}

/** Edits go straight to the canvas store, so the next run uses them. */
function ConfigForm({ node }: { node: CanvasNode }): ReactElement {
  const update = useCanvasStore((s) => s.updateNode);

  switch (node.type) {
    case "agent":
      return (
        <AgentForm config={node.config} onChange={(config) => update({ ...node, config })} />
      );
    case "constant": {
      const { value } = node.config;
      return (
        <TextField
          label="Value"
          value={typeof value === "string" ? value : JSON.stringify(value)}
          onChange={(text) => update({ ...node, config: { value: text } })}
        />
      );
    }
    case "tool": {
      const { config } = node;
      return config.tool_type === "search" ? (
        <TextField
          label="Search_Query"
          value={config.search_query_template}
          onChange={(text) =>
            update({ ...node, config: { ...config, search_query_template: text } })
          }
        />
      ) : (
        <TextField
          label="URL"
          value={config.http_url}
          onChange={(text) => update({ ...node, config: { ...config, http_url: text } })}
        />
      );
    }
  }
}

const DEFAULT = "default";
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

function AgentForm({
  config,
  onChange,
}: {
  config: AgentConfig;
  onChange: (config: AgentConfig) => void;
}): ReactElement {
  return (
    <>
      <Choice
        label="Model_ID"
        value={config.model}
        options={MODEL_OPTIONS}
        onChange={(model) => onChange(changeModel(config, model))}
      />

      {config.provider === "openai" ? (
        <Field label="Temperature">
          <div className="flex items-center gap-4">
            <Slider
              value={[config.temperature ?? 1]}
              onValueChange={([temperature]) =>
                onChange({ ...config, temperature: temperature ?? null })
              }
              min={0}
              max={2}
              step={0.1}
            />
            <span className="w-14 shrink-0 text-right font-mono text-sm text-fg">
              {config.temperature?.toFixed(1) ?? DEFAULT}
            </span>
          </div>
        </Field>
      ) : (
        <Choice
          label="Effort"
          value={config.effort ?? DEFAULT}
          options={[DEFAULT, ...EFFORTS]}
          onChange={(value) =>
            onChange({ ...config, effort: EFFORTS.find((effort) => effort === value) ?? null })
          }
        />
      )}

      <TextField
        label="System_Prompt"
        value={config.system_prompt ?? ""}
        onChange={(text) => onChange({ ...config, system_prompt: text || null })}
      />
    </>
  );
}

function LastRun({ nodeId }: { nodeId: string }): ReactElement {
  const status = useRunStore((s) => s.nodeStatus[nodeId]);
  const bar = useRunStore((s) => s.timeline[nodeId]);
  const latency = bar?.end != null ? `${((bar.end - bar.start) / 1000).toFixed(2)}s` : "–";
  return (
    <div className="space-y-2 border-t border-line pt-5">
      <MetaRow label="NODE_ID" value={nodeId} />
      <MetaRow label="LAST_STATUS" value={status ?? "–"} />
      <MetaRow label="LAST_LATENCY" value={latency} />
    </div>
  );
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
}): ReactElement {
  return (
    <Field label={label}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function TextField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}): ReactElement {
  return (
    <Field label={label}>
      <Textarea
        aria-label={label}
        rows={9}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div>
      <PanelLabel className="mb-2 block text-muted">{label}</PanelLabel>
      {children}
    </div>
  );
}

function MetaRow({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <div className="flex items-center justify-between font-mono text-xs">
      <span className="text-dim">{label}:</span>
      <span className="text-fg">{value}</span>
    </div>
  );
}

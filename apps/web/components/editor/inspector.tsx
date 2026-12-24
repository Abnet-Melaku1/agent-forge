"use client";

import type { AgentConfig, ToolConfig } from "@agentforge/schemas";
import { Button } from "@agentforge/ui/button";
import { Slider } from "@agentforge/ui/slider";
import { ChevronRight } from "lucide-react";
import type { ReactElement } from "react";

import { Choice, CommitField, Field, TextField } from "@/components/editor/fields";
import { RouterForm } from "@/components/editor/router-form";
import { type CanvasNode, changeModel, MODEL_OPTIONS } from "@/lib/workflow";
import { useCanvasStore } from "@/stores/canvas-store";
import { useRunStore } from "@/stores/run-store";

export function Inspector(): ReactElement {
  const node = useCanvasStore((s) => s.nodes.find((n) => n.id === s.selectedNodeId));
  const removeNode = useCanvasStore((s) => s.removeNode);
  const renameNode = useCanvasStore((s) => s.renameNode);

  if (!node) {
    return (
      <aside className="hidden w-[340px] shrink-0 flex-col items-center justify-center gap-3 border-l border-line bg-topbar px-8 text-center xl:flex">
        <p className="font-mono text-xs uppercase tracking-wider text-dim">No node selected</p>
        <p className="font-mono text-xs leading-relaxed text-dim">
          Drag from one port to another to connect nodes. Press Delete to remove the selected node
          or line.
        </p>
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

      {/* Fields keep the text being typed, so each node gets its own. */}
      <div key={node.id} className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
        <CommitField
          label="Node_ID"
          value={node.id}
          onCommit={(text) => renameNode(node.id, text.trim().toUpperCase())}
        />
        <ConfigForm node={node} />
        <LastRun nodeId={node.id} />
      </div>

      <div className="border-t border-line p-4">
        <Button
          variant="outline"
          className="w-full hover:border-error hover:text-error"
          onClick={() => removeNode(node.id)}
        >
          Delete Node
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
      return <AgentForm config={node.config} onChange={(config) => update({ ...node, config })} />;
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
    case "tool":
      return <ToolForm config={node.config} onChange={(config) => update({ ...node, config })} />;
    case "router":
      return (
        <RouterForm
          nodeId={node.id}
          config={node.config}
          onChange={(config) => update({ ...node, config })}
        />
      );
    case "output":
      return (
        <p className="font-mono text-xs leading-relaxed text-dim">
          Collects the result of the nodes connected to it. It has no settings.
        </p>
      );
  }
}

const METHODS = ["GET", "POST", "PUT", "DELETE"] as const;

function ToolForm({
  config,
  onChange,
}: {
  config: ToolConfig;
  onChange: (config: ToolConfig) => void;
}): ReactElement {
  if (config.tool_type === "search") {
    return (
      <>
        <TextField
          label="Search_Query"
          rows={5}
          value={config.search_query_template}
          onChange={(text) => onChange({ ...config, search_query_template: text })}
        />
        <TemplateHint />
      </>
    );
  }
  return (
    <>
      <Choice
        label="Method"
        value={config.http_method}
        options={METHODS}
        onChange={(value) => {
          const http_method = METHODS.find((method) => method === value) ?? "GET";
          // A GET request cannot have a body.
          const http_body_template = http_method === "GET" ? null : config.http_body_template;
          onChange({ ...config, http_method, http_body_template });
        }}
      />
      <TextField
        label="URL"
        rows={3}
        value={config.http_url}
        onChange={(text) => onChange({ ...config, http_url: text })}
      />
      {config.http_method !== "GET" && (
        <TextField
          label="Body"
          rows={6}
          value={config.http_body_template ?? ""}
          onChange={(text) => onChange({ ...config, http_body_template: text || null })}
        />
      )}
      <TemplateHint />
    </>
  );
}

const TemplateHint = (): ReactElement => (
  <p className="font-mono text-[11px] leading-relaxed text-dim">
    {"Use {NODE_ID} for the output of a connected node, or {input} for the first one."}
  </p>
);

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

function MetaRow({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <div className="flex items-center justify-between font-mono text-xs">
      <span className="text-dim">{label}:</span>
      <span className="text-fg">{value}</span>
    </div>
  );
}

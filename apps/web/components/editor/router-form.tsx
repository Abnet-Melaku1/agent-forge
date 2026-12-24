"use client";

import type { JsonValue, RouterConfig, RouterRule } from "@agentforge/schemas";
import { Button } from "@agentforge/ui/button";
import { PanelLabel } from "@agentforge/ui/panel";
import { Trash2 } from "lucide-react";
import type { ReactElement } from "react";

import { Choice, ParsedField } from "@/components/editor/fields";
import { changeOperator, formatValue, OPERATORS, parseNumber, parseValue } from "@/lib/rules";
import { inputsOf } from "@/lib/workflow";
import { useCanvasStore } from "@/stores/canvas-store";

const NONE = "none";

export function RouterForm({
  nodeId,
  config,
  onChange,
}: {
  nodeId: string;
  config: RouterConfig;
  onChange: (config: RouterConfig) => void;
}): ReactElement {
  const nodes = useCanvasStore((s) => s.nodes);
  const edges = useCanvasStore((s) => s.edges);
  const inputs = inputsOf({ nodes, edges }, nodeId);
  const targets = edges.filter((edge) => edge.source === nodeId).map((edge) => edge.target);
  const { rules, default_target } = config;
  const [input] = inputs;
  const [target] = targets;

  const setRule = (index: number, rule: RouterRule): void =>
    onChange({ ...config, rules: rules.with(index, rule) });

  return (
    <>
      {rules.map((rule, index) => (
        <section
          key={index}
          aria-label={`Rule ${index + 1}`}
          className="space-y-4 border border-line p-4"
        >
          <div className="flex items-center justify-between">
            <PanelLabel className="text-fg">Rule_{index + 1}</PanelLabel>
            <button
              type="button"
              aria-label={`Remove rule ${index + 1}`}
              onClick={() => onChange({ ...config, rules: rules.toSpliced(index, 1) })}
              className="text-dim transition-colors hover:text-error"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <Choice
            label="If_Output_Of"
            value={rule.input}
            options={inputs}
            onChange={(value) => setRule(index, { ...rule, input: value })}
          />
          <ParsedField
            label="Field_Path (optional)"
            value={rule.path}
            parse={(text) => (text ? text.split(".") : [])}
            format={(path) => path.join(".")}
            onChange={(path) => setRule(index, { ...rule, path })}
          />
          <Choice
            label="Operator"
            value={rule.operator}
            options={OPERATORS}
            onChange={(value) => setRule(index, changeOperator(rule, value))}
          />
          <RuleValue rule={rule} onChange={(next) => setRule(index, next)} />
          <Choice
            label="Then_Go_To"
            value={rule.target}
            options={targets}
            onChange={(value) => setRule(index, { ...rule, target: value })}
          />
        </section>
      ))}

      {input && target ? (
        <Button
          className="w-full"
          onClick={() =>
            onChange({
              ...config,
              rules: [...rules, { input, path: [], operator: "contains", value: "", target }],
            })
          }
        >
          Add Rule
        </Button>
      ) : (
        <p className="font-mono text-xs leading-relaxed text-dim">
          Connect a node to the input and at least one to the output, then add rules that choose
          between them.
        </p>
      )}

      <Choice
        label="Otherwise_Go_To"
        value={default_target ?? NONE}
        options={[NONE, ...targets]}
        onChange={(value) => onChange({ ...config, default_target: value === NONE ? null : value })}
      />
    </>
  );
}

function RuleValue({
  rule,
  onChange,
}: {
  rule: RouterRule;
  onChange: (rule: RouterRule) => void;
}): ReactElement | null {
  switch (rule.operator) {
    case "exists":
      return null;
    case "greater_than":
    case "less_than":
      return (
        <ParsedField
          label="Value"
          value={rule.value}
          parse={parseNumber}
          format={String}
          onChange={(value) => onChange({ ...rule, value })}
        />
      );
    default:
      return (
        <ParsedField<JsonValue>
          label="Value"
          value={rule.value}
          parse={parseValue}
          format={formatValue}
          onChange={(value) => onChange({ ...rule, value })}
        />
      );
  }
}

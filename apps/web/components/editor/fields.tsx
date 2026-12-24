"use client";

import { Input } from "@agentforge/ui/input";
import { PanelLabel } from "@agentforge/ui/panel";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@agentforge/ui/select";
import { Textarea } from "@agentforge/ui/textarea";
import { type ReactElement, type ReactNode, useState } from "react";

export function Field({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div>
      <PanelLabel className="mb-2 block text-muted">{label}</PanelLabel>
      {children}
    </div>
  );
}

export function Choice({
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
  // A value that is no longer offered stays visible, so the user can see what is wrong.
  const all = !value || options.includes(value) ? options : [value, ...options];
  return (
    <Field label={label}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}>
          <SelectValue placeholder="Select..." />
        </SelectTrigger>
        <SelectContent>
          {all.map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

export function TextField({
  label,
  value,
  rows = 9,
  onChange,
}: {
  label: string;
  value: string;
  rows?: number;
  onChange: (value: string) => void;
}): ReactElement {
  return (
    <Field label={label}>
      <Textarea
        aria-label={label}
        rows={rows}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

/** Applies its text on Enter or when it loses focus. `onCommit` returns why it was refused. */
export function CommitField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: string;
  onCommit: (text: string) => string | null;
}): ReactElement {
  const [text, setText] = useState(value);
  const [problem, setProblem] = useState<string | null>(null);
  const commit = (): void => setProblem(text === value ? null : onCommit(text));
  return (
    <Field label={label}>
      <Input
        aria-label={label}
        aria-invalid={problem !== null}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
      />
      {problem && <p className="mt-2 font-mono text-[11px] text-error">{problem}</p>}
    </Field>
  );
}

/** Text that stands for another value. Keeps what was typed while it still means the value. */
export function ParsedField<T>({
  label,
  value,
  parse,
  format,
  onChange,
}: {
  label: string;
  value: T;
  /** Returns undefined for text that has no meaning yet, which is then not applied. */
  parse: (text: string) => T | undefined;
  format: (value: T) => string;
  onChange: (value: T) => void;
}): ReactElement {
  const [text, setText] = useState(format(value));
  const parsed = parse(text);
  const invalid = parsed === undefined;
  const same = !invalid && format(parsed) === format(value);
  return (
    <Field label={label}>
      <Input
        aria-label={label}
        aria-invalid={invalid}
        value={same || invalid ? text : format(value)}
        onChange={(event) => {
          setText(event.target.value);
          const next = parse(event.target.value);
          if (next !== undefined) onChange(next);
        }}
        onBlur={() => setText(format(value))}
      />
    </Field>
  );
}

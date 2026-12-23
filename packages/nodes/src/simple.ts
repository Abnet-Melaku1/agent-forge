import type { NodeExecutor } from "@agentforge/engine";
import {
  type ConstantConfig,
  constantConfigSchema,
  type JsonValue,
  type OutputConfig,
  outputConfigSchema,
} from "@agentforge/schemas";

/* eslint-disable @typescript-eslint/require-await -- executors are async by contract */

/** Emits a fixed value. */
export const constantExecutor: NodeExecutor<ConstantConfig> = {
  type: "constant",
  role: "source",
  configSchema: constantConfigSchema,
  async *execute({ config }) {
    yield { kind: "output", value: config.value };
  },
};

/** Ends a workflow: outputs its only input, or all inputs keyed by node id. */
export const outputExecutor: NodeExecutor<OutputConfig> = {
  type: "output",
  role: "output",
  configSchema: outputConfigSchema,
  async *execute({ inputs }) {
    const [only, ...others] = Object.values(inputs);
    const value: JsonValue = only !== undefined && others.length === 0 ? only : inputs;
    yield { kind: "output", value };
  },
};

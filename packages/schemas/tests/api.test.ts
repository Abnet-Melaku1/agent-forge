import { describe, expect, it } from "vitest";

import { createWorkflowRequestSchema } from "../src/index.ts";

describe("createWorkflowRequestSchema", () => {
  const draft = { nodes: [], edges: [] };

  it("accepts a named draft", () => {
    // A workflow needs a name and a draft graph.
    expect(createWorkflowRequestSchema.parse({ name: "demo", draft })).toEqual({
      name: "demo",
      draft,
    });
  });

  it.each([[""], ["x".repeat(256)]])("rejects a name that does not fit its column", (name) => {
    // Names are bounded by the database column rather than failing on insert.
    expect(createWorkflowRequestSchema.safeParse({ name, draft }).success).toBe(false);
  });
});

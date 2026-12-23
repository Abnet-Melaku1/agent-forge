import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { schema } from "../src/index.ts";

describe("migrations", () => {
  it("are up to date with the schema", async () => {
    // Changing the schema without running `generate` fails here.
    const meta = new URL("../migrations/meta/", import.meta.url);
    const latest = readdirSync(meta)
      .filter((file) => file.endsWith("_snapshot.json"))
      .sort()
      .at(-1);
    const snapshot: unknown = JSON.parse(readFileSync(new URL(latest ?? "", meta), "utf8"));
    expect(await generateMigration(snapshot, generateDrizzleJson(schema))).toEqual([]);
  });
});

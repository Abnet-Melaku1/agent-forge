/**
 * Cheap pre-commit gate for the TS side. Lint and `tsc` are project-scoped, so each runs
 * once per package rather than per file — the functions ignore the staged filename list
 * lint-staged would otherwise append.
 */
const gate = (name, scripts = ["typecheck", "lint", "test"]) => () =>
  scripts.map((script) => `pnpm --filter ${name} ${script}`);

export default {
  "apps/web/**/*.{ts,tsx}": gate("web"),
  "packages/schemas/**/*.{ts,mjs,json}": gate("@agentforge/schemas"),
  "packages/engine/**/*.{ts,mjs,json}": gate("@agentforge/engine"),
  "packages/db/**/*.{ts,mjs,json,sql}": gate("@agentforge/db"),
  "packages/providers/**/*.{ts,mjs,json}": gate("@agentforge/providers"),
  "packages/nodes/**/*.{ts,mjs,json}": gate("@agentforge/nodes"),
  "packages/queue/**/*.{ts,mjs,json}": gate("@agentforge/queue", ["typecheck", "lint"]),
  "apps/api/**/*.{ts,mjs,json}": gate("api"),
  "apps/worker/**/*.{ts,mjs,json}": gate("worker"),
  "packages/{config,types,ui}/**/*.{ts,tsx}": () => "pnpm --filter web typecheck",
};

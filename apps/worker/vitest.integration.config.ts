import { defineConfig } from "vitest/config";

/** Needs Docker: starts throwaway Postgres and Redis containers. */
export default defineConfig({
  test: { include: ["integration/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 120_000 },
});

import { defineConfig } from "@playwright/test";

import { API_PORT, WEB_PORT } from "./e2e/ports.ts";

/** Needs Docker. Starts the whole system; only the model providers are replaced. */
export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/backend.ts",
  globalTimeout: 300_000,
  expect: { timeout: 15_000 },
  workers: 1,
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    // The inspector is only shown on wide screens.
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: `pnpm exec next dev --port ${WEB_PORT}`,
    url: `http://localhost:${WEB_PORT}/editor`,
    timeout: 120_000,
    env: { NEXT_PUBLIC_API_URL: `http://localhost:${API_PORT}` },
  },
});

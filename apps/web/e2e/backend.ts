import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { GenericContainer, Wait } from "testcontainers";

import { startFakeModels } from "./fake-models.ts";
import { API_PORT, MODELS_PORT, WEB_PORT } from "./ports.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

/** Starts the real API and worker with throwaway databases. Returns the teardown. */
export default async function startBackend(): Promise<() => Promise<void>> {
  const [postgres, redis, models] = await Promise.all([
    new PostgreSqlContainer("postgres:16").start(),
    new GenericContainer("redis:7")
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage("Ready to accept connections"))
      .start(),
    startFakeModels(MODELS_PORT),
  ]);
  const env = {
    ...process.env,
    DATABASE_URL: postgres.getConnectionUri(),
    REDIS_URL: `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
    PORT: String(API_PORT),
    CORS_ORIGINS: `http://localhost:${WEB_PORT}`,
    ANTHROPIC_API_KEY: "test",
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${MODELS_PORT}`,
    OPENAI_API_KEY: "test",
    OPENAI_BASE_URL: `http://127.0.0.1:${MODELS_PORT}/v1`,
  };
  const run = (directory: string, ...args: string[]): ChildProcess =>
    spawn(process.execPath, args, { cwd: root + directory, env, stdio: "inherit" });

  const [code] = await once(run("packages/db", "src/migrate-cli.ts"), "exit");
  if (code !== 0) throw new Error("the migrations failed");
  const processes = ["apps/api", "apps/worker"].map((app) =>
    run(app, "--import", "tsx", "src/main.ts"),
  );
  await waitForApi();

  return async () => {
    for (const child of processes) child.kill("SIGKILL");
    models.closeAllConnections();
    models.close();
    await Promise.all([postgres.stop(), redis.stop()]);
  };
}

async function waitForApi(): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const response = await fetch(`http://localhost:${API_PORT}/health`).catch(() => null);
    if (response?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("the API did not start");
}

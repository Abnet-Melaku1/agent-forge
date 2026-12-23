import { z } from "zod";

const configSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(8000),
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:3000")
    .transform((list) => list.split(",").map((origin) => origin.trim())),
});
export type Config = z.infer<typeof configSchema>;

/** Reads the environment, naming every missing or invalid variable at once. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    throw new Error(`invalid environment (see .env.example):\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

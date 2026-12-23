import { z } from "zod";

/** An empty value in .env means "not set". */
const optionalKey = z
  .string()
  .optional()
  .transform((key) => key?.trim() || undefined);

const configSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(10),
  ANTHROPIC_API_KEY: optionalKey,
  OPENAI_API_KEY: optionalKey,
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

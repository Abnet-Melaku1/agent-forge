import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import { type DatabaseClient, migrationsFolder } from "./client.ts";
import * as schema from "./schema.ts";

export interface TestDatabase extends DatabaseClient {
  /** Deletes all rows. */
  reset: () => Promise<void>;
}

/**
 * An in-process Postgres with every migration applied, so tests need no Docker. It has a single
 * connection: tests about locking or concurrency need a real server.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  return {
    db,
    reset: async () => {
      await db.execute(sql`truncate ${schema.workflows} cascade`);
    },
    close: () => client.close(),
  };
}

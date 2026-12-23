/** A separate worker process whose `slow` nodes never finish, for a test to kill. */
import { startTestWorker } from "./support.ts";

const { DATABASE_URL, REDIS_URL } = process.env;
if (!DATABASE_URL || !REDIS_URL) throw new Error("DATABASE_URL and REDIS_URL are required");
await startTestWorker(DATABASE_URL, REDIS_URL, { hang: true });

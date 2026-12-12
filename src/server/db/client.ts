import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";
import { executionAwarePool } from "./execution-fence.js";

/**
 * Idle clients emit `error` when the server closes them (restart, DROP DATABASE
 * … WITH (FORCE), network blip). Unhandled pool errors crash the Node process.
 */
export function createPool(databaseUrl: string) {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5000,
  });
  // Always handle idle errors (pg requires a listener). Vitest also patches
  // Pool for pg-boss; duplicate listeners remain harmless.
  pool.on("error", (error) => {
    if (process.env.VITEST || process.env.NODE_ENV === "test") return;
    console.error("Unexpected idle PostgreSQL client error", error);
  });
  return pool;
}

export function createDb(pool: pg.Pool) {
  return drizzle(executionAwarePool(pool), { schema });
}

export type Database = ReturnType<typeof createDb>;

import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";
import { executionAwarePool } from "./execution-fence.js";

export function createPool(databaseUrl: string) {
  return new pg.Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5000,
  });
}

export function createDb(pool: pg.Pool) {
  return drizzle(executionAwarePool(pool), { schema });
}

export type Database = ReturnType<typeof createDb>;

import { AsyncLocalStorage } from "node:async_hooks";
import type pg from "pg";
import type { Outcome } from "../modules/jobs/registry.js";

export interface Execution {
  runId: string;
  attemptId: string;
  correlationId: string;
  controller: AbortController;
  outcome?: Outcome;
  priority?: "interactive" | "normal" | "bulk" | "maintenance";
  configuration?: Record<string, unknown>;
}
export const executionScope = new AsyncLocalStorage<Execution>();
/** Allows cooperating metadata services to commit canonical values and protection together. */
export const metadataWriteScope = new AsyncLocalStorage<{
  pool: pg.Pool;
  client: pg.PoolClient;
  subjects: Set<string>;
  active: boolean;
  query(
    query: pg.QueryConfig | string,
    values?: unknown[],
  ): Promise<pg.QueryResult>;
  drain(): Promise<void>;
}>();

async function assertOwner(client: pg.PoolClient, execution: Execution) {
  const check = await client.query(
    `SELECT 1 FROM job_runs WHERE id=$1 AND execution_id=$2 AND status='running'
     AND cancel_requested_at IS NULL AND lease_until > clock_timestamp() FOR SHARE`,
    [execution.runId, execution.attemptId],
  );
  if (!check.rowCount) {
    execution.controller.abort();
    throw new Error("Execution ownership lost");
  }
}

// Existing domain services use both single statements and explicit Drizzle transactions.
// Hold a shared ownership lock through each commit, without holding it over filesystem or network I/O.
export function executionAwarePool(pool: pg.Pool): pg.Pool {
  const wrapped = new Proxy(pool, {
    get(target, key) {
      const write = metadataWriteScope.getStore();
      if (write?.active && write.pool === wrapped) {
        if (key === "query") return write.query;
        if (key === "connect")
          return () => {
            throw new Error("Nested connection inside metadata transaction");
          };
      }
      const execution = executionScope.getStore();
      if (execution && key === "query") {
        return async (query: pg.QueryConfig | string, values?: unknown[]) => {
          const client = await target.connect();
          try {
            await client.query("BEGIN");
            await assertOwner(client, execution);
            const result = await client.query(query, values);
            await assertOwner(client, execution);
            await client.query("COMMIT");
            return result;
          } catch (error) {
            await client.query("ROLLBACK");
            throw error;
          } finally {
            client.release();
          }
        };
      }
      if (execution && key === "connect") {
        return async () => {
          const client = await target.connect();
          let failedBegin = false;
          return new Proxy(client, {
            get(connection, method) {
              // Drizzle starts BEGIN before its release/finally block, while
              // explicit callers also roll back/release a rejected BEGIN.
              if (method === "release" && failedBegin) return () => {};
              if (method === "query")
                return async (
                  query: pg.QueryConfig | string,
                  values?: unknown[],
                ) => {
                  const statement = (
                    typeof query === "string" ? query : query.text
                  )
                    .trim()
                    .toUpperCase();
                  if (failedBegin) {
                    if (statement === "ROLLBACK")
                      return {
                        command: "ROLLBACK",
                        rowCount: null,
                        oid: 0,
                        rows: [],
                        fields: [],
                      };
                    throw new Error("Execution ownership lost");
                  }
                  if (statement === "COMMIT")
                    await assertOwner(connection, execution);
                  const result = await connection.query(query, values);
                  if (statement.startsWith("BEGIN")) {
                    try {
                      await assertOwner(connection, execution);
                    } catch (error) {
                      await connection.query("ROLLBACK");
                      failedBegin = true;
                      connection.release();
                      throw error;
                    }
                  }
                  return result;
                };
              const value = Reflect.get(connection, method);
              return typeof value === "function"
                ? value.bind(connection)
                : value;
            },
          });
        };
      }
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return wrapped;
}

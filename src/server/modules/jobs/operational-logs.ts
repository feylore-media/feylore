import type pg from "pg";
import type { FastifyBaseLogger } from "fastify";
import {
  operationalLogQuerySchema,
  operationalRetentionSchema,
  type OperationalLog,
} from "../../../shared/operations-monitoring.js";

// Persist only controlled identifiers and numbers. Raw errors, requests and payloads
// never enter diagnostic exports, including under unknown caller-supplied keys.
export function operationalContext(input: Record<string, unknown>) {
  const output: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(input)) {
    if (
      /^(runId|attemptId|workerId|correlationId|batchId|itemId|jobId)$/.test(
        key,
      ) &&
      typeof value === "string" &&
      /^[0-9a-f-]{36}$/i.test(value)
    )
      output[key] = value;
    if (
      /^(stage|processor|provider|task|outcome|reason|resource|pgErrorCode|failureClass)$/.test(
        key,
      ) &&
      typeof value === "string" &&
      /^[a-z0-9_.:-]{1,120}$/i.test(value)
    )
      output[key] = value;
    if (
      /^(durationMs|count)$/.test(key) &&
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0
    )
      output[key] = value;
  }
  return output;
}

export class OperationalLogs {
  private logger?: FastifyBaseLogger;
  private recent = new Map<string, number>();
  constructor(private pool: pg.Pool) {}
  setLogger(logger: FastifyBaseLogger) {
    this.logger = logger;
  }
  async record(
    severity: "info" | "warn" | "error",
    component: string,
    event: string,
    input: Record<string, unknown> = {},
  ) {
    if (
      !/^[a-z0-9.-]{1,100}$/.test(component) ||
      !/^[a-z0-9.-]{1,100}$/.test(event)
    )
      return;
    const context = operationalContext(input);
    // Repeated infrastructure failures are sampled once per minute per event.
    // Per-execution failures retain their independent durable attempt evidence.
    const key = `${component}:${event}`;
    if (!context.runId && Date.now() - (this.recent.get(key) ?? 0) < 60000)
      return;
    if (this.recent.size >= 128) this.recent.clear();
    this.recent.set(key, Date.now());
    this.logger?.[severity]({ component, event, ...context }, event);
    try {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(1178949975)");
        const policy = await this.policy(client);
        await client.query(
          `INSERT INTO operational_logs(severity,component,event,context) VALUES($1,$2,$3,$4)`,
          [severity, component, event, context],
        );
        await this.retain(client, policy);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } catch {
      this.logger?.warn(
        { component: "operations", event: "diagnostics.persistence.failed" },
        "diagnostics.persistence.failed",
      );
    }
  }
  async policy(
    client: Pick<pg.Pool, "query"> | Pick<pg.PoolClient, "query"> = this.pool,
  ) {
    return operationalRetentionSchema.parse(
      (
        await client.query(
          "SELECT value FROM system_settings WHERE key='operations.logs.retention.v1'",
        )
      ).rows[0]?.value ?? {},
    );
  }
  async retain(
    client: Pick<pg.PoolClient, "query">,
    policy: { days: number; maxRows: number },
  ) {
    // The count cap is strict; bounded row size follows from the context allowlist.
    await client.query(
      `DELETE FROM operational_logs WHERE observed_at<now()-make_interval(days=>$1) OR id IN(SELECT id FROM operational_logs ORDER BY observed_at DESC,id DESC OFFSET $2)`,
      [policy.days, policy.maxRows],
    );
  }
  async page(raw: unknown) {
    const q = operationalLogQuerySchema.parse(raw);
    const rows = await this.pool.query(
      `SELECT * FROM operational_logs WHERE
      ($1::uuid IS NULL OR (observed_at,id)<(SELECT observed_at,id FROM operational_logs WHERE id=$1))
      AND ($2::text IS NULL OR severity=$2) AND ($3::text IS NULL OR component=$3)
      AND ($4::timestamptz IS NULL OR observed_at>=$4) AND ($5::timestamptz IS NULL OR observed_at<=$5)
      AND ($6::text IS NULL OR context->>'runId'=$6) ORDER BY observed_at DESC,id DESC LIMIT $7`,
      [
        q.cursor ?? null,
        q.severity ?? null,
        q.component ?? null,
        q.since ?? null,
        q.until ?? null,
        q.run ?? null,
        q.limit + 1,
      ],
    );
    return {
      data: rows.rows.slice(0, q.limit).map((r): OperationalLog => ({
        id: r.id,
        observedAt: r.observed_at.toISOString(),
        severity: r.severity,
        component: r.component,
        event: r.event,
        repetitions: r.repetitions,
        context: operationalContext(r.context),
      })),
      nextCursor: rows.rows.length > q.limit ? rows.rows[q.limit - 1].id : null,
    };
  }
}

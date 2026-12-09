import { generateId } from "../../security/crypto.js";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { sql } from "drizzle-orm";
import { auditPageSchema } from "../../../shared/security-audit.js";
import { executionScope } from "../../db/execution-fence.js";

/** Audit payloads are a bounded nonsecret projection, never a copy of a request. */
export function safeAuditPayload(
  value: unknown,
  depth = 0,
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || depth > 4)
    return {};
  const safe: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value).slice(0, 64)) {
    if (
      /password|secret|token|credential|authorization|cookie|path|url|title|body|content|text|quote|note|email|username|displayname|filename/i.test(
        key,
      )
    ) {
      safe[key] = "[redacted]";
      continue;
    }
    if (
      typeof entry === "boolean" ||
      typeof entry === "number" ||
      entry === null
    )
      safe[key] = entry;
    else if (typeof entry === "string")
      safe[key] =
        /^(id|.*Id|type|action|reason|channel|section|module|mode|status|key|task|capability|permission|operation|source|destination|trigger|outcome|version|timezone)$/.test(
          key,
        ) && /^[a-z0-9_.:-]{1,160}$/i.test(entry)
          ? entry
          : "[redacted]";
    else if (Array.isArray(entry))
      safe[key] = entry
        .slice(0, 64)
        .map((v) =>
          typeof v === "string" &&
          /^(permissions|roleNames|fields|changes|enabled|disabled|modules|capabilities|ids|keys)$/.test(
            key,
          ) &&
          /^[a-z0-9_.:-]{1,100}$/i.test(v)
            ? v
            : typeof v === "number" || typeof v === "boolean"
              ? v
              : "[redacted]",
        );
    else safe[key] = safeAuditPayload(entry, depth + 1);
  }
  return safe;
}

export class AuditService {
  constructor(private readonly db: Database) {}

  async log(
    actorUserId: string | null,
    type: string,
    payload?: Record<string, unknown>,
    ipAddress?: string,
    resourceType?: string,
    resourceId?: string,
    outcome:
      "success" | "denied" | "failure" | "recorded" = /denied|forbidden/i.test(
      type,
    )
      ? "denied"
      : /failed|failure/i.test(type)
        ? "failure"
        : "success",
  ) {
    const execution = executionScope.getStore();
    if (execution && !actorUserId) {
      const result = await this.db.execute(
        sql`SELECT actor_user_id FROM job_runs WHERE id=${execution.runId}`,
      );
      actorUserId = (result.rows[0]?.actor_user_id as string | null) ?? null;
    }
    await this.db.insert(schema.auditEvents).values({
      id: generateId(),
      actorUserId: actorUserId ?? undefined,
      type,
      resourceType,
      resourceId,
      ipAddress,
      payload: safeAuditPayload({
        ...payload,
        ...(execution
          ? {
              runId: execution.runId,
              attemptId: execution.attemptId,
              correlationId: execution.correlationId,
            }
          : {}),
      }),
      outcome,
    });
  }
  async page(raw: unknown) {
    const q = auditPageSchema.parse(raw);
    const result = await this.db
      .execute(sql`SELECT id,actor_user_id,type,resource_type,resource_id,outcome,payload,created_at FROM audit_events WHERE
      (${q.cursor ?? null}::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM audit_events WHERE id=${q.cursor ?? null}::uuid))
      AND (${q.actor ?? null}::uuid IS NULL OR actor_user_id=${q.actor ?? null}::uuid)
      AND (${q.action ?? null}::text IS NULL OR type=${q.action ?? null}) AND (${q.resource ?? null}::text IS NULL OR resource_type=${q.resource ?? null})
      AND (${q.outcome ?? null}::text IS NULL OR outcome=${q.outcome ?? null}) AND (${q.since ?? null}::timestamptz IS NULL OR created_at>=${q.since ?? null}::timestamptz)
      AND (${q.until ?? null}::timestamptz IS NULL OR created_at<=${q.until ?? null}::timestamptz) ORDER BY created_at DESC,id DESC LIMIT ${q.limit + 1}`);
    return {
      data: result.rows.slice(0, q.limit).map((r) => ({
        id: r.id,
        actorUserId: r.actor_user_id,
        type: r.type,
        resourceType: r.resource_type,
        resourceId: r.resource_id,
        outcome: r.outcome,
        payload: safeAuditPayload(r.payload),
        createdAt: new Date(String(r.created_at)).toISOString(),
      })),
      nextCursor:
        result.rows.length > q.limit ? result.rows[q.limit - 1].id : null,
    };
  }
}

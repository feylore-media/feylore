import { createHash, randomUUID } from "node:crypto";
import type { Database } from "../../db/client.js";
import { executionScope } from "../../db/execution-fence.js";
import {
  maintenancePolicySchema,
  type MaintenanceReport,
} from "../../../shared/maintenance.js";
import { taskPageSchema } from "../../../shared/task-platform.js";
import { NotFoundError } from "../../../shared/errors.js";
import type { NotificationService } from "../notifications/service.js";
import { AuthorizationService } from "../authorization/service.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import { AsyncLocalStorage } from "node:async_hooks";
const phaseScope = new AsyncLocalStorage<string>();

export class MaintenanceReporting {
  constructor(readonly db: Database) {}
  async begin(scope: Record<string, unknown>) {
    const id = executionScope.getStore()!.runId;
    await this.db.$client.query(
      "INSERT INTO maintenance_reports(run_id,scope) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [id, scope],
    );
    return id;
  }
  phase<T>(name: string, work: () => Promise<T>) {
    return phaseScope.run(name, work);
  }
  async checkpoint() {
    return (
      ((
        await this.db.$client.query(
          "SELECT checkpoint->$2 checkpoint FROM maintenance_reports WHERE run_id=$1",
          [executionScope.getStore()!.runId, phaseScope.getStore() ?? "root"],
        )
      ).rows[0].checkpoint as Record<string, unknown>) ?? {}
    );
  }
  async save(
    checkpoint: Record<string, unknown>,
    counts: {
      examined?: number;
      updated?: number;
      skipped?: number;
      unresolved?: number;
    } = {},
  ) {
    await this.db.$client.query(
      "UPDATE maintenance_reports SET checkpoint=jsonb_set(checkpoint,ARRAY[$7::text],$2,true),examined=examined+$3,updated=updated+$4,skipped=skipped+$5,unresolved=unresolved+$6,updated_at=now() WHERE run_id=$1",
      [
        executionScope.getStore()!.runId,
        checkpoint,
        counts.examined ?? 0,
        counts.updated ?? 0,
        counts.skipped ?? 0,
        counts.unresolved ?? 0,
        phaseScope.getStore() ?? "root",
      ],
    );
  }
  async finding(key: string, reason: string, type?: string, id?: string) {
    if (!/^[a-z0-9_.-]{1,100}$/.test(reason)) reason = "maintenance_failed";
    const result = await this.db.$client.query(
      "INSERT INTO maintenance_findings(id,run_id,finding_key,reason,subject_type,subject_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id",
      [
        randomUUID(),
        executionScope.getStore()!.runId,
        createHash("sha256").update(key).digest("hex"),
        reason,
        type ?? null,
        id ?? null,
      ],
    );
    if (result.rowCount)
      await this.db.$client.query(
        "UPDATE maintenance_reports SET unresolved=unresolved+1 WHERE run_id=$1",
        [executionScope.getStore()!.runId],
      );
  }
  async read(runId: string, raw: unknown = {}): Promise<MaintenanceReport> {
    const q = taskPageSchema.parse(raw),
      row = (
        await this.db.$client.query(
          "SELECT r.*,j.type,j.status FROM maintenance_reports r JOIN job_runs j ON j.id=r.run_id WHERE r.run_id=$1",
          [runId],
        )
      ).rows[0];
    if (!row) throw new NotFoundError("Maintenance report not found");
    const reasons = await this.db.$client.query(
      "SELECT reason,count(*)::int count FROM maintenance_findings WHERE run_id=$1 GROUP BY reason ORDER BY count(*) DESC,reason LIMIT 100",
      [runId],
    );
    const page = await this.db.$client.query(
      "SELECT id,reason,subject_type,subject_id FROM maintenance_findings WHERE run_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3",
      [runId, q.cursor ?? null, q.limit + 1],
    );
    return {
      runId,
      task: row.type,
      status: row.status,
      scope: row.scope,
      examined: Number(row.examined),
      updated: Number(row.updated),
      skipped: Number(row.skipped),
      unresolved: Number(row.unresolved),
      reasons: reasons.rows,
      items: page.rows.slice(0, q.limit).map((r) => ({
        id: r.id,
        reason: r.reason,
        subjectType: r.subject_type,
        subjectId: r.subject_id,
      })),
      nextCursor: page.rows.length > q.limit ? page.rows[q.limit - 1].id : null,
    };
  }
  async notify(
    runId: string,
    notifications: NotificationService,
    early = false,
  ) {
    const report = await this.read(runId, { limit: 100 });
    const scopeKey = createHash("sha256")
      .update(JSON.stringify(report.scope))
      .digest("hex");
    if (!report.unresolved) {
      await this.db.$client.query(
        "UPDATE maintenance_alert_states SET active=false WHERE task=$1 AND scope_key=$2",
        [report.task, scopeKey],
      );
      return;
    }
    if (
      early &&
      (
        await this.db.$client.query(
          "SELECT 1 FROM maintenance_alert_states WHERE task=$1 AND scope_key=$2 AND active",
          [report.task, scopeKey],
        )
      ).rowCount
    )
      return;
    const settings = (
      await this.db.$client.query(
        "SELECT value FROM system_settings WHERE key='maintenance.policy.v1'",
      )
    ).rows[0]?.value;
    const actor = (
      await this.db.$client.query(
        "SELECT actor_user_id FROM job_runs WHERE id=$1",
        [runId],
      )
    ).rows[0]?.actor_user_id;
    const recipients = [
      ...new Set([
        ...maintenancePolicySchema.parse(settings ?? {}).recipients,
        ...(actor ? [actor] : []),
      ]),
    ];
    // Stable condition signature excludes counts/run IDs. Unchanged recurring faults notify once.
    const signature = (
      await this.db.$client.query(
        "SELECT reason,bit_xor(hashtextextended(finding_key,0))::text signature FROM maintenance_findings WHERE run_id=$1 GROUP BY reason ORDER BY reason",
        [runId],
      )
    ).rows;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([report.task, report.scope, signature]))
      .digest("hex");
    const state = (
      await this.db.$client.query(
        `INSERT INTO maintenance_alert_states(task,scope_key,signature,generation,active) VALUES($1,$2,$3,1,true)
      ON CONFLICT(task,scope_key) DO UPDATE SET generation=CASE WHEN NOT maintenance_alert_states.active OR maintenance_alert_states.signature<>excluded.signature THEN maintenance_alert_states.generation+1 ELSE maintenance_alert_states.generation END,signature=excluded.signature,active=true RETURNING generation`,
        [report.task, scopeKey, fingerprint],
      )
    ).rows[0];
    for (const id of recipients) {
      const permissions = await new AuthorizationService(
        this.db,
      ).loadUserPermissions(id);
      const active = (
        await this.db.$client.query(
          "SELECT 1 FROM users WHERE id=$1 AND disabled_at IS NULL",
          [id],
        )
      ).rowCount;
      if (
        !active ||
        !permissions.has(PERMISSIONS.JOBS_READ) ||
        !permissions.has(PERMISSIONS.SYSTEM_SETTINGS_WRITE)
      )
        continue;
      await notifications.deliverDraft({
        recipient: { kind: "users", userIds: [id] },
        type: "maintenance.report",
        title: "Maintenance needs attention",
        body: `${report.task}: ${report.unresolved} unresolved; ${report.reasons.map((r) => `${r.reason}: ${r.count}`).join("; ")}`,
        href: `/admin/operations/history?run=${runId}`,
        subjectType: "maintenance",
        subjectId: runId,
        dedupeKey: `maintenance:${report.task}:${scopeKey}:${state.generation}`,
      });
    }
  }
}

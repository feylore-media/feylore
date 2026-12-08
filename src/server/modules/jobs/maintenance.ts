import type pg from "pg";
import type { AppContext } from "../../context.js";
import {
  maintenancePolicySchema,
  maintenanceScopeSchema,
  type MaintenanceScope,
} from "../../../shared/maintenance.js";
import { MAINTENANCE_TASKS } from "./maintenance-registry.js";
import { MaintenanceReporting } from "./maintenance-reporting.js";
import { StorageMaintenance } from "../storage/maintenance.js";
import { LibraryMaintenance } from "./library-maintenance.js";
import { MetadataMaintenance } from "../metadata/maintenance.js";
import { DatabaseBackups } from "./backups.js";
import { IngestArchiveService } from "../ingest/archive.js";
import { IngestionConversionService } from "../ingest/conversion.js";
import { IngestionStateService } from "../ingest/state-service.js";
import { recoverIncompleteIngestItems } from "../ingest/recovery.js";
import { runStatsBackfill } from "../stats/backfill.js";
import { retainTaskHistory } from "./retention.js";
import { IngestWatcher } from "../ingest/watcher.js";

export class MaintenanceService {
  readonly reports: MaintenanceReporting;
  constructor(readonly ctx: AppContext) {
    this.reports = new MaintenanceReporting(ctx.db);
  }
  private async clubs(signal: AbortSignal) {
    await this.ctx.clubSchedules.runScheduleTick();
    signal.throwIfAborted();
    const result = await this.ctx.clubSelection.runTransitionSweep();
    if (result.stopped)
      await this.reports.finding("clubs", "club_selection_review");
    await this.reports.save(
      {},
      {
        examined: result.advanced + result.stopped,
        updated: result.advanced,
      },
    );

    let cursor = String((await this.reports.checkpoint()).club ?? "");
    for (;;) {
      const rows = await this.ctx.db.$client.query(
        "SELECT c.id FROM clubs c WHERE c.id::text>$1 AND NOT EXISTS(SELECT 1 FROM club_members m WHERE m.club_id=c.id AND m.user_id=c.owner_user_id AND m.role='owner') ORDER BY c.id::text LIMIT 128",
        [cursor],
      );
      if (!rows.rowCount) break;
      for (const row of rows.rows) {
        signal.throwIfAborted();
        await this.reports.finding(
          row.id,
          "club_owner_membership_review",
          "club",
          row.id,
        );
        cursor = row.id;
        await this.reports.save({ club: cursor }, { examined: 1 });
      }
    }
  }
  async run(task: string, scope: MaintenanceScope, signal: AbortSignal) {
    const runId = await this.reports.begin(scope),
      storage = new StorageMaintenance(this.ctx),
      library = new LibraryMaintenance(this.ctx),
      metadata = new MetadataMaintenance(this.ctx),
      backups = new DatabaseBackups(this.ctx);
    try {
      switch (task) {
        case "maintenance.staging": {
          const state = new IngestionStateService(this.ctx.db);
          await state.recoverAbandonedAttempts();
          await state.reconcileCleanupDispatch();
          await recoverIncompleteIngestItems(this.ctx.ingest.items, (id) =>
            this.ctx.ingest.enqueueProcess(id),
          );
          const watcher = new IngestWatcher(
            this.ctx.ingest,
            this.ctx.db,
            this.ctx.files,
          );
          const result = await watcher.reconcileNow(signal);
          if (result) {
            await this.reports.save(
              {},
              { examined: result.examined, updated: result.submitted },
            );
            for (const id of result.unavailable)
              await this.reports.finding(
                id,
                "staging_mount_unavailable",
                "storage",
                id,
              );
            if (result.missing)
              await this.reports.finding(
                "staging-missing",
                "staging_media_missing",
              );
            if (result.changed)
              await this.reports.finding(
                "staging-changed",
                "staging_media_changed",
              );
          }
          break;
        }
        case "maintenance.filesystem":
          await storage.reconcile(scope, signal);
          break;
        case "maintenance.integrity":
          await storage.reconcile(scope, signal, true);
          break;
        case "maintenance.cleanup": {
          const archive = new IngestArchiveService(
            this.ctx.db,
            this.ctx.config,
          );
          await this.reports.phase("archives", async () => {
            let cursor = String((await this.reports.checkpoint()).cursor ?? "");
            for (;;) {
              signal.throwIfAborted();
              const result = await archive.reclaimAbandoned(128, cursor);
              await this.reports.save(
                { cursor: result.nextCursor ?? cursor },
                { examined: result.examined, updated: result.retired },
              );
              if (result.review)
                await this.reports.finding(
                  "archives",
                  "archive_ownership_review",
                );
              if (!result.nextCursor) break;
              cursor = result.nextCursor;
            }
          });
          const rows = await this.ctx.db.$client.query(
            "SELECT DISTINCT a.item_id FROM ingestion_artifacts a WHERE artifact_key LIKE 'conversion:workspace:%' AND lifecycle<>'retired' AND NOT EXISTS(SELECT 1 FROM job_runs j WHERE j.correlation_id=a.item_id AND j.status IN ('queued','running')) AND NOT EXISTS(SELECT 1 FROM files f WHERE f.storage_location_id=a.storage_id AND f.relative_path LIKE a.relative_path||'/%') ORDER BY a.item_id LIMIT 128",
          );
          for (const row of rows.rows) {
            signal.throwIfAborted();
            await new IngestionConversionService(
              this.ctx.db,
              this.ctx.ingest.capabilities,
              this.ctx.config,
            ).cleanup(row.item_id);
            await this.reports.save({}, { examined: 1 });
          }
          await backups.retain(signal);
          const retained = (
            await this.ctx.db.$client.query(
              "SELECT value FROM system_settings WHERE key='tasks.platform.v1'",
            )
          ).rows[0]?.value;
          const deleted = await retainTaskHistory(
            this.ctx.db.$client,
            retained?.historyDays ?? 30,
          );
          await this.reports.save(await this.reports.checkpoint(), {
            examined: deleted,
            updated: deleted,
          });
          break;
        }
        case "maintenance.artwork":
          await storage.artwork(signal);
          break;
        case "maintenance.metadata":
          await this.reports.phase("providers", () =>
            metadata.providersAndDatasets(scope, signal),
          );
          await this.reports.phase("aliases", () =>
            metadata.aliases(scope, signal),
          );
          await this.reports.phase("activation", () =>
            metadata.activatedLocal(signal),
          );
          break;
        case "maintenance.aliases":
          await metadata.aliases(scope, signal);
          break;
        case "maintenance.dataset-local":
          await metadata.activatedLocal(signal);
          break;
        case "maintenance.search":
          await this.reports.phase("search", () =>
            library.search(scope, signal),
          );
          await this.reports.phase("artwork", () => storage.artwork(signal));
          break;
        case "maintenance.library":
          await this.reports.phase("consistency", () =>
            library.consistency(signal),
          );
          await this.reports.phase("duplicates", () =>
            library.duplicates(signal),
          );
          {
            const policy = await backups.policy();
            if (policy.integrity.sampleEnabled)
              await this.reports.phase("integrity", () =>
                storage.reconcile({ ...scope, full: false }, signal, true),
              );
          }
          break;
        case "maintenance.duplicates":
          await library.duplicates(signal);
          break;
        case "maintenance.statistics": {
          let cp = await this.reports.checkpoint(),
            cursor = String(cp.user ?? "");
          for (;;) {
            const users = await this.ctx.db.$client.query(
              "SELECT id FROM users WHERE disabled_at IS NULL AND ($1::uuid IS NULL OR id=$1) AND id::text>$2 ORDER BY id::text LIMIT 32",
              [scope.userId ?? null, cursor],
            );
            if (!users.rowCount) break;
            for (const user of users.rows) {
              signal.throwIfAborted();
              const result = await runStatsBackfill(
                this.ctx.db,
                this.ctx.statsRecorder,
                user.id,
                signal,
              );
              cursor = user.id;
              cp = { user: cursor };
              await this.reports.save(cp, {
                examined: result.users,
                updated:
                  result.ratings +
                  result.completions +
                  result.sessions +
                  result.plays,
              });
            }
          }
          break;
        }
        case "maintenance.users":
          await this.reports.phase("users", () => library.users(scope, signal));
          if (!scope.userId)
            await this.reports.phase("clubs", () => this.clubs(signal));
          break;
        case "maintenance.clubs": {
          await this.clubs(signal);
          break;
        }
        case "maintenance.system": {
          await this.ctx.jobs.execution.reconcile();
          signal.throwIfAborted();
          const stale = await this.ctx.db.$client.query(
            "SELECT DISTINCT a.worker_id id FROM job_runs j JOIN job_execution_attempts a ON a.id=j.execution_id JOIN task_workers w ON w.id=a.worker_id WHERE j.status='running' AND w.heartbeat_at<now()-interval '30 seconds' LIMIT 128",
          );
          for (const row of stale.rows)
            await this.reports.finding(
              row.id,
              "worker_heartbeat_stale",
              "worker",
              row.id,
            );
          await this.reports.save({}, { examined: stale.rowCount ?? 0 });
          break;
        }
        case "maintenance.retention": {
          const value = (
            await this.ctx.db.$client.query(
              "SELECT value FROM system_settings WHERE key='tasks.platform.v1'",
            )
          ).rows[0]?.value;
          const deleted = await retainTaskHistory(
            this.ctx.db.$client,
            value?.historyDays ?? 30,
          );
          await backups.retain(signal);
          await this.reports.save({}, { examined: deleted, updated: deleted });
          break;
        }
        case "maintenance.backup":
          await backups.create(signal);
          break;
        case "maintenance.backup-verify":
          await backups.verify(signal);
          break;
        default:
          throw new Error("maintenance_task_unavailable");
      }
    } catch (error) {
      signal.throwIfAborted();
      await this.reports.finding(
        task,
        error instanceof Error &&
          /^(backup|processor)_[a-z_]{1,90}$/.test(error.message)
          ? error.message
          : task.startsWith("maintenance.backup")
            ? "backup_operation_failed"
            : "maintenance_operation_failed",
      );
      throw error;
    } finally {
      if (!signal.aborted)
        await this.reports.notify(runId, this.ctx.notifications);
    }
  }
}
export async function registerMaintenanceHandlers(
  ctx: AppContext,
  options: { installSchedules?: boolean } = {},
) {
  const maintenance = new MaintenanceService(ctx);
  for (const key of MAINTENANCE_TASKS)
    await ctx.jobs.execution.register(key, (payload, signal) => {
      const { feyloreJobId: deliveryId, ...input } = payload;
      void deliveryId;
      return maintenance.run(key, maintenanceScopeSchema.parse(input), signal);
    });
  if (options.installSchedules !== false)
    await installMaintenanceSchedules(ctx);
}
/** Persisted shared schedules, initialized once; administrator edits survive restarts. */
export async function installMaintenanceSchedules(
  ctx: AppContext,
  executor: Pick<pg.PoolClient, "query"> = ctx.db.$client,
) {
  const timezone =
    (
      await executor.query(
        "SELECT value->>'timezone' timezone FROM system_settings WHERE key='tasks.platform.v1'",
      )
    ).rows[0]?.timezone ?? "UTC";
  const { nextOccurrence } = await import("./scheduling.js");
  for (const [key, task, cron] of [
    ["hourly-staging", "maintenance.staging", "5 * * * *"],
    ["daily-statistics", "maintenance.statistics", "0 4 * * *"],
    ["hourly-system", "maintenance.system", "15 * * * *"],
  ] as const) {
    await executor.query(
      "INSERT INTO task_schedules(id,name,task,definition_version,trigger_kind,cron,timezone,enabled,missed,payload,configuration,next_run,preset_key) VALUES(gen_random_uuid(),$1,$2,1,'cron',$3,$4,true,'run_once','{}','{}',$5,$1) ON CONFLICT(preset_key) DO NOTHING",
      [
        `builtin:${key}`,
        task,
        cron,
        timezone,
        nextOccurrence({ trigger: "cron", cron, timezone }, new Date()),
      ],
    );
  }
  const policy = maintenancePolicySchema.parse(
    (
      await executor.query(
        "SELECT value FROM system_settings WHERE key='maintenance.policy.v1'",
      )
    ).rows[0]?.value ?? {},
  );
  if (policy.backup.enabled && policy.backup.daily) {
    const next = nextOccurrence(
      { trigger: "cron", cron: policy.backup.cron, timezone },
      new Date(),
    );
    await executor.query(
      "INSERT INTO task_schedules(id,name,task,definition_version,trigger_kind,cron,timezone,enabled,missed,payload,configuration,next_run,preset_key) VALUES(gen_random_uuid(),'Daily database backup','maintenance.backup',1,'cron',$1,$2,true,'run_once','{}','{}',$3,'builtin:daily-backup') ON CONFLICT(preset_key) DO NOTHING",
      [policy.backup.cron, timezone, next],
    );
    await executor.query(
      "INSERT INTO task_schedules(id,name,task,definition_version,trigger_kind,cron,timezone,enabled,missed,payload,configuration,next_run,preset_key) VALUES(gen_random_uuid(),'Saturday backup verification','maintenance.backup-verify',1,'cron','0 3 * * 6',$1,true,'run_once','{}','{}',$2,'builtin:weekly-backup-verification') ON CONFLICT(preset_key) DO NOTHING",
      [
        timezone,
        nextOccurrence(
          { trigger: "cron", cron: "0 3 * * 6", timezone },
          new Date(),
        ),
      ],
    );
  }
  await executor.query(
    "INSERT INTO task_schedules(id,name,task,definition_version,trigger_kind,cron,timezone,enabled,missed,payload,configuration,next_run,preset_key) VALUES(gen_random_uuid(),'Monthly comprehensive integrity audit','maintenance.integrity',1,'cron','0 5 1 * *',$1,false,'skip','{\"full\":true}','{}',$2,'builtin:monthly-integrity') ON CONFLICT(preset_key) DO NOTHING",
    [
      timezone,
      nextOccurrence(
        { trigger: "cron", cron: "0 5 1 * *", timezone },
        new Date(),
      ),
    ],
  );
}

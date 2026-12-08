import fs from "node:fs/promises";
import path from "node:path";
import { createReadStream } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import type { AppContext } from "../../context.js";
import { executionScope } from "../../db/execution-fence.js";
import { StorageAdapter } from "../storage/adapter.js";
import { runBoundedProcessor } from "./processor-process.js";
import { MaintenanceReporting } from "./maintenance-reporting.js";
import {
  maintenancePolicySchema,
  type MaintenancePolicy,
} from "../../../shared/maintenance.js";
import { z } from "zod";
interface BackupReceipt {
  id: string;
  run_id: string;
  relative_path: string;
  state: string;
  checksum: string | null;
  size: string | number | null;
  evidence: {
    directory?: Record<string, unknown>;
    file?: Record<string, unknown>;
    manifest?: Record<string, unknown>;
  };
}
const manifestSchema = z.object({
  version: z.literal(1),
  id: z.uuid(),
  runId: z.uuid(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().nonnegative(),
});

export const backupIdentity = (stat: {
  ino: number;
  dev: number;
  birthtimeMs: number;
}) => ({
  ino: String(stat.ino),
  dev: String(stat.dev),
  birthtimeMs: stat.birthtimeMs,
});
export const sameBackupIdentity = (
  e: Record<string, unknown>,
  s: { ino: number; dev: number; birthtimeMs: number },
) =>
  e.ino === String(s.ino) &&
  e.dev === String(s.dev) &&
  e.birthtimeMs === s.birthtimeMs;
export class DatabaseBackups {
  readonly report: MaintenanceReporting;
  constructor(private ctx: AppContext) {
    this.report = new MaintenanceReporting(ctx.db);
  }
  async policy() {
    return maintenancePolicySchema.parse(
      (
        await this.ctx.db.$client.query(
          "SELECT value FROM system_settings WHERE key='maintenance.policy.v1'",
        )
      ).rows[0]?.value ?? {},
    );
  }
  async destination(requireSpace = true, configured?: MaintenancePolicy) {
    const policy = configured ?? (await this.policy()),
      id = policy.backup.storageLocationId;
    if (!policy.backup.enabled || !id) throw new Error("backup_not_configured");
    const loc = (
      await this.ctx.db.$client.query(
        "SELECT * FROM storage_locations WHERE id=$1",
        [id],
      )
    ).rows[0];
    if (
      loc?.kind !== "managed" ||
      !loc.operations?.write ||
      !loc.operations?.delete
    )
      throw new Error("backup_destination_permissions");
    const adapter = new StorageAdapter({
      id,
      name: loc.name,
      rootPath: loc.root_path,
      kind: loc.kind,
      operations: loc.operations,
    });
    const root = await adapter.resolve("");
    await fs.access(root, fs.constants.R_OK | fs.constants.W_OK);
    const space = await fs.statfs(root);
    if (
      requireSpace &&
      space.bavail * space.bsize <
        policy.backup.minimumFreeBytes + policy.backup.maxBytes
    )
      throw new Error("backup_free_space");
    return { policy, adapter, id };
  }
  async create(signal: AbortSignal) {
    const { policy, adapter, id: storageId } = await this.destination(),
      run = executionScope.getStore()!.runId;
    const lock = await this.ctx.db.$client.connect();
    try {
      // Shared with other readers; exclusive migrations wait, ordinary application writes continue.
      await lock.query("SELECT pg_advisory_lock_shared(1178949964)");
      await lock.query("SELECT pg_advisory_lock(hashtextextended($1,87))", [
        `backup:${storageId}`,
      ]);
      const prior = (
        await lock.query(
          "SELECT * FROM database_backups WHERE run_id=$1 AND state IN ('writing','failed','created','verified') ORDER BY created_at DESC LIMIT 1",
          [run],
        )
      ).rows[0];
      if (prior) {
        const finalized = await this.recoverFinalization(
          adapter,
          prior,
          signal,
        );
        if (finalized) {
          await this.report.save(
            { backupId: prior.id },
            { examined: 1, skipped: 1 },
          );
          return;
        }
        if (["created", "verified"].includes(prior.state))
          throw new Error("backup_receipt_invalid");
      }
      const id = randomUUID(),
        directory = `.feylore-backups/${id}`,
        relative = `${directory}/database.dump`;
      await this.ctx.db.$client.query(
        "INSERT INTO database_backups(id,run_id,storage_id,relative_path,state) VALUES($1,$2,$3,$4,'writing')",
        [id, run, storageId, relative],
      );
      await fs.mkdir(await adapter.resolve(".feylore-backups"), {
        recursive: true,
        mode: 0o700,
      });
      const root = await adapter.resolve(directory);
      await fs.mkdir(root, { mode: 0o700 });
      const partial = await adapter.resolve(`${directory}/database.partial`),
        handle = await fs.open(partial, "wx", 0o600);
      const evidence: {
        directory: ReturnType<typeof backupIdentity>;
        file: ReturnType<typeof backupIdentity>;
        manifest?: ReturnType<typeof backupIdentity>;
      } = {
        directory: backupIdentity(await fs.lstat(root)),
        file: backupIdentity(await handle.stat()),
      };
      await handle.close();
      await this.ctx.db.$client.query(
        "UPDATE database_backups SET evidence=$2 WHERE id=$1",
        [id, evidence],
      );
      try {
        const result = await runBoundedProcessor<{
          ok: boolean;
          reason?: string;
        }>(
          new URL(
            import.meta.url.endsWith(".ts")
              ? "./backup-process.ts"
              : "./backup-process.js",
            import.meta.url,
          ),
          {
            mode: "dump",
            databaseUrl: this.ctx.config.DATABASE_URL,
            minimumFreeBytes: policy.backup.minimumFreeBytes,
          },
          root,
          {
            timeoutMs: policy.backup.timeoutMinutes * 60000,
            memoryMiB: 128,
            maxBytes: policy.backup.maxBytes,
          },
          signal,
        );
        if (!result.ok)
          throw new Error(
            result.reason === "backup_free_space"
              ? "backup_free_space"
              : "backup_creation_failed",
          );
        signal.throwIfAborted();
        if (!sameBackupIdentity(evidence.file, await fs.lstat(partial)))
          throw new Error("backup_identity_changed");
        const checksum = await this.hash(partial, signal),
          stat = await fs.stat(partial);
        const manifestPartial = await adapter.resolve(
          `${directory}/manifest.partial`,
        );
        const manifest = await fs.open(manifestPartial, "wx", 0o600);
        try {
          await manifest.writeFile(
            JSON.stringify({
              version: 1,
              id,
              runId: run,
              sha256: checksum,
              size: stat.size,
            }),
          );
          await manifest.sync();
          evidence.manifest = backupIdentity(await manifest.stat());
        } finally {
          await manifest.close();
        }
        // Commit intent before finalization; recovery checks both owned names.
        await this.ctx.db.$client.query(
          "UPDATE database_backups SET checksum=$2,size=$3,evidence=$4 WHERE id=$1",
          [id, checksum, stat.size, evidence],
        );
        await fs.rename(partial, await adapter.resolve(relative));
        await fs.rename(
          manifestPartial,
          await adapter.resolve(`${directory}/manifest.json`),
        );
        const dir = await fs.open(root, "r");
        try {
          await dir.sync();
        } finally {
          await dir.close();
        }
        for (const parent of [".feylore-backups", ""]) {
          const handle = await fs.open(await adapter.resolve(parent), "r");
          try {
            await handle.sync();
          } finally {
            await handle.close();
          }
        }
        await this.ctx.db.$client.query(
          "UPDATE database_backups SET state='created' WHERE id=$1",
          [id],
        );
        await this.report.save({ backupId: id }, { examined: 1, updated: 1 });
      } catch (error) {
        await this.ctx.db.$client
          .query(
            "UPDATE database_backups SET state='failed',reason='backup_creation_failed' WHERE id=$1",
            [id],
          )
          .catch(() => {});
        throw error;
      }
    } finally {
      await lock
        .query("SELECT pg_advisory_unlock_shared(1178949964)")
        .catch(() => {});
      await lock
        .query("SELECT pg_advisory_unlock(hashtextextended($1,87))", [
          `backup:${storageId}`,
        ])
        .catch(() => {});
      lock.release();
    }
  }
  private async hash(file: string, signal: AbortSignal) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file, { signal }))
      hash.update(chunk);
    return hash.digest("hex");
  }
  private async manifest(
    adapter: StorageAdapter,
    directory: string,
    backup: { id: string; run_id: string },
    name = "manifest.json",
  ) {
    const full = await adapter.resolve(`${directory}/${name}`),
      stat = await fs.lstat(full);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8192)
      throw new Error("backup_manifest_invalid");
    const value = manifestSchema.parse(
      JSON.parse(await fs.readFile(full, "utf8")),
    );
    if (value.id !== backup.id || value.runId !== backup.run_id)
      throw new Error("backup_manifest_identity");
    return { value, identity: backupIdentity(stat) };
  }
  private async recoverFinalization(
    adapter: StorageAdapter,
    backup: BackupReceipt,
    signal: AbortSignal,
  ) {
    const directory = path.posix.dirname(backup.relative_path);
    if (directory !== `.feylore-backups/${backup.id}`)
      throw new Error("backup_ownership_review");
    const full = await adapter.resolve(backup.relative_path);
    const stat = await fs.lstat(full).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!stat) return false;
    const root = await adapter.resolve(directory);
    if (
      !sameBackupIdentity(
        backup.evidence.directory ?? {},
        await fs.lstat(root),
      ) ||
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      !sameBackupIdentity(backup.evidence.file ?? {}, stat)
    )
      throw new Error("backup_identity_changed");
    const entries = await fs.readdir(root);
    if (
      entries.some(
        (name) =>
          !["database.dump", "manifest.json", "manifest.partial"].includes(
            name,
          ),
      )
    )
      throw new Error("backup_unknown_contents");
    const name = entries.includes("manifest.json")
      ? "manifest.json"
      : "manifest.partial";
    const manifest = await this.manifest(adapter, directory, backup, name);
    if (
      stat.size !== manifest.value.size ||
      (await this.hash(full, signal)) !== manifest.value.sha256 ||
      (backup.checksum && backup.checksum !== manifest.value.sha256)
    )
      throw new Error("backup_checksum_mismatch");
    if (name === "manifest.partial")
      await fs.rename(
        await adapter.resolve(`${directory}/${name}`),
        await adapter.resolve(`${directory}/manifest.json`),
      );
    const handle = await fs.open(root, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (["writing", "failed"].includes(backup.state))
      await this.ctx.db.$client.query(
        "UPDATE database_backups SET state='created',checksum=$2,size=$3,evidence=jsonb_set(evidence,'{manifest}',$4,true),reason='finalization_recovered' WHERE id=$1",
        [
          backup.id,
          manifest.value.sha256,
          manifest.value.size,
          manifest.identity,
        ],
      );
    return true;
  }
  async verify(signal: AbortSignal) {
    const { adapter, id: storageId, policy } = await this.destination(false);
    const rows = await this.ctx.db.$client.query(
      "SELECT * FROM database_backups WHERE storage_id=$1 AND state IN ('created','verified') ORDER BY verified_at NULLS FIRST,created_at DESC LIMIT 8",
      [storageId],
    );
    for (const backup of rows.rows) {
      signal.throwIfAborted();
      const full = await adapter.resolve(backup.relative_path);
      try {
        const manifest = await this.manifest(
          adapter,
          path.posix.dirname(backup.relative_path),
          backup,
        );
        if (
          !sameBackupIdentity(backup.evidence.file, await fs.lstat(full)) ||
          (await this.hash(full, signal)) !== backup.checksum ||
          manifest.value.sha256 !== backup.checksum ||
          manifest.value.size !== Number(backup.size)
        )
          throw new Error("backup_checksum_mismatch");
        const result = await runBoundedProcessor<{ ok: boolean }>(
          new URL(
            import.meta.url.endsWith(".ts")
              ? "./backup-process.ts"
              : "./backup-process.js",
            import.meta.url,
          ),
          { mode: "verify" },
          path.dirname(full),
          {
            timeoutMs: policy.backup.timeoutMinutes * 60000,
            memoryMiB: 128,
            maxBytes: policy.backup.maxBytes,
          },
          signal,
        );
        if (!result.ok) throw new Error("backup_archive_invalid");
        await this.ctx.db.$client.query(
          "UPDATE database_backups SET state='verified',verified_at=now(),verification_run_id=$2,reason=NULL WHERE id=$1",
          [backup.id, executionScope.getStore()!.runId],
        );
        await this.report.save(
          { backupId: backup.id },
          { examined: 1, updated: 1 },
        );
      } catch {
        signal.throwIfAborted();
        await this.ctx.db.$client.query(
          "UPDATE database_backups SET state='review',reason='backup_verification_failed' WHERE id=$1",
          [backup.id],
        );
        await this.report.finding(
          backup.id,
          "backup_verification_failed",
          "backup",
          backup.id,
        );
      }
    }
    if (!rows.rowCount)
      await this.report.finding(
        storageId,
        "no_backup_to_verify",
        "storage",
        storageId,
      );
  }
  async retain(signal: AbortSignal) {
    const policy = await this.policy();
    if (!policy.backup.enabled || !policy.backup.storageLocationId) return;
    const { adapter, id: storageId } = await this.destination(false),
      lock = await this.ctx.db.$client.connect();
    try {
      if (
        !(
          await lock.query(
            "SELECT pg_try_advisory_lock(hashtextextended($1,87)) acquired",
            [`backup:${storageId}`],
          )
        ).rows[0].acquired
      )
        return;
      // Never count a newly corrupted keeper as a reason to retire an older valid backup.
      const keeper = (
        await this.ctx.db.$client.query(
          "SELECT * FROM database_backups WHERE storage_id=$1 AND state='verified' ORDER BY created_at DESC LIMIT 1",
          [storageId],
        )
      ).rows[0];
      if (keeper) {
        try {
          const full = await adapter.resolve(keeper.relative_path);
          if (
            !sameBackupIdentity(keeper.evidence.file, await fs.lstat(full)) ||
            (await this.hash(full, signal)) !== keeper.checksum
          )
            throw new Error("backup_keeper_invalid");
        } catch {
          signal.throwIfAborted();
          await this.report.finding(
            keeper.id,
            "backup_keeper_review",
            "backup",
            keeper.id,
          );
          return;
        }
      }
      const candidates = await this.ctx.db.$client.query(
        `SELECT * FROM database_backups b WHERE storage_id=$1 AND (
    (state='verified' AND id IN(SELECT id FROM database_backups WHERE storage_id=$1 AND state='verified' ORDER BY created_at DESC OFFSET $2))
    OR (state IN ('writing','failed') AND created_at<now()-interval '1 hour' AND NOT EXISTS(SELECT 1 FROM job_runs j WHERE j.id=b.run_id AND j.status IN ('queued','running')))) ORDER BY created_at LIMIT 128`,
        [storageId, policy.backup.retain],
      );
      for (const backup of candidates.rows) {
        signal.throwIfAborted();
        const directory = path.posix.dirname(backup.relative_path);
        if (
          !directory.startsWith(".feylore-backups/") ||
          directory.split("/").length !== 2
        ) {
          await this.report.finding(
            backup.id,
            "backup_ownership_review",
            "backup",
            backup.id,
          );
          continue;
        }
        try {
          const root = await adapter.resolve(directory),
            stat = await fs.lstat(root);
          if (
            !stat.isDirectory() ||
            stat.isSymbolicLink() ||
            !sameBackupIdentity(backup.evidence.directory ?? {}, stat)
          )
            throw new Error("backup_directory_changed");
          const entries = await fs.readdir(root);
          if (
            entries.some(
              (e) =>
                ![
                  "database.partial",
                  "database.dump",
                  "manifest.json",
                  "manifest.partial",
                ].includes(e),
            )
          )
            throw new Error("backup_unknown_contents");
          // A restored snapshot may predate its own finalization receipt.
          if (
            ["writing", "failed"].includes(backup.state) &&
            (await this.recoverFinalization(adapter, backup, signal))
          )
            continue;
          for (const name of entries) {
            const full = await adapter.resolve(`${directory}/${name}`),
              current = await fs.lstat(full);
            if (
              !current.isFile() ||
              current.isSymbolicLink() ||
              !sameBackupIdentity(
                name.startsWith("manifest.")
                  ? (backup.evidence.manifest ?? {})
                  : (backup.evidence.file ?? {}),
                current,
              )
            )
              throw new Error("backup_identity_changed");
          }
          if (
            backup.state === "verified" &&
            (await this.hash(
              await adapter.resolve(backup.relative_path),
              signal,
            )) !== backup.checksum
          )
            throw new Error("backup_checksum_changed");
          for (const name of entries)
            await fs.unlink(await adapter.resolve(`${directory}/${name}`));
          await fs.rmdir(root);
          await this.ctx.db.$client.query(
            "UPDATE database_backups SET state='retired' WHERE id=$1",
            [backup.id],
          );
          await this.report.save(await this.report.checkpoint(), {
            examined: 1,
            updated: 1,
          });
        } catch (error) {
          signal.throwIfAborted();
          await this.report.finding(
            backup.id,
            error instanceof Error && /^backup_[a-z_]+$/.test(error.message)
              ? error.message
              : "backup_cleanup_review",
            "backup",
            backup.id,
          );
        }
      }
    } finally {
      await lock
        .query("SELECT pg_advisory_unlock(hashtextextended($1,87))", [
          `backup:${storageId}`,
        ])
        .catch(() => {});
      lock.release();
    }
  }
}

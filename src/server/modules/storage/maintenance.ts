import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import type { AppContext } from "../../context.js";
import { StorageAdapter } from "./adapter.js";
import { MaintenanceReporting } from "../jobs/maintenance-reporting.js";
import { executionScope } from "../../db/execution-fence.js";
import {
  maintenancePolicySchema,
  type MaintenanceScope,
} from "../../../shared/maintenance.js";

export class StorageMaintenance {
  readonly report: MaintenanceReporting;
  private notifiedEarly = false;
  constructor(private ctx: AppContext) {
    this.report = new MaintenanceReporting(ctx.db);
  }
  async artwork(signal: AbortSignal) {
    const db = this.ctx.db.$client;
    let cp = await this.report.checkpoint(),
      cursor = String(cp.artwork ?? "");
    const references = (
      await db.query(
        `SELECT c.conrelid::regclass::text relation,a.attname column FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] WHERE c.contype='f' AND c.confrelid='files'::regclass AND cardinality(c.conkey)=1`,
      )
    ).rows;
    const quoted = (value: string) => '"' + value.replaceAll('"', '""') + '"';
    for (;;) {
      const rows = await db.query(
        "SELECT * FROM files WHERE id::text>$1 AND relative_path LIKE 'artwork/%' AND updated_at<now()-interval '1 day' ORDER BY id::text LIMIT 128",
        [cursor],
      );
      if (!rows.rowCount) break;
      for (const file of rows.rows) {
        signal.throwIfAborted();
        let updated = 0,
          skipped = 0;
        if (file.source_evidence?.generated !== true) {
          await this.report.finding(
            file.id,
            "derivative_ownership_review",
            "file",
            file.id,
          );
          skipped++;
        } else {
          const client = await db.connect();
          try {
            await client.query("BEGIN");
            await client.query("SELECT id FROM files WHERE id=$1 FOR UPDATE", [
              file.id,
            ]);
            let referenced = false;
            for (const ref of references) {
              const check = await client.query(
                `SELECT 1 FROM ${ref.relation.split(".").map(quoted).join(".")} WHERE ${quoted(ref.column)}=$1 LIMIT 1`,
                [file.id],
              );
              if (check.rowCount) {
                referenced = true;
                break;
              }
            }
            if (
              (
                await client.query(
                  "SELECT 1 FROM job_runs WHERE status IN ('queued','running') AND (id::text=$1 OR payload->>'fileId'=$2) LIMIT 1",
                  [file.source_evidence.producerRunId ?? null, file.id],
                )
              ).rowCount
            )
              referenced = true;
            const loc = (
              await client.query(
                "SELECT * FROM storage_locations WHERE id=$1",
                [file.storage_location_id],
              )
            ).rows[0];
            if (
              referenced ||
              loc?.kind !== "managed" ||
              !loc.operations.write ||
              !loc.operations.delete
            )
              skipped++;
            else {
              const adapter = new StorageAdapter({
                id: loc.id,
                name: loc.name,
                rootPath: loc.root_path,
                kind: loc.kind,
                operations: loc.operations,
              });
              const full = await adapter.resolve(file.relative_path),
                stat = await fs.lstat(full),
                identity = file.source_evidence.identity;
              if (
                !stat.isFile() ||
                stat.isSymbolicLink() ||
                identity?.ino !== String(stat.ino) ||
                identity?.dev !== String(stat.dev) ||
                identity?.birthtimeMs !== stat.birthtimeMs
              )
                await this.report.finding(
                  file.id,
                  "derivative_identity_changed",
                  "file",
                  file.id,
                );
              else {
                const hash = createHash("sha256");
                for await (const chunk of createReadStream(full, { signal }))
                  hash.update(chunk);
                if (hash.digest("hex") !== file.checksum)
                  await this.report.finding(
                    file.id,
                    "derivative_checksum_changed",
                    "file",
                    file.id,
                  );
                else {
                  signal.throwIfAborted();
                  await fs.unlink(full);
                  await client.query("DELETE FROM files WHERE id=$1", [
                    file.id,
                  ]);
                  updated++;
                }
              }
            }
            await client.query("COMMIT");
          } catch {
            await client.query("ROLLBACK");
            signal.throwIfAborted();
            await this.report.finding(
              file.id,
              "derivative_cleanup_review",
              "file",
              file.id,
            );
          } finally {
            client.release();
          }
        }
        cursor = file.id;
        cp = { artwork: cursor };
        await this.report.save(cp, { examined: 1, updated, skipped });
      }
    }
  }
  async fonts(signal: AbortSignal) {
    const db = this.ctx.db.$client;
    let cp = await this.report.checkpoint(),
      cursor = String(cp.fonts ?? "");
    const quoted = (value: string) => '"' + value.replaceAll('"', '""') + '"';
    for (;;) {
      const rows = await db.query(
        "SELECT * FROM files WHERE id::text>$1 AND relative_path LIKE 'fonts/%' AND updated_at<now()-interval '1 day' ORDER BY id::text LIMIT 128",
        [cursor],
      );
      if (!rows.rowCount) break;
      for (const file of rows.rows) {
        signal.throwIfAborted();
        let updated = 0,
          skipped = 0;
        if (file.source_evidence?.generated !== true) {
          await this.report.finding(
            file.id,
            "derivative_ownership_review",
            "file",
            file.id,
          );
          skipped++;
        } else {
          const client = await db.connect();
          try {
            await client.query("BEGIN");
            await client.query("SELECT id FROM files WHERE id=$1 FOR UPDATE", [
              file.id,
            ]);
            // Check if any font_files row references this file.
            const fontRef = await client.query(
              "SELECT 1 FROM font_files WHERE file_id=$1 LIMIT 1",
              [file.id],
            );
            if (fontRef.rowCount) skipped++;
            else {
              // Check active jobs referencing this file.
              if (
                (
                  await client.query(
                    "SELECT 1 FROM job_runs WHERE status IN ('queued','running') AND (id::text=$1 OR payload->>'fileId'=$2) LIMIT 1",
                    [file.source_evidence.producerRunId ?? null, file.id],
                  )
                ).rowCount
              )
                skipped++;
              else {
                const loc = (
                  await client.query(
                    "SELECT * FROM storage_locations WHERE id=$1",
                    [file.storage_location_id],
                  )
                ).rows[0];
                if (
                  !loc ||
                  loc.kind !== "managed" ||
                  !loc.operations.write ||
                  !loc.operations.delete
                )
                  skipped++;
                else {
                  const adapter = new StorageAdapter({
                    id: loc.id,
                    name: loc.name,
                    rootPath: loc.root_path,
                    kind: loc.kind,
                    operations: loc.operations,
                  });
                  const full = await adapter.resolve(file.relative_path);
                  signal.throwIfAborted();
                  try {
                    await fs.unlink(full);
                  } catch (e) {
                    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
                  }
                  await client.query("DELETE FROM files WHERE id=$1", [
                    file.id,
                  ]);
                  updated++;
                }
              }
            }
            await client.query("COMMIT");
          } catch {
            await client.query("ROLLBACK");
            signal.throwIfAborted();
            await this.report.finding(
              file.id,
              "derivative_cleanup_review",
              "file",
              file.id,
            );
          } finally {
            client.release();
          }
        }
        cursor = file.id;
        cp = { fonts: cursor };
        await this.report.save(cp, { examined: 1, updated, skipped });
      }
    }
  }
  async reconcile(
    scope: MaintenanceScope,
    signal: AbortSignal,
    integrity = false,
  ): Promise<void> {
    const policy = maintenancePolicySchema.parse(
      (
        await this.ctx.db.$client.query(
          "SELECT value FROM system_settings WHERE key='maintenance.policy.v1'",
        )
      ).rows[0]?.value ?? {},
    );
    let cp = await this.report.checkpoint();
    const locations = await this.ctx.db.$client.query(
      "SELECT * FROM storage_locations WHERE ($1::uuid IS NULL OR id=$1) AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT 128",
      [scope.storageId ?? null, cp.storage ?? null],
    );
    for (const loc of locations.rows) {
      signal.throwIfAborted();
      const adapter = new StorageAdapter({
        id: loc.id,
        name: loc.name,
        rootPath: loc.root_path,
        kind: loc.kind,
        operations: loc.operations,
        hashEnabled: loc.hash_enabled,
      });
      try {
        const root = await fs.opendir(await adapter.resolve(""));
        await root.close();
      } catch {
        await this.report.finding(
          loc.id,
          "mount_unavailable",
          "storage",
          loc.id,
        );
        if (!this.notifiedEarly) {
          await this.report.notify(
            executionScope.getStore()!.runId,
            this.ctx.notifications,
          );
          this.notifiedEarly = true;
        }
        cp = { storage: loc.id, sampled: cp.sampled ?? 0 };
        await this.report.save(cp);
        continue;
      }
      let cursor =
        cp.currentStorage === loc.id && typeof cp.file === "string"
          ? cp.file
          : null;
      for (;;) {
        const sample = integrity && !scope.full;
        const sortKey = sample
          ? "(md5(id::text||$3::text)||id::text)"
          : "id::text";
        const rows = await this.ctx.db.$client.query(
          `SELECT *,${sortKey} maintenance_cursor FROM files WHERE storage_location_id=$1 AND ($2::text IS NULL OR ${sortKey}>$2::text) ORDER BY ${sortKey} LIMIT 128`,
          [
            loc.id,
            cursor,
            ...(sample ? [executionScope.getStore()!.runId] : []),
          ],
        );
        if (!rows.rowCount) break;
        for (const file of rows.rows) {
          signal.throwIfAborted();
          if (
            integrity &&
            !scope.full &&
            Number(cp.sampled ?? 0) >= policy.integrity.sampleSize
          )
            return;
          let updated = 0,
            skipped = 0;
          try {
            const full = await adapter.resolve(file.relative_path),
              stat = await fs.lstat(full);
            if (!stat.isFile() || stat.isSymbolicLink())
              await this.report.finding(
                file.id,
                "unsafe_file_identity",
                "file",
                file.id,
              );
            else {
              if (file.missing_at) {
                await this.ctx.db.$client.query(
                  "UPDATE files SET missing_at=NULL,updated_at=now() WHERE id=$1",
                  [file.id],
                );
                updated++;
              }
              if (stat.size !== Number(file.size))
                await this.report.finding(
                  file.id,
                  "file_size_changed",
                  "file",
                  file.id,
                );
              const identity = file.source_evidence?.identity;
              if (
                identity &&
                (identity.ino !== String(stat.ino) ||
                  identity.dev !== String(stat.dev) ||
                  identity.birthtimeMs !== stat.birthtimeMs)
              )
                await this.report.finding(
                  file.id,
                  "file_identity_changed",
                  "file",
                  file.id,
                );
              if (integrity) {
                if (!adapter.hashEnabled || !file.checksum) skipped++;
                else {
                  const hash = createHash("sha256");
                  for await (const chunk of createReadStream(full, { signal }))
                    hash.update(chunk);
                  const after = await fs.stat(full);
                  if (
                    stat.ino !== after.ino ||
                    stat.size !== after.size ||
                    stat.mtimeMs !== after.mtimeMs
                  )
                    await this.report.finding(
                      file.id,
                      "integrity_input_changed",
                      "file",
                      file.id,
                    );
                  else if (hash.digest("hex") !== file.checksum)
                    await this.report.finding(
                      file.id,
                      "integrity_mismatch",
                      "file",
                      file.id,
                    );
                }
              }
            }
          } catch (error) {
            signal.throwIfAborted();
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
              // Recheck the mount before declaring an individual file missing.
              try {
                const root = await fs.opendir(await adapter.resolve(""));
                await root.close();
                await this.ctx.db.$client.query(
                  "UPDATE files SET missing_at=coalesce(missing_at,now()),updated_at=now() WHERE id=$1",
                  [file.id],
                );
                await this.report.finding(
                  file.id,
                  "missing_media",
                  "file",
                  file.id,
                );
              } catch {
                await this.report.finding(
                  loc.id,
                  "mount_unavailable",
                  "storage",
                  loc.id,
                );
              }
            } else
              await this.report.finding(
                file.id,
                "file_unreadable",
                "file",
                file.id,
              );
          }
          cursor = file.maintenance_cursor;
          cp = {
            storage: cp.storage ?? null,
            currentStorage: loc.id,
            file: cursor,
            sampled: Number(cp.sampled ?? 0) + 1,
          };
          await this.report.save(cp, { examined: 1, updated, skipped });
        }
      }
      if (!integrity) await this.walk(loc, adapter, signal);
      cp = { storage: loc.id, sampled: cp.sampled ?? 0 };
      await this.report.save(cp);
    }
    // Resume location enumeration without loading all mounts.
    if (locations.rowCount === 128)
      return this.reconcile(scope, signal, integrity);
  }
  private async walk(
    loc: { id: string },
    adapter: StorageAdapter,
    signal: AbortSignal,
  ) {
    const db = this.ctx.db.$client,
      run = executionScope.getStore()!.runId;
    await db.query(
      "INSERT INTO maintenance_directories(run_id,storage_id,relative_path) VALUES($1,$2,'') ON CONFLICT DO NOTHING",
      [run, loc.id],
    );
    for (;;) {
      const row = (
        await db.query(
          "SELECT relative_path FROM maintenance_directories WHERE run_id=$1 AND storage_id=$2 AND NOT complete ORDER BY relative_path LIMIT 1",
          [run, loc.id],
        )
      ).rows[0];
      if (!row) break;
      try {
        const directory = await fs.opendir(
          await adapter.resolve(row.relative_path),
        );
        for await (const entry of directory) {
          signal.throwIfAborted();
          if (entry.name.startsWith(".")) continue;
          const relative = path.posix.join(row.relative_path, entry.name);
          if (
            (
              await db.query(
                "SELECT 1 FROM maintenance_scan_entries WHERE run_id=$1 AND storage_id=$2 AND relative_path=$3",
                [run, loc.id, relative],
              )
            ).rowCount
          )
            continue;
          if (entry.isDirectory())
            await db.query(
              "INSERT INTO maintenance_directories(run_id,storage_id,relative_path) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
              [run, loc.id, relative],
            );
          else if (entry.isFile()) {
            const known = await db.query(
              "SELECT 1 FROM files WHERE storage_location_id=$1 AND relative_path=$2 UNION ALL SELECT 1 FROM ingestion_artifacts WHERE storage_id=$1 AND relative_path=$2 AND lifecycle<>'retired' UNION ALL SELECT 1 FROM ingestion_transfer_intents WHERE destination_storage_id=$1 AND destination_path=$2 LIMIT 1",
              [loc.id, relative],
            );
            if (!known.rowCount)
              await this.report.finding(
                `${loc.id}:${relative}`,
                "unregistered_file",
                "storage",
                loc.id,
              );
          } else
            await this.report.finding(
              `${loc.id}:${relative}`,
              "unsafe_filesystem_entry",
              "storage",
              loc.id,
            );
          await db.query(
            "INSERT INTO maintenance_scan_entries(run_id,storage_id,relative_path) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
            [run, loc.id, relative],
          );
          await this.report.save(await this.report.checkpoint(), {
            examined: 1,
          });
        }
      } catch {
        signal.throwIfAborted();
        await this.report.finding(
          `${loc.id}:${row.relative_path}`,
          "directory_unavailable",
          "storage",
          loc.id,
        );
      }
      await db.query(
        "UPDATE maintenance_directories SET complete=true WHERE run_id=$1 AND storage_id=$2 AND relative_path=$3",
        [run, loc.id, row.relative_path],
      );
    }
  }
}

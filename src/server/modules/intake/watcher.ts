import path from "node:path";
import chokidar, { type FSWatcher } from "chokidar";
import type { Database } from "../../db/client.js";
import type { FileService } from "../files/service.js";
import type { IntakeService } from "./service.js";
import {
  INTAKE_STAGING_DIRECTORIES,
  type IntakeOptions,
} from "../../../shared/intake.js";
import { normalizeRelativePath } from "../../security/paths.js";

interface WatchRootRow {
  id: string;
  owner_user_id: string;
  storage_location_id: string;
  target_library_id: string;
  relative_path: string;
  preset_id: string | null;
  options: Partial<IntakeOptions> | null;
}

/**
 * Lightweight watched-folder monitor feeding IntakeService directly.
 * Zero idle DB polling: only runs active chokidar watchers for configured enabled watch roots.
 */
export class IntakeWatcher {
  private readonly watchers = new Map<string, FSWatcher>();
  private readonly pending = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly db: Database,
    private readonly files: FileService,
    private readonly intake: IntakeService,
  ) {}

  async start(): Promise<void> {
    await this.sync();
  }

  async sync(): Promise<void> {
    const rows = (
      await this.db.$client.query<WatchRootRow>(
        `SELECT id, owner_user_id, storage_location_id, target_library_id,
                relative_path, preset_id, options
         FROM library_watch_roots
         WHERE enabled = true AND mode = 'watch'`,
      )
    ).rows;

    const activeIds = new Set(rows.map((r) => r.id));

    for (const [id, watcher] of this.watchers.entries()) {
      if (!activeIds.has(id)) {
        await watcher.close().catch(() => {});
        this.watchers.delete(id);
      }
    }

    for (const row of rows) {
      if (this.watchers.has(row.id)) continue;
      await this.startRootWatcher(row).catch(() => {
        // Offline or unavailable watch mount must not crash the worker
      });
    }
  }

  private async startRootWatcher(row: WatchRootRow): Promise<void> {
    const adapter = this.files.getStorageService().get(row.storage_location_id);
    const rootRel = row.relative_path
      ? normalizeRelativePath(row.relative_path)
      : "";
    const watchFull = await adapter.resolve(rootRel);
    const storageRootFull = await adapter.resolve("");

    const watcher = chokidar.watch(watchFull, {
      ignoreInitial: true,
      persistent: true,
      awaitWriteFinish: {
        stabilityThreshold: 500,
        pollInterval: 100,
      },
      ignored: (filePath: string) =>
        INTAKE_STAGING_DIRECTORIES.some((dir) =>
          filePath.replaceAll("\\", "/").includes(`/${dir}/`),
        ),
    });

    const handlePath = (fullPath: string) => {
      const rel = path
        .relative(storageRootFull, fullPath)
        .replaceAll("\\", "/");
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return;
      const key = `${row.id}:${rel}`;
      const existing = this.pending.get(key);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        this.pending.delete(key);
        void this.intake
          .registerFile({
            userId: row.owner_user_id,
            libraryId: row.target_library_id,
            sourceKind: "watch",
            sourceStorageLocationId: row.storage_location_id,
            sourceRelativePath: rel,
            originalFilename: path.posix.basename(rel),
            presetId: row.preset_id,
            options: row.options ?? undefined,
          })
          .catch(() => {});
      }, 250);
      timer.unref();
      this.pending.set(key, timer);
    };

    watcher.on("add", handlePath);
    watcher.on("change", handlePath);
    this.watchers.set(row.id, watcher);
  }

  async stop(): Promise<void> {
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
    await Promise.all(
      [...this.watchers.values()].map((w) => w.close().catch(() => {})),
    );
    this.watchers.clear();
  }
}

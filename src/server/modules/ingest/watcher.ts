import path from "node:path";
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { FileService } from "../files/service.js";
import type { IngestService } from "./service.js";
import type { OperationalLogs } from "../jobs/operational-logs.js";
import { isPathContainedInRoot } from "../../security/paths.js";
type ChokidarModule = typeof import("chokidar");

export class IngestWatcher {
  private watcher: ReturnType<ChokidarModule["watch"]> | null = null;
  private pending = new Set<string>();
  private running?: Promise<void>;
  private reconciliation?: Promise<{
    examined: number;
    submitted: number;
    missing: number;
    changed: number;
    unavailable: string[];
  }>;
  private timer?: ReturnType<typeof setInterval>;
  private stopped = false;
  constructor(
    private readonly ingest: IngestService,
    private readonly db: Database,
    private readonly files: FileService,
    private readonly reconcileMs = 60000,
    private readonly logs?: OperationalLogs,
  ) {}
  async start() {
    this.stopped = false;
    const paths: string[] = [];
    for (const root of (await this.ingest.listRoots()).filter(
      (r) => r.enabled && r.ownerUserId && r.defaultLibraryId,
    )) {
      const loc = await this.db.query.storageLocations.findFirst({
        where: eq(schema.storageLocations.id, root.storageLocationId),
      });
      if (loc) paths.push(loc.rootPath);
    }
    if (!paths.length) return;
    await this.files.loadStorageLocations();
    const chokidar = await import("chokidar");
    this.watcher = chokidar.watch(paths, {
      ignoreInitial: false,
      followSymlinks: false,
      ignored: (p) =>
        path.basename(p).startsWith(".") ||
        this.ingest.isTempFile(path.basename(p)),
      awaitWriteFinish: { stabilityThreshold: 2000, pollInterval: 500 },
    });
    const handle = (p: string) => {
      if (this.pending.size < 1000) this.pending.add(p);
      this.drain();
    };
    this.watcher
      .on("add", handle)
      .on("change", handle)
      .on(
        "error",
        () =>
          void this.logs?.record("error", "ingestion", "ingest.watch.failed"),
      );
    this.timer = setInterval(() => {
      if (!this.reconciliation) void this.reconcileNow();
    }, this.reconcileMs);
    void this.reconcileNow();
  }
  private drain() {
    if (this.running || this.stopped) return;
    this.running = (async () => {
      while (this.pending.size && !this.stopped) {
        const full = this.pending.values().next().value!;
        this.pending.delete(full);
        try {
          await this.discover(full);
        } catch {
          void this.logs?.record("warn", "ingestion", "ingest.intake.rejected");
        }
      }
    })().finally(() => {
      this.running = undefined;
    });
  }
  async discover(fullPath: string) {
    if (path.basename(fullPath) === "feylore-ingest.json") return;
    const full = await fs.realpath(fullPath);
    const candidates = [];
    for (const root of await this.ingest.listRoots()) {
      if (!root.enabled) continue;
      const loc = await this.db.query.storageLocations.findFirst({
        where: eq(schema.storageLocations.id, root.storageLocationId),
      });
      if (!loc) continue;
      const base = await fs
        .realpath(loc.rootPath)
        .catch((error: NodeJS.ErrnoException) => {
          if (["ENOENT", "ENOTDIR"].includes(error.code ?? ""))
            return path.resolve(loc.rootPath);
          throw error;
        });
      if (isPathContainedInRoot(base, full)) candidates.push({ root, base });
    }
    candidates.sort(
      (a, b) =>
        b.base.length - a.base.length || a.root.id.localeCompare(b.root.id),
    );
    const selected = candidates[0];
    if (!selected) return;
    if (
      candidates.some(
        (c) =>
          c.root.ownerUserId !== selected.root.ownerUserId ||
          c.root.defaultLibraryId !== selected.root.defaultLibraryId,
      )
    )
      throw new Error("Conflicting watched ownership");
    const relativePath = path
      .relative(selected.base, full)
      .split(path.sep)
      .join("/");
    if (
      relativePath
        .split("/")
        .some((p) => p.startsWith(".") || this.ingest.isTempFile(p))
    )
      return;
    if (!selected.root.recursive && relativePath.includes("/")) return;
    if (
      await this.files.isReservedDestination(
        selected.root.storageLocationId,
        relativePath,
      )
    )
      return;
    return this.ingest.reconcileFilesystemFile({
      ingestRootId: selected.root.id,
      storageLocationId: selected.root.storageLocationId,
      relativePath,
      originalFilename: path.basename(relativePath),
    });
  }
  async reconcileNow(signal?: AbortSignal) {
    // An explicit reconciliation requested during a scan must include files
    // that arrived after that scan began. The timer coalesces separately.
    while (this.reconciliation) await this.reconciliation;
    if (this.stopped) return;
    this.reconciliation = (async () => {
      const counts = {
        examined: 0,
        submitted: 0,
        missing: 0,
        changed: 0,
        unavailable: [] as string[],
      };
      for (const root of await this.ingest.listRoots()) {
        signal?.throwIfAborted();
        if (this.stopped || !root.enabled || !root.ownerUserId) continue;
        const adapter = this.files
          .getStorageService()
          .getAdapter(root.storageLocationId);
        const walk = async (dir: string): Promise<void> => {
          const handle = await fs.opendir(await adapter.resolve(dir));
          for await (const entry of handle) {
            signal?.throwIfAborted();
            if (this.stopped) break;
            if (
              entry.name.startsWith(".") ||
              this.ingest.isTempFile(entry.name)
            )
              continue;
            const rel = path.posix.join(dir, entry.name);
            if (entry.isDirectory() && root.recursive) await walk(rel);
            else if (entry.isFile())
              try {
                counts.examined++;
                const result = await this.discover(await adapter.resolve(rel));
                if (result?.created) counts.submitted++;
              } catch {
                void this.logs?.record(
                  "warn",
                  "ingestion",
                  "ingest.intake.rejected",
                );
              }
          }
        };
        try {
          await walk("");
          let cursor: string | undefined;
          do {
            if (this.stopped) break;
            const result = await this.files.reconcileExternalPage(
              root.storageLocationId,
              cursor,
            );
            counts.missing += result.missing.length;
            counts.changed += result.changed.length;
            if (result.missing.length || result.changed.length)
              void this.logs?.record(
                "info",
                "storage",
                "storage.external.reconciled",
                { count: result.missing.length + result.changed.length },
              );
            cursor = result.nextCursor ?? undefined;
          } while (cursor);
        } catch {
          counts.unavailable.push(root.storageLocationId);
          void this.logs?.record(
            "error",
            "ingestion",
            "ingest.reconcile.failed",
          );
        }
      }
      return counts;
    })().finally(() => {
      this.reconciliation = undefined;
    });
    return this.reconciliation;
  }
  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    await this.watcher?.close();
    this.watcher = null;
    this.pending.clear();
    await this.running;
    await this.reconciliation;
  }
}

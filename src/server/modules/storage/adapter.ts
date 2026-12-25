import fs from "node:fs/promises";
import { createReadStream, constants } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  mountOperationsSchema,
  type MountOperations,
} from "../../../shared/storage-policy.js";
import { createHash } from "node:crypto";
import type { Readable } from "node:stream";
import {
  resolveSafePath,
  normalizeRelativePath,
} from "../../security/paths.js";
import { StorageReadOnlyError } from "../../../shared/errors.js";
import { INTAKE_STAGING_DIRECTORIES as INGEST_STAGING_DIRECTORIES } from "../../../shared/intake.js";

export type StorageKind = "managed" | "external" | "read_only";

export interface StorageLocationRecord {
  operations?: MountOperations;
  id: string;
  name: string;
  kind: StorageKind;
  rootPath: string;
  hashEnabled?: boolean;
}

export interface DiscoveredFile {
  relativePath: string;
  size: number;
  mtime: Date;
  mediaType?: string;
  checksum?: string;
}

export class StorageAdapter {
  constructor(private readonly location: StorageLocationRecord) {}

  get kind(): StorageKind {
    return this.location.kind;
  }

  get hashEnabled(): boolean {
    return this.location.hashEnabled !== false;
  }
  get operations(): MountOperations {
    return mountOperationsSchema.parse(this.location.operations ?? {});
  }

  async resolve(relativePath: string): Promise<string> {
    return resolveSafePath(this.location.rootPath, relativePath);
  }

  assertWritable(): void {
    if (this.location.kind === "read_only" || !this.operations.write) {
      throw new StorageReadOnlyError();
    }
  }

  async exists(relativePath: string): Promise<boolean> {
    // A missing mount, unsafe root or permission failure must not look like a
    // successfully retired file.
    const full = await this.resolve(relativePath);
    try {
      await fs.access(full, constants.F_OK);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  async stat(relativePath: string) {
    const full = await this.resolve(relativePath);
    return fs.stat(full);
  }

  async createReadStream(
    relativePath: string,
    range?: { start: number; end: number },
  ): Promise<Readable> {
    const full = await this.resolve(relativePath);
    if (range) {
      return createReadStream(full, { start: range.start, end: range.end });
    }
    return createReadStream(full);
  }

  async write(relativePath: string, data: Buffer): Promise<void> {
    this.assertWritable();
    const full = await this.resolve(relativePath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    const existing = await fs
      .stat(full)
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
    if (existing && existing.nlink > 1) {
      const temporary = await this.resolve(
        relativePath + ".detach-" + randomUUID(),
      );
      try {
        await fs.writeFile(temporary, data, { flag: "wx" });
        const current = await fs.stat(await this.resolve(relativePath));
        if (current.ino !== existing.ino || current.dev !== existing.dev)
          throw new Error("Shared file identity changed");
        await fs.rename(temporary, await this.resolve(relativePath));
      } finally {
        await fs.rm(temporary, { force: true });
      }
    } else await fs.writeFile(full, data);
  }

  async copyFrom(
    source: StorageAdapter,
    sourcePath: string,
    targetPath: string,
  ) {
    this.assertWritable();
    if (this.kind !== "managed") throw new StorageReadOnlyError();
    const sourceFull = await source.resolve(sourcePath);
    const destination = await this.resolve(targetPath);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(
      sourceFull,
      await this.resolve(targetPath),
      constants.COPYFILE_EXCL,
    );
  }

  async finalizeOwnedCopy(
    temporaryPath: string,
    destinationPath: string,
    ownedDestination?: { dev: string; ino: string; birthtimeMs: number },
    signal?: AbortSignal,
  ) {
    this.assertWritable();
    if (this.kind !== "managed") throw new StorageReadOnlyError();
    const temporary = await this.resolve(temporaryPath);
    const destination = await this.resolve(destinationPath);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    // Both paths belong to this mount. Link publishes complete bytes atomically
    // and fails if another file already occupies the reserved name.
    if (ownedDestination) {
      // Used only after an exclusive destination creation has committed its
      // identity to the fenced transfer intent. Unconfirmed creations are never
      // adopted. Publication remains unavailable until verification completes.
      const output = await fs.open(await this.resolve(destinationPath), "r+");
      try {
        const stat = await output.stat();
        if (
          !stat.isFile() ||
          String(stat.dev) !== ownedDestination.dev ||
          String(stat.ino) !== ownedDestination.ino ||
          stat.birthtimeMs !== ownedDestination.birthtimeMs
        )
          throw new Error("Destination ownership changed");
        await output.truncate(0);
        for await (const chunk of createReadStream(temporary)) {
          signal?.throwIfAborted();
          await output.writeFile(chunk);
        }
        await output.sync();
      } finally {
        await output.close();
      }
    } else await fs.link(temporary, await this.resolve(destinationPath));
    if (process.platform !== "win32") {
      const directory = await fs.open(path.dirname(destination), "r");
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    }
  }

  async delete(relativePath: string): Promise<void> {
    this.assertWritable();
    if (!this.operations.delete) throw new StorageReadOnlyError();
    const full = await this.resolve(relativePath);
    await fs.unlink(full);
  }

  async move(from: string, to: string): Promise<void> {
    this.assertWritable();
    if (!this.operations.move) throw new StorageReadOnlyError();
    const fromPath = await this.resolve(from);
    const toPath = await this.resolve(to);
    await fs.mkdir(path.dirname(toPath), { recursive: true });
    await fs.rename(fromPath, toPath);
  }

  async linkFrom(
    source: StorageAdapter,
    sourcePath: string,
    targetPath: string,
  ) {
    this.assertWritable();
    if (
      !this.operations.hardlink ||
      !source.operations.hardlink ||
      source.kind === "read_only" ||
      this.kind !== "managed"
    )
      throw new StorageReadOnlyError();
    const destination = await this.resolve(targetPath);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.link(
      await source.resolve(sourcePath),
      await this.resolve(targetPath),
    );
  }

  async *walk(relativeDir = "."): AsyncGenerator<DiscoveredFile> {
    const dir = await this.resolve(relativeDir === "." ? "" : relativeDir);
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (
        (INGEST_STAGING_DIRECTORIES as readonly string[]).includes(
          entry.name.toLowerCase(),
        )
      )
        continue;
      const rel = path.posix.join(
        normalizeRelativePath(relativeDir === "." ? "" : relativeDir),
        entry.name,
      );
      if (entry.isDirectory()) {
        yield* this.walk(rel);
      } else if (entry.isFile()) {
        const full = await this.resolve(rel);
        const stat = await fs.stat(full);
        const checksum = this.hashEnabled
          ? await computeChecksum(full)
          : undefined;
        yield {
          relativePath: normalizeRelativePath(rel),
          size: stat.size,
          mtime: stat.mtime,
          mediaType: guessMediaType(entry.name),
          checksum,
        };
      }
    }
  }
}

async function computeChecksum(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  const stream = createReadStream(filePath);
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

function guessMediaType(filename: string): string | undefined {
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    ".epub": "application/epub+zip",
    ".pdf": "application/pdf",
    ".mp3": "audio/mpeg",
    ".mp4": "video/mp4",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".cbz": "application/vnd.comicbook+zip",
  };
  return map[ext];
}

export class StorageService {
  private adapters = new Map<string, StorageAdapter>();

  register(location: StorageLocationRecord) {
    this.adapters.set(location.id, new StorageAdapter(location));
  }

  getAdapter(locationId: string): StorageAdapter {
    const adapter = this.adapters.get(locationId);
    if (!adapter) throw new Error(`Storage location not found: ${locationId}`);
    return adapter;
  }

  get(locationId: string): StorageAdapter {
    return this.getAdapter(locationId);
  }

  clear() {
    this.adapters.clear();
  }
}

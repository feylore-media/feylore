import fs from "node:fs/promises";
import { createReadStream, constants } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { StorageAdapter } from "../storage/adapter.js";
import { StorageReadOnlyError } from "../../../shared/errors.js";
import { normalizeRelativePath } from "../../security/paths.js";

export interface HashedFileInfo {
  fullPath: string;
  size: number;
  checksum: string;
  mtimeMs: number;
}

/** Single-pass SHA-256 hash + stat verification (never re-hashes unnecessarily). */
export async function hashFileOnce(
  fullPath: string,
  options: { hashEnabled?: boolean; signal?: AbortSignal } = {},
): Promise<HashedFileInfo> {
  const before = await fs.stat(fullPath);
  if (!before.isFile()) throw new Error("Source path is not a regular file");
  if (before.size === 0) throw new Error("Source file is empty");

  let checksum = "";
  if (options.hashEnabled !== false) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(fullPath, {
      signal: options.signal,
    })) {
      hash.update(chunk);
    }
    checksum = hash.digest("hex");
  }

  const after = await fs.stat(fullPath);
  if (
    before.size !== after.size ||
    before.mtimeMs !== after.mtimeMs ||
    before.ino !== after.ino
  ) {
    throw new Error("Source file changed while reading");
  }

  return {
    fullPath,
    size: after.size,
    checksum,
    mtimeMs: after.mtimeMs,
  };
}

export interface PlacementResult {
  storageLocationId: string;
  relativePath: string;
  size: number;
  checksum: string;
  copied: boolean;
  verifiedCopyHash: boolean;
}

/**
 * Place a source file into managed storage safely (atomic temp write -> exclusive link/rename)
 * without ever modifying read-only or external source locations.
 * - Normal cost: 0 extra hash passes if hardlinked or verifyManagedCopy=false;
 *   at most +1 hash pass when verifyManagedCopy=true on a cross-device copy.
 */
export async function placeManagedFile(input: {
  sourceFullPath: string;
  sourceSize: number;
  sourceChecksum: string;
  destAdapter: StorageAdapter;
  destStorageLocationId: string;
  targetRelativePath: string;
  verifyManagedCopy?: boolean;
  signal?: AbortSignal;
}): Promise<PlacementResult> {
  input.destAdapter.assertWritable();
  if (input.destAdapter.kind !== "managed") {
    throw new StorageReadOnlyError(
      "Managed placement requires managed storage",
    );
  }

  const safeTarget = normalizeRelativePath(input.targetRelativePath);
  const destFull = await input.destAdapter.resolve(safeTarget);
  await fs.mkdir(path.dirname(destFull), { recursive: true });

  // Deduplicate destination path if another distinct file already occupies that exact name
  let finalRelative = safeTarget;
  let finalFull = destFull;
  const existing = await fs.stat(finalFull).catch(() => null);
  if (existing) {
    if (existing.size === input.sourceSize && input.sourceChecksum) {
      const existingHash = await hashFileOnce(finalFull, {
        hashEnabled: true,
        signal: input.signal,
      });
      if (existingHash.checksum === input.sourceChecksum) {
        return {
          storageLocationId: input.destStorageLocationId,
          relativePath: finalRelative,
          size: input.sourceSize,
          checksum: input.sourceChecksum,
          copied: false,
          verifiedCopyHash: true,
        };
      }
    }
    const ext = path.posix.extname(safeTarget);
    const stem = safeTarget.slice(0, safeTarget.length - ext.length);
    const suffix = (input.sourceChecksum || randomUUID()).slice(0, 8);
    finalRelative = normalizeRelativePath(`${stem}-${suffix}${ext}`);
    finalFull = await input.destAdapter.resolve(finalRelative);
  }

  // Try atomic hardlink first (zero copy, instant, same-filesystem safe).
  // Skip hardlink if source is inside a temporary upload directory we are about to remove?
  // Hardlink is STILL safe when temp file is unlinked afterwards because inode stays referenced!
  try {
    await fs.link(input.sourceFullPath, finalFull);
    return {
      storageLocationId: input.destStorageLocationId,
      relativePath: finalRelative,
      size: input.sourceSize,
      checksum: input.sourceChecksum,
      copied: false,
      verifiedCopyHash: false,
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (
      code !== "EXDEV" &&
      code !== "EPERM" &&
      code !== "ENOTSUP" &&
      code !== "EEXIST"
    ) {
      throw err;
    }
  }

  // Fallback: copy to hidden temp sibling on destination mount, verify if requested, then atomic rename.
  const tempRelative = normalizeRelativePath(
    path.posix.join(
      ".feylore-tmp",
      `place-${randomUUID()}${path.posix.extname(finalRelative)}`,
    ),
  );
  const tempFull = await input.destAdapter.resolve(tempRelative);
  await fs.mkdir(path.dirname(tempFull), { recursive: true });

  try {
    await fs.copyFile(input.sourceFullPath, tempFull, constants.COPYFILE_EXCL);
    let verifiedCopyHash = false;
    if (input.verifyManagedCopy && input.sourceChecksum) {
      const destInfo = await hashFileOnce(tempFull, {
        hashEnabled: true,
        signal: input.signal,
      });
      if (
        destInfo.size !== input.sourceSize ||
        destInfo.checksum !== input.sourceChecksum
      ) {
        throw new Error("Managed copy checksum verification failed");
      }
      verifiedCopyHash = true;
    } else {
      const destStat = await fs.stat(tempFull);
      if (destStat.size !== input.sourceSize) {
        throw new Error("Managed copy size verification failed");
      }
    }
    await fs.rename(tempFull, finalFull);
    return {
      storageLocationId: input.destStorageLocationId,
      relativePath: finalRelative,
      size: input.sourceSize,
      checksum: input.sourceChecksum,
      copied: true,
      verifiedCopyHash,
    };
  } catch (error) {
    await fs.rm(tempFull, { force: true }).catch(() => {});
    throw error;
  }
}

/** Lightweight sweeper for abandoned temporary upload/placement files (no DB jobs required). */
export async function cleanupStaleTempFiles(
  managedRootPath: string,
  maxAgeMs = 6 * 60 * 60 * 1000,
): Promise<number> {
  let removed = 0;
  const now = Date.now();
  for (const dirName of [".feylore-tmp", ".feylore-uploads"]) {
    const dir = path.join(managedRootPath, dirName);
    const entries = await fs
      .readdir(dir, { withFileTypes: true })
      .catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const stat = await fs.lstat(full).catch(() => null);
      if (!stat) continue;
      if (now - stat.mtimeMs > maxAgeMs) {
        await fs.rm(full, { recursive: true, force: true }).catch(() => {});
        removed++;
      }
    }
  }
  return removed;
}

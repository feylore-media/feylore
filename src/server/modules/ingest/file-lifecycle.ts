import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import type { StorageAdapter } from "../storage/adapter.js";

export interface FileCommitResult {
  destinationPath: string;
  checksum: string;
  size: number;
}

async function computeChecksum(fullPath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(fullPath)) hash.update(chunk);
  return hash.digest("hex");
}

export class IngestFileLifecycle {
  async verifySource(
    adapter: StorageAdapter,
    relativePath: string,
    expectedSize?: number,
    expectedChecksum?: string | null,
  ): Promise<{ size: number; checksum: string }> {
    const exists = await adapter.exists(relativePath);
    if (!exists) {
      throw new Error("Source file not found");
    }
    const stat = await adapter.stat(relativePath);
    if (stat.size === 0) {
      throw new Error("Source file is empty");
    }
    const full = await adapter.resolve(relativePath);
    if (!adapter.hashEnabled) {
      const handle = await fs.open(full, "r");
      await handle.close();
    }
    const checksum = adapter.hashEnabled ? await computeChecksum(full) : "";
    const after = await adapter.stat(relativePath);
    if (
      stat.size !== after.size ||
      stat.mtimeMs !== after.mtimeMs ||
      stat.ctimeMs !== after.ctimeMs ||
      stat.ino !== after.ino ||
      stat.dev !== after.dev
    ) {
      throw new Error("Source changed during verification");
    }
    if (expectedSize !== undefined && stat.size !== expectedSize) {
      throw new Error("Source file size changed");
    }
    if (expectedChecksum && checksum !== expectedChecksum) {
      throw new Error("Source file checksum changed");
    }
    return { size: stat.size, checksum };
  }

  async copyToDestination(
    sourceAdapter: StorageAdapter,
    destAdapter: StorageAdapter,
    sourcePath: string,
    destPath: string,
    expectedSize: number,
    expectedChecksum?: string | null,
  ): Promise<FileCommitResult> {
    const source = await this.verifySource(
      sourceAdapter,
      sourcePath,
      expectedSize,
      expectedChecksum,
    );
    await destAdapter.copyFrom(sourceAdapter, sourcePath, destPath);
    const verified = await this.verifySource(
      destAdapter,
      destPath,
      source.size,
      source.checksum,
    );
    return { destinationPath: destPath, ...verified };
  }
}

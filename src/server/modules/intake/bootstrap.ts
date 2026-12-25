import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Database } from "../../db/client.js";
import type { AppConfig } from "../../config.js";
import type { FileService } from "../files/service.js";
import type { LibraryService } from "../libraries/service.js";

/** Ensure default managed storage location exists on startup (replaces legacy bootstrapIngestStorage). */
export async function bootstrapStorageLocations(
  db: Database,
  config: AppConfig,
  files: FileService,
  _libraries?: LibraryService,
): Promise<void> {
  const existing = await files.loadStorageLocations();
  const rootPath = path.resolve(config.STORAGE_ROOT);
  await fs.mkdir(rootPath, { recursive: true });

  if (!existing.some((loc) => loc.kind === "managed")) {
    await db.$client.query(
      `INSERT INTO storage_locations(id, name, kind, root_path, watch_enabled, hash_enabled, processing_enabled)
       VALUES($1, 'Managed Storage', 'managed', $2, false, true, true)
       ON CONFLICT DO NOTHING`,
      [randomUUID(), rootPath],
    );
    await files.loadStorageLocations();
  }
}

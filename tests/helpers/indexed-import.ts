import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { AppContext } from "../../src/server/context.js";

/** Indexed intake uses an owned source distinct from the managed destination. */
export async function configureIndexedImport(
  ctx: AppContext,
  ownerId: string,
  sourceStorageId: string,
  module: "books" | "audiobooks",
) {
  const destinationRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "feylore-lib-indexed-"),
  );
  const storageId = randomUUID();
  await ctx.db.$client.query(
    "INSERT INTO storage_locations(id,name,root_path,kind) VALUES($1,'Indexed destination',$2,'managed')",
    [storageId, destinationRoot],
  );
  const libraryId = await ctx.libraries.create({
    name: "Indexed " + randomUUID(),
    contentType: module === "books" ? "book" : "audiobook",
    storageLocationId: storageId,
    organizationPolicy: { mode: "managed", template: "{author}/{title}" },
  });
  const rootId = randomUUID();
  await ctx.db.$client.query(
    `INSERT INTO library_watch_roots(id, owner_user_id, storage_location_id, target_library_id, relative_path, mode, enabled)
     VALUES($1, $2, $3, $4, '', 'scan', true)`,
    [rootId, ownerId, sourceStorageId, libraryId],
  );
  await ctx.files.loadStorageLocations();
  return { libraryId, rootId, destinationRoot };
}

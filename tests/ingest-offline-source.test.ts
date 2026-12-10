import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { IngestWatcher } from "../src/server/modules/ingest/watcher.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
let test: IngestTestContext, extraRoot: string;
beforeAll(async () => {
  test = await createIngestTestContext(
    `offline-source-${randomUUID()}@test.local`,
  );
  const storage = randomUUID();
  await test.pool.query(
    "INSERT INTO storage_locations(id,name,root_path) VALUES($1,'Offline source',$2)",
    [storage, path.join(test.ingestRoot, "unmounted-source")],
  );
  await test.pool.query(
    "INSERT INTO ingest_roots(id,name,storage_location_id,owner_user_id,default_library_id) VALUES($1,'Offline source',$2,$3,$4)",
    [randomUUID(), storage, test.userId, test.libraryId],
  );
  extraRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "feylore-ingest-offline-"),
  );
});
afterAll(async () => {
  if (test) await test.app.close();
  if (extraRoot) await fs.rmdir(extraRoot);
});
it("registers a non-overlapping owned source while another configured mount is offline", async () => {
  const storage = randomUUID();
  await test.pool.query(
    "INSERT INTO storage_locations(id,name,root_path) VALUES($1,'Available source',$2)",
    [storage, extraRoot],
  );
  const id = await test.ctx.ingest.createRoot({
    name: "Available source",
    storageLocationId: storage,
    ownerUserId: test.userId,
    defaultLibraryId: test.libraryId,
  });
  expect((await test.ctx.ingest.getRoot(id)).ownerUserId).toBe(test.userId);
  await expect(
    test.ctx.ingest.createRoot({
      name: "Overlap",
      storageLocationId: storage,
      ownerUserId: test.userId,
      defaultLibraryId: test.libraryId,
    }),
  ).rejects.toThrow("overlap");
});
it("discovers a valid file without allowing an unrelated offline source to block intake", async () => {
  const bytes = await buildMinimalEpub({
      title: "Offline boundary " + randomUUID(),
    }),
    file = path.join(test.ingestRoot, "ordinary.epub");
  await fs.writeFile(file, bytes);
  const result = await new IngestWatcher(
    test.ctx.ingest,
    test.ctx.db,
    test.ctx.files,
  ).discover(file);
  expect(result?.item.sourceIngestRootId).toBe(test.ingestRootId);
  expect(await fs.readFile(file)).toEqual(bytes);
});

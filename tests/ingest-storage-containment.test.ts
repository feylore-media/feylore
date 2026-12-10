import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { eq, inArray } from "drizzle-orm";
import { createDb, createPool } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { StorageService } from "../src/server/modules/storage/adapter.js";
import {
  FileService,
  FileReferenceRegistry,
} from "../src/server/modules/files/service.js";
import { RepresentationService } from "../src/server/modules/representations/service.js";
import { SystemSettingsService } from "../src/server/modules/settings/system-service.js";
import { ProcessingPolicyService } from "../src/server/modules/processing/policy-service.js";
import { ProcessingPolicyResolver } from "../src/server/modules/processing/policy-resolver.js";
import { organizeIngestFile } from "../src/server/modules/ingest/processors/processing-organize.js";
import { IngestFileLifecycle } from "../src/server/modules/ingest/file-lifecycle.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";

const url = process.env.FEYLORE_EXECUTION_TEST_URL;
describe("managed storage containment", () => {
  const pool = createPool(url!);
  const db = createDb(pool);
  const storage = new StorageService();
  const files = new FileService(db, storage, new FileReferenceRegistry());
  const representations = new RepresentationService(db);
  const resolver = new ProcessingPolicyResolver(
    new ProcessingPolicyService(db, new SystemSettingsService(db)),
  );
  const source = randomUUID(),
    destination = randomUUID();
  let root: string, fileId: string, representationId: string, bytes: Buffer;
  const filename = "original.epub";
  beforeAll(async () => {
    if (!new URL(url!).pathname.includes("test"))
      throw new Error("An isolated test database is required");
    root = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-containment-"));
    for (const id of [source, destination]) await fs.mkdir(path.join(root, id));
    const row = {
      id: source,
      kind: "managed" as const,
      name: "Source",
      rootPath: path.join(root, source),
    };
    await db.insert(schema.storageLocations).values(row);
    storage.register(row);
    bytes = await buildMinimalEpub({ title: "Original" });
    await storage.getAdapter(source).write(filename, bytes);
    fileId = await files.registerFileAtLocation({
      storageLocationId: source,
      relativePath: filename,
      size: bytes.length,
    });
    representationId = await representations.create({
      format: "epub",
      domainModule: "books",
    });
    await representations.linkFile(representationId, fileId, "content");
  });
  afterAll(async () => {
    if (representationId)
      await db
        .delete(schema.representations)
        .where(eq(schema.representations.id, representationId));
    await db
      .delete(schema.storageLocations)
      .where(inArray(schema.storageLocations.id, [source, destination]));
    await pool.end();
    if (root) await fs.rm(root, { recursive: true, force: true });
  });
  function organize() {
    return organizeIngestFile({
      ctx: {
        fileId,
        representationId,
        sourceChecksum: null,
        ingestItemId: randomUUID(),
        sourceStorageLocationId: source,
        sourcePath: filename,
        sourceSize: bytes.length,
        originalFilename: filename,
        targetLibraryId: null,
        userId: null,
        workType: "book",
        workId: null,
        manifestationId: null,
        metadata: {},
      },
      moduleId: "books",
      processingPolicyResolver: resolver,
      files,
      representations,
      fileLifecycle: new IngestFileLifecycle(),
      libraryStorageLocationId: destination,
      metadata: { title: "Original" },
      originalFilename: filename,
    });
  }
  it("rejects read-only destinations before writing", async () => {
    storage.register({
      id: destination,
      kind: "read_only",
      name: "Destination",
      rootPath: path.join(root, destination),
    });
    await expect(organize()).rejects.toThrow();
    expect(await fs.readdir(path.join(root, destination))).toEqual([]);
    expect(await fs.readFile(path.join(root, source, filename))).toEqual(bytes);
  });
  it("preserves the source bytes and canonical link when destination registration fails", async () => {
    // The adapter exists but its location has no database row. The actual FK rejects registration.
    storage.register({
      id: destination,
      kind: "managed",
      name: "Destination",
      rootPath: path.join(root, destination),
    });
    await expect(organize()).rejects.toThrow(/foreign key|insert into/i);
    expect(await fs.readFile(path.join(root, source, filename))).toEqual(bytes);
    expect(
      (await representations.findByFileId(fileId)).map((rep) => rep.id),
    ).toContain(representationId);
    await expect(organize()).rejects.toThrow(/EEXIST/);
  });
  it("retains a changed source on failed verification, including on the same volume", async () => {
    const adapter = storage.getAdapter(source);
    await expect(
      new IngestFileLifecycle().copyToDestination(
        adapter,
        adapter,
        filename,
        "copy.epub",
        bytes.length,
        "outdated-checksum",
      ),
    ).rejects.toThrow("Source file checksum changed");
    expect(await adapter.exists("copy.epub")).toBe(false);
    expect(await fs.readFile(path.join(root, source, filename))).toEqual(bytes);
  });
});

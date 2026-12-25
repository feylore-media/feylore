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
import { MediaOrganizationService } from "../src/server/modules/media-processing/organization.js";
import {
  hashFileOnce,
  placeManagedFile,
} from "../src/server/modules/intake/storage-placement.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

describe("managed storage containment", () => {
  const url = testDatabaseUrl();
  const pool = createPool(url);
  const db = createDb(pool);
  const storage = new StorageService();
  const files = new FileService(db, storage, new FileReferenceRegistry());
  const representations = new RepresentationService(db);
  const organization = new MediaOrganizationService(db, files);
  const source = randomUUID();
  const destination = randomUUID();
  let root: string;
  let fileId: string;
  let representationId: string;
  let bytes: Buffer;
  const filename = "original.epub";

  beforeAll(async () => {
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
    if (representationId) {
      await db
        .delete(schema.representations)
        .where(eq(schema.representations.id, representationId));
    }
    await db
      .delete(schema.storageLocations)
      .where(inArray(schema.storageLocations.id, [source, destination]));
    await pool.end();
    if (root) await fs.rm(root, { recursive: true, force: true });
  });

  it("rejects read-only destinations before writing", async () => {
    storage.register({
      id: destination,
      kind: "read_only",
      name: "Destination",
      rootPath: path.join(root, destination),
    });
    await expect(
      organization.organizeRepresentation({
        representationId,
        destinationStorageId: destination,
        template: "{title}.{ext}",
      }),
    ).rejects.toThrow(/read-only|managed/i);
    expect(await fs.readdir(path.join(root, destination))).toEqual([]);
    expect(await fs.readFile(path.join(root, source, filename))).toEqual(bytes);
  });

  it("blocks path traversal escapes in managed placement", async () => {
    const adapter = storage.getAdapter(source);
    const full = await adapter.resolve(filename);
    const hashed = await hashFileOnce(full);
    await expect(
      placeManagedFile({
        sourceFullPath: full,
        sourceSize: hashed.size,
        sourceChecksum: hashed.checksum,
        destAdapter: adapter,
        destStorageLocationId: source,
        targetRelativePath: "../../escape.epub",
      }),
    ).rejects.toThrow();
    expect(await fs.readFile(path.join(root, source, filename))).toEqual(bytes);
  });

  it("never modifies read-only source files during single-pass hashing or placement", async () => {
    const roId = randomUUID();
    const roDir = path.join(root, roId);
    await fs.mkdir(roDir, { recursive: true });
    await fs.writeFile(path.join(roDir, "ro.epub"), bytes);
    storage.register({
      id: roId,
      kind: "read_only",
      name: "ReadOnly",
      rootPath: roDir,
    });
    const roAdapter = storage.getAdapter(roId);
    const destAdapter = storage.getAdapter(source);
    const hashed = await hashFileOnce(await roAdapter.resolve("ro.epub"));
    const placed = await placeManagedFile({
      sourceFullPath: await roAdapter.resolve("ro.epub"),
      sourceSize: hashed.size,
      sourceChecksum: hashed.checksum,
      destAdapter,
      destStorageLocationId: source,
      targetRelativePath: "placed/ro.epub",
      verifyManagedCopy: true,
    });
    expect(placed.checksum).toBe(hashed.checksum);
    expect(await fs.readFile(path.join(roDir, "ro.epub"))).toEqual(bytes);
  });
});

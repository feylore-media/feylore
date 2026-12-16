import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createPool, createDb } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { generateId } from "../src/server/security/crypto.js";
import { EpubPublicationService } from "../src/server/modules/books/epub-publication.js";
import {
  FileService,
  FileReferenceRegistry,
} from "../src/server/modules/files/service.js";
import { StorageService } from "../src/server/modules/storage/adapter.js";
import { PathTraversalError } from "../src/shared/errors.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";

describe("EpubPublicationService", () => {
  let storageRoot: string;
  let storage: StorageService;
  let files: FileService;
  let epub: EpubPublicationService;

  beforeAll(async () => {
    storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-epub-"));
    storage = new StorageService();
    files = new FileService(
      createDb(createPool(testDatabaseUrl())),
      storage,
      new FileReferenceRegistry(),
    );
    epub = new EpubPublicationService(files);
  });

  async function registerFile(relativePath: string, buffer: Buffer) {
    await fs.writeFile(path.join(storageRoot, relativePath), buffer);
    const storageId = generateId();
    storage.register({
      id: storageId,
      name: "EPUB Test",
      kind: "managed",
      rootPath: storageRoot,
    });
    const fileId = generateId();
    const db = createDb(createPool(testDatabaseUrl()));
    await db.insert(schema.storageLocations).values({
      id: storageId,
      name: "EPUB Test",
      kind: "managed",
      rootPath: storageRoot,
    });
    await db.insert(schema.files).values({
      id: fileId,
      storageLocationId: storageId,
      relativePath,
      size: buffer.length,
      mediaType: "application/epub+zip",
    });
    return fileId;
  }

  it("normalizes resource paths and rejects traversal", () => {
    expect(epub.normalizeResourcePath("chapter.xhtml")).toBe("chapter.xhtml");
    expect(() => epub.normalizeResourcePath("../secret")).toThrow(
      PathTraversalError,
    );
  });

  it("builds manifest with reading order and optional toc", async () => {
    const buffer = await buildMinimalEpub({ withToc: true, title: "TOC Book" });
    const fileId = await registerFile("toc-test.epub", buffer);

    const { manifest } = await epub.buildManifest(
      fileId,
      "/api/v1/representations/test/publication/resource",
    );

    expect(manifest.readingOrder).toHaveLength(1);
    expect(manifest.metadata.title).toBe("TOC Book");
    expect(manifest.toc).toBeDefined();
    expect((manifest.toc as unknown[]).length).toBeGreaterThan(0);

    const { Manifest } = await import("@readium/shared");
    const publication = Manifest.deserialize(manifest);
    expect(publication).not.toBeNull();
    expect(publication?.readingOrder.items).toHaveLength(1);
  });

  it("serves an extracted XHTML resource with its publication media type", async () => {
    const fileId = await registerFile(
      "resource-test.epub",
      await buildMinimalEpub({ title: "Resource Test" }),
    );

    const resource = await epub.readResource(fileId, "chapter.xhtml");

    expect(resource.mediaType).toBe("application/xhtml+xml");
    expect(resource.data.toString("utf8")).toContain("Hello world");
  });

  it("includes media overlay metadata when present", async () => {
    const buffer = await buildMinimalEpub({ withMediaOverlay: true });
    const fileId = await registerFile("overlay-test.epub", buffer);

    const { manifest } = await epub.buildManifest(
      fileId,
      "/api/v1/representations/test/publication/resource",
    );

    const metadata = manifest.metadata as {
      mediaOverlay?: { activeClass?: string };
    };
    expect(metadata.mediaOverlay?.activeClass).toBe(
      "-epub-media-overlay-active",
    );
    const first = manifest.readingOrder[0] as { alternate?: unknown[] };
    expect(first.alternate?.length).toBeGreaterThan(0);
    const { Manifest } = await import("@readium/shared");
    const parsed = Manifest.deserialize(manifest);
    expect(
      parsed?.readingOrder.items[0]?.alternates?.items[0]?.rels?.has(
        "media-overlay",
      ),
    ).toBe(true);
  });
});

describe("Media overlay SMIL parsing", () => {
  it("parses segments from SMIL", async () => {
    const { parseSmilDocument } =
      await import("../src/web/reader/adapter/mediaOverlay.js");
    const xml = `<?xml version="1.0"?>
<smil xmlns="http://www.w3.org/ns/SMIL"><body><seq>
<par><text src="chapter.xhtml#p1"/><audio src="audio.mp3" clipBegin="0s" clipEnd="1.5s"/></par>
</seq></body></smil>`;
    const segments = parseSmilDocument(xml, "overlay.smil");
    expect(segments).toHaveLength(1);
    expect(segments[0]!.audioSrc).toBe("audio.mp3");
    expect(segments[0]!.clipEnd).toBe(1.5);
  });

  it("parses SMIL clock values and leaves omitted clipEnd open to audio duration", async () => {
    const { parseSmilDocument } =
      await import("../src/web/reader/adapter/mediaOverlay.js");
    const xml = `<smil xmlns="http://www.w3.org/ns/SMIL"><body><seq>
<par><text src="a.xhtml#one"/><audio src="audio.mp3" clipBegin="00:00:01.500" clipEnd="02:03.5"/></par>
<par><text src="a.xhtml#two"/><audio src="audio.mp3" clipBegin="250ms"/></par>
</seq></body></smil>`;
    const segments = parseSmilDocument(xml, "overlay.smil");
    expect(segments[0]!.clipBegin).toBe(1.5);
    expect(segments[0]!.clipEnd).toBe(123.5);
    expect(segments[1]!.clipBegin).toBe(0.25);
    expect(segments[1]!.clipEnd).toBeNull();
  });
});

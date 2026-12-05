import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  afterEach,
  vi,
} from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createPool, createDb } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";
import { createContext } from "../src/server/context.js";
import { loadConfig } from "../src/server/config.js";
import { runMetadataIngest } from "../src/server/modules/metadata/ingest.js";
import { runBookMetadataResolution } from "../src/server/modules/metadata/book-metadata-resolution.js";
import { EXTRACTOR_EPUB_OPF } from "../src/server/modules/metadata/extractors/epub-opf.js";
import { EXTRACTOR_FILENAME } from "../src/server/modules/metadata/extractors/filename.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataProvider,
} from "../src/shared/metadata-contract/index.js";

const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://feylore:feylore@localhost:5432/feylore_test";

const dbAvailable = await (async () => {
  try {
    const pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await pool.end();
    return true;
  } catch {
    return false;
  }
})();

describe("metadata ingest", () => {
  let pool: ReturnType<typeof createPool>;
  let ctx: ReturnType<typeof createContext>;
  let storageRoot = "";
  let storageId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-ingest-"));
    process.env.STORAGE_ROOT = storageRoot;

    try {
      pool = createPool(DATABASE_URL);
      const db = createDb(pool);
      await migrate(db, { migrationsFolder: "./drizzle" });
      await seed(db);
    } catch {
      console.warn("PostgreSQL unavailable — skipping metadata ingest tests");
      return;
    }

    const config = loadConfig();
    ctx = createContext(config, createDb(pool));
    await ctx.jobs.start();

    storageId = generateId();
    await ctx.db.insert(schema.storageLocations).values({
      id: storageId,
      name: "Ingest Test",
      kind: "managed",
      rootPath: storageRoot,
    });
    await ctx.files.loadStorageLocations();
  }, 60000);

  afterAll(async () => {
    if (!dbAvailable) return;
    await ctx?.jobs.stop();
    // These tests invoke resolution directly. Do not let their queued refreshes
    // escape into a later file's real workers after fixture files are removed.
    await pool.query(
      `UPDATE job_runs SET status='cancelled',cancel_requested_at=now(),completed_at=now(),updated_at=now()
       WHERE status='queued' AND payload->>'fileId' IN
         (SELECT id::text FROM files WHERE storage_location_id=$1)`,
      [storageId],
    );
    await pool?.end();
    const relative = path.relative(os.tmpdir(), storageRoot);
    if (
      !relative.startsWith("feylore-ingest-") ||
      relative.includes(path.sep)
    ) {
      throw new Error("Unexpected metadata-ingest test directory");
    }
    await fs.rm(storageRoot, { recursive: true, force: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["manual-first", "refresh-first"])(
    "serializes protected canonical writes and null clears: %s",
    async (order) => {
      const fileId = await registerEpub(
        `${generateId()}.epub`,
        await buildMinimalEpub({ title: `Protection ${generateId()}` }),
      );
      const associated = await ctx.books.associateFile(fileId);
      if (associated.skipped) throw new Error("Expected isolated publication");
      await ctx.books.updateBook(associated.bookId, {
        description: "Original",
      });
      const userId = generateId();
      await ctx.db.insert(schema.users).values({
        id: userId,
        username: `write-${userId}`,
        email: `${userId}@test.local`,
        displayName: "Write fixture",
        passwordHash: "not-used",
      });
      let reached!: () => void, release!: () => void;
      const started = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      const original = ctx.books.updateBook.bind(ctx.books);
      vi.spyOn(ctx.books, "updateBook").mockImplementation(async (...args) => {
        if (
          (order === "manual-first" && args[1].description === null) ||
          (order === "refresh-first" && args[1].description === "Automatic")
        ) {
          reached();
          await blocked;
        }
        return original(...args);
      });
      const manual = () =>
        ctx.metadataCanonical.setCanonicalField({
          subjectType: "book",
          subjectId: associated.bookId,
          field: "description",
          value: null,
          userId,
          provenance: {
            sourceKey: "feylore",
            sourceCategory: "canonical",
            origin: "edit",
          },
          lock: true,
        });
      const refresh = () =>
        ctx.metadataCanonical.applyMergedFields({
          subjectType: "book",
          subjectId: associated.bookId,
          origin: "merge",
          overriddenFields: new Set(),
          fields: {
            description: {
              value: "Automatic",
              sourceKey: "fixture",
              sourceCategory: "provider",
            },
          },
        });
      const first = order === "manual-first" ? manual() : refresh();
      await started;
      let finished = false;
      const second = (order === "manual-first" ? refresh() : manual()).then(
        () => {
          finished = true;
        },
      );
      try {
        await delay(30);
        expect(finished).toBe(false);
        release();
        await Promise.all([first, second]);
        expect(
          (await ctx.books.getBook(associated.bookId)).description,
        ).toBeNull();
        expect(
          (await ctx.metadata.getOverrides("book", associated.bookId)).find(
            (row) => row.field === "description",
          )?.value,
        ).toBeNull();
        expect(
          (
            await ctx.metadataProvenance.getFieldProvenance(
              "book",
              associated.bookId,
              "description",
            )
          )?.origin,
        ).toBe("edit");
      } finally {
        release();
        await Promise.allSettled([first, second]);
      }
    },
  );

  it("rolls back canonical and protection changes together when a write fails", async () => {
    const fileId = await registerEpub(
      `${generateId()}.epub`,
      await buildMinimalEpub({ title: `Rollback ${generateId()}` }),
    );
    const associated = await ctx.books.associateFile(fileId);
    if (associated.skipped) throw new Error("Expected isolated publication");
    const userId = generateId();
    await ctx.db.insert(schema.users).values({
      id: userId,
      username: `rollback-${userId}`,
      email: `${userId}@test.local`,
      displayName: "Rollback fixture",
      passwordHash: "not-used",
    });
    const original = ctx.books.updateBook.bind(ctx.books);
    vi.spyOn(ctx.books, "updateBook").mockImplementation(async (...args) => {
      await original(...args);
      throw new Error("Fixture write failure");
    });
    await expect(
      ctx.metadataCanonical.setCanonicalField({
        subjectType: "book",
        subjectId: associated.bookId,
        field: "description",
        value: "Must roll back",
        userId,
        provenance: {
          sourceKey: "feylore",
          sourceCategory: "canonical",
          origin: "edit",
        },
        lock: true,
      }),
    ).rejects.toThrow("Fixture write failure");
    expect((await ctx.books.getBook(associated.bookId)).description).toBeNull();
    expect(await ctx.metadata.getOverrides("book", associated.bookId)).toEqual(
      [],
    );
    expect(
      await ctx.metadataProvenance.getFieldProvenance(
        "book",
        associated.bookId,
        "description",
      ),
    ).toBeNull();
  });

  it.skipIf(!dbAvailable)(
    "persists shared plugin consensus, aliases and intentional clears through refresh",
    async () => {
      const fileId = await registerEpub(
        "plugin-consensus.epub",
        await buildMinimalEpub({ title: "Original" }),
      );
      const associated = await ctx.books.associateFile(fileId);
      expect(associated.skipped).toBe(false);
      if (associated.skipped) throw new Error("Expected publication fixture");
      const userId = generateId();
      await ctx.db.insert(schema.users).values({
        id: userId,
        email: `${userId}@test.local`,
        username: `plugin-${userId}`,
        displayName: "Plugin fixture",
        passwordHash: "hash",
      });
      await ctx.metadataCanonical.setCanonicalField({
        subjectType: "book",
        subjectId: associated.bookId,
        field: "subtitle",
        value: null,
        userId,
        provenance: {
          sourceKey: "feylore",
          sourceCategory: "canonical",
          origin: "edit",
        },
        lock: true,
      });
      const term = await ctx.metadataFormatting.createTerm({
        kind: "genre",
        name: "Plugin Canonical Genre",
      });
      await ctx.metadataFormatting.setAliases(term, ["Plugin Alias"]);
      const keys = [
        "fixture-local",
        "fixture-mirror",
        "fixture-other",
        "fixture-ref",
      ];
      for (const [index, key] of keys.entries()) {
        const provider: MetadataProvider = {
          key,
          contractVersion: METADATA_PROVIDER_CONTRACT,
          plugin: {
            version: "1.2.3",
            upstreamId: index < 2 ? "fixture-upstream" : key,
            lookupMethods: ["search"],
          },
          descriptor: {
            id: key,
            name: key,
            sourceType: "api",
            mediaModules: ["books"],
            fields: ["title", "subtitle", "genres"],
          },
          async fetch() {
            return {
              externalId: key,
              payload: {
                title: index < 2 ? "Other" : "Winner",
                subtitle: "Must stay cleared",
                genres: [index % 2 ? "Plugin Canonical Genre" : "Plugin Alias"],
              },
            };
          },
        };
        ctx.metadataRegistry.register({
          key,
          contractVersion: METADATA_PROVIDER_CONTRACT,
          provider,
        });
        await ctx.metadata.upsertProvider({
          key,
          contractVersion: METADATA_PROVIDER_CONTRACT,
          enabled: true,
        });
      }
      await ctx.metadataPolicy.setFieldPriorities(
        "books",
        ["title", "subtitle", "genres"].map((fieldId) => ({
          fieldId: fieldId as "title" | "subtitle" | "genres",
          providerSourceOrder: keys,
        })),
      );
      await ctx.metadataPolicy.setMatchingRules("books", {
        strategy: "consensus",
      });
      const refresh = () =>
        runBookMetadataResolution(
          ctx.files,
          ctx.metadata,
          ctx.metadataPolicy,
          ctx.metadataCanonical,
          ctx.metadataRegistry,
          ctx.books,
          ctx.coverPipeline,
          {
            fileId,
            bookId: associated.bookId,
            representationId: associated.representationId,
            manifestationId: associated.manifestationId!,
            mode: "providers_only",
          },
        );
      try {
        await refresh();
        const book = await ctx.books.getBook(associated.bookId);
        expect(book.title).toBe("Winner");
        expect(book.subtitle).toBeNull();
        const languageResult = await ctx.metadata.reconcileFields({
          fieldPolicies: new Map([
            ["language", ["embedded.one", "embedded.two", "embedded.three"]],
          ]),
          sourcePayloads: new Map([
            ["embedded.one", { language: "eng" }],
            ["embedded.two", { language: "en" }],
            ["embedded.three", { language: "English" }],
          ]),
          overriddenFields: new Set(),
          matchingRules: {
            preferIsbnMatching: true,
            preferExactEditionMatch: true,
            fillMissingFromLowerPriority: true,
          },
        });
        expect(languageResult.evidence.language?.score).toBe(3);
        await ctx.metadataCanonical.applyMergedFields({
          subjectType: "book",
          subjectId: associated.bookId,
          origin: "merge",
          overriddenFields: new Set(),
          fields: {
            subtitle: {
              value: "Stale protection snapshot",
              sourceKey: "fixture-ref",
              sourceCategory: "provider",
            },
          },
        });
        expect(
          (await ctx.books.getBook(associated.bookId)).subtitle,
        ).toBeNull();
        const records = await ctx.db
          .select()
          .from(schema.metadataRecords)
          .where(eq(schema.metadataRecords.subjectId, associated.bookId));
        expect(
          records.find((record) => record.providerKey === "fixture-local")
            ?.payload.$provider,
        ).toMatchObject({ version: "1.2.3", upstreamId: "fixture-upstream" });
        expect(
          records.find((record) => record.providerKey === "fixture-local")
            ?.payload.subtitle,
        ).toBe("Must stay cleared");
        const evidence = records.find(
          (record) => record.providerKey === "feylore.reconciliation",
        )?.payload;
        expect(evidence).toMatchObject({
          fields: {
            title: { score: 2, sources: ["fixture-other", "fixture-ref"] },
          },
          values: { genres: ["Plugin Canonical Genre"] },
        });
        expect(
          (evidence?.values as Record<string, unknown>).subtitle,
        ).toBeUndefined();
        await ctx.metadataPolicy.setMatchingRules("books", {
          strategy: "weighted",
          providerWeights: { "fixture-local": 5 },
        });
        await refresh();
        expect((await ctx.books.getBook(associated.bookId)).title).toBe(
          "Other",
        );
        expect(
          (await ctx.books.getBook(associated.bookId)).subtitle,
        ).toBeNull();
      } finally {
        for (const key of keys)
          await ctx.metadata.upsertProvider({
            key,
            contractVersion: METADATA_PROVIDER_CONTRACT,
            enabled: false,
          });
        await ctx.metadataPolicy.setMatchingRules("books", {
          strategy: "priority",
          providerWeights: {},
        });
      }
    },
  );

  async function registerEpub(
    relativePath: string,
    buffer: Buffer,
  ): Promise<string> {
    await fs.writeFile(path.join(storageRoot, relativePath), buffer);
    const fileId = generateId();
    await ctx.db.insert(schema.files).values({
      id: fileId,
      storageLocationId: storageId,
      relativePath,
      size: buffer.length,
      mediaType: "application/epub+zip",
    });
    return fileId;
  }

  it.skipIf(!dbAvailable)(
    "ingests OPF metadata and cover after association",
    async () => {
      const buffer = await buildMinimalEpub({
        title: "Ingested Title",
        authors: ["Metadata Author"],
        subjects: ["Science Fiction"],
        isbn: "978-0-999999-99-9",
        withCover: true,
      });
      const fileId = await registerEpub("ingest-test.epub", buffer);

      const result = await ctx.books.associateFile(fileId);
      expect(result.skipped).toBe(false);
      if (result.skipped) return;

      const pendingBook = await ctx.db.query.books.findFirst({
        where: eq(schema.books.id, result.bookId),
      });
      expect(pendingBook?.slugStatus).toBe("pending");
      expect(pendingBook?.slug).toBe(pendingBook?.id);

      const jobId = generateId();
      await ctx.db.insert(schema.jobRuns).values({
        id: jobId,
        type: "metadata.ingest",
        taskKey: result.representationId,
        status: "queued",
        payload: {
          fileId,
          bookId: result.bookId,
          representationId: result.representationId,
          manifestationId: result.manifestationId!,
        },
      });

      await runMetadataIngest(
        ctx.jobs,
        ctx.db,
        ctx.files,
        ctx.metadata,
        ctx.metadataPolicy,
        ctx.metadataCanonical,
        ctx.metadataRegistry,
        ctx.books,
        ctx.audiobooks,
        ctx.music,
        ctx.movies,
        ctx.coverPipeline,
        {
          fileId,
          bookId: result.bookId,
          representationId: result.representationId,
          manifestationId: result.manifestationId!,
          feyloreJobId: jobId,
        },
      );

      const book = await ctx.db.query.books.findFirst({
        where: eq(schema.books.id, result.bookId),
      });
      expect(book?.title).toBe("Ingested Title");
      expect(book?.slugStatus).toBe("canonical");
      expect(book?.slug).toMatch(/^ingested-title(-\d+)?$/);
      expect(book?.coverFileId).toBeTruthy();

      const authors = await ctx.db
        .select()
        .from(schema.bookAuthors)
        .where(eq(schema.bookAuthors.bookId, result.bookId));
      expect(authors.map((a) => a.name)).toEqual(["Metadata Author"]);

      const genres = await ctx.db
        .select()
        .from(schema.bookGenres)
        .where(eq(schema.bookGenres.bookId, result.bookId));
      expect(genres.map((g) => g.name)).toEqual(["Science Fiction"]);

      const techMeta = await ctx.db
        .select()
        .from(schema.fileTechnicalMetadata)
        .where(eq(schema.fileTechnicalMetadata.fileId, fileId));
      expect(techMeta.some((m) => m.extractor === EXTRACTOR_EPUB_OPF)).toBe(
        true,
      );
      expect(techMeta.some((m) => m.extractor === EXTRACTOR_FILENAME)).toBe(
        true,
      );

      const records = await ctx.db
        .select()
        .from(schema.metadataRecords)
        .where(eq(schema.metadataRecords.subjectId, result.bookId));
      expect(records.length).toBeGreaterThanOrEqual(2);

      const manifestation =
        await ctx.db.query.creativeWorkManifestations.findFirst({
          where: eq(
            schema.creativeWorkManifestations.id,
            result.manifestationId!,
          ),
        });
      expect(manifestation?.externalIdType).toBe("isbn13");
      expect(manifestation?.externalId).toBe("9780999999999");
    },
  );

  it.skipIf(!dbAvailable)(
    "preserves user title override during ingest",
    async () => {
      const buffer = await buildMinimalEpub({
        title: "OPF Title",
        authors: ["Someone"],
      });
      const fileId = await registerEpub("override-test.epub", buffer);
      const result = await ctx.books.associateFile(fileId);
      expect(result.skipped).toBe(false);
      if (result.skipped) return;

      const userId = generateId();
      const email = `override-${userId}@test.local`;
      const username = `override-${userId}`;
      await ctx.db.delete(schema.users).where(eq(schema.users.email, email));
      await ctx.db.insert(schema.users).values({
        id: userId,
        email,
        username,
        passwordHash: "hash",
        displayName: "Override User",
      });

      await ctx.metadata.setOverride({
        subjectType: "book",
        subjectId: result.bookId,
        field: "title",
        value: "User Title",
        userId,
      });

      const jobId = generateId();
      await ctx.db.insert(schema.jobRuns).values({
        id: jobId,
        type: "metadata.ingest",
        taskKey: jobId,
        status: "queued",
        payload: {},
      });

      await runMetadataIngest(
        ctx.jobs,
        ctx.db,
        ctx.files,
        ctx.metadata,
        ctx.metadataPolicy,
        ctx.metadataCanonical,
        ctx.metadataRegistry,
        ctx.books,
        ctx.audiobooks,
        ctx.music,
        ctx.movies,
        ctx.coverPipeline,
        {
          fileId,
          bookId: result.bookId,
          representationId: result.representationId,
          manifestationId: result.manifestationId!,
          feyloreJobId: jobId,
        },
      );

      const overrides = await ctx.metadata.getOverrides("book", result.bookId);
      const titleOverride = overrides.find((o) => o.field === "title");
      expect(titleOverride?.value).toBe("User Title");

      const detail = await ctx.books.getBookDetail(result.bookId, userId);
      expect(detail.title).toBe("User Title");
    },
  );

  it.skipIf(!dbAvailable)(
    "provider refresh does not re-merge ingest extraction into canonical metadata",
    async () => {
      // This test isolates extractor replay. External providers may legitimately
      // replace canonical values, and their results vary with network state.
      vi.spyOn(ctx.metadata, "refreshMetadata").mockResolvedValue([]);
      const buffer = await buildMinimalEpub({
        title: "Canonical Title",
        authors: ["Author"],
      });
      const fileId = await registerEpub("provider-refresh.epub", buffer);
      const result = await ctx.books.associateFile(fileId);
      expect(result.skipped).toBe(false);
      if (result.skipped) return;

      const jobId = generateId();
      await ctx.db.insert(schema.jobRuns).values({
        id: jobId,
        type: "metadata.ingest",
        taskKey: result.representationId,
        status: "queued",
        payload: {
          fileId,
          bookId: result.bookId,
          representationId: result.representationId,
          manifestationId: result.manifestationId!,
        },
      });

      await runMetadataIngest(
        ctx.jobs,
        ctx.db,
        ctx.files,
        ctx.metadata,
        ctx.metadataPolicy,
        ctx.metadataCanonical,
        ctx.metadataRegistry,
        ctx.books,
        ctx.audiobooks,
        ctx.music,
        ctx.movies,
        ctx.coverPipeline,
        {
          fileId,
          bookId: result.bookId,
          representationId: result.representationId,
          manifestationId: result.manifestationId!,
          feyloreJobId: jobId,
        },
      );

      const afterIngest = await ctx.db.query.books.findFirst({
        where: eq(schema.books.id, result.bookId),
      });
      expect(afterIngest?.title).toBe("Canonical Title");

      await ctx.metadata.storeExtractorRecord({
        providerKey: EXTRACTOR_FILENAME,
        subjectType: "book",
        subjectId: result.bookId,
        payload: { title: "Filename Should Not Win" },
      });
      await ctx.metadata.storeExtractorRecord({
        providerKey: EXTRACTOR_EPUB_OPF,
        subjectType: "book",
        subjectId: result.bookId,
        payload: { title: "OPF Should Not Win", authors: ["Other"] },
      });

      await runBookMetadataResolution(
        ctx.files,
        ctx.metadata,
        ctx.metadataPolicy,
        ctx.metadataCanonical,
        ctx.metadataRegistry,
        ctx.books,
        ctx.coverPipeline,
        {
          fileId,
          bookId: result.bookId,
          representationId: result.representationId,
          manifestationId: result.manifestationId!,
          mode: "providers_only",
        },
      );

      const book = await ctx.db.query.books.findFirst({
        where: eq(schema.books.id, result.bookId),
      });
      expect(book?.title).toBe("Canonical Title");
    },
  );
});

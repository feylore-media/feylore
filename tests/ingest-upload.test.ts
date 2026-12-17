import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import { buildTaggedMp3 } from "./fixtures/audio/build-mp3.js";
import { buildAvi } from "./fixtures/video/build-video.js";
import { setTimeout as delay } from "node:timers/promises";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { ensureTestUser } from "./helpers/test-user.js";

describe("Ingest upload", () => {
  let testCtx: IngestTestContext;

  beforeAll(async () => {
    testCtx = await createIngestTestContext("ingest-upload@test.local", true);
  });

  afterAll(async () => {
    await destroyIngestTestContext(testCtx);
  });

  it("uploads EPUB to staging and completes ingest", async () => {
    const epubBuffer = await buildMinimalEpub({ title: "Upload Test Book" });
    const uploadId = crypto.randomUUID();

    const stored = await testCtx.ctx.ingest.storeUploadFile({
      uploadId,
      filename: "upload-test.epub",
      data: epubBuffer,
      storageLocationId: testCtx.ingestStorageId,
    });

    const result = await testCtx.ctx.ingest.reconcileUpload({
      uploadId,
      storageLocationId: testCtx.ingestStorageId,
      relativePath: stored.relativePath,
      originalFilename: stored.safeName,
      size: stored.size,
      checksum: stored.checksum,
      userId: testCtx.userId,
    });

    expect(result.created).toBe(true);

    await waitForCompletion(testCtx, result.item.id);

    const item = await testCtx.ctx.ingest.items.getById(result.item.id);
    expect(item?.status).toBe("completed");
    expect(item?.sourceKind).toBe("upload");
    expect(item?.sourcePath).toContain(".ingest-uploads");
  });

  it("accepts multipart upload via API", async () => {
    const epubBuffer = await buildMinimalEpub({ title: "API Upload Book" });
    const boundary = "----feylore-test-boundary";
    const prefix = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="api-upload.epub"\r\nContent-Type: application/epub+zip\r\n\r\n`,
      "utf8",
    );
    const suffix = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
    const body = Buffer.concat([prefix, epubBuffer, suffix]);

    const res = await testCtx.app.inject({
      method: "POST",
      url: "/api/v1/ingest/upload",
      headers: {
        cookie: testCtx.cookie,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });

    expect(res.statusCode).toBe(202);
    const payload = res.json() as { data: { ingestItemIds: string[] } };
    expect(payload.data.ingestItemIds.length).toBeGreaterThan(0);

    const itemId = payload.data.ingestItemIds[0]!;
    await waitForCompletion(testCtx, itemId);

    const item = await testCtx.ctx.ingest.items.getById(itemId);
    expect(item?.status).toBe("completed");
    expect(item?.terminalState).toBeNull();
    const enhancementSkip = await testCtx.pool.query(
      "SELECT outcome,reason FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='enhancement' ORDER BY started_at DESC LIMIT 1",
      [itemId],
    );
    expect(enhancementSkip.rows[0]).toMatchObject({
      outcome: "skipped",
      reason: "policy_disabled",
    });
    const alignmentJobs = await testCtx.pool.query(
      "SELECT id FROM job_runs WHERE correlation_id=$1 AND type='ingest.align'",
      [itemId],
    );
    expect(alignmentJobs.rowCount).toBe(0);
  });

  it("offers logical upload destinations and rejects client policy overrides", async () => {
    const destinations = await testCtx.app.inject({
      method: "GET",
      url: "/api/v1/ingest/upload-destinations?filename=destination-check.epub",
      headers: { cookie: testCtx.cookie },
    });

    expect(destinations.statusCode).toBe(200);
    const choices = destinations.json() as {
      data: Array<Record<string, unknown>>;
    };
    expect(choices.data.length).toBeGreaterThan(0);
    expect(choices.data.some((choice) => choice.id === testCtx.libraryId)).toBe(
      true,
    );
    expect(JSON.stringify(choices.data)).not.toMatch(
      /rootPath|filesystemPath|\/tmp|[A-Z]:\\/i,
    );

    const override = await testCtx.app.inject({
      method: "POST",
      url: "/api/v1/ingest/upload?policyOverride=%7B%22conversionEnabled%22%3Atrue%7D",
      headers: {
        cookie: testCtx.cookie,
        "content-type": "multipart/form-data; boundary=----feylore-empty",
      },
      payload: "------feylore-empty--\r\n",
    });
    expect(override.statusCode).toBe(400);
    expect(override.json().error.code).toBe(
      "INGEST_POLICY_OVERRIDE_UNSUPPORTED",
    );
  });

  it("lists compatible authorized presets and applies the selected preset", async () => {
    const prior = await testCtx.ctx.processing.getProfiles();
    const profileId = `upload-profile-${crypto.randomUUID()}`;
    await testCtx.ctx.processing.putProfiles({
      ...prior,
      profiles: [
        ...prior.profiles,
        {
          id: profileId,
          version: 1,
          name: "Books metadata off",
          enabled: true,
          priority: 10000,
          formats: ["epub"],
          modules: ["books"],
          mountIds: [],
          overrides: { metadataProcessingEnabled: false },
        },
      ],
    });
    try {
      const headers = { cookie: testCtx.cookie };
      const presets = await testCtx.app.inject({
        method: "POST",
        url: "/api/v1/ingest/upload-presets",
        headers,
        payload: {
          files: [
            {
              filename: "preset-choice.epub",
              destinationLibraryId: testCtx.libraryId,
            },
          ],
        },
      });
      expect(presets.statusCode).toBe(200);
      expect(presets.json().data.presets).toContainEqual({
        id: `profile:${profileId}`,
        name: "Books metadata off",
        version: 1,
      });

      const incompatible = await testCtx.app.inject({
        method: "POST",
        url: "/api/v1/ingest/upload-presets",
        headers,
        payload: {
          files: [
            {
              filename: "preset-choice.epub",
              destinationLibraryId: testCtx.libraryId,
            },
            {
              filename: "preset-choice.cbz",
              destinationLibraryId: testCtx.libraryId,
            },
          ],
        },
      });
      expect(incompatible.statusCode).toBe(200);
      expect(incompatible.json().data.presets).not.toContainEqual(
        expect.objectContaining({ id: `profile:${profileId}` }),
      );

      const forbidden = await testCtx.app.inject({
        method: "POST",
        url: "/api/v1/ingest/upload-presets",
        payload: {
          files: [
            {
              filename: "preset-choice.epub",
              destinationLibraryId: testCtx.libraryId,
            },
          ],
        },
      });
      expect(forbidden.statusCode).toBe(401);

      const kidRole = await testCtx.pool.query(
        "SELECT id FROM roles WHERE name='kid'",
      );
      const restrictedId = await ensureTestUser(
        testCtx.ctx.db,
        `restricted-${crypto.randomUUID()}@test.local`,
        { roleId: kidRole.rows[0]?.id as string },
      );
      const restrictedLogin = await testCtx.app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: {
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: {
          email: (
            await testCtx.ctx.db.query.users.findFirst({
              where: (users, { eq }) => eq(users.id, restrictedId),
            })
          )?.email,
          password: "password123",
        },
      });
      expect(restrictedLogin.statusCode).toBe(200);
      const restrictedCookie = Array.isArray(
        restrictedLogin.headers["set-cookie"],
      )
        ? restrictedLogin.headers["set-cookie"]![0]!.split(";")[0]
        : restrictedLogin.headers["set-cookie"]!.split(";")[0];
      const unauthorized = await testCtx.app.inject({
        method: "POST",
        url: "/api/v1/ingest/upload-presets",
        headers: { cookie: restrictedCookie },
        payload: {
          files: [
            {
              filename: "preset-choice.epub",
              destinationLibraryId: testCtx.libraryId,
            },
          ],
        },
      });
      expect(unauthorized.statusCode).toBe(403);

      const boundary = `----feylore-${crypto.randomUUID()}`;
      const epub = await buildMinimalEpub({ title: "Selected preset" });
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="selected-preset.epub"\r\nContent-Type: application/epub+zip\r\n\r\n`,
        ),
        epub,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const upload = await testCtx.app.inject({
        method: "POST",
        url: `/api/v1/ingest/upload?presetId=${encodeURIComponent(`profile:${profileId}`)}&destinationLibraryIds=${encodeURIComponent(JSON.stringify([testCtx.libraryId]))}`,
        headers: {
          cookie: testCtx.cookie,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: body,
      });
      expect(upload.statusCode).toBe(202);
      const id = upload.json().data.ingestItemIds[0] as string;
      await waitForCompletion(testCtx, id);
      const item = await testCtx.ctx.ingest.items.getById(id);
      expect(item?.policySnapshot?.profile).toEqual({
        id: profileId,
        version: 1,
      });
      expect(item?.policySnapshot?.processing).toMatchObject({
        metadataProcessingEnabled: false,
        conversion: { enabled: false, target: null },
        sourceRetirement: "preserve",
      });
    } finally {
      const current = await testCtx.ctx.processing.getProfiles();
      await testCtx.ctx.processing.putProfiles({
        ...current,
        profiles: current.profiles.filter(
          (profile) => profile.id !== profileId,
        ),
      });
    }
  });

  it("routes supported formats to logical destinations and publishes each mixed-batch item independently", async () => {
    const audiobookLibrary = await testCtx.ctx.libraries.create({
      name: "Quick Import audiobook " + crypto.randomUUID(),
      contentType: "audiobook",
      storageLocationId: testCtx.libraryStorageId,
    });
    const musicLibrary = await testCtx.ctx.libraries.create({
      name: "Quick Import music " + crypto.randomUUID(),
      contentType: "music",
      storageLocationId: testCtx.libraryStorageId,
    });
    const moviesLibrary = await testCtx.ctx.libraries.create({
      name: "Quick Import movies " + crypto.randomUUID(),
      contentType: "movies",
      storageLocationId: testCtx.libraryStorageId,
    });
    const request = async (
      files: { name: string; bytes: Buffer }[],
      destinations?: string[],
    ) => {
      const boundary = `----feylore-${crypto.randomUUID()}`;
      const sections = files.flatMap(({ name, bytes }) => [
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
        bytes,
        Buffer.from("\r\n"),
      ]);
      sections.push(Buffer.from(`--${boundary}--\r\n`));
      const query = destinations
        ? `?destinationLibraryIds=${encodeURIComponent(JSON.stringify(destinations))}`
        : "";
      return testCtx.app.inject({
        method: "POST",
        url: `/api/v1/ingest/upload${query}`,
        headers: {
          cookie: testCtx.cookie,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: Buffer.concat(sections),
      });
    };
    const mp3 = (title: string) => buildTaggedMp3(title, { album: title });
    const fixtures = [
      {
        name: `Quick Import ${crypto.randomUUID()}.epub`,
        bytes: await buildMinimalEpub({ title: "Quick Import EPUB" }),
        destination: testCtx.libraryId,
      },
      {
        name: `Quick Import audiobook ${crypto.randomUUID()}.mp3`,
        bytes: mp3("Quick Import audiobook"),
        destination: audiobookLibrary,
      },
      {
        name: `Quick Import music ${crypto.randomUUID()}.mp3`,
        bytes: mp3("Quick Import music"),
        destination: musicLibrary,
      },
      {
        name: `Quick Import video ${crypto.randomUUID()}.avi`,
        bytes: buildAvi(),
        destination: moviesLibrary,
      },
    ];

    const inferredVideo = await testCtx.app.inject({
      method: "GET",
      url: "/api/v1/ingest/upload-destinations?filename=single-target.avi",
      headers: { cookie: testCtx.cookie },
    });
    expect(inferredVideo.statusCode).toBe(200);
    expect(inferredVideo.json().data).toEqual([
      expect.objectContaining({ id: moviesLibrary, module: "movies" }),
    ]);

    const ambiguous = await testCtx.app.inject({
      method: "GET",
      url: "/api/v1/ingest/upload-destinations?filename=ambiguous.mp3",
      headers: { cookie: testCtx.cookie },
    });
    expect(ambiguous.statusCode).toBe(200);
    expect(ambiguous.json().data.map((d: { id: string }) => d.id)).toEqual(
      expect.arrayContaining([audiobookLibrary, musicLibrary]),
    );
    expect(ambiguous.json().data.length).toBeGreaterThan(1);
    const unresolved = await request(
      [{ name: "ambiguous.mp3", bytes: mp3("Ambiguous") }],
      undefined,
    );
    expect(unresolved.statusCode).toBe(409);
    expect(unresolved.json().error.code).toBe("UPLOAD_DESTINATION_REQUIRED");

    await testCtx.pool.query(
      "UPDATE storage_locations SET processing_enabled=false WHERE id=$1",
      [testCtx.libraryStorageId],
    );
    try {
      const unavailable = await testCtx.app.inject({
        method: "GET",
        url: "/api/v1/ingest/upload-destinations?filename=unavailable.epub",
        headers: { cookie: testCtx.cookie },
      });
      expect(unavailable.statusCode).toBe(200);
      expect(unavailable.json().data).toEqual([]);
    } finally {
      await testCtx.pool.query(
        "UPDATE storage_locations SET processing_enabled=true WHERE id=$1",
        [testCtx.libraryStorageId],
      );
    }

    const latencies: number[] = [];
    const verifyPublished = async (file: (typeof fixtures)[number]) => {
      const acceptedAt = Date.now();
      const response = await request([file], [file.destination]);
      expect(response.statusCode).toBe(202);
      const id = (response.json() as { data: { ingestItemIds: string[] } }).data
        .ingestItemIds[0]!;
      await waitForCompletion(testCtx, id);
      const report = await testCtx.app.inject({
        method: "GET",
        url: `/api/v1/ingest/items/${id}/report`,
        headers: { cookie: testCtx.cookie },
      });
      expect(report.statusCode).toBe(200);
      expect(report.json().data.mediaAvailable).toBe(true);
      const target = await testCtx.pool.query(
        "SELECT target_library_id FROM ingest_items WHERE id=$1",
        [id],
      );
      expect(target.rows[0]?.target_library_id).toBe(file.destination);
      latencies.push(Date.now() - acceptedAt);
    };
    for (const file of fixtures) await verifyPublished(file);

    const batchFiles = [
      {
        name: `Quick Import Batch ${crypto.randomUUID()}.epub`,
        bytes: await buildMinimalEpub({ title: "Quick Import Batch EPUB" }),
        destination: testCtx.libraryId,
      },
      {
        name: `Quick Import Batch audiobook ${crypto.randomUUID()}.mp3`,
        bytes: mp3("Quick Import Batch audiobook"),
        destination: audiobookLibrary,
      },
      {
        name: `Quick Import Batch music ${crypto.randomUUID()}.mp3`,
        bytes: mp3("Quick Import Batch music"),
        destination: musicLibrary,
      },
      {
        name: `Quick Import Batch video ${crypto.randomUUID()}.avi`,
        bytes: buildAvi(2),
        destination: moviesLibrary,
      },
    ];
    const acceptedAt = Date.now();
    const mixed = await request(
      batchFiles,
      batchFiles.map((file) => file.destination),
    );
    expect(mixed.statusCode).toBe(202);
    const batchIds = (mixed.json() as { data: { ingestItemIds: string[] } })
      .data.ingestItemIds;
    expect(batchIds).toHaveLength(batchFiles.length);
    for (const id of batchIds) {
      await waitForCompletion(testCtx, id);
      const item = await testCtx.ctx.ingest.items.getById(id);
      expect(item?.publicationState).toBe("published");
    }
    latencies.push(Date.now() - acceptedAt);
    console.info(
      `Quick Import acceptance-to-availability samples: ${latencies.join(", ")}ms`,
    );
  });
});

async function waitForCompletion(testCtx: IngestTestContext, id: string) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const item = await testCtx.ctx.ingest.items.getById(id);
    if (item?.terminalState)
      throw new Error(
        `Ingest failed: ${JSON.stringify({ status: item.status, terminalState: item.terminalState, error: item.error, executionState: item.executionState, publicationState: item.publicationState })}`,
      );
    if (item?.status === "completed") return;
    await delay(50);
  }
  throw new Error("Ingest worker did not complete upload");
}

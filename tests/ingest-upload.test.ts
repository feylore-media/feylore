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

function uploadManifestBody(
  boundary: string,
  manifest: Record<string, unknown>,
  files: { name: string; bytes: Buffer }[],
) {
  const sections = [
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="manifest"\r\n\r\n${JSON.stringify(manifest)}\r\n`,
    ),
    ...files.flatMap(({ name, bytes }) => [
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      bytes,
      Buffer.from("\r\n"),
    ]),
    Buffer.from(`--${boundary}--\r\n`),
  ];
  return Buffer.concat(sections);
}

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
    const originalPolicy = await testCtx.ctx.processing.getPolicy("books");
    await testCtx.ctx.processing.updatePolicy("books", {
      storage: { operation: "copy", retention: { mode: "retire" } },
    });
    try {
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
      expect(item?.policySnapshot).toMatchObject({
        retainOriginal: true,
        retirement: "preserve",
        sourceRetention: { mode: "preserve" },
      });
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
    } finally {
      await testCtx.ctx.processing.updatePolicy("books", originalPolicy);
    }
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

  it("uses the Books preset mapping for TTRPG discovery and submission", async () => {
    const prior = await testCtx.ctx.processing.getProfiles();
    const profileId = `ttrpg-preset-${crypto.randomUUID()}`;
    await testCtx.ctx.processing.putProfiles({
      ...prior,
      profiles: [
        ...prior.profiles,
        {
          id: profileId,
          version: 1,
          name: "TTRPG Books preset",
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
      const ttrpgLibraryId = await testCtx.ctx.libraries.create({
        name: `Preset parity TTRPG ${crypto.randomUUID()}`,
        contentType: "book",
        intendedDomain: "ttrpg",
        storageLocationId: testCtx.libraryStorageId,
      });
      const presets = await testCtx.app.inject({
        method: "POST",
        url: "/api/v1/ingest/upload-presets",
        headers: { cookie: testCtx.cookie },
        payload: {
          files: [
            {
              filename: "ttrpg-preset-parity.epub",
              destinationLibraryId: ttrpgLibraryId,
            },
          ],
        },
      });
      expect(presets.statusCode).toBe(200);
      expect(presets.json().data.presets).toContainEqual({
        id: `profile:${profileId}`,
        name: "TTRPG Books preset",
        version: 1,
      });
      const uploadId = crypto.randomUUID();
      const clientFileId = crypto.randomUUID();
      const filename = `ttrpg-preset-parity-${crypto.randomUUID()}.epub`;
      const boundary = `----feylore-ttrpg-${crypto.randomUUID()}`;
      const response = await testCtx.app.inject({
        method: "POST",
        url: "/api/v1/ingest/upload",
        headers: {
          cookie: testCtx.cookie,
          "x-feylore-upload-contract": "2",
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: uploadManifestBody(
          boundary,
          {
            version: 2,
            uploadId,
            presetId: `profile:${profileId}`,
            presetVersion: 1,
            files: [
              { clientFileId, filename, destinationLibraryId: ttrpgLibraryId },
            ],
          },
          [
            {
              name: filename,
              bytes: await buildMinimalEpub({ title: "TTRPG preset parity" }),
            },
          ],
        ),
      });
      expect(response.statusCode, response.body).toBe(202);
      expect(response.json().data.items[0]).toMatchObject({
        status: "accepted",
        destinationLibraryId: ttrpgLibraryId,
        policyRevision: { id: profileId, version: 1 },
      });
      const itemId = response.json().data.items[0].ingestItemId as string;
      const item = await testCtx.ctx.ingest.items.getById(itemId);
      expect(item?.targetLibraryId).toBe(ttrpgLibraryId);
      const artifact = await testCtx.pool.query(
        "SELECT evidence->'profile' AS profile FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key='intake-source'",
        [itemId],
      );
      expect(artifact.rows[0]?.profile).toEqual({ id: profileId, version: 1 });
    } finally {
      const current = await testCtx.ctx.processing.getProfiles();
      await testCtx.ctx.processing.putProfiles({
        ...current,
        profiles: current.profiles.filter(
          (profile) => profile.id !== profileId,
        ),
      });
    }
  }, 60_000);

  it("validates the versioned upload manifest before intake and snapshots the exact preset revision", async () => {
    const limits = await testCtx.app.inject({
      method: "GET",
      url: "/api/v1/ingest/upload-limits",
    });
    expect(limits.json().data.uploadContractVersion).toBe(2);
    const oldServerContract = await testCtx.app.inject({
      method: "POST",
      url: "/api/v1/ingest/upload",
      headers: {
        cookie: testCtx.cookie,
        "x-feylore-upload-contract": "1",
        "content-type": "multipart/form-data; boundary=unused",
      },
      payload: "--unused--\r\n",
    });
    expect(oldServerContract.statusCode).toBe(426);

    const profileId = `revision-race-${crypto.randomUUID()}`;
    const originalProfiles = await testCtx.ctx.processing.getProfiles();
    await testCtx.ctx.processing.putProfiles({
      ...originalProfiles,
      profiles: [
        ...originalProfiles.profiles,
        {
          id: profileId,
          version: 1,
          name: "Version race preset",
          enabled: true,
          priority: 10000,
          formats: ["epub"],
          modules: ["books"],
          mountIds: [],
          overrides: { metadataProcessingEnabled: false },
        },
      ],
    });
    const uploadId = crypto.randomUUID();
    const clientFileId = crypto.randomUUID();
    const filename = `revision-race-${crypto.randomUUID()}.epub`;
    const epub = await buildMinimalEpub({ title: "Policy revision race" });
    const manifest = {
      version: 2,
      uploadId,
      presetId: `profile:${profileId}`,
      presetVersion: 1,
      files: [
        { clientFileId, filename, destinationLibraryId: testCtx.libraryId },
      ],
    };
    const boundary = `----feylore-v2-${crypto.randomUUID()}`;
    const body = uploadManifestBody(boundary, manifest, [
      { name: filename, bytes: epub },
    ]);
    const originalStore = testCtx.ctx.ingest.storeUploadFile.bind(
      testCtx.ctx.ingest,
    );
    let changed = false;
    testCtx.ctx.ingest.storeUploadFile = async (params) => {
      const result = await originalStore(params);
      if (!changed) {
        changed = true;
        const latest = await testCtx.ctx.processing.getProfiles();
        await testCtx.ctx.processing.putProfiles({
          ...latest,
          profiles: latest.profiles.map((profile) =>
            profile.id === profileId
              ? {
                  ...profile,
                  version: 2,
                  overrides: { metadataProcessingEnabled: true },
                }
              : profile,
          ),
        });
      }
      return result;
    };
    try {
      const request = () =>
        testCtx.app.inject({
          method: "POST",
          url: "/api/v1/ingest/upload",
          headers: {
            cookie: testCtx.cookie,
            "x-feylore-upload-contract": "2",
            "content-type": `multipart/form-data; boundary=${boundary}`,
          },
          payload: body,
        });
      const accepted = await request();
      expect(accepted.statusCode, JSON.stringify(accepted.json())).toBe(202);
      const receipt = accepted.json().data.items[0];
      expect(receipt, JSON.stringify(receipt)).toMatchObject({
        clientFileId,
        status: "accepted",
        destinationLibraryId: testCtx.libraryId,
        policyRevision: { id: profileId, version: 1 },
      });
      const itemId = receipt.ingestItemId as string;
      await waitForCompletion(testCtx, itemId);
      expect(
        (await testCtx.ctx.ingest.items.getById(itemId))?.policySnapshot,
      ).toMatchObject({
        profile: { id: profileId, version: 1 },
        processing: { metadataProcessingEnabled: false },
      });

      const retried = await request();
      expect(retried.statusCode).toBe(202);
      expect(retried.json().data.items[0]).toMatchObject({
        status: "accepted",
        ingestItemId: itemId,
        policyRevision: { id: profileId, version: 1 },
      });
      const duplicateCount = await testCtx.pool.query(
        "SELECT count(*)::int n FROM ingest_items WHERE source_identity=$1",
        [`upload:${uploadId}:client:${clientFileId}`],
      );
      expect(duplicateCount.rows[0].n).toBe(1);
    } finally {
      testCtx.ctx.ingest.storeUploadFile = originalStore;
      const latest = await testCtx.ctx.processing.getProfiles();
      await testCtx.ctx.processing.putProfiles({
        ...latest,
        profiles: latest.profiles.filter((profile) => profile.id !== profileId),
      });
    }
  });

  it("returns durable per-file receipts for a partially accepted batch", async () => {
    const uploadId = crypto.randomUUID();
    const acceptedClientFileId = crypto.randomUUID();
    const rejectedClientFileId = crypto.randomUUID();
    const acceptedFilename = `partial-accepted-${crypto.randomUUID()}.epub`;
    const rejectedFilename = `partial-rejected-${crypto.randomUUID()}.epub`;
    const boundary = `----feylore-partial-${crypto.randomUUID()}`;
    const originalReconcile = testCtx.ctx.ingest.reconcileUpload.bind(
      testCtx.ctx.ingest,
    );
    let calls = 0;
    testCtx.ctx.ingest.reconcileUpload = async (params) => {
      calls++;
      if (calls === 2) throw new Error("Simulated second-file rejection");
      return originalReconcile(params);
    };
    try {
      const response = await testCtx.app.inject({
        method: "POST",
        url: "/api/v1/ingest/upload",
        headers: {
          cookie: testCtx.cookie,
          "x-feylore-upload-contract": "2",
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: uploadManifestBody(
          boundary,
          {
            version: 2,
            uploadId,
            presetId: "quick-import",
            files: [
              {
                clientFileId: acceptedClientFileId,
                filename: acceptedFilename,
                destinationLibraryId: testCtx.libraryId,
              },
              {
                clientFileId: rejectedClientFileId,
                filename: rejectedFilename,
                destinationLibraryId: testCtx.libraryId,
              },
            ],
          },
          [
            {
              name: acceptedFilename,
              bytes: await buildMinimalEpub({ title: "Accepted partial" }),
            },
            {
              name: rejectedFilename,
              bytes: await buildMinimalEpub({ title: "Rejected partial" }),
            },
          ],
        ),
      });
      expect(response.statusCode).toBe(202);
      expect(response.json().data.items).toEqual([
        expect.objectContaining({
          clientFileId: acceptedClientFileId,
          status: "accepted",
          destinationLibraryId: testCtx.libraryId,
        }),
        expect.objectContaining({
          clientFileId: rejectedClientFileId,
          status: "rejected",
          destinationLibraryId: testCtx.libraryId,
          reason: expect.any(String),
        }),
      ]);
      const identities = await testCtx.pool.query(
        "SELECT source_identity FROM ingest_items WHERE source_identity=ANY($1::text[])",
        [
          [acceptedClientFileId, rejectedClientFileId].map(
            (clientFileId) => `upload:${uploadId}:client:${clientFileId}`,
          ),
        ],
      );
      expect(identities.rows).toEqual([
        {
          source_identity: `upload:${uploadId}:client:${acceptedClientFileId}`,
        },
      ]);
    } finally {
      testCtx.ctx.ingest.reconcileUpload = originalReconcile;
    }
  });

  it("rejects an invalid versioned destination manifest before accepting any file", async () => {
    const uploadId = crypto.randomUUID();
    const clientFileId = crypto.randomUUID();
    const filename = `invalid-manifest-${crypto.randomUUID()}.epub`;
    const boundary = `----feylore-invalid-${crypto.randomUUID()}`;
    const body = uploadManifestBody(
      boundary,
      {
        version: 2,
        uploadId,
        presetId: "quick-import",
        files: [
          {
            clientFileId,
            filename,
            destinationLibraryId: crypto.randomUUID(),
          },
        ],
      },
      [
        {
          name: filename,
          bytes: await buildMinimalEpub({ title: "Not accepted" }),
        },
      ],
    );
    const response = await testCtx.app.inject({
      method: "POST",
      url: "/api/v1/ingest/upload",
      headers: {
        cookie: testCtx.cookie,
        "x-feylore-upload-contract": "2",
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    expect(response.statusCode).toBe(422);
    expect(
      await testCtx.pool.query(
        "SELECT id FROM ingest_items WHERE source_identity=$1",
        [`upload:${uploadId}:client:${clientFileId}`],
      ),
    ).toMatchObject({ rowCount: 0 });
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
      const expectedDestination = batchFiles.find(
        (file) => file.name === item?.originalFilename,
      )?.destination;
      expect(expectedDestination).toBeDefined();
      expect(item?.targetLibraryId).toBe(expectedDestination);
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
  const item = await testCtx.ctx.ingest.items.getById(id);
  const [runs, stages] = await Promise.all([
    testCtx.pool.query(
      "SELECT type,status,outcome,error FROM job_runs WHERE correlation_id=$1 ORDER BY created_at DESC LIMIT 8",
      [id],
    ),
    testCtx.pool.query(
      "SELECT stage,outcome,reason FROM ingestion_stage_attempts WHERE item_id=$1 ORDER BY started_at DESC LIMIT 12",
      [id],
    ),
  ]);
  throw new Error(
    `Ingest worker did not complete upload: ${JSON.stringify({ item: item && { status: item.status, executionState: item.executionState, terminalState: item.terminalState, error: item.error }, runs: runs.rows, stages: stages.rows })}`,
  );
}

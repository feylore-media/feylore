import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { beforeAll, afterAll, afterEach, expect, it } from "vitest";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { IngestWatcher } from "../src/server/modules/ingest/watcher.js";

if (
  !process.env.FEYLORE_EXECUTION_TEST_URL ||
  !new URL(process.env.FEYLORE_EXECUTION_TEST_URL).pathname.includes("test")
)
  throw new Error("Isolated PostgreSQL required");
let ctx: IngestTestContext, watcher: IngestWatcher;
const workers: ChildProcess[] = [],
  reached = new Set<string>();
async function until(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 280; i++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Archive acceptance timeout");
}
async function worker(boundary = "", environment: Record<string, string> = {}) {
  const child = fork(
    fileURLToPath(new URL("./helpers/execution-worker.ts", import.meta.url)),
    [],
    {
      execArgv: ["--import", "tsx"],
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: {
        ...process.env,
        FEYLORE_EXECUTION_CHILD: "1",
        FEYLORE_TEST_INGEST_BUILTIN: "true",
        FEYLORE_TEST_BOUNDARY: boundary,
        ...environment,
      },
    },
  );
  workers.push(child);
  let ready = false;
  child.on("message", (m: { event: string; id: string; message?: string }) => {
    if (m.event === "ready") ready = true;
    if (m.event === "boundary") reached.add(m.id);
    if (m.event === "pipeline-error") console.error(m.message);
  });
  await until(() => ready);
  return child;
}
async function stop(child: ChildProcess, kill = false) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (kill) child.kill();
  else child.send("stop");
  await until(() => child.exitCode !== null || child.signalCode !== null);
}
async function settled(id: string) {
  await until(async () => {
    const i = await ctx.ctx.ingest.items.getById(id);
    return i?.status === "completed" || !!i?.terminalState;
  });
  return (await ctx.ctx.ingest.items.getById(id))!;
}
async function cleanup(id: string) {
  await until(
    async () =>
      !!(
        await ctx.pool.query(
          "SELECT 1 FROM job_runs WHERE type='ingest.cleanup' AND operation_key=$1 AND status='completed'",
          ["cleanup:" + id],
        )
      ).rowCount,
  );
}
import {
  buildRar,
  buildRar4,
  buildMemoryLimit7z,
  build7z,
} from "./fixtures/archives/build-archive.js";
import {
  archiveReaderAvailability,
  inspectNativeArchive,
  nativeArchiveChunks,
} from "../src/server/modules/ingest/archive-reader.js";
import { groupBinding } from "../src/server/modules/ingest/group-service.js";
import { buildTaggedMp3 } from "./fixtures/audio/build-mp3.js";

beforeAll(async () => {
  expect(await archiveReaderAvailability()).toMatch(/^\d+\.\d+$/);
  ctx = await createIngestTestContext(
    "native-archives-" + randomUUID() + "@test.local",
  );
  watcher = new IngestWatcher(ctx.ctx.ingest, ctx.ctx.db, ctx.ctx.files);
});
afterEach(async () => {
  for (const child of workers) await stop(child);
  workers.length = 0;
});
afterAll(async () => {
  await watcher?.stop();
  await destroyIngestTestContext(ctx);
});
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  "base64",
);
async function arrive(extension: string, bytes: Buffer) {
  const dir = path.join(ctx.ingestRoot, randomUUID());
  await fs.mkdir(dir);
  const full = path.join(dir, "publication." + extension);
  await fs.writeFile(full, bytes);
  return { id: (await watcher.discover(full))!.item.id, full, bytes };
}
async function moduleLibrary(module: "comics" | "audiobooks") {
  await ctx.pool.query(
    "UPDATE libraries SET content_type=$2,intended_domain=$3 WHERE id=$1",
    [
      ctx.libraryId,
      module === "comics" ? "book" : "audiobook",
      module === "comics" ? "comics" : "audiobook",
    ],
  );
}
async function archive(format: "rar" | "7z", files: Record<string, Buffer>) {
  return format === "rar" ? buildRar(files) : build7z(files);
}
async function transport(format: "rar" | "7z", padding = false) {
  await moduleLibrary("audiobooks");
  const title = "Native audio " + randomUUID();
  const bytes = await archive(format, {
    "Album/CD1/01.mp3": buildTaggedMp3("Opening", {
      album: title,
      artist: "Author",
      track: 1,
    }),
    "Album/CD2/01.mp3": buildTaggedMp3("Closing", {
      album: title,
      artist: "Author",
      track: 1,
    }),
    "Album/folder.png": png,
    ...(padding ? { "padding.bin": Buffer.alloc(1024 * 1024, 65) } : {}),
  });
  return { ...(await arrive(format, bytes)), title };
}
async function finishTransport(
  f: Awaited<ReturnType<typeof transport>>,
  retainUnconfirmed = false,
  extractedCount = 3,
) {
  const parent = await settled(f.id);
  expect(parent.status, parent.error ?? "").toBe("completed");
  expect(parent.publicationState).toBe("unpublished");
  expect(parent.workId).toBeNull();
  expect(parent.fileId).toBeNull();
  const children = (
    await ctx.pool.query(
      "SELECT id FROM ingest_items WHERE parent_item_id=$1 ORDER BY original_filename",
      [f.id],
    )
  ).rows;
  expect(children).toHaveLength(3);
  const published = await Promise.all(children.map((c) => settled(c.id)));
  for (const item of published) {
    expect(item.publicationState, item.error ?? "").toBe("published");
    await cleanup(item.id);
  }
  expect(new Set(published.map((i) => i.workId)).size).toBe(1);
  const group = (await groupBinding(ctx.pool, published[0]!.id))!;
  expect(group.definition.inference?.strategy).toBe(
    "audiobooks.embedded-album",
  );
  expect(
    group.definition.members
      .filter((m) => m.role === "content")
      .map((m) => m.disc),
  ).toEqual([1, 2]);
  expect(
    (
      await ctx.pool.query("SELECT id FROM audiobooks WHERE title=$1", [
        f.title,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await ctx.pool.query(
        "SELECT count(*)::int n FROM library_memberships WHERE user_id=$1 AND target_type='audiobook' AND target_id=$2",
        [ctx.userId, published[0]!.workId],
      )
    ).rows[0].n,
  ).toBe(1);
  const artifacts = (
    await ctx.pool.query(
      "SELECT evidence,lifecycle FROM ingestion_artifacts WHERE item_id=$1 AND checksum IS NOT NULL AND artifact_key LIKE 'extract:%'",
      [f.id],
    )
  ).rows;
  expect(artifacts).toHaveLength(extractedCount);
  expect(
    artifacts.every(
      (a) =>
        a.evidence.archive.readerVersion === "26.06" &&
        a.evidence.archive.verification === "size-crc32-sha256",
    ),
  ).toBe(true);
  await cleanup(f.id);
  const cleanupArtifacts = (
    await ctx.pool.query(
      "SELECT lifecycle,evidence FROM ingestion_artifacts WHERE item_id=$1 AND owner='temporary'",
      [f.id],
    )
  ).rows;
  expect(
    cleanupArtifacts.every(
      (a) =>
        a.lifecycle === "retired" ||
        (retainUnconfirmed &&
          a.lifecycle === "retained" &&
          String(a.evidence.review).startsWith("unconfirmed_extraction")),
    ),
  ).toBe(true);
  expect(await fs.readFile(f.full)).toEqual(f.bytes);
  return published;
}

it.each(["rar", "7z"] as const)(
  "publishes automatically grouped %s transport contents without publishing the archive",
  async (format) => {
    await worker();
    const f = await transport(format);
    const published = await finishTransport(f);
    expect((await watcher.discover(f.full))!.item.id).toBe(f.id);
    const manifest = await ctx.ctx.playback.getPlaybackManifest(
      ctx.userId,
      (
        await ctx.pool.query(
          "SELECT representation_id FROM representation_files WHERE file_id=$1",
          [published.find((i) => i.originalFilename.endsWith(".mp3"))!.fileId],
        )
      ).rows[0].representation_id,
    );
    expect(manifest.sources).toHaveLength(2);
  },
);

it.each(["cbr", "cb7"] as const)(
  "retains the original %s representation, extracts ComicInfo and reconciles concurrent duplicate publication",
  async (extension) => {
    await moduleLibrary("comics");
    await worker();
    await worker();
    const title = "Comic " + randomUUID();
    const bytes = await archive(extension === "cbr" ? "rar" : "7z", {
      "001.png": png,
      "ComicInfo.xml": Buffer.from(
        `<ComicInfo><Title>${title}</Title><Writer>Comic Writer</Writer><Series>Native Series</Series><Number>2</Number><LanguageISO>en</LanguageISO></ComicInfo>`,
      ),
    });
    const inputs = await Promise.all([
        arrive(extension, bytes),
        arrive(extension, bytes),
      ]),
      published = await Promise.all(inputs.map((f) => settled(f.id)));
    expect(published.every((i) => i.publicationState === "published")).toBe(
      true,
    );
    expect(new Set(published.map((i) => i.workId)).size).toBe(1);
    expect(new Set(published.map((i) => i.fileId)).size).toBe(1);
    const file = (
      await ctx.pool.query(
        "SELECT f.*,r.format FROM files f JOIN representation_files rf ON rf.file_id=f.id JOIN representations r ON r.id=rf.representation_id WHERE f.id=$1",
        [published[0]!.fileId],
      )
    ).rows[0];
    expect(file.format).toBe(extension);
    expect(file.relative_path).toMatch(new RegExp(`\\.${extension}$`));
    expect(
      (
        await ctx.pool.query("SELECT title FROM books WHERE id=$1", [
          published[0]!.workId,
        ])
      ).rows[0].title,
    ).toBe(title);
    const extracted = (
      await ctx.pool.query(
        "SELECT checkpoint->'result' result FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='extraction' AND outcome='completed'",
        [published[0]!.id],
      )
    ).rows[0].result;
    expect(extracted).toMatchObject({
      provenance: "embedded.comicinfo",
      series: "Native Series",
      seriesNumber: "2",
      language: "en",
    });
    const response = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/files/${published[0]!.fileId}/content`,
      headers: { cookie: ctx.cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.rawPayload).toEqual(bytes);
    expect(
      (
        await ctx.app.inject({
          method: "GET",
          url: `/api/v1/files/${published[0]!.fileId}/content`,
        })
      ).statusCode,
    ).toBe(401);
    for (const f of inputs) {
      expect(await fs.readFile(f.full)).toEqual(bytes);
      await cleanup(f.id);
      expect(
        (
          await ctx.pool.query(
            "SELECT count(DISTINCT stage)::int n FROM ingestion_stage_attempts WHERE item_id=$1 AND outcome IN ('completed','skipped')",
            [f.id],
          )
        ).rows[0].n,
      ).toBe(10);
    }
    expect(
      (
        await ctx.pool.query(
          "SELECT id FROM ingestion_artifacts WHERE item_id=ANY($1::uuid[]) AND artifact_key LIKE 'extract:%'",
          [inputs.map((f) => f.id)],
        )
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await ctx.pool.query(
          "SELECT lifecycle FROM ingestion_artifacts WHERE item_id=ANY($1::uuid[]) AND owner='temporary'",
          [inputs.map((f) => f.id)],
        )
      ).rows.every((a) => a.lifecycle === "retired"),
    ).toBe(true);
  },
);

it.each(["rar", "7z"] as const)(
  "rejects genuine encrypted %s data and preserves the archive",
  async (format) => {
    await moduleLibrary("audiobooks");
    await worker();
    const files = { "secret.mp3": buildTaggedMp3("Encrypted") };
    const bytes =
      format === "rar"
        ? buildRar(files, { encrypted: true })
        : await build7z(files, { encrypted: true });
    const f = await arrive(format, bytes),
      item = await settled(f.id);
    expect(item.terminalState).toBe("unsupported");
    expect(item.workId).toBeNull();
    expect(
      (
        await ctx.pool.query(
          "SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND owner='temporary'",
          [f.id],
        )
      ).rowCount,
    ).toBe(0);
    expect(await fs.readFile(f.full)).toEqual(bytes);
  },
);
it("rejects encrypted 7Z headers without requesting a password", async () => {
  await worker();
  const f = await arrive(
    "7z",
    await build7z(
      { "secret.mp3": buildTaggedMp3("Secret") },
      { encrypted: true, headerEncryption: true },
    ),
  );
  expect((await settled(f.id)).terminalState).toBe("unsupported");
  expect(await fs.readFile(f.full)).toEqual(f.bytes);
});

for (const format of ["rar", "7z"] as const)
  for (const unsafe of [
    "traversal",
    "nested",
    "expansion",
    "count",
    "depth",
    "quota",
    "corrupt",
    "mislabeled",
  ] as const)
    it(`rejects ${unsafe} ${format} archives without outside writes`, async () => {
      await moduleLibrary("audiobooks");
      const env: Record<string, string> = {};
      if (unsafe === "expansion") env.INGEST_ARCHIVE_MAX_EXPANDED_BYTES = "16";
      if (unsafe === "count") env.INGEST_ARCHIVE_MAX_ENTRIES = "1";
      if (unsafe === "depth") env.INGEST_ARCHIVE_MAX_DEPTH = "1";
      if (unsafe === "quota") env.INGEST_TEMP_MAX_BYTES = "16";
      await worker("", env);
      const escape = "escape-" + randomUUID() + ".mp3";
      let files: Record<string, Buffer> = {
        "track.mp3": buildTaggedMp3("Unsafe fixture"),
      };
      if (unsafe === "nested") files = { "nested.7z": Buffer.from("nested") };
      if (unsafe === "count")
        files = {
          "a.mp3": buildTaggedMp3("One"),
          "b.mp3": buildTaggedMp3("Two"),
        };
      if (unsafe === "depth")
        files = { "nested/deeper/track.mp3": buildTaggedMp3("Nested") };
      let bytes =
        unsafe === "traversal"
          ? format === "rar"
            ? buildRar({ ["../" + escape]: Buffer.from("unsafe") })
            : await build7z(
                { [escape]: Buffer.from("unsafe") },
                { rename: [escape, "../" + escape] },
              )
          : await archive(format, files);
      if (unsafe === "corrupt") {
        bytes = Buffer.from(bytes);
        bytes[format === "rar" ? bytes.length - 12 : 35] ^= 255;
      }
      if (unsafe === "mislabeled") bytes = Buffer.from("not an archive");
      const f = await arrive(format, bytes),
        item = await settled(f.id);
      expect(item.terminalState, item.error ?? "").toBe("unsupported");
      expect(item.publicationState).toBe("unpublished");
      expect(item.workId).toBeNull();
      expect(
        (
          await ctx.pool.query(
            "SELECT id FROM ingest_items WHERE parent_item_id=$1",
            [f.id],
          )
        ).rowCount,
      ).toBe(0);
      for (const root of [
        ctx.libraryRoot,
        ctx.ingestRoot,
        path.dirname(f.full),
      ])
        await expect(fs.stat(path.join(root, escape))).rejects.toMatchObject({
          code: "ENOENT",
        });
      expect(await fs.readFile(f.full)).toEqual(bytes);
    });
it.each([0o120777, 0o020666, 0o010666])(
  "rejects RAR symbolic/special Unix mode %i",
  async (mode) => {
    await worker();
    const f = await arrive(
      "rar",
      buildRar({ special: Buffer.from("../outside") }, { mode }),
    );
    expect((await settled(f.id)).terminalState).toBe("unsupported");
    expect(
      (
        await ctx.pool.query(
          "SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND owner='temporary'",
          [f.id],
        )
      ).rowCount,
    ).toBe(0);
  },
);

for (const format of ["rar", "7z"] as const)
  for (const boundary of [
    "during-extraction",
    "after-extraction-create",
    "after-publication",
  ] as const)
    it(`recovers ${format} worker termination at ${boundary} without premature source cleanup`, async () => {
      const child = await worker(boundary),
        f = await transport(format);
      await until(
        async () =>
          !!(
            await ctx.pool.query(
              "SELECT id FROM job_runs WHERE correlation_id=$1 AND status='running' AND id=ANY($2::uuid[])",
              [f.id, [...reached]],
            )
          ).rowCount,
      );
      const before = (
        await ctx.pool.query(
          "SELECT id,lifecycle FROM ingestion_artifacts WHERE item_id=$1 AND owner='temporary'",
          [f.id],
        )
      ).rows;
      expect(before.some((a) => a.lifecycle !== "retired")).toBe(true);
      expect(await fs.readFile(f.full)).toEqual(f.bytes);
      await stop(child, true);
      await ctx.pool.query(
        "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
        [f.id],
      );
      await worker();
      if (boundary === "after-extraction-create") {
        await finishTransport(f, true);
        expect(
          (
            await ctx.pool.query(
              "SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND lifecycle='retained'",
              [f.id],
            )
          ).rowCount,
        ).toBeGreaterThan(0);
        expect(await fs.readFile(f.full)).toEqual(f.bytes);
      } else await finishTransport(f);
    });

for (const extension of ["cbr", "cb7"] as const)
  it(`recovers interrupted ${extension} publication using the verified original destination`, async () => {
    await moduleLibrary("comics");
    const child = await worker("during-publication"),
      title = "Interrupted comic " + randomUUID();
    const f = await arrive(
      extension,
      await archive(extension === "cbr" ? "rar" : "7z", {
        "001.png": png,
        "ComicInfo.xml": Buffer.from(
          `<ComicInfo><Title>${title}</Title></ComicInfo>`,
        ),
      }),
    );
    await until(
      async () =>
        !!(
          await ctx.pool.query(
            "SELECT id FROM job_runs WHERE correlation_id=$1 AND status='running' AND id=ANY($2::uuid[])",
            [f.id, [...reached]],
          )
        ).rowCount,
    );
    expect(
      (await ctx.pool.query("SELECT id FROM books WHERE title=$1", [title]))
        .rowCount,
    ).toBe(0);
    await stop(child, true);
    await ctx.pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
      [f.id],
    );
    await worker();
    const item = await settled(f.id);
    expect(item.publicationState, item.error ?? "").toBe("published");
    await cleanup(f.id);
    expect(
      (await ctx.pool.query("SELECT id FROM books WHERE title=$1", [title]))
        .rowCount,
    ).toBe(1);
    expect(await fs.readFile(f.full)).toEqual(f.bytes);
  });

it("ingests a stored RAR4 comic with the same validated original representation", async () => {
  await moduleLibrary("comics");
  await worker();
  const title = "RAR4 " + randomUUID(),
    f = await arrive(
      "cbr",
      buildRar4({
        "001.png": png,
        "ComicInfo.xml": Buffer.from(
          `<ComicInfo><Title>${title}</Title></ComicInfo>`,
        ),
      }),
    );
  const item = await settled(f.id);
  expect(item.publicationState, item.error ?? "").toBe("published");
  await cleanup(f.id);
  expect(
    (await ctx.pool.query("SELECT title FROM books WHERE id=$1", [item.workId]))
      .rows[0].title,
  ).toBe(title);
  expect(await fs.readFile(f.full)).toEqual(f.bytes);
});
it("rejects a multivolume RAR before any decoder can open additional sources", async () => {
  await worker();
  const f = await arrive(
    "rar",
    buildRar({ "track.mp3": buildTaggedMp3("Volume") }, { volume: true }),
  );
  expect((await settled(f.id)).terminalState).toBe("unsupported");
  expect(
    (
      await ctx.pool.query(
        "SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND owner='temporary'",
        [f.id],
      )
    ).rowCount,
  ).toBe(0);
  expect(await fs.readFile(f.full)).toEqual(f.bytes);
});
it("enforces the actual decoder memory ceiling without allocating the declared expansion in Feylore", async () => {
  const bytes = await buildMemoryLimit7z();
  const dir = path.join(ctx.ingestRoot, randomUUID());
  await fs.mkdir(dir);
  const file = path.join(dir, "resource.7z");
  await fs.writeFile(file, bytes);
  const entries = await inspectNativeArchive(
    file,
    "7z",
    ctx.ctx.config,
    new AbortController().signal,
  );
  const previous = process.env.ARCHIVE_READER_MEMORY_MIB;
  process.env.ARCHIVE_READER_MEMORY_MIB = "64";
  try {
    await expect(
      (async () => {
        for await (const chunk of nativeArchiveChunks(
          file,
          entries[0]!,
          new AbortController().signal,
        ))
          void chunk;
      })(),
    ).rejects.toThrow("Archive reader memory limit");
  } finally {
    if (previous === undefined) delete process.env.ARCHIVE_READER_MEMORY_MIB;
    else process.env.ARCHIVE_READER_MEMORY_MIB = previous;
  }
  await moduleLibrary("audiobooks");
  await worker("", {
    ARCHIVE_READER_MEMORY_MIB: "64",
    INGEST_ARCHIVE_MAX_EXPANDED_BYTES: "6000000000",
    INGEST_TEMP_MAX_BYTES: "6000000000",
  });
  const id = (await watcher.discover(file))!.item.id;
  expect((await settled(id)).terminalState).toBe("unsupported");
  expect(
    (
      await ctx.pool.query(
        "SELECT id FROM ingest_items WHERE parent_item_id=$1",
        [id],
      )
    ).rowCount,
  ).toBe(0);
  expect(await fs.readFile(file)).toEqual(bytes);
});
it("cancels an actual decoder stream and waits for process closure", async () => {
  const dir = path.join(ctx.ingestRoot, randomUUID());
  await fs.mkdir(dir);
  const file = path.join(dir, "cancel.7z"),
    bytes = await build7z({ payload: Buffer.alloc(1024 * 1024, 65) });
  await fs.writeFile(file, bytes);
  const entries = await inspectNativeArchive(
      file,
      "7z",
      ctx.ctx.config,
      new AbortController().signal,
    ),
    controller = new AbortController();
  const iterator = nativeArchiveChunks(file, entries[0]!, controller.signal);
  expect((await iterator.next()).value?.length).toBeGreaterThan(0);
  controller.abort();
  await expect(iterator.next()).rejects.toThrow();
  await iterator.return();
  expect(await fs.readFile(file)).toEqual(bytes);
});

for (const format of ["rar", "7z"] as const)
  it(`recovers partial ${format} decoder output while preserving owned extraction evidence`, async () => {
    const child = await worker("partial-extraction-write"),
      f = await transport(format, true);
    await until(
      async () =>
        !!(
          await ctx.pool.query(
            "SELECT id FROM job_runs WHERE correlation_id=$1 AND status='running' AND id=ANY($2::uuid[])",
            [f.id, [...reached]],
          )
        ).rowCount,
    );
    const row = (
      await ctx.pool.query(
        "SELECT id,relative_path,evidence FROM ingestion_artifacts WHERE item_id=$1 AND relative_path LIKE '%/padding.bin' AND lifecycle='prepared'",
        [f.id],
      )
    ).rows[0];
    expect(row.evidence.ino).toBeTruthy();
    const size = (
      await ctx.ctx.files
        .getStorageService()
        .getAdapter(ctx.libraryStorageId)
        .stat(row.relative_path)
    ).size;
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThan(1024 * 1024);
    await stop(child, true);
    await ctx.pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
      [f.id],
    );
    await worker();
    // Three small verified members precede the partial fourth entry. Their
    // retired receipts survive alongside all four verified retry receipts.
    await finishTransport(f, false, 7);
    expect(
      (
        await ctx.pool.query(
          "SELECT lifecycle FROM ingestion_artifacts WHERE id=$1",
          [row.id],
        )
      ).rows[0].lifecycle,
    ).toBe("retired");
    await expect(
      ctx.ctx.files
        .getStorageService()
        .getAdapter(ctx.libraryStorageId)
        .stat(row.relative_path),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

for (const format of ["rar", "7z"] as const)
  it(`recovers interrupted ${format} child publication without premature archive artifact cleanup`, async () => {
    const child = await worker("during-publication"),
      f = await transport(format);
    await until(
      async () =>
        !!(
          await ctx.pool.query(
            "SELECT j.id FROM job_runs j JOIN ingest_items i ON i.id=j.correlation_id WHERE i.parent_item_id=$1 AND j.status='running' AND j.id=ANY($2::uuid[])",
            [f.id, [...reached]],
          )
        ).rowCount,
    );
    expect(
      (
        await ctx.pool.query("SELECT id FROM audiobooks WHERE title=$1", [
          f.title,
        ])
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await ctx.pool.query(
          "SELECT lifecycle FROM ingestion_artifacts WHERE item_id=$1 AND checksum IS NOT NULL AND owner='temporary'",
          [f.id],
        )
      ).rows.every((a) => a.lifecycle === "verified"),
    ).toBe(true);
    expect(await fs.readFile(f.full)).toEqual(f.bytes);
    await stop(child, true);
    await ctx.pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id IN (SELECT id FROM ingest_items WHERE parent_item_id=$1) AND status='running'",
      [f.id],
    );
    await worker();
    await finishTransport(f);
  });

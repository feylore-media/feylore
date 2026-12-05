import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { beforeAll, afterAll, afterEach, it, expect } from "vitest";
import JSZip from "jszip";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import { IngestWatcher } from "../src/server/modules/ingest/watcher.js";
import { inspectArchive } from "../src/server/modules/ingest/archive.js";
import { loadConfig } from "../src/server/config.js";
import { Readable } from "node:stream";
import { matchIdentity } from "../src/server/modules/ingest/identity.js";
import { buildTaggedMp3 } from "./fixtures/audio/build-mp3.js";
if (
  !process.env.FEYLORE_EXECUTION_TEST_URL ||
  !new URL(process.env.FEYLORE_EXECUTION_TEST_URL).pathname.includes("test")
)
  throw new Error("Isolated PostgreSQL required");
let ctx: IngestTestContext;
let watcher: IngestWatcher;
const workers: ChildProcess[] = [];
const boundaries = new Set<string>();
async function until(check: () => boolean | Promise<boolean>) {
  for (let n = 0; n < 280; n++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Acceptance timed out");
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
    if (m.event === "boundary") boundaries.add(m.id);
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
async function intake(bytes: Buffer, name = randomUUID() + ".epub") {
  const file = path.join(ctx.ingestRoot, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  const result = await watcher.discover(file);
  if (!result) throw new Error("No discovered item");
  return { itemId: result.item.id, file, result };
}
async function settled(id: string) {
  await until(async () => {
    const i = await ctx.ctx.ingest.items.getById(id);
    return (
      i?.status === "completed" ||
      (!!i?.terminalState && i.executionState === "settled")
    );
  });
  return (await ctx.ctx.ingest.items.getById(id))!;
}
async function expectOnlyIntakeEvidence(id: string) {
  const artifacts = (
    await ctx.pool.query(
      "SELECT artifact_key,owner,lifecycle,storage_id,relative_path,checksum,evidence FROM ingestion_artifacts WHERE item_id=$1",
      [id],
    )
  ).rows;
  expect(
    artifacts.map(({ artifact_key, owner, lifecycle }) => ({
      artifact_key,
      owner,
      lifecycle,
    })),
  ).toEqual([
    { artifact_key: "intake-source", owner: "source", lifecycle: "observed" },
  ]);
  const source = (await ctx.ctx.ingest.items.getById(id))!;
  expect(artifacts[0]).toMatchObject({
    storage_id: ctx.ingestStorageId,
    relative_path: source.sourcePath,
    checksum: source.sourceChecksum,
  });
  expect(artifacts[0].evidence.processingPolicy.automaticGrouping).toBe(true);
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
beforeAll(async () => {
  ctx = await createIngestTestContext("intake-" + randomUUID() + "@test.local");
  watcher = new IngestWatcher(ctx.ctx.ingest, ctx.ctx.db, ctx.ctx.files);
});
afterAll(async () => {
  await watcher?.stop();
  for (const child of workers) await stop(child);
  if (ctx) {
    await ctx.ctx.jobs.stop();
    const works = (
      await ctx.pool.query(
        "SELECT DISTINCT work_id FROM ingest_items WHERE submitted_by_user_id=$1 AND work_type='book' AND work_id IS NOT NULL",
        [ctx.userId],
      )
    ).rows.map((r) => r.work_id);
    const audioWorks = (
      await ctx.pool.query(
        "SELECT DISTINCT work_id FROM ingest_items WHERE submitted_by_user_id=$1 AND work_type='audiobook' AND work_id IS NOT NULL",
        [ctx.userId],
      )
    ).rows.map((r) => r.work_id);
    await ctx.pool.query(
      "UPDATE job_runs SET status='cancelled',cancel_requested_at=now() WHERE correlation_id IN (SELECT id FROM ingest_items WHERE submitted_by_user_id=$1) AND status IN ('queued','running')",
      [ctx.userId],
    );
    await ctx.pool.query(
      "DELETE FROM ingest_items WHERE submitted_by_user_id=$1",
      [ctx.userId],
    );
    await ctx.pool.query("DELETE FROM ingestion_groups WHERE owner_id=$1", [
      ctx.userId,
    ]);
    await ctx.pool.query(
      "DELETE FROM representations WHERE manifestation_id IN (SELECT m.id FROM creative_work_manifestations m JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=ANY($1) AND e.work_type='book')",
      [works],
    );
    await ctx.pool.query(
      "DELETE FROM creative_work_expressions WHERE work_type='book' AND work_id=ANY($1)",
      [works],
    );
    await ctx.pool.query(
      "DELETE FROM search_documents WHERE entity_type='book' AND entity_id=ANY($1)",
      [works],
    );
    await ctx.pool.query("DELETE FROM books WHERE id=ANY($1)", [works]);
    await ctx.pool.query(
      "DELETE FROM representations WHERE manifestation_id IN (SELECT m.id FROM creative_work_manifestations m JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=ANY($1) AND e.work_type='audiobook')",
      [audioWorks],
    );
    await ctx.pool.query(
      "DELETE FROM creative_work_expressions WHERE work_type='audiobook' AND work_id=ANY($1)",
      [audioWorks],
    );
    await ctx.pool.query(
      "DELETE FROM search_documents WHERE entity_type='audiobook' AND entity_id=ANY($1)",
      [audioWorks],
    );
    await ctx.pool.query("DELETE FROM audiobooks WHERE id=ANY($1)", [
      audioWorks,
    ]);
    await ctx.pool.query("DELETE FROM files WHERE storage_location_id=$1", [
      ctx.libraryStorageId,
    ]);
    await ctx.pool.query("DELETE FROM libraries WHERE id=$1", [ctx.libraryId]);
    await ctx.pool.query("DELETE FROM storage_locations WHERE id=ANY($1)", [
      [ctx.libraryStorageId, ctx.ingestStorageId],
    ]);
    await ctx.pool.query("DELETE FROM ingestion_batches WHERE owner_id=$1", [
      ctx.userId,
    ]);
    await ctx.pool.query("DELETE FROM users WHERE id=$1", [ctx.userId]);
  }
  await destroyIngestTestContext(ctx);
});
afterEach(async () => {
  for (const child of workers) await stop(child);
  workers.length = 0;
});

it("streams browser upload to generated staging names and enforces configured byte and count limits", async () => {
  const child = await worker(),
    bytes = await buildMinimalEpub({ title: "Browser " + randomUUID() }),
    boundary = "test-" + randomUUID();
  const part = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="../../browser.epub"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const response = await ctx.app.inject({
    method: "POST",
    url: "/api/v1/ingest/upload",
    headers: {
      cookie: ctx.cookie,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload: Readable.from(
      (async function* () {
        for (let i = 0; i < part.length; i += 97) {
          await delay(1);
          yield part.subarray(i, i + 97);
        }
      })(),
    ),
  });
  expect(response.statusCode).toBe(202);
  const id = response.json().data.ingestItemIds[0];
  const item = await settled(id);
  expect(item.status).toBe("completed");
  expect(item.sourcePath).not.toContain("browser.epub");
  const batch = await ctx.app.inject({
    method: "GET",
    url: "/api/v1/ingest/batches/" + item.batchId,
    headers: { cookie: ctx.cookie },
  });
  expect(batch.statusCode).toBe(200);
  expect(batch.json().data.complete).toBe(true);
  expect(batch.json().data.progress.published).toBe(1);
  expect(item.sourceStorageLocationId).toBe(
    await ctx.ctx.ingest.getUploadStorageLocationId(),
  );
  await cleanup(id);
  const maxBytes = ctx.ctx.config.MAX_UPLOAD_BYTES,
    maxFiles = ctx.ctx.config.MAX_UPLOAD_FILES;
  ctx.ctx.config.MAX_UPLOAD_BYTES = 32;
  ctx.ctx.config.MAX_UPLOAD_FILES = 1;
  try {
    const large = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/ingest/upload",
      headers: {
        cookie: ctx.cookie,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: part,
    });
    expect(large.statusCode).toBeGreaterThanOrEqual(400);
    expect(large.statusCode).toBeLessThan(500);
    const small = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.epub"\r\n\r\nx\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="b.epub"\r\n\r\nx\r\n--${boundary}--\r\n`,
    );
    const many = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/ingest/upload",
      headers: {
        cookie: ctx.cookie,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: small,
    });
    expect(many.statusCode).toBeGreaterThanOrEqual(400);
    expect(many.statusCode).toBeLessThan(500);
  } finally {
    ctx.ctx.config.MAX_UPLOAD_BYTES = maxBytes;
    ctx.ctx.config.MAX_UPLOAD_FILES = maxFiles;
  }
  await stop(child);
});

it("reconciles missed arrivals on watcher startup and periodically", async () => {
  const child = await worker();
  const missed = path.join(ctx.ingestRoot, "missed-" + randomUUID() + ".epub");
  await fs.writeFile(
    missed,
    await buildMinimalEpub({ title: "Missed " + randomUUID() }),
  );
  const active = new IngestWatcher(
    ctx.ctx.ingest,
    ctx.ctx.db,
    ctx.ctx.files,
    150,
  );
  try {
    await active.start();
    await until(
      async () =>
        !!(
          await ctx.pool.query(
            "SELECT 1 FROM ingest_items WHERE original_filename=$1 AND status='completed'",
            [path.basename(missed)],
          )
        ).rowCount,
    );
    const later = path.join(ctx.ingestRoot, "later-" + randomUUID() + ".epub");
    await fs.writeFile(
      later,
      await buildMinimalEpub({ title: "Later " + randomUUID() }),
    );
    await active.reconcileNow();
    await until(
      async () =>
        !!(
          await ctx.pool.query(
            "SELECT 1 FROM ingest_items WHERE original_filename=$1 AND status='completed'",
            [path.basename(later)],
          )
        ).rowCount,
    );
  } finally {
    await active.stop();
    await stop(child);
  }
});

it("requires explicit owner, source binding and an eligible authorized destination", async () => {
  const root = ctx.ingestRootId;
  await ctx.pool.query(
    "UPDATE ingest_roots SET owner_user_id=NULL WHERE id=$1",
    [root],
  );
  const file = path.join(ctx.ingestRoot, "unauthorized.epub");
  await fs.writeFile(file, await buildMinimalEpub({ title: randomUUID() }));
  await expect(watcher.discover(file)).rejects.toThrow("Explicit intake owner");
  await ctx.pool.query("UPDATE ingest_roots SET owner_user_id=$2 WHERE id=$1", [
    root,
    ctx.userId,
  ]);
  await expect(
    ctx.ctx.ingest.reconcileFilesystemFile({
      ingestRootId: root,
      storageLocationId: ctx.libraryStorageId,
      relativePath: "unauthorized.epub",
      originalFilename: "unauthorized.epub",
    }),
  ).rejects.toThrow("mismatch");
  await expect(
    ctx.ctx.ingest.createRoot({
      name: "Overlap",
      storageLocationId: ctx.ingestStorageId,
      ownerUserId: ctx.userId,
      defaultLibraryId: ctx.libraryId,
    }),
  ).rejects.toThrow("overlap");
  await fs.unlink(file);
});

it("routes unknown classification to review without extracting or publishing", async () => {
  const child = await worker(),
    f = await intake(Buffer.from("unknown content"), randomUUID() + ".unknown");
  expect((await settled(f.itemId)).terminalState).toBe("needs_attention");
  expect(
    (
      await ctx.pool.query(
        "SELECT reason FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='validation'",
        [f.itemId],
      )
    ).rows[0].reason,
  ).toBe("classification_unknown");
  await expectOnlyIntakeEvidence(f.itemId);
  expect(await fs.readFile(f.file)).toEqual(Buffer.from("unknown content"));
  await stop(child);
});

it.each(["pdf", "cbz", "mobi", "azw", "azw3", "fb2"])(
  "publishes %s through ten durable stages and reuses exact bytes without duplicate membership",
  async (format) => {
    const child = await worker();
    let bytes: Buffer;
    if (format === "pdf") {
      const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>",
      ];
      let text = "%PDF-1.4\n";
      const offsets = [0];
      for (const [i, object] of objects.entries()) {
        offsets.push(Buffer.byteLength(text));
        text += `${i + 1} 0 obj\n${object}\nendobj\n`;
      }
      const xref = Buffer.byteLength(text);
      text += `xref\n0 4\n0000000000 65535 f \n${offsets
        .slice(1)
        .map((o) => String(o).padStart(10, "0") + " 00000 n \n")
        .join(
          "",
        )}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      bytes = Buffer.from(text);
    } else if (format === "cbz") {
      const zip = new JSZip();
      zip.file(
        "page01.png",
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
          "base64",
        ),
      );
      bytes = await zip.generateAsync({
        type: "nodebuffer",
        compression: "DEFLATE",
      });
    } else if (format === "fb2") {
      bytes = Buffer.from(
        `<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><genre>fiction</genre><author><first-name>Fixture</first-name><last-name>Writer</last-name></author><book-title>FictionBook ${randomUUID()}</book-title><lang>en</lang></title-info></description><body><section><p>A valid publication.</p></section></body></FictionBook>`,
      );
    } else {
      // A bounded MOBI/AZW container fixture; reader conformance is separate.
      const text = Buffer.from(
        "<html><body><p>A deterministic publication.</p></body></html>",
      );
      bytes = Buffer.alloc(228 + text.length);
      bytes.write(format, 0);
      bytes.write("BOOKMOBI", 60);
      bytes.writeUInt16BE(2, 76);
      bytes.writeUInt32BE(96, 78);
      bytes.writeUInt32BE(228, 86);
      bytes.writeUInt16BE(1, 96);
      bytes.writeUInt32BE(text.length, 100);
      bytes.writeUInt16BE(1, 104);
      bytes.writeUInt16BE(4096, 106);
      bytes.write("MOBI", 112);
      bytes.writeUInt32BE(116, 116);
      bytes.writeUInt32BE(2, 120);
      bytes.writeUInt32BE(65001, 124);
      bytes.writeUInt32BE(format === "azw3" ? 8 : 6, 132);
      text.copy(bytes, 228);
    }
    const first = await intake(bytes, `Publication-${randomUUID()}.${format}`);
    const published = await settled(first.itemId);
    expect(published.status).toBe("completed");
    const duplicate = await intake(bytes, `Copy-${randomUUID()}.${format}`);
    const reused = await settled(duplicate.itemId);
    expect(reused.workId).toBe(published.workId);
    expect(reused.fileId).toBe(published.fileId);
    expect(
      (
        await ctx.pool.query(
          "SELECT 1 FROM library_memberships WHERE user_id=$1 AND target_type='book' AND target_id=$2",
          [ctx.userId, published.workId],
        )
      ).rowCount,
    ).toBe(1);
    const representation = (
      await ctx.pool.query(
        "SELECT r.format FROM representations r JOIN representation_files rf ON rf.representation_id=r.id WHERE rf.file_id=$1",
        [published.fileId],
      )
    ).rows;
    expect(representation).toEqual([{ format }]);
    const stages = (
      await ctx.pool.query(
        "SELECT stage,outcome,implementation,checkpoint FROM ingestion_stage_attempts WHERE item_id=$1 ORDER BY started_at",
        [first.itemId],
      )
    ).rows;
    expect(new Set(stages.map((s) => s.stage)).size).toBe(10);
    expect(stages.find((s) => s.stage === "extraction")).toMatchObject({
      implementation:
        format === "fb2" ? "feylore.books.fb2" : "feylore.publication.filename",
      checkpoint: {
        result: {
          provenance: format === "fb2" ? "embedded.fb2" : "filename",
          embeddedMetadata: format === "fb2" ? "completed" : "unavailable",
        },
      },
    });
    expect(
      stages
        .filter((s) => ["conversion", "enhancement"].includes(s.stage))
        .map((s) => s.outcome),
    ).toEqual(["skipped", "skipped"]);
    expect(
      await fs.readFile(
        path.join(ctx.libraryRoot, published.destinationRelativePath!),
      ),
    ).toEqual(bytes);
    const authorized = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/files/${published.fileId}/content`,
      headers: { cookie: ctx.cookie },
    });
    expect(authorized.statusCode).toBe(200);
    expect(authorized.rawPayload).toEqual(bytes);
    const anonymous = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/files/${published.fileId}/content`,
    });
    expect(anonymous.statusCode).toBe(401);
    await expect(
      ctx.ctx.files.requireLibraryAccess(randomUUID(), published.fileId!),
    ).rejects.toThrow("Library membership required");
    expect(await fs.readFile(first.file)).toEqual(bytes);
    await cleanup(first.itemId);
    await cleanup(duplicate.itemId);
    await stop(child);
  },
);

it("rejects a CBZ with traversal without creating extracted artifacts", async () => {
  const child = await worker(),
    zip = new JSZip();
  zip.file("../page.png", "unsafe");
  const f = await intake(
    await zip.generateAsync({ type: "nodebuffer" }),
    randomUUID() + ".cbz",
  );
  expect((await settled(f.itemId)).terminalState).toBe("unsupported");
  await expectOnlyIntakeEvidence(f.itemId);
  expect(await fs.stat(f.file)).toBeTruthy();
  await stop(child);
});

it.each(["pdf", "mobi", "azw3"])(
  "rejects a mislabeled %s before canonical publication",
  async (format) => {
    const child = await worker(),
      bytes = Buffer.from("This is not a publication");
    const f = await intake(bytes, randomUUID() + "." + format);
    const item = await settled(f.itemId);
    expect(item.terminalState).toBe("unsupported");
    expect(item.workId).toBeNull();
    await expectOnlyIntakeEvidence(f.itemId);
    expect(await fs.readFile(f.file)).toEqual(bytes);
    await stop(child);
  },
);

it("extracts ComicInfo through its capability and serializes concurrent byte duplicates with different names", async () => {
  const first = await worker(),
    second = await worker(),
    zip = new JSZip();
  const title = `Comic ${randomUUID()}`;
  zip.file(
    "page.png",
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
      "base64",
    ),
  );
  zip.file(
    "ComicInfo.xml",
    `<ComicInfo><Title>${title}</Title><Writer>Embedded Writer</Writer><Series>Fixture Series</Series><Number>2</Number><LanguageISO>en</LanguageISO></ComicInfo>`,
  );
  const bytes = await zip.generateAsync({ type: "nodebuffer" });
  const arrivals = await Promise.all([
    intake(bytes, randomUUID() + ".cbz"),
    intake(bytes, randomUUID() + ".cbz"),
  ]);
  const published = await Promise.all(arrivals.map((f) => settled(f.itemId)));
  expect(published[0].workId).toBe(published[1].workId);
  expect(published[0].fileId).toBe(published[1].fileId);
  expect(
    (
      await ctx.pool.query("SELECT title FROM books WHERE id=$1", [
        published[0].workId,
      ])
    ).rows,
  ).toEqual([{ title }]);
  expect(
    (
      await ctx.pool.query("SELECT name FROM book_authors WHERE book_id=$1", [
        published[0].workId,
      ])
    ).rows,
  ).toEqual([{ name: "Embedded Writer" }]);
  expect(
    (
      await ctx.pool.query(
        "SELECT checkpoint->'result' result FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='extraction' AND outcome='completed'",
        [arrivals[0].itemId],
      )
    ).rows[0].result,
  ).toMatchObject({
    provenance: "embedded.comicinfo",
    series: "Fixture Series",
    seriesNumber: "2",
    language: "en",
  });
  for (const f of arrivals) {
    await cleanup(f.itemId);
    expect(await fs.readFile(f.file)).toEqual(bytes);
  }
  await stop(first);
  await stop(second);
});

it("rejects entity declarations in ComicInfo and records unavailable CBR inspection explicitly", async () => {
  const child = await worker("", {
      ARCHIVE_READER_PATH: path.join(ctx.ingestRoot, "missing-reader.exe"),
    }),
    zip = new JSZip();
  zip.file("page.png", "page");
  zip.file(
    "ComicInfo.xml",
    '<!DOCTYPE ComicInfo [<!ENTITY x SYSTEM "file:///private">]><ComicInfo><Title>&x;</Title></ComicInfo>',
  );
  const unsafe = await intake(
    await zip.generateAsync({ type: "nodebuffer" }),
    randomUUID() + ".cbz",
  );
  expect((await settled(unsafe.itemId)).terminalState).toBe("unsupported");
  const unavailable = await intake(
    Buffer.from("Rar!\x1a\x07\x00"),
    randomUUID() + ".cbr",
  );
  expect((await settled(unavailable.itemId)).terminalState).toBe("unsupported");
  expect(
    (
      await ctx.pool.query(
        "SELECT outcome,reason FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='validation'",
        [unavailable.itemId],
      )
    ).rows,
  ).toEqual([{ outcome: "blocked", reason: "capability_unavailable" }]);
  await stop(child);
});

it.each(["after-finalization", "after-publication"])(
  "recovers a CBZ worker killed %s with one canonical record and the same verified destination",
  async (boundary) => {
    const first = await worker(boundary),
      zip = new JSZip();
    zip.file(
      "page.png",
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    const bytes = await zip.generateAsync({
      type: "nodebuffer",
      comment: randomUUID(),
    });
    const f = await intake(bytes, `Interrupted-${randomUUID()}.cbz`);
    const run = (
      await ctx.pool.query(
        "SELECT id FROM job_runs WHERE type='ingest.process' AND correlation_id=$1",
        [f.itemId],
      )
    ).rows[0].id;
    await until(() => boundaries.has(run));
    const transfer = (
      await ctx.pool.query(
        "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1",
        [f.itemId],
      )
    ).rows[0];
    const before = await fs.stat(
      path.join(ctx.libraryRoot, transfer.destination_path),
    );
    if (boundary === "after-finalization")
      expect((await ctx.ctx.ingest.items.getById(f.itemId))!.workId).toBeNull();
    await stop(first, true);
    await ctx.pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
      [run],
    );
    const replacement = await worker();
    const item = await settled(f.itemId);
    expect(item.publicationState).toBe("published");
    expect(
      (await fs.stat(path.join(ctx.libraryRoot, item.destinationRelativePath!)))
        .ino,
    ).toBe(before.ino);
    expect(
      (
        await ctx.pool.query(
          "SELECT 1 FROM library_memberships WHERE user_id=$1 AND target_id=$2",
          [ctx.userId, item.workId],
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await ctx.pool.query(
          "SELECT 1 FROM representation_files WHERE file_id=$1",
          [item.fileId],
        )
      ).rowCount,
    ).toBe(1);
    expect(await fs.readFile(f.file)).toEqual(bytes);
    await cleanup(f.itemId);
    await stop(replacement);
  },
);

it("defers files that change during their stability observation", async () => {
  const name = "unstable-" + randomUUID() + ".epub",
    file = path.join(ctx.ingestRoot, name),
    previous = ctx.ctx.config.INGEST_STABILITY_MS;
  await fs.writeFile(file, await buildMinimalEpub({ title: randomUUID() }));
  ctx.ctx.config.INGEST_STABILITY_MS = 200;
  try {
    const pending = watcher.discover(file);
    await delay(80);
    await fs.appendFile(file, "changing");
    await expect(pending).rejects.toThrow("still changing");
    expect(
      (
        await ctx.pool.query(
          "SELECT id FROM ingest_items WHERE original_filename=$1",
          [name],
        )
      ).rowCount,
    ).toBe(0);
  } finally {
    ctx.ctx.config.INGEST_STABILITY_MS = previous;
    await fs.unlink(file);
  }
});

it("ingests watched EPUBs through all ten stages; repeated and overlapping discovery dispatch once", async () => {
  const child = await worker();
  const bytes = await buildMinimalEpub({ title: "Watched " + randomUUID() });
  const f = await intake(bytes);
  const overlap = randomUUID();
  await ctx.pool.query(
    "INSERT INTO ingest_roots(id,name,storage_location_id,default_library_id,owner_user_id) VALUES($1,'Old overlap',$2,$3,$4)",
    [overlap, ctx.ingestStorageId, ctx.libraryId, ctx.userId],
  );
  try {
    const repeated = await Promise.all([
      watcher.discover(f.file),
      watcher.discover(f.file),
    ]);
    expect(repeated.every((r) => r?.item.id === f.itemId && !r.enqueued)).toBe(
      true,
    );
    const item = await settled(f.itemId);
    expect(item.status).toBe("completed");
    expect(item.submittedByUserId).toBe(ctx.userId);
    expect(
      (
        await ctx.pool.query(
          "SELECT stage FROM ingestion_stage_attempts WHERE item_id=$1",
          [f.itemId],
        )
      ).rows,
    ).toHaveLength(10);
    expect(
      (
        await ctx.pool.query(
          "SELECT id FROM job_runs WHERE type='ingest.process' AND correlation_id=$1",
          [f.itemId],
        )
      ).rows,
    ).toHaveLength(1);
    await cleanup(f.itemId);
    expect(await fs.readFile(f.file)).toEqual(bytes);
  } finally {
    await ctx.pool.query("DELETE FROM ingest_roots WHERE id=$1", [overlap]);
    await stop(child);
  }
});

it("rediscovers changed bytes as a new observation without mutating prior publication", async () => {
  const child = await worker();
  const f = await intake(await buildMinimalEpub({ title: randomUUID() }));
  const prior = await settled(f.itemId);
  await cleanup(f.itemId);
  await fs.writeFile(f.file, await buildMinimalEpub({ title: randomUUID() }));
  const next = await watcher.discover(f.file);
  expect(next!.item.id).not.toBe(f.itemId);
  expect((await settled(next!.item.id)).status).toBe("completed");
  expect((await ctx.ctx.ingest.items.getById(f.itemId))?.workId).toBe(
    prior.workId,
  );
  await cleanup(next!.item.id);
  await stop(child);
});

it("keeps library scans out of staging and unpublished ingestion reservations", async () => {
  const child = await worker("after-finalization"),
    f = await intake(
      await buildMinimalEpub({ title: "Scan boundary " + randomUUID() }),
    );
  const run = (
    await ctx.pool.query(
      "SELECT id FROM job_runs WHERE type='ingest.process' AND correlation_id=$1",
      [f.itemId],
    )
  ).rows[0].id;
  await until(() => boundaries.has(run));
  const adapter = ctx.ctx.files
    .getStorageService()
    .getAdapter(ctx.libraryStorageId);
  const discovered = [];
  for await (const file of adapter.walk()) discovered.push(file);
  expect(discovered.every((f) => !f.relativePath.startsWith(".ingest"))).toBe(
    true,
  );
  const transfer = (
    await ctx.pool.query(
      "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1",
      [f.itemId],
    )
  ).rows[0];
  const destination = discovered.find(
    (f) => f.relativePath === transfer.destination_path,
  );
  expect(destination).toBeDefined();
  await ctx.ctx.files.scanDiscovered(ctx.libraryStorageId, destination!);
  expect(
    (
      await ctx.pool.query(
        "SELECT id FROM files WHERE storage_location_id=$1 AND relative_path=$2",
        [ctx.libraryStorageId, transfer.destination_path],
      )
    ).rowCount,
  ).toBe(0);
  child.send("release");
  expect((await settled(f.itemId)).status).toBe("completed");
  await cleanup(f.itemId);
  expect(
    (
      await ctx.pool.query(
        "SELECT id FROM files WHERE storage_location_id=$1 AND relative_path=$2",
        [ctx.libraryStorageId, transfer.destination_path],
      )
    ).rowCount,
  ).toBe(1);
  await stop(child);
});

it("does not publish changed bytes under an earlier queued watched observation", async () => {
  const first = await intake(
    await buildMinimalEpub({ title: "Old queued " + randomUUID() }),
  );
  const bytes = await buildMinimalEpub({ title: "New queued " + randomUUID() });
  await fs.writeFile(first.file, bytes);
  const next = await watcher.discover(first.file);
  expect(next!.item.id).not.toBe(first.itemId);
  const child = await worker();
  expect((await settled(first.itemId)).terminalState).toBe("needs_attention");
  expect((await settled(next!.item.id)).status).toBe("completed");
  expect((await ctx.ctx.ingest.items.getById(first.itemId))?.workId).toBeNull();
  await cleanup(next!.item.id);
  expect(await fs.readFile(first.file)).toEqual(bytes);
  await stop(child);
});

it("serializes concurrent exact duplicates without duplicate canonical records, representations or memberships", async () => {
  const first = await worker(),
    second = await worker();
  const title = "Concurrent " + randomUUID(),
    bytes = await buildMinimalEpub({ title });
  const [a, b] = await Promise.all([intake(bytes), intake(bytes)]);
  const results = await Promise.all([settled(a.itemId), settled(b.itemId)]);
  expect(results.every((r) => r.status === "completed")).toBe(true);
  expect(results[0]!.workId).toBe(results[1]!.workId);
  const work = results[0]!.workId;
  expect(
    (await ctx.pool.query("SELECT id FROM books WHERE title=$1", [title]))
      .rowCount,
  ).toBe(1);
  expect(
    (
      await ctx.pool.query(
        "SELECT 1 FROM library_memberships WHERE user_id=$1 AND target_id=$2",
        [ctx.userId, work],
      )
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await ctx.pool.query(
        "SELECT r.id FROM representations r JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1",
        [work],
      )
    ).rowCount,
  ).toBe(1);
  await Promise.all([cleanup(a.itemId), cleanup(b.itemId)]);
  await stop(first);
  await stop(second);
});

it("preserves distinct ISBN editions and additional representations; does not overwrite user metadata", async () => {
  const child = await worker(),
    title = "Editions " + randomUUID();
  const bytes = await buildMinimalEpub({ title, isbn: "9780306406157" });
  const a = await intake(bytes);
  const original = await settled(a.itemId);
  await cleanup(a.itemId);
  const b = await intake(
    await buildMinimalEpub({ title, isbn: "9780140328721" }),
  );
  const other = await settled(b.itemId);
  expect(other.workId).not.toBe(original.workId);
  await cleanup(b.itemId);
  const zip = await JSZip.loadAsync(bytes);
  zip.file("notes.txt", "another representation");
  const c = await intake(await zip.generateAsync({ type: "nodebuffer" }));
  expect((await settled(c.itemId)).workId).toBe(original.workId);
  await cleanup(c.itemId);
  expect(
    (
      await ctx.pool.query(
        "SELECT r.id FROM representations r JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1",
        [original.workId],
      )
    ).rowCount,
  ).toBe(2);
  await ctx.pool.query(
    "UPDATE books SET title='User protected title' WHERE id=$1",
    [original.workId],
  );
  const d = await intake(bytes);
  expect((await settled(d.itemId)).workId).toBe(original.workId);
  await cleanup(d.itemId);
  expect(
    (
      await ctx.pool.query("SELECT title FROM books WHERE id=$1", [
        original.workId,
      ])
    ).rows[0].title,
  ).toBe("User protected title");
  await stop(child);
});

it("routes weak metadata matches to durable review and does not repeatedly dispatch unchanged failures", async () => {
  const child = await worker();
  const bytes = await buildMinimalEpub({ title: "Ambiguous " + randomUUID() });
  const a = await intake(bytes);
  await settled(a.itemId);
  await cleanup(a.itemId);
  const zip = await JSZip.loadAsync(bytes);
  zip.file("notes.txt", "different bytes without edition evidence");
  const b = await intake(await zip.generateAsync({ type: "nodebuffer" }));
  const review = await settled(b.itemId);
  expect(review.terminalState).toBe("needs_attention");
  expect(review.workId).toBeNull();
  const again = await watcher.discover(b.file);
  expect(again?.item.id).toBe(b.itemId);
  expect(again?.enqueued).toBe(false);
  expect(
    (
      await ctx.pool.query(
        "SELECT reason FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='identification'",
        [b.itemId],
      )
    ).rows[0].reason,
  ).toBe("identity_ambiguous");
  await stop(child);
});

it.each([
  "traversal",
  "symlink",
  "bomb",
  "entries",
  "depth",
  "nested",
  "quota",
])("rejects unsafe archive %s before writing output", async (kind) => {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip");
  if (kind === "traversal") zip.file("../escape.txt", "bad");
  if (kind === "symlink")
    zip.file("link", "outside", { unixPermissions: 0o120777 });
  if (kind === "bomb") zip.file("big.txt", "A".repeat(4096));
  if (kind === "entries") for (let n = 0; n < 8; n++) zip.file(n + ".txt", "x");
  if (kind === "depth") zip.file("a/b/c/d.txt", "x");
  if (kind === "nested") zip.file("inner.zip", "x");
  if (kind === "quota") zip.file("large.txt", "A".repeat(1024));
  const file = path.join(ctx.ingestRoot, randomUUID() + ".epub");
  await fs.writeFile(
    file,
    await zip.generateAsync({
      type: "nodebuffer",
      platform: "UNIX",
      compression: "DEFLATE",
    }),
  );
  const config = {
    ...loadConfig(),
    ...(kind === "bomb" ? { INGEST_ARCHIVE_MAX_EXPANDED_BYTES: 100 } : {}),
    ...(kind === "entries" ? { INGEST_ARCHIVE_MAX_ENTRIES: 2 } : {}),
    ...(kind === "depth" ? { INGEST_ARCHIVE_MAX_DEPTH: 2 } : {}),
    ...(kind === "quota" ? { INGEST_TEMP_MAX_BYTES: 100 } : {}),
  };
  await expect(inspectArchive(file, config)).rejects.toThrow();
  expect(await fs.readFile(file)).toBeDefined();
  await fs.unlink(file);
});

it.each(["during-extraction", "after-extraction-create"])(
  "recovers worker termination at %s without touching the original archive",
  async (boundary) => {
    const bytes = await buildMinimalEpub({
      title: "Extraction " + randomUUID(),
    });
    const first = await worker(boundary);
    const f = await intake(bytes);
    const run = (
      await ctx.pool.query(
        "SELECT id FROM job_runs WHERE type='ingest.process' AND correlation_id=$1",
        [f.itemId],
      )
    ).rows[0].id;
    await until(() => boundaries.has(run));
    await stop(first, true);
    const before = await ctx.pool.query(
      "SELECT * FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'extract:%'",
      [f.itemId],
    );
    expect(before.rowCount).toBeGreaterThan(0);
    await ctx.pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
      [run],
    );
    const replacement = await worker();
    expect((await settled(f.itemId)).status).toBe("completed");
    await cleanup(f.itemId);
    expect(await fs.readFile(f.file)).toEqual(bytes);
    const remaining = (
      await ctx.pool.query(
        "SELECT * FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'extract:%' AND lifecycle <> 'retired'",
        [f.itemId],
      )
    ).rows;
    if (boundary === "during-extraction") expect(remaining).toHaveLength(0);
    else {
      expect(remaining.length).toBeGreaterThan(0);
      for (const artifact of remaining)
        expect(
          await fs.stat(path.join(ctx.libraryRoot, artifact.relative_path)),
        ).toBeDefined();
    }
    await stop(replacement);
  },
);

it("honors identity hashing and duplicate policy without using another owner holdings", async () => {
  const child = await worker(),
    title = "Policy " + randomUUID(),
    bytes = await buildMinimalEpub({ title, isbn: "9781861972712" });
  const a = await intake(bytes),
    original = await settled(a.itemId);
  await cleanup(a.itemId);
  const evidence = (
    await ctx.pool.query(
      "SELECT checkpoint->'result' result FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='extraction'",
      [a.itemId],
    )
  ).rows[0].result;
  expect(
    (
      await matchIdentity(
        ctx.ctx.db,
        ctx.userId,
        evidence,
        original.sourceChecksum!,
        { identityHashing: "full" },
      )
    ).decision,
  ).toBe("exact");
  expect(
    (
      await matchIdentity(
        ctx.ctx.db,
        ctx.userId,
        evidence,
        original.sourceChecksum!,
        { identityHashing: "on-demand" },
      )
    ).decision,
  ).toBe("exact");
  expect(
    (
      await matchIdentity(
        ctx.ctx.db,
        randomUUID(),
        evidence,
        original.sourceChecksum!,
        { identityHashing: "full" },
      )
    ).decision,
  ).toBe("new");
  try {
    await ctx.ctx.processing.updatePolicy("books", {
      identityHashing: "disabled",
    });
    const b = await intake(bytes);
    expect((await settled(b.itemId)).workId).toBe(original.workId);
    await cleanup(b.itemId);
    expect(
      (
        await ctx.pool.query(
          "SELECT checkpoint->'result'->>'decision' decision FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='identification'",
          [b.itemId],
        )
      ).rows[0].decision,
    ).toBe("edition");
    await ctx.ctx.processing.updatePolicy("books", {
      identityHashing: "full",
      duplicateHandling: "review",
    });
    const c = await intake(bytes);
    expect((await settled(c.itemId)).terminalState).toBe("needs_attention");
    expect(await fs.readFile(c.file)).toEqual(bytes);
    await ctx.ctx.processing.updatePolicy("books", {
      duplicateHandling: "keep",
    });
    const d = await intake(bytes);
    expect((await settled(d.itemId)).workId).toBe(original.workId);
    await cleanup(d.itemId);
  } finally {
    await ctx.ctx.processing.updatePolicy("books", {
      identityHashing: "full",
      duplicateHandling: "reuse",
    });
    await stop(child);
  }
});

it("rejects unsafe archive in a real worker without external writes or canonical publication", async () => {
  const child = await worker(),
    escape = "escape-" + randomUUID() + ".txt";
  const zip = await JSZip.loadAsync(
    await buildMinimalEpub({ title: randomUUID() }),
  );
  zip.file("../" + escape, "unsafe");
  const bytes = await zip.generateAsync({ type: "nodebuffer" });
  const f = await intake(bytes);
  expect((await settled(f.itemId)).terminalState).toBe("unsupported");
  expect(await fs.readFile(f.file)).toEqual(bytes);
  await expectOnlyIntakeEvidence(f.itemId);
  await expect(
    fs.stat(path.join(ctx.libraryRoot, escape)),
  ).rejects.toMatchObject({ code: "ENOENT" });
  await expect(
    fs.stat(path.join(ctx.libraryRoot, "..", escape)),
  ).rejects.toMatchObject({ code: "ENOENT" });
  await stop(child);
});

it("bounds actual inflation when an archive lies about its expanded size", async () => {
  const child = await worker(),
    zip = await JSZip.loadAsync(
      await buildMinimalEpub({ title: "Dishonest " + randomUUID() }),
    );
  zip.file("payload.txt", "A".repeat(32768));
  const bytes = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
  });
  for (let i = 0; i < bytes.length - 46; i++)
    if (bytes.readUInt32LE(i) === 0x02014b50) {
      const length = bytes.readUInt16LE(i + 28);
      if (
        bytes.subarray(i + 46, i + 46 + length).toString() === "payload.txt"
      ) {
        bytes.writeUInt32LE(1, i + 24);
        break;
      }
    }
  const f = await intake(bytes);
  expect((await settled(f.itemId)).terminalState).toBe("unsupported");
  expect(await fs.readFile(f.file)).toEqual(bytes);
  expect(
    (
      await ctx.pool.query(
        "SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'extract:%' AND lifecycle <> 'retired'",
        [f.itemId],
      )
    ).rowCount,
  ).toBe(0);
  expect((await ctx.ctx.ingest.items.getById(f.itemId))?.workId).toBeNull();
  await stop(child);
});

it("reconciles a worker killed after deleting an extracted artifact", async () => {
  const first = await worker("during-extraction-cleanup");
  const bytes = await buildMinimalEpub({ title: "Cleanup " + randomUUID() }),
    f = await intake(bytes);
  expect((await settled(f.itemId)).status).toBe("completed");
  await until(
    async () =>
      !!(
        await ctx.pool.query(
          "SELECT id FROM job_runs WHERE type='ingest.cleanup' AND correlation_id=$1",
          [f.itemId],
        )
      ).rowCount,
  );
  const run = (
    await ctx.pool.query(
      "SELECT id FROM job_runs WHERE type='ingest.cleanup' AND correlation_id=$1",
      [f.itemId],
    )
  ).rows[0].id;
  await until(() => boundaries.has(run));
  await stop(first, true);
  await ctx.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
    [run],
  );
  const replacement = await worker();
  await cleanup(f.itemId);
  expect(
    (
      await ctx.pool.query(
        "SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'extract:%' AND lifecycle <> 'retired'",
        [f.itemId],
      )
    ).rowCount,
  ).toBe(0);
  expect(await fs.readFile(f.file)).toEqual(bytes);
  expect((await ctx.ctx.ingest.items.getById(f.itemId))?.publicationState).toBe(
    "published",
  );
  await stop(replacement);
});

it("publishes watched audio into an explicitly authorized audiobook library with embedded tags and exact duplicate reuse", async () => {
  await ctx.pool.query(
    "UPDATE libraries SET content_type='audiobook' WHERE id=$1",
    [ctx.libraryId],
  );
  const child = await worker();
  try {
    const title = "Audio " + randomUUID(),
      bytes = buildTaggedMp3(title);
    const first = await intake(bytes, randomUUID() + ".mp3");
    const item = await settled(first.itemId);
    expect(item.status).toBe("completed");
    expect(item.workType).toBe("audiobook");
    expect(
      (
        await ctx.pool.query("SELECT title FROM audiobooks WHERE id=$1", [
          item.workId,
        ])
      ).rows,
    ).toEqual([{ title }]);
    expect(
      (
        await ctx.pool.query(
          "SELECT name FROM audiobook_authors WHERE audiobook_id=$1",
          [item.workId],
        )
      ).rows,
    ).toEqual([{ name: "Fixture Author" }]);
    expect(
      (
        await ctx.pool.query(
          "SELECT name FROM audiobook_narrators WHERE audiobook_id=$1",
          [item.workId],
        )
      ).rows,
    ).toEqual([{ name: "Fixture Narrator" }]);
    const duplicate = await intake(bytes, randomUUID() + ".mp3"),
      reused = await settled(duplicate.itemId);
    expect(reused.workId).toBe(item.workId);
    expect(reused.fileId).toBe(item.fileId);
    expect(
      (
        await ctx.pool.query(
          "SELECT 1 FROM library_memberships WHERE user_id=$1 AND target_type='audiobook' AND target_id=$2",
          [ctx.userId, item.workId],
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await ctx.pool.query(
          "SELECT DISTINCT stage FROM ingestion_stage_attempts WHERE item_id=$1 AND outcome IN ('completed','skipped')",
          [first.itemId],
        )
      ).rowCount,
    ).toBe(10);
    const response = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/files/${item.fileId}/content`,
      headers: { cookie: ctx.cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.rawPayload).toEqual(bytes);
    await expect(
      ctx.ctx.files.requireLibraryAccess(randomUUID(), item.fileId!),
    ).rejects.toThrow("Library membership required");
    for (const f of [first, duplicate]) {
      await cleanup(f.itemId);
      expect(await fs.readFile(f.file)).toEqual(bytes);
    }
  } finally {
    await stop(child);
    await ctx.pool.query(
      "UPDATE libraries SET content_type='book' WHERE id=$1",
      [ctx.libraryId],
    );
  }
});

it("streams browser audio into the same pipeline using an explicit destination library", async () => {
  await ctx.pool.query(
    "UPDATE libraries SET content_type='audiobook' WHERE id=$1",
    [ctx.libraryId],
  );
  const child = await worker();
  try {
    const bytes = buildTaggedMp3("Browser audio " + randomUUID()),
      boundary = "audio-" + randomUUID();
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="local.mp3"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const response = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/ingest/upload?targetLibraryId=${ctx.libraryId}`,
      headers: {
        cookie: ctx.cookie,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: Readable.from([body]),
    });
    expect(response.statusCode).toBe(202);
    const id = response.json().data.ingestItemIds[0],
      item = await settled(id);
    expect(item.workType).toBe("audiobook");
    expect(item.publicationState).toBe("published");
    expect(item.policySnapshot?.module).toBe("audiobooks");
    expect(
      (
        await ctx.pool.query(
          "SELECT * FROM file_technical_metadata WHERE file_id=$1 AND extractor='feylore.audio.tags'",
          [item.fileId],
        )
      ).rows[0].payload,
    ).toMatchObject({
      authors: ["Fixture Author"],
      titleProvenance: "embedded.audio.tags",
    });
    await cleanup(id);
  } finally {
    await stop(child);
    await ctx.pool.query(
      "UPDATE libraries SET content_type='book' WHERE id=$1",
      [ctx.libraryId],
    );
  }
});

it("retains ineligible audiobook formats without canonical publication", async () => {
  const child = await worker();
  try {
    await ctx.pool.query(
      "UPDATE libraries SET content_type='audiobook' WHERE id=$1",
      [ctx.libraryId],
    );
    const wrong = await intake(
      Buffer.from("RIFFnot an eligible audiobook"),
      randomUUID() + ".wav",
    );
    expect((await settled(wrong.itemId)).terminalState).toBe("needs_attention");
    expect(
      (
        await ctx.pool.query(
          "SELECT reason FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='validation'",
          [wrong.itemId],
        )
      ).rows[0].reason,
    ).toBe("module_ineligible");
    await ctx.pool.query(
      "UPDATE libraries SET content_type='book' WHERE id=$1",
      [ctx.libraryId],
    );
  } finally {
    await stop(child);
    await ctx.pool.query(
      "UPDATE libraries SET content_type='book' WHERE id=$1",
      [ctx.libraryId],
    );
  }
});

it.each(["srt", "opf", "png", "cue", "m3u8", "zip", "cb7", "pdb", "prc"])(
  "retains ungrouped or unavailable %s input without canonical publication",
  async (ext) => {
    const child = await worker();
    const bytes = Buffer.from("Associated or unavailable input"),
      f = await intake(bytes, randomUUID() + "." + ext);
    const item = await settled(f.itemId);
    expect(item.workId).toBeNull();
    expect(item.publicationState).toBe("unpublished");
    expect(item.terminalState).toBe(
      ["zip", "cb7"].includes(ext) ? "unsupported" : "needs_attention",
    );
    expect(await fs.readFile(f.file)).toEqual(bytes);
    await stop(child);
  },
);

it("rejects entity declarations in FB2 before canonical publication", async () => {
  const child = await worker();
  const f = await intake(
    Buffer.from(
      '<!DOCTYPE FictionBook [<!ENTITY x SYSTEM "file:///private">]><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><body>&x;</body></FictionBook>',
    ),
    randomUUID() + ".fb2",
  );
  expect((await settled(f.itemId)).terminalState).toBe("unsupported");
  expect((await ctx.ctx.ingest.items.getById(f.itemId))!.workId).toBeNull();
  expect(await fs.stat(f.file)).toBeTruthy();
  await stop(child);
});

it.each(["after-finalization", "after-publication"])(
  "recovers an audiobook worker killed %s without creating duplicate canonical records",
  async (boundary) => {
    await ctx.pool.query(
      "UPDATE libraries SET content_type='audiobook' WHERE id=$1",
      [ctx.libraryId],
    );
    const first = await worker(boundary);
    let replacement: ChildProcess | undefined;
    try {
      const title = "Interrupted audio " + randomUUID(),
        bytes = buildTaggedMp3(title);
      const f = await intake(bytes, randomUUID() + ".mp3");
      const run = (
        await ctx.pool.query(
          "SELECT id FROM job_runs WHERE type='ingest.process' AND correlation_id=$1",
          [f.itemId],
        )
      ).rows[0].id;
      await until(() => boundaries.has(run));
      const transfer = (
        await ctx.pool.query(
          "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1",
          [f.itemId],
        )
      ).rows[0];
      const before = await fs.stat(
        path.join(ctx.libraryRoot, transfer.destination_path),
      );
      if (boundary === "after-finalization")
        expect(
          (await ctx.ctx.ingest.items.getById(f.itemId))!.workId,
        ).toBeNull();
      await stop(first, true);
      await ctx.pool.query(
        "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
        [run],
      );
      replacement = await worker();
      const item = await settled(f.itemId);
      expect(item.workType).toBe("audiobook");
      expect(item.publicationState).toBe("published");
      expect(
        (
          await ctx.pool.query("SELECT id FROM audiobooks WHERE title=$1", [
            title,
          ])
        ).rowCount,
      ).toBe(1);
      expect(
        (
          await ctx.pool.query(
            "SELECT 1 FROM library_memberships WHERE user_id=$1 AND target_type='audiobook' AND target_id=$2",
            [ctx.userId, item.workId],
          )
        ).rowCount,
      ).toBe(1);
      expect(
        (
          await fs.stat(
            path.join(ctx.libraryRoot, item.destinationRelativePath!),
          )
        ).ino,
      ).toBe(before.ino);
      await cleanup(f.itemId);
      expect(await fs.readFile(f.file)).toEqual(bytes);
    } finally {
      await stop(first);
      if (replacement) await stop(replacement);
      await ctx.pool.query(
        "UPDATE libraries SET content_type='book' WHERE id=$1",
        [ctx.libraryId],
      );
    }
  },
);

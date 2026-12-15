import { ensureTestUser } from "./helpers/test-user.js";
import { createDb } from "../src/server/db/client.js";
import { mediaCases, writeMediaSample } from "./helpers/media-samples.js";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { buildTaggedMp3 } from "./fixtures/audio/build-mp3.js";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";

let ctx: IngestTestContext;
beforeAll(async () => {
  ctx = await createIngestTestContext(
    "indexed-" + randomUUID() + "@test.local",
    true,
  );
  await ctx.pool.query(
    "UPDATE storage_locations SET kind='read_only',hash_enabled=false WHERE id=$1",
    [ctx.ingestStorageId],
  );
  await ctx.pool.query(
    "UPDATE libraries SET storage_location_id=$2,organization_policy=$3 WHERE id=$1",
    [
      ctx.libraryId,
      ctx.ingestStorageId,
      { mode: "in_place", derivativeStorageLocationId: ctx.libraryStorageId },
    ],
  );
});
afterAll(async () => {
  if (ctx) await destroyIngestTestContext(ctx);
});

it.each(mediaCases)(
  "scans and imports $domain in place through the API ($ext)",
  async ({ content, domain, route, workType, ext }) => {
    await ctx.pool.query(
      "UPDATE libraries SET content_type=$2,intended_domain=$3 WHERE id=$1",
      [ctx.libraryId, content, domain],
    );
    const title = "Indexed " + randomUUID();
    const { name, full, bytes } = await writeMediaSample(
      ctx.ingestRoot,
      title,
      domain,
      ext,
    );
    const headers = { cookie: ctx.cookie };
    const scan = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/libraries/${ctx.libraryId}/scan`,
      headers,
    });
    expect(scan.statusCode, scan.body).toBe(202);
    const { jobId } = scan.json().data;
    await vi.waitFor(
      async () => {
        const job = await ctx.ctx.jobs.getJob(jobId);
        expect(job?.status, job?.error ?? "").toBe("completed");
      },
      { interval: 100, timeout: 20000 },
    );
    const indexed = await ctx.pool.query(
      "SELECT id FROM files WHERE storage_location_id=$1 AND relative_path=$2",
      [ctx.ingestStorageId, name],
    );
    expect(indexed.rowCount).toBe(1);
    const fileId = indexed.rows[0].id;
    expect(await ctx.ctx.representations.findByFileId(fileId)).toHaveLength(0);
    const sources = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/ingest/indexed",
      headers,
    });
    expect(sources.statusCode, sources.body).toBe(200);
    expect(sources.json().data).toContainEqual(
      expect.objectContaining({
        id: ctx.ingestRootId,
        libraryId: ctx.libraryId,
        route,
      }),
    );
    const picker = await ctx.app.inject({
      method: "GET",
      url:
        "/api/v1/ingest/indexed?rootId=" +
        ctx.ingestRootId +
        "&q=" +
        encodeURIComponent(title),
      headers,
    });
    expect(picker.json().data).toEqual([{ id: fileId, path: name }]);
    const payload = { targetLibraryId: ctx.libraryId, fileIds: [fileId] };
    if (domain === "audiobook") {
      const wrong = await ctx.app.inject({
        method: "POST",
        url: "/api/v1/podcasts/import",
        headers,
        payload,
      });
      expect(wrong.statusCode, wrong.body).toBe(422);
    }
    const result = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/${route}/import`,
      headers,
      payload,
    });
    expect(result.statusCode, result.body).toBe(202);
    const { ingestItemIds } = result.json().data;
    expect(ingestItemIds).toHaveLength(1);
    await vi.waitFor(
      async () => {
        const item = await ctx.ctx.ingest.items.getById(ingestItemIds[0]);
        expect(item?.status, item?.error ?? "").toBe("completed");
      },
      { interval: 100, timeout: 25000 },
    );
    const item = await ctx.ctx.ingest.items.getById(ingestItemIds[0]);
    expect(item, item?.error ?? "").toMatchObject({
      publicationState: "published",
      workType,
      fileId,
    });
    expect(await ctx.ctx.representations.findByFileId(fileId)).toHaveLength(1);
    expect(await fs.readFile(full)).toEqual(bytes);
    if (domain === "audiobook" && ext === "fixture") {
      const email = "listener-" + randomUUID() + "@test.local";
      await ensureTestUser(createDb(ctx.pool), email);
      const login = await ctx.app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { origin: "http://localhost:5173" },
        payload: { email, password: "password123" },
      });
      expect(login.statusCode).toBe(200);
      const other = login.headers["set-cookie"]!.toString().split(";")[0]!;
      const stream = (cookie: string) =>
        ctx.app.inject({
          method: "GET",
          url: "/api/v1/files/" + fileId + "/content",
          headers: { cookie, range: "bytes=0-7" },
        });
      const submit = (cookie: string) =>
        ctx.app.inject({
          method: "POST",
          url: "/api/v1/" + route + "/import",
          headers: { cookie },
          payload,
        });
      const [allowed, denied, unprivileged, repeat] = await Promise.all([
        stream(ctx.cookie),
        stream(other),
        submit(other),
        submit(ctx.cookie),
      ]);
      expect(allowed.statusCode).toBe(206);
      expect(allowed.rawPayload).toEqual(bytes.subarray(0, 8));
      expect(denied.statusCode).toBe(403);
      expect(unprivileged.statusCode).toBe(403);
      expect(repeat.statusCode, repeat.body).toBe(202);
      expect(await ctx.ctx.representations.findByFileId(fileId)).toHaveLength(
        1,
      );
    }
  },
  50000,
);

it("pages only eligible indexed files and treats search punctuation literally", async () => {
  const headers = { cookie: ctx.cookie };
  const base = "/api/v1/ingest/indexed?rootId=";
  const read = (url: string) => ctx.app.inject({ method: "GET", headers, url });
  const prefix = "Picker-" + randomUUID();
  await ctx.pool.query(
    "UPDATE libraries SET content_type='book',intended_domain='ttrpg' WHERE id=$1",
    [ctx.libraryId],
  );
  await ctx.pool.query(
    `INSERT INTO files(id,storage_location_id,relative_path,size,missing_at)
    SELECT gen_random_uuid(),$1,$2::text || (CASE WHEN n=52 THEN 'x' ELSE '%' END) || n::text ||
    (CASE WHEN n=53 THEN '.mp3' ELSE '.PDF' END), 123, CASE WHEN n=54 THEN now() END
    FROM generate_series(1,54) n`,
    [ctx.ingestStorageId, prefix],
  );
  try {
    const url =
      base +
      ctx.ingestRootId +
      "&q=" +
      encodeURIComponent(prefix.toLowerCase() + "%");
    const first = (await read(url)).json();
    expect(first.data).toHaveLength(50);
    expect(first.next).toBe(first.data[49].id);
    const second = (await read(url + "&after=" + first.next)).json();
    expect(second.data).toHaveLength(1);
    expect(second.next).toBeNull();
    expect(
      new Set([...first.data, ...second.data].map((row) => row.id)).size,
    ).toBe(51);
    await ctx.pool.query(
      `INSERT INTO ingest_items(id,source_identity,source_storage_location_id,source_kind,source_path,original_filename,source_size,source_checksum,terminal_state)
      SELECT gen_random_uuid(),relative_path,storage_location_id,'filesystem',relative_path,relative_path,size,'original','failed' FROM files WHERE id=$1`,
      [first.data[0].id],
    );
    // An unverified replacement with the same size and mtime remains eligible.
    expect((await read(url)).json().next).toBeTruthy();
    await ctx.pool.query("UPDATE files SET checksum='original' WHERE id=$1", [
      first.data[0].id,
    ]);
    expect((await read(url)).json().next).toBeNull();
    await ctx.pool.query("UPDATE files SET checksum='repaired' WHERE id=$1", [
      first.data[0].id,
    ]);
    expect((await read(url)).json().next).toBeTruthy();
    expect((await read(base + randomUUID())).statusCode).toBe(404);
    await ctx.pool.query("UPDATE ingest_roots SET enabled=false WHERE id=$1", [
      ctx.ingestRootId,
    ]);
    expect((await read(url)).statusCode).toBe(404);
  } finally {
    await ctx.pool.query("UPDATE ingest_roots SET enabled=true WHERE id=$1", [
      ctx.ingestRootId,
    ]);
    await ctx.pool.query(
      "DELETE FROM files WHERE storage_location_id=$1 AND starts_with(relative_path,$2)",
      [ctx.ingestStorageId, prefix],
    );
  }
});

it.each([
  ["audiobook", "podcasts", "mp3", "watched"],
  ["tv", "tv", "mp4", "in_place"],
  ["book", "ttrpg", "pdf", "in_place"],
  ["music", "music", "mp3", "in_place"],
  ["music", "music", "mp3", "disabled"],
] as const)(
  "respects %s storage configured for %s during generic association of %s (%s)",
  async (content, domain, ext, source) => {
    await ctx.pool.query(
      "UPDATE libraries SET storage_location_id=$2 WHERE id=$1",
      [
        ctx.libraryId,
        source === "watched" ? ctx.libraryStorageId : ctx.ingestStorageId,
      ],
    );
    await ctx.pool.query("UPDATE ingest_roots SET enabled=$2 WHERE id=$1", [
      ctx.ingestRootId,
      source !== "disabled",
    ]);
    await ctx.pool.query(
      "UPDATE libraries SET content_type=$2,intended_domain=$3 WHERE id=$1",
      [ctx.libraryId, content, domain],
    );
    const name = randomUUID() + "." + ext;
    const bytes =
      ext === "mp3"
        ? buildTaggedMp3(name, { album: name, track: 1 })
        : Buffer.from("unrelated");
    await fs.writeFile(path.join(ctx.ingestRoot, name), bytes);
    const fileId = randomUUID();
    await ctx.pool.query(
      "INSERT INTO files(id,storage_location_id,relative_path,size) VALUES($1,$2,$3,$4)",
      [fileId, ctx.ingestStorageId, name, bytes.length],
    );
    const result = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/storage/associations",
      headers: { cookie: ctx.cookie },
      payload: { fileIds: [fileId] },
    });
    expect(result.statusCode, result.body).toBe(202);
    const { jobId } = result.json().data;
    await vi.waitFor(
      async () => {
        const job = await ctx.ctx.jobs.getJob(jobId);
        expect(job?.status, job?.error ?? "").toBe("completed");
      },
      { interval: 100, timeout: 20000 },
    );
    const reps = await ctx.ctx.representations.findByFileId(fileId);
    expect(reps.map((r) => r.domainModule)).toEqual(
      domain === "music" && source !== "disabled" ? ["music"] : [],
    );
  },
);

// Exercise the full fan-out with the optional real-codec matrix. The normal
// suite independently checks that dispatching the same parent is idempotent.
if (process.env.FEYLORE_TEST_FFMPEG === "1") {
  it("links all 66 movies and completes both follow-up jobs per file", async () => {
    await ctx.pool.query("UPDATE ingest_roots SET enabled=true WHERE id=$1", [
      ctx.ingestRootId,
    ]);
    await ctx.pool.query(
      "UPDATE libraries SET content_type='movies',intended_domain='movies',storage_location_id=$2 WHERE id=$1",
      [ctx.libraryId, ctx.ingestStorageId],
    );
    const files: string[] = [];
    const { bytes } = await writeMediaSample(
      ctx.ingestRoot,
      "Batch " + randomUUID(),
      "movies",
      "mp4",
    );
    for (let i = 0; i < 66; i++) {
      const name = "Movie " + randomUUID() + " (2026).mp4";
      const id = randomUUID();
      await fs.writeFile(path.join(ctx.ingestRoot, name), bytes);
      await ctx.pool.query(
        "INSERT INTO files(id,storage_location_id,relative_path,size,media_type) VALUES($1,$2,$3,$4,'video/mp4')",
        [id, ctx.ingestStorageId, name, bytes.length],
      );
      files.push(id);
    }
    const result = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/storage/associations",
      headers: { cookie: ctx.cookie },
      payload: { fileIds: files },
    });
    expect(result.statusCode, result.body).toBe(202);
    const { jobId } = result.json().data;
    await vi.waitFor(
      async () => {
        const jobs = await ctx.pool.query(
          `SELECT type,count(*)::int AS total FROM job_runs WHERE correlation_id=$1 AND status='completed' GROUP BY type`,
          [jobId],
        );
        expect(
          Object.fromEntries(jobs.rows.map((row) => [row.type, row.total])),
        ).toMatchObject({
          "library.associate": 3,
          "media.process": 66,
          "metadata.ingest": 66,
        });
      },
      { timeout: 135000, interval: 500 },
    );
    const reps = await ctx.pool.query(
      "SELECT count(DISTINCT file_id)::int AS total FROM representation_files WHERE file_id=ANY($1::uuid[])",
      [files],
    );
    expect(reps.rows[0].total).toBe(66);
  }, 150000);
}

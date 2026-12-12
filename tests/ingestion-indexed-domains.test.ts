import { ensureTestUser } from "./helpers/test-user.js";
import { createDb } from "../src/server/db/client.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { MEDIA_FORMATS, eligibleFormat } from "../src/shared/media-formats.js";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { buildTaggedMp3 } from "./fixtures/audio/build-mp3.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import { buildAvi } from "./fixtures/video/build-video.js";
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

const domains = [
  ["audiobook", "audiobook", "audiobooks", "audiobook"],
  ["audiobook", "podcasts", "podcasts", "podcast_episode"],
  ["music", "music", "music/albums", "album"],
  ["movies", "movies", "movies", "movie"],
  ["tv", "tv", "tv", "tv_episode"],
  ["book", "ttrpg", "books", "book"],
] as const;

// The default fixtures run in CI without codecs. The opt-in matrix also
// exercises real container headers, tags and muxer output for every AV format.
const cases = domains.flatMap(([content, domain, route, workType]) => {
  const extensions = ["fixture"];
  if (process.env.FEYLORE_TEST_FFMPEG === "1" && domain !== "ttrpg") {
    const module = domain === "audiobook" ? "audiobooks" : domain;
    for (const { id } of MEDIA_FORMATS)
      if (eligibleFormat("sample." + id, module)) extensions.push(id);
  }
  return extensions.map((ext) => ({ content, domain, route, workType, ext }));
});

async function encodeSample(
  full: string,
  title: string,
  video: boolean,
  ext: string,
) {
  const options: Record<string, string[]> = {
    avi: ["-c:v", "mpeg4"],
    webm: ["-c:v", "libvpx"],
    m4v: ["-c:v", "libx264", "-f", "mp4"],
    m4b: ["-c:a", "aac", "-f", "ipod"],
    aac: ["-write_id3v2", "1"],
    opus: ["-c:a", "libopus"],
    ogg: ["-c:a", "libvorbis"],
  };
  await promisify(execFile)(
    "ffmpeg",
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      video
        ? "color=c=blue:s=160x90:r=10:d=2"
        : "sine=frequency=510:duration=2",
      "-threads",
      "1",
      "-metadata",
      "title=" + title,
      "-metadata",
      "album=" + title,
      "-metadata",
      "track=1",
      "-metadata",
      "artist=Fixture",
      ...(options[ext] ?? (video ? ["-c:v", "libx264"] : [])),
      full,
    ],
    { timeout: 10000 },
  );
  return fs.readFile(full);
}

it.each(cases)(
  "scans and imports $domain in place through the API ($ext)",
  async ({ content, domain, route, workType, ext }) => {
    await ctx.pool.query(
      "UPDATE libraries SET content_type=$2,intended_domain=$3 WHERE id=$1",
      [ctx.libraryId, content, domain],
    );
    const title = "Indexed " + randomUUID();
    const video = domain === "tv" || domain === "movies";
    const suffix =
      domain === "tv" ? ".S01E02" : domain === "movies" ? " (2026)" : "";
    const extension =
      ext !== "fixture"
        ? ext
        : video
          ? "avi"
          : domain === "ttrpg"
            ? "epub"
            : "mp3";
    const name = title + "/" + title + suffix + "." + extension;
    const full = path.join(ctx.ingestRoot, name);
    await fs.mkdir(path.dirname(full));
    let bytes: Buffer;
    if (ext === "fixture") {
      bytes = video
        ? buildAvi(domain === "tv" ? 42 : 17)
        : domain === "ttrpg"
          ? await buildMinimalEpub({ title })
          : buildTaggedMp3(title, { album: title, track: 1, disc: 1 });
      await fs.writeFile(full, bytes);
    } else {
      bytes = await encodeSample(full, title, video, ext);
    }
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

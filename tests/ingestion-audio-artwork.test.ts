import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import JSZip from "jszip";
import { parseBuffer } from "music-metadata";
import { beforeAll, afterAll, afterEach, expect, it } from "vitest";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { buildTaggedMp3 } from "./fixtures/audio/build-mp3.js";
import { IngestWatcher } from "../src/server/modules/ingest/watcher.js";
import { readEmbeddedAudioArtwork } from "../src/server/modules/ingest/processors/audio-artwork.js";
import { musicTagsFromMetadata } from "../src/server/modules/metadata/extractors/music-tags.js";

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
  throw new Error("Group acceptance timeout");
}
async function worker(boundary = "", extraEnv: NodeJS.ProcessEnv = {}) {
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
        ...extraEnv,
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
beforeAll(async () => {
  ctx = await createIngestTestContext("groups-" + randomUUID() + "@test.local");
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

const chapters = [
  { title: "Opening", startSeconds: 0, endSeconds: 0.1 },
  { title: "Closing", startSeconds: 0.1, endSeconds: 0.2 },
];
async function arrival(module: "audiobooks" | "music", title: string) {
  await ctx.pool.query("UPDATE libraries SET content_type=$2 WHERE id=$1", [
    ctx.libraryId,
    module === "music" ? "music" : "audiobook",
  ]);
  const bytes = buildTaggedMp3(title, {
    cover: png,
    chapters,
    artist: "Embedded Artist",
    album: module === "music" ? title : undefined,
  });
  const full = path.join(ctx.ingestRoot, randomUUID() + ".mp3");
  await fs.writeFile(full, bytes);
  return { id: (await watcher.discover(full))!.item.id, full, bytes, module };
}
async function finishEmbedded(id: string, module: "audiobooks" | "music") {
  const parent = await settled(id);
  expect(parent.publicationState, parent.error ?? "").toBe("published");
  const children = (
    await ctx.pool.query(
      "SELECT id,source_artifact_id FROM ingest_items WHERE parent_item_id=$1",
      [id],
    )
  ).rows;
  expect(children).toHaveLength(1);
  const child = await settled(children[0].id);
  expect(child.publicationState, child.error ?? "").toBe("published");
  expect(child.workId).toBe(parent.workId);
  await cleanup(child.id);
  await cleanup(parent.id);
  const table = module === "music" ? "albums" : "audiobooks";
  expect(
    (
      await ctx.pool.query(`SELECT cover_file_id FROM ${table} WHERE id=$1`, [
        parent.workId,
      ])
    ).rows[0].cover_file_id,
  ).toBe(child.fileId);
  const bytes = await ctx.app.inject({
    method: "GET",
    url: `/api/v1/files/${child.fileId}/content`,
    headers: { cookie: ctx.cookie },
  });
  expect(bytes.statusCode).toBe(200);
  expect(bytes.rawPayload).toEqual(png);
  const rep = (
    await ctx.pool.query(
      "SELECT representation_id FROM representation_files WHERE file_id=$1 AND role='content'",
      [parent.fileId],
    )
  ).rows[0].representation_id;
  const manifest = await ctx.ctx.playback.getPlaybackManifest(ctx.userId, rep);
  expect(manifest.sources).toHaveLength(1);
  expect(manifest.sources[0].fileId).toBe(parent.fileId);
  expect(manifest.sources[0].chapters).toEqual(chapters);
  expect(
    (
      await ctx.pool.query(
        "SELECT implementation_version FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='extraction' AND outcome='completed'",
        [id],
      )
    ).rows,
  ).toEqual([
    { implementation_version: module === "music" ? "1.1.0" : "1.2.0" },
  ]);
  expect(
    (
      await ctx.pool.query(
        "SELECT lifecycle FROM ingestion_artifacts WHERE id=$1",
        [children[0].source_artifact_id],
      )
    ).rows[0].lifecycle,
  ).toBe("retired");
  return parent;
}
it.each(["audiobooks", "music"] as const)(
  "publishes embedded %s artwork through durable companion stages and exposes ordered chapters",
  async (module) => {
    await worker();
    const f = await arrival(module, "Embedded " + randomUUID());
    await finishEmbedded(f.id, module);
    expect(await fs.readFile(f.full)).toEqual(f.bytes);
  },
);
it("recovers a killed worker after audio publication without losing its pending embedded companion", async () => {
  const child = await worker("after-publication"),
    title = "Interrupted embedded " + randomUUID(),
    f = await arrival("audiobooks", title);
  let run: string | undefined;
  await until(async () => {
    const rows = (
      await ctx.pool.query(
        "SELECT id FROM job_runs WHERE correlation_id=$1 AND status='running'",
        [f.id],
      )
    ).rows;
    run = rows.find((r) => reached.has(r.id))?.id;
    return !!run;
  });
  await stop(child, true);
  await ctx.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
    [run],
  );
  await worker();
  await finishEmbedded(f.id, "audiobooks");
  expect(
    (await ctx.pool.query("SELECT 1 FROM audiobooks WHERE title=$1", [title]))
      .rowCount,
  ).toBe(1);
  expect(await fs.readFile(f.full)).toEqual(f.bytes);
});
it("reconciles archive-contained audio and embedded artwork within the exact reserved extraction budget", async () => {
  await ctx.pool.query(
    "UPDATE libraries SET content_type='audiobook' WHERE id=$1",
    [ctx.libraryId],
  );
  const title = "Nested artwork " + randomUUID(),
    bytes = buildTaggedMp3(title, { cover: png, chapters }),
    zip = new JSZip();
  zip.file("publication.mp3", bytes);
  const baseline = Number(
    (
      await ctx.pool.query(
        "SELECT coalesce(sum(size),0) n FROM ingestion_artifacts WHERE owner='temporary' AND artifact_key LIKE 'extract:%' AND relative_path ~ '^\\.ingest-extract/[^/]+$' AND lifecycle<>'retired'",
      )
    ).rows[0].n,
  );
  await worker("", {
    INGEST_TEMP_MAX_BYTES: String(baseline + bytes.length + png.length),
  });
  const full = path.join(ctx.ingestRoot, randomUUID() + ".zip"),
    archive = await zip.generateAsync({ type: "nodebuffer" });
  await fs.writeFile(full, archive);
  const parent = (await watcher.discover(full))!.item.id;
  expect((await settled(parent)).status).toBe("completed");
  const media = (
    await ctx.pool.query(
      "SELECT id FROM ingest_items WHERE parent_item_id=$1",
      [parent],
    )
  ).rows[0].id;
  await finishEmbedded(media, "audiobooks");
  await cleanup(parent);
  expect(await fs.readFile(full)).toEqual(archive);
});

it("preserves an explicitly cleared cover when duplicate media supplies embedded artwork", async () => {
  await worker();
  const f = await arrival("audiobooks", "Protected artwork " + randomUUID()),
    original = await finishEmbedded(f.id, "audiobooks");
  await ctx.pool.query("UPDATE audiobooks SET cover_file_id=NULL WHERE id=$1", [
    original.workId,
  ]);
  await ctx.pool.query(
    "INSERT INTO field_overrides(id,subject_type,subject_id,field,value,set_by_user_id) VALUES($1,'audiobook',$2,'coverFileId','null'::jsonb,$3)",
    [randomUUID(), original.workId, ctx.userId],
  );
  const full = path.join(ctx.ingestRoot, randomUUID() + ".mp3");
  await fs.writeFile(full, f.bytes);
  const duplicate = await settled((await watcher.discover(full))!.item.id);
  expect(duplicate.publicationState, duplicate.error ?? "").toBe("published");
  expect(duplicate.workId).toBe(original.workId);
  await cleanup(duplicate.id);
  expect(
    (
      await ctx.pool.query("SELECT cover_file_id FROM audiobooks WHERE id=$1", [
        original.workId,
      ])
    ).rows[0].cover_file_id,
  ).toBeNull();
  expect(
    (
      await ctx.pool.query(
        "SELECT 1 FROM ingest_items WHERE parent_item_id=$1",
        [duplicate.id],
      )
    ).rowCount,
  ).toBe(0);
  expect(await fs.readFile(full)).toEqual(f.bytes);
});

it("preserves MusicBrainz IDs, multi-disc order and embedded music metadata", async () => {
  await ctx.pool.query(
    "UPDATE libraries SET content_type='music' WHERE id=$1",
    [ctx.libraryId],
  );
  const title = "Compilation " + randomUUID(),
    dir = randomUUID(),
    releaseId = randomUUID(),
    musicbrainz = await ctx.ctx.metadata.getProviderRow("musicbrainz");
  const recordingIds = Array.from({ length: 4 }, () => randomUUID());
  const parsedTags = musicTagsFromMetadata(
    await parseBuffer(
      buildTaggedMp3(title, {
        musicbrainzReleaseId: releaseId,
        musicbrainzRecordingId: recordingIds[0],
      }),
      { mimeType: "audio/mpeg" },
    ),
  );
  expect(parsedTags.musicbrainzReleaseId).toBe(releaseId);
  expect(parsedTags.musicbrainzRecordingId).toBe(recordingIds[0]);
  if (!musicbrainz) throw new Error("MusicBrainz provider was not initialized");
  await ctx.ctx.metadata.upsertProvider({
    key: "musicbrainz",
    contractVersion: musicbrainz.contractVersion,
    enabled: false,
  });
  try {
    await worker();
    await fs.mkdir(path.join(ctx.ingestRoot, dir));
    const members = [
      { name: "one.mp3", role: "content", disc: 1, track: 1, required: true },
      { name: "two.mp3", role: "content", disc: 1, track: 2, required: true },
      { name: "three.mp3", role: "content", disc: 2, track: 1, required: true },
      { name: "four.mp3", role: "content", disc: 2, track: 2, required: true },
    ];
    await fs.writeFile(
      path.join(ctx.ingestRoot, dir, "feylore-ingest.json"),
      JSON.stringify({
        key: "album",
        module: "music",
        title,
        artists: ["Various Artists"],
        members,
      }),
    );
    const ids: string[] = [];
    for (const [index, m] of members.entries()) {
      const full = path.join(ctx.ingestRoot, dir, m.name);
      await fs.writeFile(
        full,
        buildTaggedMp3(m.name, {
          album: title,
          albumArtist: "Various Artists",
          artist: index % 2 ? "Performer B" : "Performer A",
          disc: m.disc,
          track: m.track,
          musicbrainzReleaseId: releaseId,
          musicbrainzRecordingId: recordingIds[index],
          year: 2024,
        }),
      );
      ids.push((await watcher.discover(full))!.item.id);
    }
    const published = await Promise.all(ids.map(settled)),
      first = published[0],
      last = published[published.length - 1];
    expect(first.publicationState, first.error ?? "").toBe("published");
    expect(last.workId).toBe(first.workId);
    expect(published.every((item) => item.workId === first.workId)).toBe(true);
    expect(
      (
        await ctx.pool.query(
          "SELECT a.name FROM album_artists aa JOIN music_artists a ON a.id=aa.artist_id WHERE aa.album_id=$1",
          [first.workId],
        )
      ).rows,
    ).toEqual([{ name: "Various Artists" }]);
    expect(
      (
        await ctx.pool.query(
          "SELECT a.name FROM music_tracks t JOIN track_artists ta ON ta.track_id=t.id JOIN music_artists a ON a.id=ta.artist_id WHERE t.album_id=$1 ORDER BY t.disc_number,t.track_number",
          [first.workId],
        )
      ).rows,
    ).toEqual([
      { name: "Performer A" },
      { name: "Performer B" },
      { name: "Performer A" },
      { name: "Performer B" },
    ]);
    expect(
      (
        await ctx.pool.query(
          "SELECT disc_number,track_number FROM music_tracks WHERE album_id=$1 ORDER BY disc_number,track_number",
          [first.workId],
        )
      ).rows,
    ).toEqual([
      { disc_number: 1, track_number: 1 },
      { disc_number: 1, track_number: 2 },
      { disc_number: 2, track_number: 1 },
      { disc_number: 2, track_number: 2 },
    ]);
    expect(
      (
        await ctx.pool.query(
          "SELECT m.external_id_type,m.external_id FROM creative_work_expressions e JOIN creative_work_manifestations m ON m.expression_id=e.id WHERE e.work_id=$1",
          [first.workId],
        )
      ).rows,
    ).toEqual([
      { external_id_type: "musicbrainz_release", external_id: releaseId },
    ]);
    expect(
      (
        await ctx.pool.query("SELECT release_date FROM albums WHERE id=$1", [
          first.workId,
        ])
      ).rows[0].release_date,
    ).toBe("2024");
    expect(
      (
        await ctx.ctx.music.getPlaybackManifestsForAlbum(
          first.workId!,
          ctx.userId,
        )
      ).map((m) => m.sources.length),
    ).toEqual([1, 1, 1, 1]);
    for (const id of ids) await cleanup(id);
  } finally {
    for (const child of workers) await stop(child);
    workers.length = 0;
    await ctx.ctx.metadata.upsertProvider({
      key: "musicbrainz",
      contractVersion: musicbrainz.contractVersion,
      enabled: musicbrainz.enabled,
    });
  }
});

it("bounds standalone FLAC and MP4 artwork metadata ranges without claiming audio decoding", async () => {
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  const picture = Buffer.concat([
    u32(3),
    u32(9),
    Buffer.from("image/png"),
    u32(0),
    u32(1),
    u32(1),
    u32(8),
    u32(0),
    u32(png.length),
    png,
  ]);
  const flacHeader = Buffer.alloc(4);
  flacHeader[0] = 0x86;
  flacHeader.writeUIntBE(picture.length, 1, 3);
  const box = (kind: string, data: Buffer) =>
    Buffer.concat([u32(data.length + 8), Buffer.from(kind), data]);
  const mp4 = box(
    "moov",
    box(
      "udta",
      box(
        "meta",
        Buffer.concat([
          Buffer.alloc(4),
          box(
            "ilst",
            box("covr", box("data", Buffer.concat([Buffer.alloc(8), png]))),
          ),
        ]),
      ),
    ),
  );
  for (const [extension, bytes] of [
    ["flac", Buffer.concat([Buffer.from("fLaC"), flacHeader, picture])],
    ["m4a", mp4],
  ] as const) {
    const file = path.join(ctx.ingestRoot, randomUUID() + "." + extension);
    await fs.writeFile(file, bytes);
    const result = await readEmbeddedAudioArtwork(
      file,
      path.basename(file),
      new AbortController().signal,
    );
    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed")
      expect(
        bytes.subarray(
          result.entry.offset,
          result.entry.offset + result.entry.size,
        ),
      ).toEqual(png);
  }
  const malformed = path.join(ctx.ingestRoot, randomUUID() + ".m4a");
  await fs.writeFile(
    malformed,
    Buffer.concat([u32(0x7fffffff), Buffer.from("moov")]),
  );
  expect(
    await readEmbeddedAudioArtwork(
      malformed,
      path.basename(malformed),
      new AbortController().signal,
    ),
  ).toEqual({
    outcome: "unavailable",
    reason: "embedded_artwork_metadata_limit",
  });
});

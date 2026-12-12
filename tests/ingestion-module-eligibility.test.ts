import fs from "node:fs/promises";
import path from "node:path";
import { inspectAudio } from "../src/server/modules/ingest/processors/audio-input.js";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, expect, it } from "vitest";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import * as schema from "../src/server/db/schema.js";

if (
  !process.env.FEYLORE_EXECUTION_TEST_URL ||
  !new URL(process.env.FEYLORE_EXECUTION_TEST_URL).pathname.includes("test")
)
  throw new Error("Isolated PostgreSQL required");
let ctx: IngestTestContext;
beforeAll(async () => {
  ctx = await createIngestTestContext(
    `module-formats-${randomUUID()}@test.local`,
  );
});
afterAll(async () => {
  if (ctx) await destroyIngestTestContext(ctx);
});

it("rejects disallowed module formats even when callers supply the generic audio representation", async () => {
  const wav = randomUUID(),
    m4b = randomUUID();
  await ctx.ctx.db.insert(schema.files).values([
    {
      id: wav,
      storageLocationId: ctx.libraryStorageId,
      relativePath: "ineligible.wav",
      size: 0,
    },
    {
      id: m4b,
      storageLocationId: ctx.libraryStorageId,
      relativePath: "ineligible.m4b",
      size: 0,
    },
  ]);
  const before = (
    await ctx.pool.query(
      "SELECT count(*)::int count FROM library_memberships WHERE user_id=$1",
      [ctx.userId],
    )
  ).rows[0].count;
  expect(await ctx.ctx.audiobooks.associateFile(wav, ctx.userId)).toMatchObject(
    { skipped: true, reason: "not_an_audiobook_format" },
  );
  await expect(
    ctx.ctx.audiobooks.createAudiobookRepresentation({
      fileId: wav,
      title: "Must not publish",
      format: "audio",
      userId: ctx.userId,
    }),
  ).rejects.toThrow("not_an_audiobook_format");
  expect(await ctx.ctx.music.associateFile(m4b, ctx.userId)).toMatchObject({
    skipped: true,
    reason: "not_a_music_format",
  });
  await expect(
    ctx.ctx.music.ingestFileForPipeline({
      fileId: m4b,
      trackTitle: "Must not publish",
      format: "audio",
      userId: ctx.userId,
    }),
  ).rejects.toThrow("not_a_music_format");
  expect(
    (
      await ctx.pool.query(
        "SELECT count(*)::int count FROM library_memberships WHERE user_id=$1",
        [ctx.userId],
      )
    ).rows[0].count,
  ).toBe(before);
});

it("registers every approved video extension for movies and TV without a format override", async () => {
  const show = await ctx.ctx.tv.createShow({ title: "Video inventory" });
  const season = await ctx.ctx.tv.createSeason(show, { seasonNumber: 1 });
  for (const [index, extension] of [
    "MP4",
    "m4v",
    "mkv",
    "mov",
    "webm",
    "avi",
  ].entries()) {
    const movie = randomUUID(),
      episode = randomUUID();
    await ctx.ctx.db.insert(schema.files).values(
      [movie, episode].map((id) => ({
        id,
        storageLocationId: ctx.libraryStorageId,
        relativePath: id + "." + extension,
        size: 0,
      })),
    );
    const episodeId = await ctx.ctx.tv.createEpisode(show, season, {
      title: extension,
      episodeNumber: index + 1,
    });
    const film = await ctx.ctx.movies.associateFile(movie, ctx.userId);
    expect(film.skipped, extension).toBe(false);
    const tv = await ctx.ctx.tv.createEpisodeRepresentation({
      episodeId,
      fileId: episode,
      userId: ctx.userId,
    });
    expect(tv.representationId).toBeTruthy();
  }
});

it("does not let explicit video labels publish unrelated files", async () => {
  const show = await ctx.ctx.tv.createShow({ title: "Invalid video" });
  const season = await ctx.ctx.tv.createSeason(show, { seasonNumber: 1 });
  const episodeId = await ctx.ctx.tv.createEpisode(show, season, {
    title: "Invalid",
    episodeNumber: 1,
  });
  const fileId = randomUUID();
  await ctx.ctx.db.insert(schema.files).values({
    id: fileId,
    storageLocationId: ctx.libraryStorageId,
    relativePath: "unrelated.pdf",
    size: 0,
  });
  for (const format of ["video", "mp4"]) {
    await expect(
      ctx.ctx.movies.createMovieRepresentation({
        fileId,
        title: "Invalid",
        format,
      }),
    ).rejects.toThrow("not_a_movie_format");
    await expect(
      ctx.ctx.tv.createEpisodeRepresentation({ fileId, episodeId, format }),
    ).rejects.toThrow("not_a_tv_format");
  }
  expect(await ctx.ctx.representations.findByFileId(fileId)).toEqual([]);
});

it("checks the ADTS signature after bounded AAC tags", async () => {
  const file = path.join(ctx.ingestRoot, "tagged.aac");
  const tag = Buffer.from([73, 68, 51, 4, 0, 0, 0, 0, 0, 3, 0, 0, 0]);
  const adts = Buffer.from([255, 241, 80, 128, 1, 31, 252, 0]);
  await fs.writeFile(file, Buffer.concat([tag, adts]));
  await expect(
    inspectAudio(file, "tagged.aac", "podcasts"),
  ).resolves.toMatchObject({ mediaType: "audio/aac" });
  for (const payload of [
    tag,
    Buffer.concat([tag, Buffer.from([255, 251, 144, 100, 0, 0, 0])]),
  ]) {
    await fs.writeFile(file, payload);
    await expect(inspectAudio(file, "tagged.aac", "music")).rejects.toThrow(
      "Invalid audio signature",
    );
  }
});

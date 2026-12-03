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

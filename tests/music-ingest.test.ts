import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  createIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { ensureTestUser } from "./helpers/test-user.js";
import { buildTaggedMp3 } from "./fixtures/audio/build-mp3.js";
import * as schema from "../src/server/db/schema.js";
import { eq } from "drizzle-orm";

describe("Music ingest", () => {
  let test: IngestTestContext, mp3FileId: string;
  const title = "API Album " + randomUUID(),
    associationAlbum = "Association " + randomUUID();
  async function indexed(
    relativePath: string,
    bytes: Buffer,
    storageId = test.ingestStorageId,
    root = test.ingestRoot,
  ) {
    const id = randomUUID();
    await fs.mkdir(path.dirname(path.join(root, relativePath)), {
      recursive: true,
    });
    await fs.writeFile(path.join(root, relativePath), bytes);
    await test.ctx.db.insert(schema.files).values({
      id,
      storageLocationId: storageId,
      relativePath,
      size: bytes.length,
      mediaType: "audio/mpeg",
    });
    return id;
  }
  async function request(fileIds: string[], cookie = test.cookie) {
    return test.app.inject({
      method: "POST",
      url: "/api/v1/music/albums/import",
      headers: { cookie, "content-type": "application/json" },
      payload: { fileIds, targetLibraryId: test.libraryId },
    });
  }
  beforeAll(async () => {
    test = await createIngestTestContext(
      `music-import-${randomUUID()}@test.local`,
      true,
    );
    await test.pool.query(
      "UPDATE libraries SET content_type='music',organization_policy=$2 WHERE id=$1",
      [
        test.libraryId,
        { mode: "managed", template: "{artist}/{album}/{title}" },
      ],
    );
    await test.pool.query(
      "UPDATE ingest_roots SET content_type_hint='music' WHERE id=$1",
      [test.ingestRootId],
    );
    mp3FileId = await indexed(
      "Ingest Artist/" + associationAlbum + "/song.mp3",
      buildTaggedMp3("Song", {
        album: associationAlbum,
        artist: "Ingest Artist",
      }),
    );
  });
  afterAll(async () => {
    if (!test) return;
    await test.app.close();
    await fs.rm(test.ingestRoot, { recursive: true, force: true });
    await fs.rm(test.libraryRoot, { recursive: true, force: true });
  });
  it("associates music file to album and track", async () => {
    const result = await test.ctx.music.associateFile(mp3FileId, test.userId);
    expect(result.skipped).toBe(false);
    if (result.skipped) throw Error("Expected association");
    const detail = await test.ctx.music.getAlbumDetail(
      result.albumId,
      test.userId,
    );
    expect(detail.title).toBe(associationAlbum);
    expect(detail.tracks).toHaveLength(1);
  });
  it("skips re-associating the same file", async () => {
    expect(
      await test.ctx.music.associateFile(mp3FileId, test.userId),
    ).toMatchObject({ skipped: true, reason: "already_associated" });
  });
  it("imports an authorized indexed Music source through the API and registered worker, preserving its source", async () => {
    const bytes = buildTaggedMp3("API Song", {
        album: title,
        artist: "API Artist",
      }),
      relativePath = "API Artist/" + title + "/song.mp3",
      file = await indexed(relativePath, bytes);
    const response = await request([file]);
    expect(response.statusCode, response.body).toBe(202);
    expect(response.json().data.ingestItemIds).toHaveLength(1);
    const id = response.json().data.ingestItemIds[0];
    let item = await test.ctx.ingest.items.getById(id);
    for (
      let n = 0;
      n < 250 && item?.status !== "completed" && !item?.terminalState;
      n++
    ) {
      await delay(100);
      item = await test.ctx.ingest.items.getById(id);
    }
    expect(item?.status, item?.error ?? "Item missing").toBe("completed");
    expect(item?.publicationState).toBe("published");
    expect(item?.sourceIngestRootId).toBe(test.ingestRootId);
    expect(item?.workType).toBe("album");
    const album = await test.ctx.music.getAlbumDetail(
      item!.workId!,
      test.userId,
    );
    expect(album.title).toBe(title);
    expect(album.tracks).toHaveLength(1);
    expect(await fs.readFile(path.join(test.ingestRoot, relativePath))).toEqual(
      bytes,
    );
    expect(
      (
        await test.pool.query(
          "SELECT 1 FROM library_memberships WHERE user_id=$1 AND target_type='album' AND target_id=$2",
          [test.userId, item!.workId],
        )
      ).rowCount,
    ).toBe(1);
  });
  it("rejects unauthorized accounts before creating intake records", async () => {
    const kid = await test.ctx.db.query.roles.findFirst({
      where: eq(schema.roles.name, "kid"),
    });
    const email = `music-reader-${randomUUID()}@test.local`;
    await ensureTestUser(test.ctx.db, email, { roleId: kid!.id });
    const login = await test.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "password123" },
    });
    expect(login.statusCode, login.body).toBe(200);
    const cookie = String(login.headers["set-cookie"]).split(";")[0],
      before = (await test.pool.query("SELECT count(*) FROM ingest_items"))
        .rows[0].count;
    expect((await request([mp3FileId], cookie)).statusCode).toBe(403);
    expect((await request([mp3FileId], "")).statusCode).toBe(401);
    expect(
      (await test.pool.query("SELECT count(*) FROM ingest_items")).rows[0]
        .count,
    ).toBe(before);
  });
  it("validates every source binding before dispatching a batch", async () => {
    const good = await indexed(
        "unsubmitted.mp3",
        buildTaggedMp3("Not submitted", { album: "Not submitted" }),
      ),
      outside = await indexed(
        "outside.mp3",
        buildTaggedMp3("Outside"),
        test.libraryStorageId,
        test.libraryRoot,
      ),
      before = (await test.pool.query("SELECT count(*) FROM ingest_items"))
        .rows[0].count;
    expect((await request([good, outside])).statusCode).toBe(422);
    expect(
      (await test.pool.query("SELECT count(*) FROM ingest_items")).rows[0]
        .count,
    ).toBe(before);
  });
});

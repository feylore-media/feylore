import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import * as schema from "../src/server/db/schema.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { ensureTestUser } from "./helpers/test-user.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import { buildTaggedMp3 } from "./fixtures/audio/build-mp3.js";
import { buildAvi } from "./fixtures/video/build-video.js";

describe("lightweight intake and domain-owned registration", () => {
  let ctx: IngestTestContext;
  let tempDir: string;
  let memberCookie = "";
  let memberUserId = "";

  beforeAll(async () => {
    ctx = await createIngestTestContext("intake-reg@test.local", true);
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-intake-reg-"));

    // Create an ordinary non-admin user to verify user-facing Import Activity without admin access
    const memberRole = await ctx.ctx.db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
    });
    memberUserId = await ensureTestUser(
      ctx.ctx.db,
      "ordinary-member@test.local",
      {
        displayName: "Ordinary Member",
        roleId: memberRole?.id,
      },
    );
    const login = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "ordinary-member@test.local", password: "password123" },
    });
    const sc = login.headers["set-cookie"];
    memberCookie = Array.isArray(sc)
      ? (sc[0]?.split(";")[0] ?? "")
      : (sc?.split(";")[0] ?? "");
  });

  afterAll(async () => {
    await destroyIngestTestContext(ctx);
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  it("registers an EPUB with a single hash pass, detects duplicates, and preserves Work when removing one representation", async () => {
    const epub1 = await buildMinimalEpub({
      title: "The Left Hand of Darkness",
      authors: ["Ursula K. Le Guin"],
      isbn: "9780441478125",
    });
    const file1 = path.join(tempDir, "left-hand.epub");
    await fs.writeFile(file1, epub1);

    const first = await ctx.ctx.intake.registerFile({
      userId: ctx.userId,
      libraryId: ctx.libraryId,
      sourceKind: "upload",
      localFullPath: file1,
      originalFilename: "left-hand.epub",
    });
    expect(first.outcome).toBe("registered");
    expect(first.hashPasses).toBe(1);
    expect(first.workType).toBe("book");
    expect(first.workId).toBeTruthy();

    // Exact duplicate skipped idempotently
    const dup = await ctx.ctx.intake.registerFile({
      userId: ctx.userId,
      libraryId: ctx.libraryId,
      sourceKind: "upload",
      localFullPath: file1,
      originalFilename: "left-hand.epub",
    });
    expect(dup.outcome).toBe("duplicate");
    expect(dup.workId).toBe(first.workId);

    // Additional representation (PDF) attaches cleanly without replacing EPUB
    const pdfPath = path.join(tempDir, "left-hand.pdf");
    await fs.writeFile(pdfPath, "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
    const pdfReg = await ctx.ctx.intake.registerFile({
      userId: ctx.userId,
      libraryId: ctx.libraryId,
      sourceKind: "upload",
      localFullPath: pdfPath,
      originalFilename: "The Left Hand of Darkness.pdf",
      options: { duplicateHandling: "keep" },
    });
    expect(pdfReg.outcome).toBe("registered");

    // Deleting one representation does not delete the Book Work
    await ctx.pool.query("DELETE FROM representations WHERE id = $1", [
      pdfReg.representationId,
    ]);
    const bookStillExists = await ctx.pool.query(
      "SELECT id FROM books WHERE id = $1",
      [first.workId],
    );
    expect(bookStillExists.rowCount).toBe(1);
  });

  it("attaches TTRPG context cleanly without duplicating canonical Book identity", async () => {
    const ttrpgLibId = await ctx.ctx.libraries.create({
      name: "TTRPG Vault",
      contentType: "book",
      intendedDomain: "ttrpg",
      storageLocationId: ctx.libraryStorageId,
    });
    const pdfPath = path.join(tempDir, "core-rules.pdf");
    await fs.writeFile(pdfPath, "%PDF-1.7\n% ttrpg rules\n%%EOF\n");
    const res = await ctx.ctx.intake.registerFile({
      userId: ctx.userId,
      libraryId: ttrpgLibId,
      sourceKind: "upload",
      localFullPath: pdfPath,
      originalFilename: "Core Rules.pdf",
      options: {
        ttrpgMetadata: {
          resourceType: "core-rulebook",
          system: "Mothership",
          tags: ["sci-fi"],
        },
      },
    });
    expect(res.outcome).toBe("registered");
    const ttrpgRows = await ctx.pool.query(
      "SELECT resource_type, metadata FROM ttrpg_publication_contexts WHERE book_id = $1 AND user_id = $2",
      [res.workId, ctx.userId],
    );
    expect(ttrpgRows.rowCount).toBe(1);
    expect(ttrpgRows.rows[0].resource_type).toBe("core-rulebook");
  });

  it("registers multi-file Music albums and multi-file Audiobooks via folder scan without ingestion_groups", async () => {
    const musicLibId = await ctx.ctx.libraries.create({
      name: "Music Library",
      contentType: "music",
      storageLocationId: ctx.libraryStorageId,
    });
    const albumDir = path.join(ctx.ingestRoot, "KindOfBlue");
    await fs.mkdir(albumDir, { recursive: true });
    await fs.writeFile(
      path.join(albumDir, "01-so-what.mp3"),
      buildTaggedMp3("So What", {
        album: "Kind of Blue",
        artist: "Miles Davis",
        track: 1,
      }),
    );
    await fs.writeFile(
      path.join(albumDir, "02-freddie.mp3"),
      buildTaggedMp3("Freddie Freeloader", {
        album: "Kind of Blue",
        artist: "Miles Davis",
        track: 2,
      }),
    );

    const scan = await ctx.ctx.intake.scanDirectory({
      userId: ctx.userId,
      libraryId: musicLibId,
      storageLocationId: ctx.ingestStorageId,
      relativePath: "KindOfBlue",
      options: { storageMode: "reference" },
    });
    expect(scan.discovered).toBe(2);
    expect(scan.registered).toBe(2);

    const albums = await ctx.pool.query(
      `SELECT a.id, count(t.id)::int tracks
       FROM albums a JOIN music_tracks t ON t.album_id = a.id
       WHERE a.title = 'Kind of Blue' GROUP BY a.id`,
    );
    expect(albums.rowCount).toBe(1);
    expect(albums.rows[0].tracks).toBe(2);

    // Repeated scan skips unchanged files quickly
    const repeatScan = await ctx.ctx.intake.scanDirectory({
      userId: ctx.userId,
      libraryId: musicLibId,
      storageLocationId: ctx.ingestStorageId,
      relativePath: "KindOfBlue",
      options: { storageMode: "reference" },
    });
    expect(repeatScan.skipped).toBe(2);
    expect(repeatScan.registered).toBe(0);
  });

  it("registers Movies and multi-episode TV files through the same lightweight path", async () => {
    const movieLibId = await ctx.ctx.libraries.create({
      name: "Movies",
      contentType: "movies",
      storageLocationId: ctx.libraryStorageId,
    });
    const tvLibId = await ctx.ctx.libraries.create({
      name: "Television",
      contentType: "tv",
      storageLocationId: ctx.libraryStorageId,
    });

    const moviePath = path.join(tempDir, "Arrival (2016).avi");
    const tvPath = path.join(tempDir, "Andor S01E01E02 Kassa.avi");
    await fs.writeFile(moviePath, buildAvi(19));
    await fs.writeFile(tvPath, buildAvi(47));

    const movieRes = await ctx.ctx.intake.registerFile({
      userId: ctx.userId,
      libraryId: movieLibId,
      sourceKind: "upload",
      localFullPath: moviePath,
      originalFilename: "Arrival (2016).avi",
    });
    expect(movieRes.outcome).toBe("registered");
    expect(movieRes.workType).toBe("movie");

    const tvRes = await ctx.ctx.intake.registerFile({
      userId: ctx.userId,
      libraryId: tvLibId,
      sourceKind: "upload",
      localFullPath: tvPath,
      originalFilename: "Andor S01E01E02 Kassa.avi",
    });
    expect(tvRes.outcome).toBe("registered");
    expect(tvRes.workType).toBe("tv_episode");
    const eps = await ctx.pool.query(
      `SELECT count(*)::int n FROM tv_episodes ep JOIN tv_shows sh ON sh.id = ep.show_id WHERE sh.title = 'Andor'`,
    );
    expect(eps.rows[0].n).toBe(2);
  });

  it("exposes user-facing Import Activity to ordinary users without admin access and supports custom presets", async () => {
    // Record an import activity entry for the ordinary user
    await ctx.ctx.intake.activity.record({
      userId: memberUserId,
      sourceKind: "upload",
      filename: "my-novel.epub",
      module: "books",
      outcome: "registered",
      title: "My Novel",
    });

    // Ordinary user sees ONLY their own activity, never admin's entries
    const actRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/intake/activity",
      headers: { cookie: memberCookie },
    });
    expect(actRes.statusCode).toBe(200);
    const entries = actRes.json().data as Array<{
      userId: string;
      filename: string;
      outcome: string;
    }>;
    expect(entries.length).toBeGreaterThanOrEqual(1);
    expect(entries.every((e) => e.userId === memberUserId)).toBe(true);
    expect(entries.some((e) => e.filename === "my-novel.epub")).toBe(true);

    // Custom preset CRUD
    const presetId = `custom-${randomUUID().slice(0, 8)}`;
    const saveRes = await ctx.app.inject({
      method: "PUT",
      url: `/api/v1/intake/presets/${presetId}`,
      headers: {
        cookie: ctx.cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "My Reference Preset",
        options: { storageMode: "reference", duplicateHandling: "skip" },
      },
    });
    expect(saveRes.statusCode).toBe(200);

    const listRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/intake/presets",
      headers: { cookie: ctx.cookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect(
      (listRes.json().data as Array<{ id: string }>).some(
        (p) => p.id === presetId,
      ),
    ).toBe(true);

    const delRes = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/intake/presets/${presetId}`,
      headers: {
        cookie: ctx.cookie,
        origin: "http://localhost:5173",
      },
    });
    expect(delRes.statusCode).toBe(200);
  });
});

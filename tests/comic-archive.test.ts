import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import JSZip from "jszip";
import { and, eq, inArray } from "drizzle-orm";
import { buildApp } from "../src/server/http/app.js";
import { testDatabaseUrl } from "./helpers/test-database.js";
import { ensureTestUser } from "./helpers/test-user.js";
import * as s from "../src/server/db/schema.js";
import { PERMISSIONS as P } from "../src/shared/permissions.js";
import { registerComicFile } from "../src/server/modules/comics/registration.js";
import {
  runComicArchiveJob,
  previewArchive,
  queueArchive,
} from "../src/server/modules/comics/archive-operations.js";
import { buildRar4, build7z } from "./fixtures/archives/build-archive.js";

describe("Managed comic archives", () => {
  let built: Awaited<ReturnType<typeof buildApp>>,
    folder: string,
    user: string,
    authorization: string,
    cookie: string;
  const storage = randomUUID(),
    role = randomUUID(),
    name = "ar" + randomUUID().slice(0, 8);
  const xml =
    '<ComicInfo custom="keep"><Title foo="bar">Embedded</Title><Extra v="4"/><Pages><Page Image="0" Type="FrontCover" Mystery="xyz"/></Pages></ComicInfo>';
  const hash = (bytes: Buffer) =>
    createHash("sha256").update(bytes).digest("hex");
  const request = (url: string) =>
    built.app.inject({ url, headers: { cookie } });
  const external = (url: string) =>
    built.app.inject({ url, headers: { authorization } });
  beforeAll(async () => {
    process.env.ARCHIVE_READER_PATH ??=
      process.platform === "win32"
        ? path.resolve(".cache/archive-reader/windows/7z.exe")
        : "/usr/local/bin/7zz";
    folder = await fs.mkdtemp(path.join(os.tmpdir(), "comic-archive-"));
    Object.assign(process.env, {
      NODE_ENV: "test",
      SESSION_SECRET: randomUUID(),
      STORAGE_ROOT: folder,
      DATABASE_URL: testDatabaseUrl(),
    });
    built = await buildApp({ rateLimitMax: 1200 });
    const { db, files, clientCredentials } = built.ctx;
    await db.insert(s.roles).values({ id: role, name });
    const permissions = await db
      .select()
      .from(s.permissions)
      .where(
        inArray(s.permissions.key, [
          P.COMICS_READ,
          P.COMICS_WRITE,
          P.FILES_STREAM,
          P.DOWNLOADS_MANAGE,
          P.STORAGE_WRITE,
          P.INGEST_WRITE,
          P.JOBS_ENQUEUE,
        ]),
      );
    await db
      .insert(s.rolePermissions)
      .values(permissions.map((p) => ({ roleId: role, permissionId: p.id })));
    const email = name + "@example.test";
    user = await ensureTestUser(db, email, { roleId: role });
    const login = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "password123" },
    });
    cookie = login.headers["set-cookie"] as string;
    const pass = await clientCredentials.createForUser(user, name, {
      clientType: "opds",
      label: "reader",
    });
    authorization =
      "Basic " + Buffer.from(name + ":" + pass.appPassword).toString("base64");
    const location = {
      id: storage,
      name,
      rootPath: folder,
      kind: "managed" as const,
    };
    await db.insert(s.storageLocations).values(location);
    files.getStorageService().register(location);
  }, 30000);
  afterAll(async () => {
    await built?.app.close();
    if (folder) await fs.rm(folder, { force: true, recursive: true });
  });
  async function fixture(format: string) {
    const { db, files } = built.ctx;
    const png = async (width: number, height: number, color: string) =>
      sharp({ create: { width, height, channels: 3, background: color } })
        .png()
        .toBuffer();
    const wide = await png(960, 320, "#b65a30");
    const members = {
      "Art/10 wide.png": wide,
      "Art/02 #.png": await png(240, 320, "#315478"),
      "Art/1.png": await png(200, 300, "#f4bb49"),
      "ComicInfo.xml": Buffer.from(xml),
      "notes.txt": Buffer.from(randomUUID()),
    };
    const zip = new JSZip();
    for (const [key, body] of Object.entries(members)) zip.file(key, body);
    const original =
      format === "cbr"
        ? buildRar4(members)
        : format === "cb7"
          ? await build7z(members)
          : await zip.generateAsync({ type: "nodebuffer" });
    const relativePath = randomUUID() + "." + format;
    const full = path.join(folder, relativePath);
    await fs.writeFile(full, original);
    const title = "Manual " + relativePath;
    const { workId: comicId, representationId: rep } = await registerComicFile(
      db,
      files,
      {
        format,
        userId: user,
        file: {
          storageLocationId: storage,
          relativePath,
          size: original.length,
          checksum: hash(original),
        },
        metadata: { title, authors: [], comicInfoJson: { title: "Embedded" } },
        pageCount: 3,
        duplicateHandling: "skip",
      },
    );
    const web = "/api/v1/comics/" + comicId + "/representations/" + rep;
    const base = "/api/opds/comics/" + comicId + "/" + rep;
    const preview = () => previewArchive(built.ctx, user, comicId, rep);
    const enqueue = async (archiveAction: string) => {
      const state = await preview();
      const id = await queueArchive(built.ctx, user, {
        comicId,
        representationId: rep,
        archiveAction,
        preview: state.preview,
      });
      const job = await db.query.jobRuns.findFirst({
        where: eq(s.jobRuns.id, id),
      });
      return async (signal = new AbortController().signal) =>
        runComicArchiveJob(
          built.ctx,
          { ...job!.payload, feyloreJobId: id },
          signal,
        );
    };
    return {
      rep,
      comicId,
      web,
      base,
      original,
      title,
      full,
      members,
      preview,
      enqueue,
    };
  }

  it("persists representation reader preferences through the membership-authorized API", async () => {
    const f = await fixture("cbz");
    const url = f.web + "/reader-preferences";
    const saved = await built.app.inject({
      method: "PUT",
      url,
      headers: { cookie, "content-type": "application/json" },
      payload: {
        preferences: {
          v: 1,
          fontMode: "default",
          fontFamilyId: null,
          comicDirection: "rtl",
          comicLayout: "continuous_vertical",
        },
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data.preferences).toMatchObject({
      comicDirection: "rtl",
      comicLayout: "continuous_vertical",
    });
    const loaded = await request(url);
    expect(loaded.statusCode).toBe(200);
    expect(loaded.json().data.preferences).toMatchObject({
      comicDirection: "rtl",
      comicLayout: "continuous_vertical",
    });
    const otherEmail = `comic-reader-other-${randomUUID()}@example.test`;
    const otherUser = await ensureTestUser(built.ctx.db, otherEmail, {
      roleId: role,
    });
    const otherLogin = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: otherEmail, password: "password123" },
    });
    const missingMembership = await built.app.inject({
      url,
      headers: { cookie: otherLogin.headers["set-cookie"] as string },
    });
    expect(missingMembership.statusCode).toBe(404);
    await built.ctx.db.delete(s.users).where(eq(s.users.id, otherUser));
  });
  for (const format of ["cbz", "cbr", "cb7"]) {
    it(
      "serves corrected " + format + " images and preserves all source members",
      async () => {
        const f = await fixture(format);
        const { ctx } = built;
        const state = await f.preview();
        expect(state.xml).toContain(f.title);
        expect(state.xml).toContain('Mystery="xyz"');
        expect(state.xml).toContain('foo="bar"');
        expect(state.xml).toContain('<Extra v="4"');
        expect((await request(f.web + "/archive/comicinfo.xml")).body).toBe(
          state.xml,
        );
        await ctx.comics.updatePageCorrectionsForUser(user, f.comicId, f.rep, {
          order: [2, 0, 1],
          excludedPageIndices: [1],
          manualCoverPageIndex: 2,
          edits: [
            {
              index: 2,
              split: "rtl",
              rotation: 180,
              crop: { top: 10, bottom: 0, left: 0, right: 0 },
            },
          ],
        });
        const manifest = await ctx.comics.getPageManifest(
          user,
          f.comicId,
          f.rep,
        );
        expect(manifest.pages.map((p) => p.pageIndex)).toEqual([
          2, 100002, 0, 1,
        ]);
        expect(manifest.pages.slice(0, 2).map((p) => p.splitHalf)).toEqual([
          "right",
          "left",
        ]);
        const feed = await external(
          "/api/opds/v1/comics?q=" + encodeURIComponent(f.title),
        );
        expect(feed.body).toContain('pse:count="3"');
        const web = await request(f.web + "/pages/2");
        expect(web.statusCode, web.statusCode === 200 ? "" : web.body).toBe(
          200,
        );
        expect(await sharp(web.rawPayload).metadata()).toMatchObject({
          width: 480,
          height: 288,
        });
        expect((await external(f.base + "/pages/0")).rawPayload).toEqual(
          web.rawPayload,
        );
        expect((await external(f.base + "/pages/2")).rawPayload).toEqual(
          f.members["Art/1.png"],
        );
        expect(
          (await external(f.base + "/original." + format)).rawPayload,
        ).toEqual(f.original);
        const locator = {
          resourceFingerprint: manifest.pages[0]!.resourceFingerprint,
          contentRevision: manifest.contentRevision,
          type: "page" as const,
          pageIndex: 2,
          href: "page:3",
          totalProgression: 1 / 3,
        };
        await ctx.readingProgress.setProgress(user, f.rep, { locator });
        await ctx.userState.createBookmark(user, "comic", f.comicId, {
          locator,
          representationId: f.rep,
        });
        const run = await f.enqueue(format === "cbz" ? "write" : "convert");
        const [, concurrent] = await Promise.all([
          run(),
          request(f.web + "/pages/2"),
        ]);
        expect(concurrent.rawPayload).toEqual(web.rawPayload);
        await run();
        const comic = await ctx.comics.getForUser(user, f.comicId);
        expect(comic.representations).toHaveLength(format === "cbz" ? 1 : 2);
        const rep = comic.representations.find((r) => r.format === "cbz")!.id;
        const archive = await external(
          "/api/opds/comics/" + f.comicId + "/" + rep + "/original.cbz",
        );
        const output = await JSZip.loadAsync(archive.rawPayload, {
          checkCRC32: true,
        });
        for (const [key, bytes] of Object.entries(f.members))
          if (key !== "ComicInfo.xml" || format !== "cbz")
            expect(await output.file(key)!.async("nodebuffer")).toEqual(bytes);
        if (format === "cbz")
          expect(await output.file("ComicInfo.xml")!.async("string")).toBe(
            state.xml,
          );
        expect(
          (await ctx.readingProgress.getProgress(user, rep))?.locator.pageIndex,
        ).toBe(2);
        const marks = await ctx.userState.listBookmarks(
          user,
          "comic",
          f.comicId,
        );
        expect(marks).toHaveLength(1);
        const mapped = await ctx.comics.getPageManifest(user, f.comicId, rep);
        expect(
          mapped.pages.find(
            (p) =>
              p.resourceFingerprint === marks[0]!.locator.resourceFingerprint,
          )?.pageIndex,
        ).toBe(2);
        if (rep !== f.rep) {
          expect(
            comic.representations.find((item) => item.id === rep)?.equivalentId,
          ).toBe(f.rep);
          await ctx.readingProgress.setProgress(user, rep, {
            locator: {
              ...locator,
              pageIndex: 0,
              resourceFingerprint: mapped.pages[2]!.resourceFingerprint,
            },
          });
          expect(
            (await ctx.readingProgress.getProgress(user, f.rep))?.locator
              .pageIndex,
          ).toBe(0);
          expect(
            await ctx.readingProgress.listProgressForWork(
              user,
              "comic",
              f.comicId,
            ),
          ).toHaveLength(1);
        }
        expect(
          (await ctx.comics.getPage(user, f.comicId, rep, 2)).body,
        ).toEqual(web.rawPayload);
        if (format === "cbz") {
          await (
            await f.enqueue("restore")
          )();
          expect((await external(f.base + "/original.cbz")).rawPayload).toEqual(
            f.original,
          );
        }
        expect(await fs.readFile(f.full)).toEqual(f.original);
      },
      120000,
    );
  }
  it("rejects cancelled, read-only and changed sources without publication", async () => {
    const f = await fixture("cbz");
    const run = await f.enqueue("write");
    const controller = new AbortController();
    controller.abort();
    await expect(run(controller.signal)).rejects.toThrow();
    expect(await fs.readFile(f.full)).toEqual(f.original);
    await built.ctx.db
      .update(s.storageLocations)
      .set({ processingEnabled: false })
      .where(eq(s.storageLocations.id, storage));
    expect((await f.preview()).actions).toEqual([]);
    await expect(run()).rejects.toThrow();
    await built.ctx.db
      .update(s.storageLocations)
      .set({ processingEnabled: true })
      .where(eq(s.storageLocations.id, storage));
    await built.ctx.db
      .update(s.comics)
      .set({ title: "Changed after preview" })
      .where(eq(s.comics.id, f.comicId));
    await expect(run()).rejects.toThrow("changed");
    expect(await fs.readFile(f.full)).toEqual(f.original);
    expect(
      (await built.ctx.comics.getForUser(user, f.comicId)).representations,
    ).toHaveLength(1);
  });
  it("recovers after publication failure and checks worker rights again", async () => {
    const f = await fixture("cbz");
    const run = await f.enqueue("write");
    const failure = vi
      .spyOn(fs, "link")
      .mockRejectedValueOnce(Object.assign(new Error(), { code: "ENOSPC" }));
    try {
      await expect(run()).rejects.toThrow("Insufficient");
    } finally {
      failure.mockRestore();
    }
    expect((await f.preview()).interrupted).toBe(true);
    expect(await fs.readFile(f.full)).toEqual(f.original);
    await run();
    expect((await f.preview()).interrupted).toBe(false);
    const restore = await f.enqueue("restore");
    const { db } = built.ctx;
    const p = await db.query.permissions.findFirst({
      where: eq(s.permissions.key, P.STORAGE_WRITE),
    });
    await db
      .delete(s.rolePermissions)
      .where(
        and(
          eq(s.rolePermissions.roleId, role),
          eq(s.rolePermissions.permissionId, p!.id),
        ),
      );
    expect((await f.preview()).actions).toEqual([]);
    await expect(restore()).rejects.toThrow();
    expect(await fs.readFile(f.full)).toEqual(f.original);
  });
});

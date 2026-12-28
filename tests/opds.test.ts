import { describe, it, beforeAll, afterAll, expect } from "vitest";
import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { DOMParser } from "linkedom";
import { eq, and, inArray } from "drizzle-orm";
import { buildApp } from "../src/server/http/app.js";
import { testDatabaseUrl } from "./helpers/test-database.js";
import { ensureTestUser } from "./helpers/test-user.js";
import * as s from "../src/server/db/schema.js";
import { PERMISSIONS as P } from "../src/shared/permissions.js";
import { registerComicFile } from "../src/server/modules/comics/registration.js";
import { progressionType } from "../src/server/modules/opds/catalog.js";

describe("OPDS external access", () => {
  let built: Awaited<ReturnType<typeof buildApp>>,
    folder: string,
    user: string,
    other: string,
    authorization: string,
    second: string,
    credential: string,
    work: string,
    rep: string,
    original: Buffer,
    role: string;
  const name = "opds" + randomUUID().slice(0, 8);
  const lib = "/api/opds/v2/comics";
  const request = (
    url: string,
    auth = authorization,
    headers: Record<string, string> = {},
  ) => built.app.inject({ url, headers: { authorization: auth, ...headers } });
  const basic = (username: string, password: string) =>
    "Basic " + Buffer.from(username + ":" + password).toString("base64");
  const link = () => "/api/opds/comics/" + work + "/" + rep;
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2xkAAAAASUVORK5CYII=",
    "base64",
  );
  beforeAll(async () => {
    folder = await fs.mkdtemp(path.join(os.tmpdir(), "opds-"));
    Object.assign(process.env, {
      NODE_ENV: "test",
      SESSION_SECRET: randomUUID(),
      STORAGE_ROOT: folder,
      DATABASE_URL: testDatabaseUrl(),
    });
    built = await buildApp({ rateLimitMax: 1200 });
    const { db, files, clientCredentials } = built.ctx;
    role = randomUUID();
    await db.insert(s.roles).values({ id: role, name });
    const permissions = await db
      .select()
      .from(s.permissions)
      .where(
        inArray(s.permissions.key, [
          P.COMICS_READ,
          P.COMICS_WRITE,
          P.SHELVES_READ,
          P.FILES_STREAM,
          P.DOWNLOADS_MANAGE,
        ]),
      );
    await db
      .insert(s.rolePermissions)
      .values(permissions.map((p) => ({ roleId: role, permissionId: p.id })));
    user = await ensureTestUser(db, name + "@example.test", { roleId: role });
    other = await ensureTestUser(db, name + "b@example.test", { roleId: role });
    const pass = await clientCredentials.createForUser(user, name, {
      clientType: "opds",
      label: "reader",
    });
    credential = pass.id;
    authorization = basic(name, pass.appPassword);
    second = basic(
      name + "b",
      (
        await clientCredentials.createForUser(other, name + "b", {
          clientType: "opds",
          label: "other",
        })
      ).appPassword,
    );
    const location = {
      id: randomUUID(),
      name,
      rootPath: folder,
      kind: "managed" as const,
    };
    await db.insert(s.storageLocations).values(location);
    files.getStorageService().register(location);
    const zip = new JSZip();
    for (const n of [10, 2, 1])
      zip.file(
        "private-folder/" + n + ".png",
        Buffer.concat([png, Buffer.from([n])]),
      );
    original = await zip.generateAsync({ type: "nodebuffer" });
    await fs.writeFile(path.join(folder, "fixture.cbz"), original);
    const registered = await registerComicFile(db, files, {
      format: "cbz",
      userId: user,
      file: {
        storageLocationId: location.id,
        relativePath: "fixture.cbz",
        size: original.length,
        checksum: createHash("sha256").update(original).digest("hex"),
      },
      metadata: {
        title: "Sample & <Harbor>",
        series: "Harbor",
        seriesNumber: "1.5",
        authors: [],
      },
      pageCount: 3,
      duplicateHandling: "skip",
    });
    work = registered.workId;
    rep = registered.representationId;
    await built.ctx.comics.updatePageCorrectionsForUser(user, work, rep, {
      excludedPageIndices: [1],
      manualCoverPageIndex: 2,
    });
  }, 30000);
  afterAll(async () => {
    await built?.app.close();
    if (folder) await fs.rm(folder, { recursive: true, force: true });
  });
  it("challenges unauthenticated requests and rejects primary and wrong-protocol passwords", async () => {
    const response = await request(lib, "");
    expect(response.statusCode).toBe(401);
    expect(response.headers["www-authenticate"]).toContain("Basic");
    expect((await request(lib, basic(name, "password123"))).statusCode).toBe(
      401,
    );
    const other = await built.ctx.clientCredentials.createForUser(user, name, {
      clientType: "gpodder",
      label: "podcast",
    });
    expect(
      (await request(lib, basic(name, other.appPassword))).statusCode,
    ).toBe(401);
  });
  it("serves navigable Atom and JSON, scoped search, corrected streaming and exact downloads", async () => {
    const home = await request("/api/opds/v2");
    expect((await request("/api/opds/v2/")).statusCode).toBe(200);
    expect(home.statusCode, home.body).toBe(200);
    expect(home.json().navigation[0].title).toBe("Comics");
    const menu = await request(home.json().navigation[0].href);
    expect(menu.json().navigation.length).toBeGreaterThan(6);
    const runs = (await request(lib + "?view=series")).json().navigation;
    expect(runs[0].title).toContain("Harbor");
    expect((await request(runs[0].href)).body).toContain(work);
    for (const section of [
      "recent",
      "issues",
      "unread",
      "collections",
      "standalone",
      "orders",
    ]) {
      const result = await request(lib + "?view=" + section);
      expect(result.statusCode, result.body).toBe(200);
    }
    const feed = await request(lib + "?q=Harbor");
    expect(feed.statusCode, feed.body).toBe(200);
    const item = feed.json().publications[0];
    expect(item.metadata.identifier).toContain(work);
    expect(feed.body).not.toContain("private-folder");
    expect((await request(lib, second)).json().publications).toEqual([]);
    expect((await request(lib + "?view=series", second)).body).not.toContain(
      "Harbor",
    );
    const atom = await request("/api/opds/v1/comics");
    expect(atom.headers["content-type"]).toContain("application/atom+xml");
    const doc = new DOMParser().parseFromString(atom.body, "text/xml");
    expect(doc.querySelector("entry title")?.textContent).toBe(
      "Sample & <Harbor>",
    );
    const stream = doc.querySelector(
      'link[rel="http://vaemendis.net/opds-pse/stream"]',
    );
    expect(stream?.getAttribute("pse:count")).toBe("2");
    expect(stream?.getAttribute("href")).toContain("{pageNumber}");
    const cold = performance.now();
    expect((await request(link() + "/pages/0")).rawPayload.at(-1)).toBe(1);
    const warm = performance.now();
    expect((await request(link() + "/pages/0")).rawPayload.at(-1)).toBe(1);
    process.stdout.write(
      "OPDS page first/repeat ms " +
        Math.round(warm - cold) +
        "/" +
        Math.round(performance.now() - warm) +
        "\n",
    );
    expect((await request(link() + "/cover")).rawPayload.at(-1)).toBe(10);
    expect((await request(link() + "/pages/1")).rawPayload.at(-1)).toBe(10);
    expect((await request(link() + "/pages/2")).statusCode).toBe(404);
    for (const suffix of [
      "original.cbz",
      "cover",
      "manifest",
      "pages/0",
      "progression",
    ])
      expect((await request(link() + "/" + suffix, second)).statusCode).toBe(
        404,
      );
    expect((await request(link() + "/original.cbz")).rawPayload).toEqual(
      original,
    );
    const partial = await request(link() + "/original.cbz", authorization, {
      range: "bytes=0-5",
    });
    expect(partial.statusCode).toBe(206);
    expect(partial.rawPayload).toEqual(original.subarray(0, 6));
    expect((await request(link() + "/progression")).statusCode).toBe(204);
  });
  it("synchronizes user-owned progress with idempotent replays, stale rejection and intentional rereads", async () => {
    const url = link() + "/progression";
    const put = (
      index: number,
      time: number,
      href = link() + "/pages/" + index,
    ) =>
      built.app.inject({
        method: "PUT",
        url,
        headers: { authorization, "content-type": progressionType },
        payload: JSON.stringify({
          modified: new Date(time).toISOString(),
          device: { id: "reader", name: "Reader" },
          locator: {
            href,
            type: "image/png",
            locations: {
              position: index + 1,
              totalProgression: (index + 1) / 2,
            },
          },
        }),
      });
    const t = Date.now() - 5000;
    expect(
      (await put(1, t, link().replace(rep, randomUUID()) + "/pages/1"))
        .statusCode,
    ).toBe(422);
    const saved = await put(1, t);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().completed).toBe(true);
    expect((await put(1, t)).statusCode).toBe(200);
    expect((await put(0, t - 1)).statusCode).toBe(409);
    const progress = await built.ctx.readingProgress.getProgress(user, rep);
    expect(progress?.locator.pageIndex).toBe(2);
    expect(progress?.version).toBe(1);
    expect((await put(0, t + 1)).json().completed).toBe(false);
    expect((await request(url)).json().locator.locations.position).toBe(1);
    expect((await request(lib + "?view=continue")).body).toContain("Harbor");
    expect(await built.ctx.readingProgress.getProgress(other, rep)).toBeNull();
  });
  it("delivers original RAR and 7z even without renderable pages", async () => {
    const { db, files } = built.ctx;
    const storage = await db.query.storageLocations.findFirst({
      where: eq(s.storageLocations.name, name),
    });
    // Tiny archives containing text only. Neither can be advertised for PSE.
    for (const [format, encoded] of [
      [
        "cbr",
        "UmFyIRoHAQDFGjMyAwEAAON8rGgYAgIXBBekgwJuIwNbAAEJaGVsbG8udHh0RmV5bG9yZSBhcmNoaXZlIHJlYWRlcgoZsjo1AwUAAA==",
      ],
      [
        "cb7",
        "N3q8ryccAAQmn+x1FQAAAAAAAABGAAAAAAAAANo25kkBABBhcmNoaXZlIGZpeHR1cmUNCgABBAYAAQkVAAcLAQABISEBAAwRAAgKARKD6OEAAAUBGQwAAAAAAAAAAAAAAAARDQBhAC4AdAB4AHQAAAAVBgEAIAAAAAAA",
      ],
    ] as const) {
      const bytes = Buffer.from(encoded, "base64");
      const relativePath = "original." + format;
      await fs.writeFile(path.join(folder, relativePath), bytes);
      const registered = await registerComicFile(db, files, {
        format,
        userId: user,
        file: {
          storageLocationId: storage!.id,
          relativePath,
          size: bytes.length,
          checksum: createHash("sha256").update(bytes).digest("hex"),
        },
        metadata: { title: "Legacy " + format, authors: [] },
        pageCount: 0,
        duplicateHandling: "skip",
      });
      const url =
        "/api/opds/comics/" +
        registered.workId +
        "/" +
        registered.representationId +
        "/" +
        relativePath;
      const listing = await request(lib + "?q=Legacy+" + format);
      expect(listing.body).toContain(url);
      expect(listing.body).not.toContain("/manifest");
      expect((await request(url)).rawPayload).toEqual(bytes);
      await fs.unlink(path.join(folder, relativePath));
      expect((await request(url)).statusCode).toBe(404);
      expect((await request(lib + "?q=Legacy+" + format)).body).not.toContain(
        url,
      );
    }
  });
  it("keeps shared publications and synchronization preferences personal", async () => {
    const { db } = built.ctx;
    await db
      .insert(s.libraryMemberships)
      .values({ userId: other, targetType: "comic", targetId: work });
    expect((await request(link() + "/progression", second)).statusCode).toBe(
      204,
    );
    expect((await request(lib + "?view=continue", second)).body).not.toContain(
      "Harbor",
    );
    await db
      .insert(s.userPreferences)
      .values({ userId: user, progressSyncEnabled: false })
      .onConflictDoUpdate({
        target: s.userPreferences.userId,
        set: { progressSyncEnabled: false },
      });
    expect((await request(link() + "/progression")).statusCode).toBe(403);
    expect((await request(lib)).body).not.toContain("/progression");
    expect((await request("/api/opds/v1/comics")).body).not.toContain(
      "pse:lastRead",
    );
    expect((await request(lib, second)).body).toContain("/progression");
  });
  it("respects changed download capability and scopes shelves to owners", async () => {
    const { db } = built.ctx;
    const p = await db.query.permissions.findFirst({
      where: eq(s.permissions.key, P.DOWNLOADS_MANAGE),
    });
    await db
      .delete(s.rolePermissions)
      .where(
        and(
          eq(s.rolePermissions.roleId, role),
          eq(s.rolePermissions.permissionId, p!.id),
        ),
      );
    expect((await request(lib)).body).not.toContain("original.cbz");
    expect((await request(link() + "/original.cbz")).statusCode).toBe(403);
    expect((await request(link() + "/pages/0")).statusCode).toBe(200);
    const shelf = randomUUID();
    await db
      .insert(s.shelves)
      .values({ id: shelf, ownerUserId: user, name: "Private picks" });
    await db
      .insert(s.shelfItems)
      .values({ shelfId: shelf, subjectType: "comic", subjectId: work });
    expect((await request(lib + "?view=shelves")).body).toContain(
      "Private picks",
    );
    expect((await request(lib + "?view=shelf&id=" + shelf)).body).toContain(
      "Harbor",
    );
    expect((await request(lib + "?view=shelves", second)).body).not.toContain(
      "Private picks",
    );
  });
  it("limits reading orders to resolved memberships in the current private order", async () => {
    const { db } = built.ctx;
    const orderId = randomUUID(),
      revisionId = randomUUID(),
      orderEntryId = randomUUID();
    await db.insert(s.mediaOrders).values({
      id: orderId,
      portableId: randomUUID(),
      ownerUserId: user,
      currentRevisionNumber: 1,
    });
    await db.insert(s.mediaOrderRevisions).values({
      id: revisionId,
      orderId,
      revisionNumber: 1,
      name: "Harbor order",
    });
    await db
      .insert(s.mediaOrderEntries)
      .values({ id: orderEntryId, orderId, stableId: randomUUID() });
    await db.insert(s.mediaOrderRevisionEntries).values({
      id: randomUUID(),
      revisionId,
      orderEntryId,
      position: 1,
      content: {},
      resolution: "resolved",
      resolvedSubjectType: "comic",
      resolvedSubjectId: work,
    });
    const catalog = await request(lib + "?view=orders");
    expect(catalog.body).toContain("Harbor order");
    const href = catalog.json().navigation[0].href;
    expect((await request(href)).body).toContain(work);
    expect((await request(href, second)).body).not.toContain(work);
  });
  it("bounds catalog responses and concurrent cached reads", async () => {
    const { db } = built.ctx;
    const rows = await db.$client.query(
      `with fixture as (insert into comics(id,title,sort_title,slug) select 'q'||lpad(to_hex(i),5,'0'),'Scale '||i,'Scale '||i,'opds-scale-'||i from generate_series(1,5000) i returning id)
 insert into library_memberships(user_id,target_type,target_id) select $1,'comic',id from fixture`,
      [user],
    );
    expect(rows.rowCount).toBe(5000);
    const start = performance.now();
    const page = await request(lib + "?q=Scale");
    expect(page.json().navigation).toHaveLength(16);
    expect(page.json().publications).toEqual([]);
    expect(page.json().navigation[0].type).toBe("text/html");
    expect(page.body).not.toContain("opds-spec.org/acquisition");
    const next = page
      .json()
      .links.find((l: { rel: string }) => l.rel === "next");
    expect((await request(next.href)).json().navigation[0].href).not.toBe(
      page.json().navigation[0].href,
    );
    const elapsed = performance.now() - start;
    const reads = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        request(link() + "/pages/0", i % 2 ? authorization : second),
      ),
    );
    expect(reads.every((r) => r.statusCode === 200)).toBe(true);
    process.stdout.write(
      [
        "OPDS 5000 works, two pages ms",
        Math.round(elapsed),
        "eight concurrent warm page reads ms",
        Math.round(performance.now() - start - elapsed),
      ].join(" ") + "\n",
    );
  });
  it("rechecks membership before cached page access and rejects revoked credentials", async () => {
    const { db, clientCredentials } = built.ctx;
    const p = await db.query.permissions.findFirst({
      where: eq(s.permissions.key, P.FILES_STREAM),
    });
    await db
      .delete(s.rolePermissions)
      .where(
        and(
          eq(s.rolePermissions.roleId, role),
          eq(s.rolePermissions.permissionId, p!.id),
        ),
      );
    expect((await request(link() + "/pages/0")).statusCode).toBe(403);
    expect((await request(lib + "?q=Harbor")).body).not.toContain("/manifest");
    await db
      .insert(s.rolePermissions)
      .values({ roleId: role, permissionId: p!.id });
    await db
      .delete(s.libraryMemberships)
      .where(
        and(
          eq(s.libraryMemberships.userId, user),
          eq(s.libraryMemberships.targetId, work),
        ),
      );
    expect((await request(link() + "/pages/0")).statusCode).toBe(404);
    await clientCredentials.revokeForUser(user, credential);
    expect((await request(lib)).statusCode).toBe(401);
  });
});

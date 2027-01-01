import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/server/http/app.js";
import { createPool } from "../src/server/db/client.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import { hash } from "@node-rs/argon2";
import { generateId } from "../src/server/security/crypto.js";
import * as schema from "../src/server/db/schema.js";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
const describePg = TEST_DB_URL ? describe : describe.skip;

// Minimal valid 1x1 PNG (67 bytes) for synthetic map/hero/emblem fixture tests
const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex",
);

describePg("Universes maturity acceptance (Module 12)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let storageDir: string;
  let ownerCookie: string;
  let ownerId: string;
  let viewerCookie: string;
  let outsiderCookie: string;

  async function loginAs(email: string, password: string): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "content-type": "application/json" },
      payload: { email, password },
    });
    expect(res.statusCode).toBe(200);
    const raw = res.headers["set-cookie"];
    const first = Array.isArray(raw) ? raw[0] : raw;
    expect(first).toBeTruthy();
    return first!.split(";")[0]!;
  }

  async function createUser(
    email: string,
    username: string,
    displayName: string,
    password: string,
    roleName: string,
  ): Promise<{ id: string; cookie: string }> {
    const passwordHash = await hash(password);
    const id = generateId();
    await ctx.db.insert(schema.users).values({
      id,
      email,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "7026",
      profileHandle: username,
      displayName,
      passwordHash,
    });
    const role = await ctx.db.query.roles.findFirst({
      where: eq(schema.roles.name, roleName),
    });
    expect(role).toBeTruthy();
    await ctx.db
      .insert(schema.userRoles)
      .values({ userId: id, roleId: role!.id });
    const cookie = await loginAs(email, password);
    return { id, cookie };
  }

  function multipartImage(filename: string, data: Buffer) {
    const boundary = `----FeyloreBoundary${Date.now()}`;
    const header = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`,
    );
    const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
    return {
      boundary,
      payload: Buffer.concat([header, data, footer]),
    };
  }

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-universes-test-"),
    );
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.STORAGE_ROOT = storageDir;
    process.env.NODE_ENV = "test";
    const migrationPool = createPool(TEST_DB_URL!);
    try {
      await applyStartupMigrations(migrationPool);
    } finally {
      await migrationPool.end();
    }

    const built = await buildApp({ rateLimitMax: 5000 });
    app = built.app;
    ctx = built.ctx;

    const owner = await createUser(
      `uni-owner-${Date.now()}@test.local`,
      `uniowner${Date.now()}`,
      "Universe Curator",
      "UniversePass123!",
      ROLE_NAMES.ADMIN,
    );
    ownerId = owner.id;
    ownerCookie = owner.cookie;

    const viewer = await createUser(
      `uni-viewer-${Date.now()}@test.local`,
      `univiewer${Date.now()}`,
      "Shared Viewer",
      "UniversePass123!",
      ROLE_NAMES.ADMIN,
    );
    viewerCookie = viewer.cookie;

    const outsider = await createUser(
      `uni-outsider-${Date.now()}@test.local`,
      `unioutsider${Date.now()}`,
      "Outsider",
      "UniversePass123!",
      ROLE_NAMES.MEMBER,
    );
    outsiderCookie = outsider.cookie;
  });

  afterAll(async () => {
    if (app) await app.close();
    if (storageDir) {
      await fs.rm(storageDir, { recursive: true, force: true });
    }
  });

  it("supports all 5 representative Universes, progressive disclosure, lossless Shelf conversion, and cross-domain integration", async () => {
    // Seed cross-domain works for owner
    const createBook = async (title: string, author: string, genre: string) => {
      const r = await app.inject({
        method: "POST",
        url: "/api/v1/books",
        headers: { cookie: ownerCookie },
        payload: { title, authors: [author], genres: [genre] },
      });
      expect(r.statusCode).toBe(201);
      return r.json().data as { id: string; slug: string };
    };

    const tog1 = await createBook(
      "Throne of Glass",
      "Sarah J. Maas",
      "Fantasy",
    );
    const tog5 = await createBook(
      "Empire of Storms",
      "Sarah J. Maas",
      "Fantasy",
    );
    const tog6 = await createBook("Tower of Dawn", "Sarah J. Maas", "Fantasy");
    const pjo1 = await createBook(
      "The Lightning Thief",
      "Rick Riordan",
      "Mythology",
    );
    const swBook = await createBook(
      "Heir to the Empire",
      "Timothy Zahn",
      "Sci-Fi",
    );
    const crBook = await createBook(
      "Vox Machina Origins",
      "Matthew Mercer",
      "Fantasy",
    );

    // Seed Movie & Comic & TV Show directly for Marvel / Star Wars / Riordanverse
    const movieId = "mv" + generateId().replace(/-/g, "").slice(0, 4);
    await ctx.db.insert(schema.movies).values({
      id: movieId,
      slug: `avengers-${movieId}`,
      slugStatus: "canonical",
      title: "The Avengers",
      releaseDate: "2012-05-04",
    });
    await ctx.libraryMembership.add(ownerId, "movie", movieId);

    const comicId = "cm" + generateId().replace(/-/g, "").slice(0, 4);
    await ctx.db.insert(schema.comics).values({
      id: comicId,
      slug: `amazing-spider-man-1-${comicId}`,
      title: "Amazing Spider-Man #1",
      sortTitle: "Amazing Spider-Man 1",
      releaseDate: "1963-03-01",
    });
    await ctx.libraryMembership.add(ownerId, "comic", comicId);

    const tvId = "tv" + generateId().replace(/-/g, "").slice(0, 4);
    await ctx.db.insert(schema.tvShows).values({
      id: tvId,
      slug: `legend-of-vox-machina-${tvId}`,
      slugStatus: "canonical",
      title: "The Legend of Vox Machina",
      premiereDate: "2022-01-28",
    });
    await ctx.libraryMembership.add(ownerId, "show", tvId);

    // Create canonical relationship: Riordanverse Book -> Movie adaptation (does NOT auto-equate completion)
    const pjoMovieId = "pm" + generateId().replace(/-/g, "").slice(0, 4);
    await ctx.db.insert(schema.movies).values({
      id: pjoMovieId,
      slug: `lightning-thief-film-${pjoMovieId}`,
      slugStatus: "canonical",
      title: "Percy Jackson & the Olympians: The Lightning Thief",
      releaseDate: "2010-02-12",
    });
    await ctx.libraryMembership.add(ownerId, "movie", pjoMovieId);
    await ctx.db.insert(schema.creativeWorkRelationships).values({
      id: generateId(),
      sourceType: "movie",
      sourceId: pjoMovieId,
      targetType: "book",
      targetId: pjo1.id,
      relationshipType: "adapted_from",
    });

    // 1. Throne of Glass — Small Universe (progressive disclosure + tandem reading order + map)
    const togRes = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: { cookie: ownerCookie },
      payload: {
        name: "Throne of Glass",
        description: "Small Universe around Erilea.",
        kind: "universe",
        scope: "global",
        visibility: "shared",
      },
    });
    expect(togRes.statusCode).toBe(200);
    const togId = togRes.json().data.id as string;

    for (const b of [tog1, tog5, tog6]) {
      await app.inject({
        method: "POST",
        url: `/api/v1/shelves/${togId}/items`,
        headers: { cookie: ownerCookie },
        payload: { subjectType: "book", subjectId: b.id },
      });
    }

    // Small Universe with no Orders, World, or Community hides those tabs automatically!
    const smallOverview = await app.inject({
      method: "GET",
      url: `/api/v1/universes/${togId}/overview`,
      headers: { cookie: ownerCookie },
    });
    expect(smallOverview.statusCode).toBe(200);
    const smallTabs = smallOverview.json().data.tabs as Array<{
      tab: string;
      visible: boolean;
    }>;
    expect(smallTabs.find((t) => t.tab === "overview")?.visible).toBe(true);
    expect(smallTabs.find((t) => t.tab === "collection")?.visible).toBe(true);
    expect(smallTabs.find((t) => t.tab === "orders")?.visible).toBe(false);
    expect(smallTabs.find((t) => t.tab === "world")?.visible).toBe(false);
    expect(smallTabs.find((t) => t.tab === "community")?.visible).toBe(false);

    // Customize presentation profile + upload Hero & Emblem + add Erilea Map & Tandem Reading Order
    const profilePatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/universes/${togId}/profile`,
      headers: { cookie: ownerCookie },
      payload: {
        portableId: "throne-of-glass",
        tagline: "Explore the world of Erilea",
        accentColor: "#73988D",
        featuredPlaylists: [
          {
            kind: "external",
            name: "Reading in Erilea",
            url: "https://example.org/erilea-playlist",
            description: "Atmospheric fantasy reading soundtrack",
          },
        ],
      },
    });
    expect(profilePatch.statusCode).toBe(200);

    const heroUpload = multipartImage("erilea-hero.png", TINY_PNG);
    const heroRes = await app.inject({
      method: "POST",
      url: `/api/v1/universes/${togId}/hero`,
      headers: {
        cookie: ownerCookie,
        "content-type": `multipart/form-data; boundary=${heroUpload.boundary}`,
      },
      payload: heroUpload.payload,
    });
    expect(heroRes.statusCode).toBe(200);
    const heroFileId = heroRes.json().data.heroFileId as string;
    expect(heroFileId).toBeTruthy();

    // Authorized asset fetch works for owner and shared member; switching to private immediately returns 403 for outsider
    const assetOk = await app.inject({
      method: "GET",
      url: `/api/v1/universes/assets/${heroFileId}`,
      headers: { cookie: ownerCookie },
    });
    expect(assetOk.statusCode).toBe(200);
    await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${togId}`,
      headers: { cookie: ownerCookie },
      payload: { visibility: "private" },
    });
    const assetDenied = await app.inject({
      method: "GET",
      url: `/api/v1/universes/assets/${heroFileId}`,
      headers: { cookie: outsiderCookie },
    });
    expect(assetDenied.statusCode).toBe(403);
    await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${togId}`,
      headers: { cookie: ownerCookie },
      payload: { visibility: "shared" },
    });

    // Add World Map + upload map image
    const mapRes = await app.inject({
      method: "POST",
      url: `/api/v1/universes/${togId}/maps`,
      headers: { cookie: ownerCookie },
      payload: {
        name: "Map of Erilea",
        mapType: "world",
        region: "Erilea",
        spoilerNote: "Contains late-series borders",
        isFeatured: true,
      },
    });
    expect(mapRes.statusCode).toBe(201);
    const mapId = mapRes.json().data.id as string;

    const mapImg = multipartImage("erilea-map.png", TINY_PNG);
    const mapImgRes = await app.inject({
      method: "POST",
      url: `/api/v1/universes/${togId}/maps/${mapId}/image`,
      headers: {
        cookie: ownerCookie,
        "content-type": `multipart/form-data; boundary=${mapImg.boundary}`,
      },
      payload: mapImg.payload,
    });
    expect(mapImgRes.statusCode).toBe(200);
    expect(mapImgRes.json().data.fileId).toBeTruthy();

    // Create Tandem Reading Order with parallel group + chapter segment
    const tandemOrderRes = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      headers: { cookie: ownerCookie },
      payload: {
        name: "Throne of Glass Tandem Read",
        type: "recommended",
        shelfId: togId,
        entries: [
          {
            id: "tog-1",
            title: "Throne of Glass",
            domain: "book",
          },
          {
            id: "eos-part-1",
            title: "Empire of Storms",
            domain: "book",
            group: { id: "tandem-1", name: "Tandem Part 1", mode: "parallel" },
            segment: {
              kind: "chapters",
              label: "Chapters 1–5",
              start: "1",
              end: "5",
            },
          },
          {
            id: "tod-part-1",
            title: "Tower of Dawn",
            domain: "book",
            group: { id: "tandem-1", name: "Tandem Part 1", mode: "parallel" },
            segment: {
              kind: "chapters",
              label: "Chapters 1–4",
              start: "1",
              end: "4",
            },
          },
        ],
      },
    });
    expect(tandemOrderRes.statusCode).toBe(201);
    const tandemOrderId = tandemOrderRes.json().data.id as string;

    // Resolve entries & mark Book 1 finished -> verify Order progress summary advances to entry #2 and segment reports segmentAutoTracked: false
    await app.inject({
      method: "POST",
      url: `/api/v1/orders/${tandemOrderId}/entries/tog-1/resolve`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: 1, subjectType: "book", subjectId: tog1.id },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/orders/${tandemOrderId}/entries/eos-part-1/resolve`,
      headers: { cookie: ownerCookie },
      payload: { expectedRevision: 2, subjectType: "book", subjectId: tog5.id },
    });
    await ctx.db.insert(schema.workConsumptionRecords).values({
      id: generateId(),
      userId: ownerId,
      workType: "book",
      workId: tog1.id,
      status: "completed",
    });

    const progRes = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${tandemOrderId}/progress`,
      headers: { cookie: ownerCookie },
    });
    expect(progRes.statusCode).toBe(200);
    const prog = progRes.json().data;
    expect(prog.completedRequiredEntries).toBe(1);
    expect(prog.requiredEntries).toBe(3);
    expect(prog.nextEntry?.entryId).toBe("eos-part-1");
    expect(prog.nextEntry?.segmentLabel).toBe("Chapters 1–5");

    const orderDetailRes = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${tandemOrderId}`,
      headers: { cookie: ownerCookie },
    });
    const eosEntry = orderDetailRes.json().data.entries[1];
    expect(eosEntry.segment?.label).toBe("Chapters 1–5");
    expect(eosEntry.completion?.segmentAutoTracked).toBe(false);

    // Lossless Shelf <-> Universe conversion preserves profile, maps, orders, membership
    const toShelf = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${togId}`,
      headers: { cookie: ownerCookie },
      payload: { kind: "basic" },
    });
    expect(toShelf.statusCode).toBe(200);
    const backToUni = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${togId}`,
      headers: { cookie: ownerCookie },
      payload: { kind: "universe" },
    });
    expect(backToUni.statusCode).toBe(200);
    const restoredOverview = await app.inject({
      method: "GET",
      url: `/api/v1/universes/${togId}/overview`,
      headers: { cookie: ownerCookie },
    });
    expect(restoredOverview.statusCode).toBe(200);
    expect(restoredOverview.json().data.profile.tagline).toBe(
      "Explore the world of Erilea",
    );
    expect(restoredOverview.json().data.maps).toHaveLength(1);
    expect(restoredOverview.json().data.recommendedOrders).toHaveLength(1);
    expect(restoredOverview.json().data.totalItemCount).toBe(3);

    // 2. Marvel, 3. Star Wars, 4. Riordanverse, 5. Critical Role
    const createUni = async (name: string, tagline: string, accent: string) => {
      const s = await app.inject({
        method: "POST",
        url: "/api/v1/shelves",
        headers: { cookie: ownerCookie },
        payload: {
          name,
          kind: "universe",
          scope: "global",
          visibility: "shared",
        },
      });
      const id = s.json().data.id as string;
      await app.inject({
        method: "PATCH",
        url: `/api/v1/universes/${id}/profile`,
        headers: { cookie: ownerCookie },
        payload: { tagline, accentColor: accent },
      });
      return id;
    };

    const marvelId = await createUni(
      "Marvel",
      "Earth-616 comics and cinematic sagas",
      "#E11D48",
    );
    const marvelChild = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: { cookie: ownerCookie },
      payload: { name: "Infinity Saga", scope: "global", visibility: "shared" },
    });
    const marvelChildId = marvelChild.json().data.id as string;
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${marvelChildId}/items`,
      headers: { cookie: ownerCookie },
      payload: { subjectType: "movie", subjectId: movieId },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${marvelId}/items`,
      headers: { cookie: ownerCookie },
      payload: { subjectType: "comic", subjectId: comicId },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${marvelId}/children`,
      headers: { cookie: ownerCookie },
      payload: { childShelfId: marvelChildId },
    });

    // Metadata-generated Release Order Preview on Marvel (Comic 1963 before Movie 2012)
    const genRes = await app.inject({
      method: "POST",
      url: "/api/v1/orders/generate/preview",
      headers: { cookie: ownerCookie },
      payload: { shelfId: marvelId, mode: "release" },
    });
    expect(genRes.statusCode).toBe(200);
    const genData = genRes.json().data;
    expect(genData.entries.map((e: { title: string }) => e.title)).toEqual([
      "Amazing Spider-Man #1",
      "The Avengers",
    ]);

    const starWarsId = await createUni(
      "Star Wars",
      "Canon & Legends across the galaxy",
      "#2563EB",
    );
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${starWarsId}/items`,
      headers: { cookie: ownerCookie },
      payload: { subjectType: "book", subjectId: swBook.id },
    });

    const riordanId = await createUni(
      "The Riordanverse",
      "Greek, Roman, Egyptian, and Norse mythology",
      "#059669",
    );
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${riordanId}/items`,
      headers: { cookie: ownerCookie },
      payload: { subjectType: "book", subjectId: pjo1.id },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${riordanId}/items`,
      headers: { cookie: ownerCookie },
      payload: { subjectType: "movie", subjectId: pjoMovieId },
    });
    const rels = await app.inject({
      method: "GET",
      url: `/api/v1/universes/${riordanId}/relationships`,
      headers: { cookie: ownerCookie },
    });
    expect(rels.statusCode).toBe(200);
    expect(rels.json().data.length).toBeGreaterThanOrEqual(1);

    const critRoleId = await createUni(
      "Critical Role",
      "Campaigns across Exandria",
      "#7C3AED",
    );
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${critRoleId}/items`,
      headers: { cookie: ownerCookie },
      payload: { subjectType: "book", subjectId: crBook.id },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${critRoleId}/items`,
      headers: { cookie: ownerCookie },
      payload: { subjectType: "show", subjectId: tvId },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/universes/${critRoleId}/resources`,
      headers: { cookie: ownerCookie },
      payload: {
        name: "Critical Role Wiki",
        resourceType: "wiki",
        url: "https://criticalrole.fandom.com/",
      },
    });

    // Directory returns all 5 populated Universes with rich metadata
    const dirRes = await app.inject({
      method: "GET",
      url: "/api/v1/universes/directory",
      headers: { cookie: ownerCookie },
    });
    expect(dirRes.statusCode).toBe(200);
    const dirNames = (
      dirRes.json().data.items as Array<{ shelf: { name: string } }>
    ).map((c) => c.shelf.name);
    expect(dirNames).toEqual(
      expect.arrayContaining([
        "Throne of Glass",
        "Marvel",
        "Star Wars",
        "The Riordanverse",
        "Critical Role",
      ]),
    );
  });

  it("enforces privacy isolation, SSRF guards, disabled modules, inaccessible descendants, permission revocation, and YAML portability", async () => {
    // Create Universe owned by owner, shared with viewer
    const uniRes = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: { cookie: ownerCookie },
      payload: {
        name: "Portability Realm",
        description: "Testing privacy and YAML round-trip",
        kind: "universe",
        scope: "global",
        visibility: "shared",
      },
    });
    const uniId = uniRes.json().data.id as string;

    // Create a PRIVATE child shelf that viewer CANNOT view
    const secretChild = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: { cookie: ownerCookie },
      payload: {
        name: "Secret Curator Vault",
        scope: "global",
        visibility: "private",
      },
    });
    const secretChildId = secretChild.json().data.id as string;
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${uniId}/children`,
      headers: { cookie: ownerCookie },
      payload: { childShelfId: secretChildId },
    });

    // Add private book & private user annotation for owner (must NEVER leak to viewer)
    const privateBookRes = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: { cookie: ownerCookie },
      payload: { title: "Private Diary Tome", authors: ["Owner"] },
    });
    const privateBookId = privateBookRes.json().data.id as string;
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${uniId}/items`,
      headers: { cookie: ownerCookie },
      payload: { subjectType: "book", subjectId: privateBookId },
    });
    await ctx.db.insert(schema.userAnnotations).values({
      id: generateId(),
      userId: ownerId,
      subjectType: "book",
      subjectId: privateBookId,
      locatorJson: { chapter: 1 },
      note: "SUPER_PRIVATE_OWNER_NOTE",
    });

    // Add explicitly shared contribution with spoiler tied to privateBookId
    const contribRes = await app.inject({
      method: "POST",
      url: `/api/v1/universes/${uniId}/contributions`,
      headers: { cookie: ownerCookie },
      payload: {
        kind: "quote",
        title: "Opening quote",
        body: "Through love, all is possible.",
        spoilerSubjectType: "book",
        spoilerSubjectId: privateBookId,
      },
    });
    expect(contribRes.statusCode).toBe(201);

    // Viewer fetches overview: must NOT see Secret Curator Vault, Private Diary Tome, or SUPER_PRIVATE_OWNER_NOTE; spoiler MUST be hidden for viewer
    const viewerOverview = await app.inject({
      method: "GET",
      url: `/api/v1/universes/${uniId}/overview`,
      headers: { cookie: viewerCookie },
    });
    expect(viewerOverview.statusCode).toBe(200);
    const bodyText = JSON.stringify(viewerOverview.json().data);
    expect(bodyText).not.toContain("Secret Curator Vault");
    expect(bodyText).not.toContain("Private Diary Tome");
    expect(bodyText).not.toContain("SUPER_PRIVATE_OWNER_NOTE");
    expect(
      viewerOverview.json().data.communityHighlights[0].spoilerHiddenByProgress,
    ).toBe(true);

    // SSRF guard: private IP image import MUST be rejected
    const ssrfRes = await app.inject({
      method: "POST",
      url: `/api/v1/universes/${uniId}/hero/import`,
      headers: { cookie: ownerCookie },
      payload: {
        imageUrl: "https://127.0.0.1/secret.png",
        approved: true,
      },
    });
    expect(ssrfRes.statusCode).toBe(422);

    // Remote map image without explicit approval MUST be rejected
    const unapprovedMap = await app.inject({
      method: "POST",
      url: `/api/v1/universes/${uniId}/maps`,
      headers: { cookie: ownerCookie },
      payload: {
        name: "Unapproved Map",
        remoteImageUrl: "https://example.org/map.png",
        approveRemoteDownload: false,
      },
    });
    expect(unapprovedMap.statusCode).toBe(422);

    // Export YAML v1 -> verify no private data/IDs/paths leak -> preview & import create + merge
    await app.inject({
      method: "PATCH",
      url: `/api/v1/universes/${uniId}/profile`,
      headers: { cookie: ownerCookie },
      payload: {
        portableId: "portability-realm",
        tagline: "Portable Realm Tagline",
        accentColor: "#2563EB",
      },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/universes/${uniId}/resources`,
      headers: { cookie: ownerCookie },
      payload: {
        name: "Realm Wiki",
        resourceType: "wiki",
        url: "https://example.org/wiki",
      },
    });

    const exportRes = await app.inject({
      method: "GET",
      url: `/api/v1/universes/${uniId}/export`,
      headers: { cookie: ownerCookie },
    });
    expect(exportRes.statusCode).toBe(200);
    const yaml = exportRes.body;
    expect(yaml).toContain("schema_version: 1");
    expect(yaml).toContain("kind: universe");
    expect(yaml).toContain("id: portability-realm");
    expect(yaml).not.toContain("SUPER_PRIVATE_OWNER_NOTE");
    expect(yaml).not.toContain(ownerId);

    // Import preview + create as viewer
    const previewRes = await app.inject({
      method: "POST",
      url: "/api/v1/universes/import/preview",
      headers: { cookie: viewerCookie },
      payload: { yaml, mode: "create" },
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json().data.document.id).toBe("portability-realm");

    const importCreate = await app.inject({
      method: "POST",
      url: "/api/v1/universes/import",
      headers: { cookie: viewerCookie },
      payload: { yaml, mode: "create", approveRemoteAssets: false },
    });
    expect(importCreate.statusCode).toBe(201);
    const clonedUniId = importCreate.json().data.shelfId as string;
    expect(clonedUniId).not.toBe(uniId);

    // Revoke viewer's access by making the Universe private -> immediate 403 on overview & export
    const revokeRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${uniId}`,
      headers: { cookie: ownerCookie },
      payload: { visibility: "private" },
    });
    expect(revokeRes.statusCode).toBe(200);
    const afterRevoke = await app.inject({
      method: "GET",
      url: `/api/v1/universes/${uniId}/overview`,
      headers: { cookie: viewerCookie },
    });
    expect(afterRevoke.statusCode).toBe(403);
    const exportAfterRevoke = await app.inject({
      method: "GET",
      url: `/api/v1/universes/${uniId}/export`,
      headers: { cookie: viewerCookie },
    });
    expect(exportAfterRevoke.statusCode).toBe(403);

    // Disabled media domain check: disable video module -> movies disappear cleanly from overview
    const disabledMovieId = "dm" + generateId().replace(/-/g, "").slice(0, 4);
    await ctx.db.insert(schema.movies).values({
      id: disabledMovieId,
      slug: `hidden-film-${disabledMovieId}`,
      slugStatus: "canonical",
      title: "Hidden Video Film",
    });
    await ctx.libraryMembership.add(ownerId, "movie", disabledMovieId);
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${uniId}/items`,
      headers: { cookie: ownerCookie },
      payload: { subjectType: "movie", subjectId: disabledMovieId },
    });
    const beforeDisable = await app.inject({
      method: "GET",
      url: `/api/v1/universes/${uniId}/overview`,
      headers: { cookie: ownerCookie },
    });
    expect(beforeDisable.json().data.domainCounts.movie).toBe(1);
    const origModules = await ctx.systemSettings.getEnabledModules();
    try {
      await ctx.systemSettings.setEnabledModules(
        origModules.filter((m) => m !== "video"),
      );
      const afterDisable = await app.inject({
        method: "GET",
        url: `/api/v1/universes/${uniId}/overview`,
        headers: { cookie: ownerCookie },
      });
      expect(afterDisable.statusCode).toBe(200);
      expect(afterDisable.json().data.domainCounts.movie).toBeUndefined();
    } finally {
      await ctx.systemSettings.setEnabledModules(origModules);
    }

    // Overview latency sanity check (< 200 ms)
    const start = performance.now();
    const perfRes = await app.inject({
      method: "GET",
      url: `/api/v1/universes/${uniId}/overview`,
      headers: { cookie: ownerCookie },
    });
    const elapsed = performance.now() - start;
    expect(perfRes.statusCode).toBe(200);
    expect(elapsed).toBeLessThan(200);
  });

  it("supports 250-entry mixed-media & tandem Orders with completion, skip, bulk section state, revision survival, and user isolation", async () => {
    const bookRes = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: { cookie: ownerCookie },
      payload: {
        title: "Order Whole Book",
        authors: ["Author A"],
        genres: ["Fantasy"],
      },
    });
    expect(bookRes.statusCode).toBe(201);
    const wholeBook = bookRes.json().data as { id: string; slug: string };

    const segBookRes = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: { cookie: ownerCookie },
      payload: {
        title: "Order Tandem Book",
        authors: ["Author A"],
        genres: ["Fantasy"],
      },
    });
    expect(segBookRes.statusCode).toBe(201);
    const segBook = segBookRes.json().data as { id: string; slug: string };

    const shelfRes = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: { cookie: ownerCookie },
      payload: {
        name: "Large Order Universe",
        kind: "universe",
        scope: "global",
        visibility: "shared",
      },
    });
    expect(shelfRes.statusCode).toBe(200);
    const shelfId = shelfRes.json().data.id as string;

    // 250 entries: mixed whole-work, segment tandem, optional, repeated, and unresolved
    const entries = [
      {
        id: "stable-whole-1",
        title: "Order Whole Book",
        domain: "book",
        optional: false,
        identifiers: [],
        alternatives: [],
      },
      {
        id: "stable-seg-1",
        title: "Order Tandem Book (Part 1)",
        domain: "book",
        optional: false,
        group: { id: "g1", name: "Phase 1 Tandem", mode: "parallel" },
        segment: {
          label: "Chapters 1-10",
          kind: "chapters",
          start: "1",
          end: "10",
        },
        identifiers: [],
        alternatives: [],
      },
      {
        id: "stable-seg-2",
        title: "Order Tandem Book (Part 2)",
        domain: "book",
        optional: false,
        group: { id: "g1", name: "Phase 1 Tandem", mode: "parallel" },
        segment: {
          label: "Chapters 11-20",
          kind: "chapters",
          start: "11",
          end: "20",
        },
        identifiers: [],
        alternatives: [],
      },
      {
        id: "stable-opt-1",
        title: "Optional Side Story",
        domain: "book",
        optional: true,
        identifiers: [],
        alternatives: [],
      },
      ...Array.from({ length: 246 }, (_, idx) => ({
        id: `bulk-entry-${idx + 5}`,
        title: `Saga Entry ${idx + 5}`,
        domain: idx % 2 === 0 ? "book" : "movie",
        optional: false,
        group:
          idx < 10
            ? { id: "g2", name: "Phase 2", mode: "sequential" }
            : undefined,
        identifiers: [],
        alternatives: [],
      })),
    ];

    const createOrderRes = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      headers: { cookie: ownerCookie },
      payload: {
        name: "250-Entry Saga Order",
        type: "recommended",
        shelfId,
        entries,
      },
    });
    expect(createOrderRes.statusCode).toBe(201);
    const orderId = createOrderRes.json().data.id as string;

    // Resolve whole-work and both tandem segment entries to books
    const detail1 = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}?offset=0&limit=50`,
      headers: { cookie: ownerCookie },
    });
    expect(detail1.statusCode).toBe(200);
    expect(detail1.json().data.page.totalEntries).toBe(250);
    let rev = detail1.json().data.revision.number as number;

    for (const [eid, bid] of [
      ["stable-whole-1", wholeBook.id],
      ["stable-seg-1", segBook.id],
      ["stable-seg-2", segBook.id],
    ]) {
      const r = await app.inject({
        method: "POST",
        url: `/api/v1/orders/${orderId}/entries/${eid}/resolve`,
        headers: { cookie: ownerCookie },
        payload: {
          expectedRevision: rev,
          subjectType: "book",
          subjectId: bid,
        },
      });
      expect(r.statusCode).toBe(200);
      rev = r.json().data.revision as number;
    }

    // 1. Whole-work completion updates canonical work_reading_records
    const completeWhole = await app.inject({
      method: "PUT",
      url: `/api/v1/orders/${orderId}/entries/stable-whole-1/state`,
      headers: { cookie: ownerCookie },
      payload: { state: "completed" },
    });
    expect(completeWhole.statusCode).toBe(200);
    expect(completeWhole.json().data.completedRequiredEntries).toBe(1);
    const canonicalRec = await ctx.db.query.workConsumptionRecords.findFirst({
      where: (t, { and: a, eq: e }) =>
        a(e(t.userId, ownerId), e(t.workId, wholeBook.id)),
    });
    expect(canonicalRec?.status).toBe("completed");

    // 2. Manual segment completion is Order-only and does NOT fabricate whole-work completion
    const completeSeg = await app.inject({
      method: "PUT",
      url: `/api/v1/orders/${orderId}/entries/stable-seg-1/state`,
      headers: { cookie: ownerCookie },
      payload: { state: "completed" },
    });
    expect(completeSeg.statusCode).toBe(200);
    expect(completeSeg.json().data.completedRequiredEntries).toBe(2);
    const segCanonicalRec = await ctx.db.query.workConsumptionRecords.findFirst(
      {
        where: (t, { and: a, eq: e }) =>
          a(e(t.userId, ownerId), e(t.workId, segBook.id)),
      },
    );
    expect(segCanonicalRec).toBeUndefined();

    // 3. Skip + Undo skip advances nextEntry without fabricating progress
    const skipSeg2 = await app.inject({
      method: "PUT",
      url: `/api/v1/orders/${orderId}/entries/stable-seg-2/state`,
      headers: { cookie: ownerCookie },
      payload: { state: "skipped" },
    });
    expect(skipSeg2.statusCode).toBe(200);
    expect(skipSeg2.json().data.requiredEntries).toBe(248);

    const undoSkip = await app.inject({
      method: "PUT",
      url: `/api/v1/orders/${orderId}/entries/stable-seg-2/state`,
      headers: { cookie: ownerCookie },
      payload: { state: "none" },
    });
    expect(undoSkip.statusCode).toBe(200);
    expect(undoSkip.json().data.requiredEntries).toBe(249);
    expect(undoSkip.json().data.nextEntry?.entryId).toBe("stable-seg-2");

    // 4. Bulk section completion
    const bulkIds = Array.from({ length: 10 }, (_, i) => `bulk-entry-${i + 5}`);
    const bulkRes = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/entries/bulk-state`,
      headers: { cookie: ownerCookie },
      payload: { entryIds: bulkIds, state: "completed" },
    });
    expect(bulkRes.statusCode).toBe(200);
    expect(bulkRes.json().data.completedRequiredEntries).toBe(12);

    // 5. User isolation: viewerCookie sees 0 completed & outsider cannot access private/inaccessible? (shared shelf -> viewer sees own 0 completed)
    const viewerProg = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}/progress`,
      headers: { cookie: viewerCookie },
    });
    expect(viewerProg.statusCode).toBe(200);
    expect(viewerProg.json().data.completedRequiredEntries).toBe(0);

    // Outsider cannot mutate state on a shared-to-viewer? Wait: outsider is not a member of viewer-only; test outsider 403/404 if private
    await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${shelfId}`,
      headers: { cookie: ownerCookie },
      payload: { visibility: "private" },
    });
    const outsiderMutate = await app.inject({
      method: "PUT",
      url: `/api/v1/orders/${orderId}/entries/stable-seg-1/state`,
      headers: { cookie: outsiderCookie },
      payload: { state: "skipped" },
    });
    expect([403, 404]).toContain(outsiderMutate.statusCode);

    // 6. Revision transition preserves stable entry state
    const revUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${orderId}`,
      headers: { cookie: ownerCookie },
      payload: {
        expectedRevision: rev,
        name: "250-Entry Saga Order (Updated)",
        entries,
      },
    });
    expect(revUpdate.statusCode).toBe(200);
    const afterRevProg = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}/progress`,
      headers: { cookie: ownerCookie },
    });
    expect(afterRevProg.statusCode).toBe(200);
    expect(afterRevProg.json().data.completedRequiredEntries).toBe(12);
  });
});

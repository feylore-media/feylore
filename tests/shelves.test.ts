import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { InjectOptions } from "fastify";
import { hash } from "@node-rs/argon2";
import { and, eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { buildApp } from "../src/server/http/app.js";
import { createPool, createDb } from "../src/server/db/client.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import { listVisibleShelfPaths } from "../src/server/modules/shelves/hierarchy.js";
import { createBookRepresentation } from "./helpers/book-representation.js";

const DATABASE_URL = testDatabaseUrl();

describe("Shelves API", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let database: ReturnType<typeof createDb>;
  let storageRoot = "";
  let ownerCookie = "";
  let otherCookie = "";
  let editorCookie = "";
  let adminCookie = "";
  let otherId = "";
  let ownerId = "";
  let editorId = "";
  let adminId = "";
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let shelfId = "";
  let sharedShelfId = "";
  let collaborativeShelfId = "";
  let booksScopeShelfId = "";
  let bookId = "";
  let movieId = "";
  let tvService: Awaited<ReturnType<typeof buildApp>>["ctx"]["tv"];

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-shelves-"));
    process.env.STORAGE_ROOT = storageRoot;

    pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    database = db;
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const built = await buildApp({ rateLimitMax: 10_000 });
    app = built.app;
    ctx = built.ctx;
    tvService = built.ctx.tv;
    pool = built.pool;

    async function setupUser(
      email: string,
      username: string,
      roleName?: string,
    ) {
      const userId = generateId();
      await db.delete(schema.users).where(eq(schema.users.email, email));
      await db.insert(schema.users).values({
        id: userId,
        email,
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "7025",
        profileHandle: username,
        displayName: username,
        passwordHash: await hash("password123"),
      });
      await db.insert(schema.userPreferences).values({ userId });
      if (roleName) {
        const role = await db.query.roles.findFirst({
          where: eq(schema.roles.name, roleName),
        });
        if (role) {
          await db.insert(schema.userRoles).values({ userId, roleId: role.id });
        }
      }
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: {
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: { email, password: "password123" },
      });
      return { userId, cookie: login.headers["set-cookie"]?.toString() ?? "" };
    }

    const owner = await setupUser(
      "shelf-owner@test.local",
      "shelfowner",
      ROLE_NAMES.MEMBER,
    );
    ownerId = owner.userId;
    ownerCookie = owner.cookie;

    const other = await setupUser(
      "shelf-other@test.local",
      "shelfother",
      ROLE_NAMES.MEMBER,
    );
    otherId = other.userId;
    otherCookie = other.cookie;

    const editor = await setupUser(
      "shelf-editor@test.local",
      "shelfeditor",
      ROLE_NAMES.MEMBER,
    );
    editorId = editor.userId;
    editorCookie = editor.cookie;

    const admin = await setupUser(
      "shelf-admin@test.local",
      "shelfadmin",
      ROLE_NAMES.ADMIN,
    );
    adminId = admin.userId;
    adminCookie = admin.cookie;

    const createBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Shelf Test Book", authors: ["Test Author"] },
    });
    bookId = createBook.json().data.id;

    const createMovie = await app.inject({
      method: "POST",
      url: "/api/v1/movies",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Shelf Test Movie" },
    });
    movieId = createMovie.json().data.id;

    const createShelf = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Private Shelf",
        icon: "books",
        scope: "global",
        visibility: "private",
      },
    });
    shelfId = createShelf.json().data.id;

    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${shelfId}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });

    const createShared = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Shared Shelf",
        scope: "global",
        visibility: "shared",
      },
    });
    sharedShelfId = createShared.json().data.id;

    const createCollab = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Collaborative Shelf",
        scope: "books",
        visibility: "collaborative",
        editors: [editorId],
        confirmEmptyEditors: false,
      },
    });
    collaborativeShelfId = createCollab.json().data.id;

    const createBooksScope = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Books TBR",
        scope: "books",
        visibility: "private",
      },
    });
    booksScopeShelfId = createBooksScope.json().data.id;
  }, 120000);

  afterAll(async () => {
    if (pool) await pool.end();
    if (storageRoot) await fs.rm(storageRoot, { recursive: true, force: true });
  });

  async function createTestShelf(
    name: string,
    options: {
      cookie?: string;
      scope?: string;
      visibility?: string;
      membershipExpression?: unknown;
      remoteAddress?: string;
    } = {},
  ) {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      remoteAddress: options.remoteAddress,
      headers: {
        cookie: options.cookie ?? ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name,
        scope: options.scope ?? "global",
        visibility: options.visibility ?? "private",
        membershipExpression: options.membershipExpression,
      },
    });
    expect(response.statusCode).toBe(200);
    return response.json().data.id as string;
  }

  async function attachChild(
    parentShelfId: string,
    childShelfId: string,
    cookie = ownerCookie,
    remoteAddress?: string,
  ) {
    return app.inject({
      remoteAddress,
      method: "POST",
      url: `/api/v1/shelves/${parentShelfId}/children`,
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { childShelfId },
    });
  }

  async function cloneInject(options: InjectOptions) {
    return app.inject({ ...options, remoteAddress: "192.0.2.231" });
  }

  it("lists shelves with scope filter", async () => {
    const booksList = await app.inject({
      method: "GET",
      url: "/api/v1/shelves?scope=books",
      headers: { cookie: ownerCookie },
    });
    expect(booksList.statusCode).toBe(200);
    const ids = booksList.json().data.map((s: { id: string }) => s.id);
    expect(ids).toContain(booksScopeShelfId);
    expect(ids).toContain(sharedShelfId);

    const moviesList = await app.inject({
      method: "GET",
      url: "/api/v1/shelves?scope=movies",
      headers: { cookie: ownerCookie },
    });
    const movieIds = moviesList.json().data.map((s: { id: string }) => s.id);
    expect(movieIds).not.toContain(booksScopeShelfId);
    expect(movieIds).toContain(sharedShelfId);
  });

  it("returns later Shelf item pages after the first page", async () => {
    const shelf = await createTestShelf(`Paged items ${generateId()}`, {
      scope: "books",
    });
    const secondBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: `Second page ${generateId()}`, authors: [] },
    });
    const secondBookId = secondBook.json().data.id as string;
    for (const subjectId of [bookId, secondBookId]) {
      const added = await app.inject({
        method: "POST",
        url: `/api/v1/shelves/${shelf}/items`,
        headers: {
          cookie: ownerCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: { subjectType: "book", subjectId },
      });
      expect(added.statusCode).toBe(201);
    }

    const first = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${shelf}/items?limit=1`,
      headers: { cookie: ownerCookie },
    });
    expect(first.json().data.items).toHaveLength(1);
    expect(first.json().data.nextCursor).toBe("1");
    const second = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${shelf}/items?limit=1&cursor=${first.json().data.nextCursor}`,
      headers: { cookie: ownerCookie },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().data.items).toHaveLength(1);
    expect(second.json().data.items[0].subjectId).not.toBe(
      first.json().data.items[0].subjectId,
    );
    expect(second.json().data.nextCursor).toBeUndefined();
  });

  it("rejects a scope change that makes a retained dynamic rule invalid", async () => {
    const shelf = await createTestShelf(`Scoped rule ${generateId()}`, {
      scope: "books",
      membershipExpression: {
        type: "rule",
        field: "bookSeriesId",
        operator: "eq",
        value: "00000000-0000-4000-8000-000000000001",
      },
    });
    const invalidChange = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${shelf}`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { scope: "movies" },
    });
    expect(invalidChange.statusCode).toBe(422);
    expect(
      (
        await database.query.shelves.findFirst({
          where: eq(schema.shelves.id, shelf),
        })
      )?.scope,
    ).toBe("books");
    const replaceAndChange = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${shelf}`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { scope: "movies", membershipExpression: null },
    });
    expect(replaceAndChange.statusCode).toBe(200);
  });

  it("does not persist inherited members when reordering a Shelf", async () => {
    const parent = await createTestShelf(`Reorder parent ${generateId()}`, {
      scope: "books",
    });
    const child = await createTestShelf(`Reorder child ${generateId()}`, {
      scope: "books",
    });
    const ownBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: `Own reorder ${generateId()}`, authors: [] },
    });
    const ownBookId = ownBook.json().data.id as string;
    for (const [shelfId, subjectId] of [
      [child, bookId],
      [parent, ownBookId],
    ]) {
      const added = await app.inject({
        method: "POST",
        url: `/api/v1/shelves/${shelfId}/items`,
        headers: {
          cookie: ownerCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: { subjectType: "book", subjectId },
      });
      expect(added.statusCode).toBe(201);
    }
    expect((await attachChild(parent, child)).statusCode).toBe(201);
    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${parent}?limit=50`,
      headers: { cookie: ownerCookie },
    });
    const inherited = detail
      .json()
      .data.items.find(
        (item: { subjectId: string }) => item.subjectId === bookId,
      );
    expect(inherited).toBeTruthy();
    const reorder = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${parent}/items/order`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        items: [
          { subjectType: "book", subjectId: ownBookId, sortOrder: 0 },
          { subjectType: "book", subjectId: bookId, sortOrder: 1 },
        ],
      },
    });
    expect(reorder.statusCode).toBe(200);
    expect(
      await database.query.shelfItems.findFirst({
        where: and(
          eq(schema.shelfItems.shelfId, parent),
          eq(schema.shelfItems.subjectId, bookId),
        ),
      }),
    ).toBeUndefined();
    const detached = await app.inject({
      method: "DELETE",
      url: `/api/v1/shelves/${parent}/children/${child}`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
    });
    expect(detached.statusCode).toBe(200);
  });

  it("private shelf denied to non-owner", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${shelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(res.statusCode).toBe(403);
  });

  it("shared shelf visible but not editable by other", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.shelf.visibility).toBe("shared");
    expect(res.json().data.canEdit).toBe(false);

    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { name: "Hacked" },
    });
    expect(patch.statusCode).toBe(403);
  });

  it("does not expose a shared shelf item outside the viewer's library", async () => {
    const privateBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Admin Private Shelf Item", authors: [] },
    });
    expect(privateBook.statusCode).toBe(201);
    const privateBookId = privateBook.json().data.id as string;
    const added = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${sharedShelfId}/items`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: privateBookId },
    });
    expect(added.statusCode).toBe(201);

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(
      detail
        .json()
        .data.items.some(
          (item: { subjectId: string }) => item.subjectId === privateBookId,
        ),
    ).toBe(false);

    const items = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}/items`,
      headers: { cookie: otherCookie },
    });
    expect(items.statusCode).toBe(200);
    expect(items.json().data).not.toContainEqual(
      expect.objectContaining({ subjectId: privateBookId }),
    );

    const page = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}/items?limit=1`,
      headers: { cookie: otherCookie },
    });
    expect(page.statusCode).toBe(200);
    expect(page.json().data.items).not.toContainEqual(
      expect.objectContaining({ subjectId: privateBookId }),
    );
    expect(page.json().data.nextCursor).toBeUndefined();
    expect(JSON.stringify(detail.json().data)).not.toContain(privateBookId);
    expect(JSON.stringify(items.json().data)).not.toContain(privateBookId);
    const discovery = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/subject?subjectType=book&subjectId=${privateBookId}&scope=books`,
      remoteAddress: "192.0.3.1",
      headers: { cookie: otherCookie },
    });
    expect(discovery.statusCode).toBe(404);
    expect(JSON.stringify(discovery.json())).not.toContain(privateBookId);
  });

  it("treats a viewer's physical holding as Book access without sharing ownership", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Physically accessible shared book", authors: [] },
    });
    const id = created.json().data.id as string;
    const slug = created.json().data.slug as string;
    const membershipBefore = await pool.query(
      "SELECT 1 FROM library_memberships WHERE user_id = $1 AND target_type = 'book' AND target_id = $2",
      [otherId, id],
    );
    expect(membershipBefore.rowCount).toBe(0);

    const owned = await app.inject({
      method: "POST",
      url: `/api/v1/books/${slug}/physical-holding`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {},
    });
    expect(owned.statusCode).toBe(201);

    const add = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${sharedShelfId}/items`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: id },
    });
    expect(add.statusCode).toBe(201);
    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: { cookie: otherCookie },
    });
    const visible = detail
      .json()
      .data.items.find((item: { subjectId: string }) => item.subjectId === id);
    expect(visible?.work.title).toBe("Physically accessible shared book");
    expect(visible.membershipSources).toEqual(["manual"]);
    const sharedReverse = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/subject?subjectType=book&subjectId=${id}&scope=books`,
      remoteAddress: "192.0.2.255",
      headers: { cookie: otherCookie },
    });
    expect(sharedReverse.statusCode).toBe(200);
    expect(
      sharedReverse
        .json()
        .data.shelves.some(
          (item: { shelf: { id: string }; membershipSources: string[] }) =>
            item.shelf.id === sharedShelfId &&
            item.membershipSources.includes("manual"),
        ),
    ).toBe(true);

    const dynamic = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Physical book viewer rule",
        scope: "books",
        visibility: "shared",
        membershipExpression: {
          type: "rule",
          field: "favorite",
          operator: "eq",
          value: false,
        },
      },
    });
    expect(dynamic.statusCode).toBe(200);
    const dynamicDetail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${dynamic.json().data.id}`,
      headers: { cookie: otherCookie },
    });
    expect(
      dynamicDetail
        .json()
        .data.items.some(
          (item: { subjectId: string }) => item.subjectId === id,
        ),
    ).toBe(true);

    const otherHolding = await app.inject({
      method: "GET",
      url: `/api/v1/books/${slug}/physical-holding`,
      headers: { cookie: ownerCookie },
    });
    expect(otherHolding.json().data).toBeNull();
  });

  it("previews, snapshots and reevaluates saved library views", async () => {
    const extraBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Saved view fixture two", authors: [] },
    });
    const expression = {
      type: "group",
      operator: "and",
      children: [
        {
          type: "rule",
          field: "title",
          operator: "contains",
          value: "Shelf Test Book",
        },
        {
          type: "rule",
          field: "addedAt",
          operator: "gte",
          value: { type: "relative", amount: 365, unit: "day" },
        },
      ],
    };
    const preview = await app.inject({
      method: "POST",
      url: "/api/v1/shelves/view-preview",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Snapshot fixture",
        scope: "books",
        expression,
        mode: "snapshot",
        sortLevels: [],
      },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().data.total).toBe(1);

    const snapshot = await app.inject({
      method: "POST",
      url: "/api/v1/shelves/from-view",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Snapshot fixture",
        scope: "books",
        expression,
        mode: "snapshot",
        sortLevels: [],
      },
    });
    expect(snapshot.statusCode).toBe(201);
    const snapshotItems = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${snapshot.json().data.id}/items?limit=10`,
      headers: { cookie: ownerCookie },
    });
    expect(
      snapshotItems
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toContain(bookId);
    expect(snapshotItems.json().data.total).toBe(1);

    const dynamic = await app.inject({
      method: "POST",
      url: "/api/v1/shelves/from-view",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Dynamic fixture",
        scope: "books",
        expression: {
          ...expression,
          children: [
            {
              type: "rule",
              field: "title",
              operator: "contains",
              value: "Saved view fixture",
            },
            expression.children[1],
          ],
        },
        mode: "dynamic",
        sortLevels: [],
      },
    });
    expect(dynamic.statusCode).toBe(201);
    const dynamicItems = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${dynamic.json().data.id}/items?limit=10`,
      headers: { cookie: ownerCookie },
    });
    expect(
      dynamicItems
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toContain(extraBook.json().data.id);
    expect(dynamicItems.json().data.total).toBe(1);

    const laterBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Saved view fixture three", authors: [] },
    });
    const reevaluated = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${dynamic.json().data.id}/items?limit=10`,
      headers: { cookie: ownerCookie },
    });
    expect(reevaluated.json().data.total).toBe(2);
    expect(
      reevaluated
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toContain(laterBook.json().data.id);
  });

  it("records bounded membership response samples at 1k, 10k and 100k", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Wave C query benchmark",
        scope: "movies",
        membershipExpression: {
          type: "rule",
          field: "inLibrary",
          operator: "eq",
          value: true,
        },
      },
    });
    const benchmarkShelfId = created.json().data.id as string;
    for (const name of [
      "Wave C overlapping rule one",
      "Wave C overlapping rule two",
    ]) {
      const child = await app.inject({
        method: "POST",
        url: "/api/v1/shelves",
        headers: {
          cookie: ownerCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: {
          name,
          scope: "movies",
          membershipExpression: {
            type: "rule",
            field: "inLibrary",
            operator: "eq",
            value: true,
          },
        },
      });
      const attached = await app.inject({
        method: "POST",
        url: `/api/v1/shelves/${benchmarkShelfId}/children`,
        headers: {
          cookie: ownerCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: { childShelfId: child.json().data.id },
      });
      expect(attached.statusCode).toBe(201);
    }
    const samples: Array<{
      cardinality: number;
      endpointMs: number;
      heapDeltaBytes: number;
      rssDeltaBytes: number;
      responseBytes: number;
      returned: number;
    }> = [];
    let loaded = 0;
    for (const cardinality of [1_000, 10_000, 100_000]) {
      await pool.query(
        `INSERT INTO library_memberships (user_id, target_type, target_id, added_at)
         SELECT $1, 'movie', 'wavec-bench-' || n::text, now()
         FROM generate_series($2::int + 1, $3::int) n
         ON CONFLICT DO NOTHING`,
        [ownerId, loaded, cardinality],
      );
      await pool.query(
        `INSERT INTO shelf_items (shelf_id, subject_type, subject_id, sort_order, added_at)
         SELECT $1, 'movie', 'wavec-bench-' || n::text, n, now()
         FROM generate_series($2::int + 1, $3::int) n
         ON CONFLICT DO NOTHING`,
        [benchmarkShelfId, loaded, cardinality],
      );
      await pool.query("ANALYZE library_memberships");
      await pool.query("ANALYZE shelf_items");
      loaded = cardinality;
      const heapBefore = process.memoryUsage().heapUsed;
      const rssBefore = process.memoryUsage().rss;
      const started = performance.now();
      const response = await app.inject({
        method: "GET",
        url: `/api/v1/shelves/${benchmarkShelfId}/items?limit=50`,
        headers: { cookie: ownerCookie },
      });
      const endpointMs = performance.now() - started;
      const heapDeltaBytes = process.memoryUsage().heapUsed - heapBefore;
      const rssDeltaBytes = process.memoryUsage().rss - rssBefore;
      expect(response.statusCode).toBe(200);
      expect(response.json().data.total).toBe(cardinality + 1);
      const returned = response.json().data.items.length as number;
      expect(returned).toBe(Math.min(50, cardinality));
      samples.push({
        cardinality,
        endpointMs: Number(endpointMs.toFixed(2)),
        heapDeltaBytes,
        rssDeltaBytes,
        responseBytes: Buffer.byteLength(response.body),
        returned,
      });
    }
    console.warn(
      "Wave C bounded Shelf response samples",
      JSON.stringify(samples),
    );
  }, 180_000);

  it("resolves Audiobook and Album shelf summaries through their domain services", async () => {
    const audiobook = await app.inject({
      method: "POST",
      url: "/api/v1/audiobooks",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Resolved Shelf Audiobook", authors: ["Shelf Author"] },
    });
    expect(audiobook.statusCode).toBe(201);
    const album = await app.inject({
      method: "POST",
      url: "/api/v1/music/albums",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Resolved Shelf Album", artistNames: ["Shelf Artist"] },
    });
    expect(album.statusCode).toBe(201);

    for (const item of [
      { subjectType: "audiobook", subjectId: audiobook.json().data.id },
      { subjectType: "album", subjectId: album.json().data.id },
    ]) {
      const added = await app.inject({
        method: "POST",
        url: `/api/v1/shelves/${sharedShelfId}/items`,
        headers: {
          cookie: adminCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: item,
      });
      expect(added.statusCode).toBe(201);
    }

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: { cookie: adminCookie },
    });
    const items = detail.json().data.items as Array<{
      subjectType: string;
      subjectId: string;
      work: { title?: string; slug?: string; creatorNames?: string[] };
    }>;
    const resolvedAudiobook = items.find(
      (item) => item.subjectType === "audiobook",
    );
    const resolvedAlbum = items.find((item) => item.subjectType === "album");
    expect(resolvedAudiobook?.work).toMatchObject({
      title: "Resolved Shelf Audiobook",
      creatorNames: ["Shelf Author"],
    });
    expect(resolvedAudiobook?.work.slug).toBeTruthy();
    expect(resolvedAlbum?.work).toMatchObject({
      title: "Resolved Shelf Album",
      creatorNames: ["Shelf Artist"],
    });
    expect(resolvedAlbum?.work.slug).toBeTruthy();

    const albumId = album.json().data.id as string;
    const artist = await pool.query<{ artist_id: string }>(
      "SELECT artist_id FROM album_artists WHERE album_id = $1 LIMIT 1",
      [albumId],
    );
    const artistId = artist.rows[0]!.artist_id;
    const trackId = generateId();
    await pool.query(
      "INSERT INTO music_tracks (id, album_id, slug, title) VALUES ($1, $2, 'shelf-track', 'Shelf Track')",
      [trackId, albumId],
    );
    await pool.query(
      "INSERT INTO library_memberships (user_id, target_type, target_id) VALUES ($1, 'album', $2) ON CONFLICT DO NOTHING",
      [otherId, albumId],
    );
    for (const item of [
      { subjectType: "track", subjectId: trackId },
      { subjectType: "artist", subjectId: artistId },
    ]) {
      const added = await app.inject({
        method: "POST",
        url: `/api/v1/shelves/${sharedShelfId}/items`,
        headers: {
          cookie: adminCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: item,
      });
      expect(added.statusCode).toBe(201);
    }

    const accessibleMusic = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(
      accessibleMusic
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toEqual(expect.arrayContaining([trackId, artistId]));
    const inaccessibleMusic = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: { cookie: editorCookie },
    });
    expect(
      inaccessibleMusic
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).not.toEqual(expect.arrayContaining([trackId, artistId]));
  });

  it("filters inaccessible membership from sources, rule views, pages, and mutations remain atomic", async () => {
    const isolatedShared = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Isolated privacy sentinel",
        scope: "books",
        visibility: "shared",
      },
    });
    const privacyShelfId = isolatedShared.json().data.id as string;
    const visibleBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Viewer accessible sort sentinel", authors: [] },
    });
    const visibleId = visibleBook.json().data.id as string;
    const hiddenBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Private sort sentinel must not leak", authors: [] },
    });
    const hiddenId = hiddenBook.json().data.id as string;
    await pool.query(
      "INSERT INTO library_memberships (user_id, target_type, target_id) VALUES ($1, 'book', $2) ON CONFLICT DO NOTHING",
      [otherId, visibleId],
    );
    for (const [subjectId, sortOrder] of [
      [hiddenId, 0],
      [visibleId, 1],
    ]) {
      await pool.query(
        "INSERT INTO shelf_items (shelf_id, subject_type, subject_id, sort_order) VALUES ($1, 'book', $2, $3)",
        [privacyShelfId, subjectId, sortOrder],
      );
    }

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${privacyShelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(
      detail
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toEqual([visibleId]);
    expect(JSON.stringify(detail.json().data)).not.toContain(hiddenId);
    expect(JSON.stringify(detail.json().data)).not.toContain(
      "Private sort sentinel",
    );

    const page = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${privacyShelfId}/items?limit=1`,
      headers: { cookie: otherCookie },
    });
    expect(
      page
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toEqual([visibleId]);
    expect(page.json().data.nextCursor).toBeUndefined();

    const before = await pool.query(
      "SELECT subject_id, sort_order FROM shelf_items WHERE shelf_id = $1 ORDER BY sort_order",
      [privacyShelfId],
    );
    const forbiddenAdd = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${privacyShelfId}/items`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: visibleId },
    });
    expect(forbiddenAdd.statusCode).toBe(403);
    expect(JSON.stringify(forbiddenAdd.json())).not.toContain(hiddenId);

    const forbiddenRemove = await app.inject({
      method: "DELETE",
      url: `/api/v1/shelves/${privacyShelfId}/items`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: visibleId },
    });
    expect(forbiddenRemove.statusCode).toBe(403);

    const forbiddenReorder = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${privacyShelfId}/items/order`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        items: [{ subjectType: "book", subjectId: visibleId, sortOrder: 9 }],
      },
    });
    expect(forbiddenReorder.statusCode).toBe(403);
    const after = await pool.query(
      "SELECT subject_id, sort_order FROM shelf_items WHERE shelf_id = $1 ORDER BY sort_order",
      [privacyShelfId],
    );
    expect(after.rows).toEqual(before.rows);
  });

  it("rejects invalid or inaccessible subject references on membership writes", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { name: "Other user's Shelf", scope: "books" },
    });
    expect(created.statusCode).toBe(200);
    const id = created.json().data.id as string;

    const inaccessible = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });
    expect(inaccessible.statusCode).toBe(422);
    expect(inaccessible.json().error.message).toBe(
      "Item is not accessible in this library",
    );

    const unknown = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "not-a-work", subjectId: generateId() },
    });
    expect(unknown.statusCode).toBe(400);
  });

  it("uses the viewing account's personal state for shared dynamic rules", async () => {
    const createdBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Shared rule personal-state item", authors: [] },
    });
    expect(createdBook.statusCode).toBe(201);
    const id = createdBook.json().data.id as string;
    const bookRow = await pool.query<{ slug: string }>(
      "SELECT slug FROM books WHERE id = $1",
      [id],
    );
    const slug = bookRow.rows[0]!.slug;
    await pool.query(
      "INSERT INTO library_memberships (user_id, target_type, target_id) VALUES ($1, 'book', $2) ON CONFLICT DO NOTHING",
      [otherId, id],
    );
    await app.inject({
      method: "PUT",
      url: `/api/v1/books/${slug}/favorite`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { favorite: true },
    });
    const dynamicShelf = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Viewer state only",
        visibility: "shared",
        scope: "books",
        membershipExpression: {
          type: "rule",
          field: "favorite",
          operator: "eq",
          value: true,
        },
      },
    });
    expect(dynamicShelf.statusCode).toBe(200);

    const shelfId = dynamicShelf.json().data.id as string;
    const viewerResult = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${shelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(viewerResult.statusCode).toBe(200);
    expect(
      viewerResult
        .json()
        .data.items.some(
          (item: { subjectId: string }) => item.subjectId === id,
        ),
    ).toBe(false);
    const reverseBeforeFavorite = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/subject?subjectType=book&subjectId=${id}&scope=books`,
      remoteAddress: "192.0.2.252",
      headers: { cookie: otherCookie },
    });
    expect(reverseBeforeFavorite.statusCode).toBe(200);
    expect(
      reverseBeforeFavorite
        .json()
        .data.shelves.some(
          (item: { shelf: { id: string } }) => item.shelf.id === shelfId,
        ),
    ).toBe(false);

    await app.inject({
      method: "PUT",
      url: `/api/v1/books/${slug}/favorite`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { favorite: true },
    });
    const viewerFavoriteResult = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${shelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(
      viewerFavoriteResult
        .json()
        .data.items.some(
          (item: { subjectId: string }) => item.subjectId === id,
        ),
    ).toBe(true);
    const reverseAfterFavorite = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/subject?subjectType=book&subjectId=${id}&scope=books`,
      remoteAddress: "192.0.2.253",
      headers: { cookie: otherCookie },
    });
    expect(
      reverseAfterFavorite
        .json()
        .data.shelves.some(
          (item: { shelf: { id: string } }) => item.shelf.id === shelfId,
        ),
    ).toBe(true);
    await app.inject({
      method: "PUT",
      url: `/api/v1/books/${slug}/favorite`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { favorite: false },
    });
    await app.inject({
      method: "PUT",
      url: `/api/v1/books/${slug}/favorite`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { favorite: false },
    });
  });

  it("creates and updates shelf descriptions through the public contract", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { name: "Described shelf", description: "First description" },
    });
    expect(created.statusCode).toBe(200);
    const id = created.json().data.id as string;
    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${id}`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { description: "Updated description" },
    });
    expect(updated.statusCode).toBe(200);
    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      headers: { cookie: ownerCookie },
    });
    expect(detail.json().data.shelf.description).toBe("Updated description");
  });

  it("collaborative editor can edit", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${collaborativeShelfId}`,
      headers: { cookie: editorCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.canEdit).toBe(true);
    expect(res.json().data.shelf.isOwner).toBe(false);
  });

  it("non-editor cannot edit collaborative shelf", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${collaborativeShelfId}`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { name: "Blocked" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("owner manages editors", async () => {
    const put = await app.inject({
      method: "PUT",
      url: `/api/v1/shelves/${collaborativeShelfId}/grants`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { userIds: [editorId] },
    });
    expect(put.statusCode).toBe(200);

    const nonOwner = await app.inject({
      method: "PUT",
      url: `/api/v1/shelves/${collaborativeShelfId}/grants`,
      headers: {
        cookie: editorCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { userIds: [otherId] },
    });
    expect(nonOwner.statusCode).toBe(403);
  });

  it("scope change rejects incompatible items without confirm", async () => {
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${shelfId}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "movie", subjectId: movieId },
    });

    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${shelfId}`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { scope: "books" },
    });
    expect(patch.statusCode).toBe(422);
  });

  it("rule-derived membership with nested expression", async () => {
    const ruleShelf = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Favorite Books",
        scope: "books",
        visibility: "private",
        membershipExpression: {
          type: "group",
          operator: "and",
          children: [
            {
              type: "rule",
              field: "title",
              operator: "contains",
              value: "Shelf Test",
            },
          ],
        },
      },
    });
    const id = ruleShelf.json().data.id;

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      headers: { cookie: ownerCookie },
    });
    expect(detail.statusCode).toBe(200);
    const items = detail.json().data.items;
    expect(
      items.some(
        (i: { subjectId: string; membershipSources: string[] }) =>
          i.subjectId === bookId && i.membershipSources.includes("rule"),
      ),
    ).toBe(true);
  });

  it("combined manual and rule membership sources", async () => {
    const id = (
      await app.inject({
        method: "POST",
        url: "/api/v1/shelves",
        headers: {
          cookie: ownerCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: {
          name: "Combined",
          scope: "books",
          visibility: "private",
          membershipExpression: {
            type: "rule",
            field: "title",
            operator: "contains",
            value: "Shelf Test",
          },
        },
      })
    ).json().data.id;

    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      headers: { cookie: ownerCookie },
    });
    const item = detail
      .json()
      .data.items.find((i: { subjectId: string }) => i.subjectId === bookId);
    expect(item.membershipSources).toContain("manual");
    expect(item.membershipSources).toContain("rule");
  });

  it("applies a local exclusion to matching dynamic and manual membership", async () => {
    const id = (
      await app.inject({
        method: "POST",
        url: "/api/v1/shelves",
        headers: {
          cookie: ownerCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: {
          name: "Excluded item semantics",
          scope: "books",
          membershipExpression: {
            type: "rule",
            field: "title",
            operator: "contains",
            value: "Shelf Test Book",
          },
        },
      })
    ).json().data.id as string;
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/v1/shelves/${id}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });
    expect(removed.statusCode).toBe(200);

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      headers: { cookie: ownerCookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(
      detail
        .json()
        .data.items.some(
          (item: { subjectId: string }) => item.subjectId === bookId,
        ),
    ).toBe(false);

    const readded = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });
    expect(readded.statusCode).toBe(201);
    const afterReadd = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      headers: { cookie: ownerCookie },
    });
    expect(afterReadd.json().data.items[0].membershipSources).toEqual(
      expect.arrayContaining(["manual", "rule"]),
    );
    const exclusion = await pool.query(
      "SELECT 1 FROM shelf_excluded_items WHERE shelf_id = $1 AND subject_type = 'book' AND subject_id = $2",
      [id, bookId],
    );
    expect(exclusion.rowCount).toBe(0);
  });

  it("multi-level sort levels persist", async () => {
    const id = (
      await app.inject({
        method: "POST",
        url: "/api/v1/shelves",
        headers: {
          cookie: ownerCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: {
          name: "Sorted",
          scope: "books",
          visibility: "private",
          sortLevels: [
            { field: "title", order: "asc" },
            { field: "addedAt", order: "desc" },
          ],
        },
      })
    ).json().data.id;

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      headers: { cookie: ownerCookie },
    });
    expect(detail.json().data.shelf.sortLevels).toHaveLength(2);
  });

  it("member cannot publish shared shelf", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Blocked Shared",
        scope: "global",
        visibility: "shared",
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it("reorders items and enforces edit permission", async () => {
    const book2 = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Second Book" },
    });
    const book2Id = book2.json().data.id;

    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${shelfId}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: book2Id },
    });

    const reorder = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${shelfId}/items/order`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        items: [
          { subjectType: "book", subjectId: book2Id, sortOrder: 0 },
          { subjectType: "book", subjectId: bookId, sortOrder: 1 },
        ],
      },
    });
    expect(reorder.statusCode).toBe(200);
  });

  it("converts a shelf both ways without changing its rules or access", async () => {
    const membershipExpression = {
      type: "group",
      operator: "and",
      children: [
        {
          type: "rule",
          field: "title",
          operator: "contains",
          value: "Shelf Test",
        },
      ],
    };
    const sortLevels = [
      { field: "title", order: "asc" },
      { field: "addedAt", order: "desc" },
    ];
    const create = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Convertible Collaborative Shelf",
        scope: "books",
        visibility: "collaborative",
        editors: [editorId],
        confirmEmptyEditors: false,
        membershipExpression,
        sortLevels,
      },
    });
    expect(create.statusCode).toBe(200);
    const conversionShelfId = create.json().data.id;
    const adminBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Shelf Test Admin Book", authors: ["Test Author"] },
    });
    const conversionBookId = adminBook.json().data.id;

    const addManualItem = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${conversionShelfId}/items`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: conversionBookId },
    });
    expect(addManualItem.statusCode).toBe(201);

    const before = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: { cookie: adminCookie },
    });
    expect(before.statusCode).toBe(200);
    const beforeData = before.json().data;
    const beforeItem = beforeData.items.find(
      (item: { subjectId: string }) => item.subjectId === conversionBookId,
    );
    expect(beforeItem.membershipSources).toEqual(
      expect.arrayContaining(["manual", "rule"]),
    );

    const toUniverse = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { kind: "universe" },
    });
    expect(toUniverse.statusCode).toBe(200);

    const universe = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: { cookie: adminCookie },
    });
    const universeData = universe.json().data;
    expect(universe.statusCode).toBe(200);
    expect(universeData.shelf.kind).toBe("universe");
    expect(universeData.shelf.ownerUserId).toBe(beforeData.shelf.ownerUserId);
    expect(universeData.shelf.membershipExpression).toEqual(
      beforeData.shelf.membershipExpression,
    );
    expect(universeData.shelf.sortLevels).toEqual(beforeData.shelf.sortLevels);
    expect(
      universeData.editors.map((editor: { userId: string }) => editor.userId),
    ).toEqual(
      beforeData.editors.map((editor: { userId: string }) => editor.userId),
    );
    expect(
      universeData.items.find(
        (item: { subjectId: string }) => item.subjectId === conversionBookId,
      ).membershipSources,
    ).toEqual(beforeItem.membershipSources);

    const editorAccess = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: { cookie: editorCookie },
    });
    expect(editorAccess.json().data.canEdit).toBe(true);

    const universes = await app.inject({
      method: "GET",
      url: "/api/v1/shelves?kind=universe",
      headers: { cookie: adminCookie },
    });
    expect(universes.statusCode).toBe(200);
    expect(
      universes
        .json()
        .data.some((shelf: { id: string }) => shelf.id === conversionShelfId),
    ).toBe(true);

    const toShelf = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { kind: "basic" },
    });
    expect(toShelf.statusCode).toBe(200);

    const after = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: { cookie: adminCookie },
    });
    const afterData = after.json().data;
    expect(afterData.shelf.kind).toBe("basic");
    expect(afterData.shelf.ownerUserId).toBe(beforeData.shelf.ownerUserId);
    expect(afterData.shelf.membershipExpression).toEqual(
      beforeData.shelf.membershipExpression,
    );
    expect(afterData.shelf.sortLevels).toEqual(beforeData.shelf.sortLevels);
    expect(
      afterData.editors.map((editor: { userId: string }) => editor.userId),
    ).toEqual(
      beforeData.editors.map((editor: { userId: string }) => editor.userId),
    );
    expect(
      afterData.items.find(
        (item: { subjectId: string }) => item.subjectId === conversionBookId,
      ).membershipSources,
    ).toEqual(beforeItem.membershipSources);
    const editorAccessAfter = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: { cookie: editorCookie },
    });
    expect(editorAccessAfter.json().data.canEdit).toBe(true);

    const invalidKind = await app.inject({
      method: "GET",
      url: "/api/v1/shelves?kind=unknown",
      headers: { cookie: adminCookie },
    });
    expect(invalidKind.statusCode).toBe(422);
  });

  it("rolls up multi-parent membership with path-local exclusions and inherited provenance", async () => {
    const rootId = await createTestShelf("Rollup root");
    const leftId = await createTestShelf("Rollup left");
    const rightId = await createTestShelf("Rollup right");
    const leafId = await createTestShelf("Rollup leaf");
    expect((await attachChild(rootId, leftId)).statusCode).toBe(201);
    expect((await attachChild(rootId, rightId)).statusCode).toBe(201);
    expect((await attachChild(leftId, leafId)).statusCode).toBe(201);
    expect((await attachChild(rightId, leafId)).statusCode).toBe(201);
    const traversalStart = performance.now();
    const paths = await listVisibleShelfPaths(database, ownerId, rootId);
    const traversalMs = performance.now() - traversalStart;
    console.info(
      `Wave B traversal sample: ${paths.length} paths in ${traversalMs.toFixed(2)}ms via one recursive query.`,
    );
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${leafId}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });
    await app.inject({
      method: "DELETE",
      url: `/api/v1/shelves/${leftId}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });

    const effective = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${rootId}`,
      headers: { cookie: ownerCookie },
    });
    expect(effective.statusCode).toBe(200);
    expect(
      effective
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toEqual([bookId]);
    expect(effective.json().data.items[0].membershipSources).toEqual([
      "manual",
      "inherited",
    ]);
    const reverse = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/subject?subjectType=book&subjectId=${bookId}&scope=books`,
      remoteAddress: "192.0.2.254",
      headers: { cookie: ownerCookie },
    });
    expect(reverse.statusCode).toBe(200);
    expect(
      reverse
        .json()
        .data.shelves.some(
          (item: { shelf: { id: string } }) => item.shelf.id === rootId,
        ),
    ).toBe(true);
    const direct = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${rootId}?source=direct`,
      headers: { cookie: ownerCookie },
    });
    expect(direct.json().data.items).toHaveLength(0);
    const inherited = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${rootId}?source=inherited`,
      headers: { cookie: ownerCookie },
    });
    expect(inherited.json().data.items).toHaveLength(1);

    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${leftId}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });
    const readded = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${rootId}`,
      headers: { cookie: ownerCookie },
    });
    expect(readded.json().data.items).toHaveLength(1);

    await app.inject({
      method: "DELETE",
      url: `/api/v1/shelves/${rightId}/children/${leafId}`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
    });
    const removedAlternatePath = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${rootId}`,
      headers: { cookie: ownerCookie },
    });
    expect(removedAlternatePath.json().data.items).toHaveLength(1);
    const stillExists = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${leafId}`,
      headers: { cookie: ownerCookie },
    });
    expect(stillExists.statusCode).toBe(200);
  });

  it("evaluates descendant dynamic rules for the viewing account before rolling them up", async () => {
    const rootId = await createTestShelf("Rule rollup root", {
      scope: "books",
    });
    const childId = await createTestShelf("Rule rollup child", {
      scope: "books",
      membershipExpression: {
        type: "rule",
        field: "title",
        operator: "eq",
        value: "Shelf Test Book",
      },
    });
    expect((await attachChild(rootId, childId)).statusCode).toBe(201);
    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${rootId}`,
      headers: { cookie: ownerCookie },
    });
    expect(
      detail
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toContain(bookId);
    expect(
      detail
        .json()
        .data.items.find(
          (item: { subjectId: string }) => item.subjectId === bookId,
        ).membershipSources,
    ).toEqual(["rule", "inherited"]);
    const denied = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${rootId}/children`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { childShelfId: childId },
    });
    expect(denied.statusCode).toBe(403);
  });

  it("discovers direct, dynamic and inherited Shelf membership without exposing private Shelves", async () => {
    const childId = await createTestShelf("Reverse discovery child", {
      scope: "books",
      remoteAddress: "192.0.2.248",
      membershipExpression: {
        type: "rule",
        field: "title",
        operator: "eq",
        value: "Shelf Test Book",
      },
    });
    const rootId = await createTestShelf("Reverse discovery root", {
      scope: "books",
      remoteAddress: "192.0.2.249",
    });
    expect(
      (await attachChild(rootId, childId, ownerCookie, "192.0.2.250"))
        .statusCode,
    ).toBe(201);

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/subject?subjectType=book&subjectId=${bookId}&scope=books`,
      remoteAddress: "192.0.2.244",
      headers: { cookie: ownerCookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    const discovered = response.json().data.shelves as Array<{
      shelf: { id: string };
      membershipSources: string[];
    }>;
    expect(
      discovered.find((item) => item.shelf.id === childId)?.membershipSources,
    ).toEqual(["rule"]);
    expect(
      discovered.find((item) => item.shelf.id === rootId)?.membershipSources,
    ).toEqual(["inherited"]);

    const other = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/subject?subjectType=book&subjectId=${bookId}&scope=books`,
      remoteAddress: "192.0.2.245",
      headers: { cookie: otherCookie },
    });
    expect(other.statusCode).toBe(404);
    expect(JSON.stringify(other.json())).not.toContain("Reverse discovery");
  });

  it("keeps reverse dynamic evaluation batched with a 1k-work and 251-Shelf fixture", async () => {
    const workIds = Array.from(
      { length: 1000 },
      (_, index) => `x${String(index).padStart(5, "0")}`,
    );
    await pool.query(
      `INSERT INTO books(id,slug,slug_status,title)
       SELECT item.id,'d5-large-' || item.ordinality,'canonical','D5 large fixture ' || item.ordinality
       FROM unnest($1::text[]) WITH ORDINALITY AS item(id,ordinality)`,
      [workIds],
    );
    await pool.query(
      `INSERT INTO library_memberships(user_id,target_type,target_id)
       SELECT $1::uuid,'book',work_id FROM unnest($2::text[]) AS work_id`,
      [ownerId, workIds],
    );
    await pool.query(
      `INSERT INTO shelf_items(shelf_id,subject_type,subject_id,sort_order)
       SELECT $1::uuid,'book',work_id,ordinality::bigint
       FROM unnest($2::text[]) WITH ORDINALITY AS source(work_id,ordinality)
       ON CONFLICT DO NOTHING`,
      [shelfId, workIds],
    );
    const dynamicShelfIds = Array.from({ length: 251 }, () => generateId());
    await pool.query(
      `INSERT INTO shelves(id,owner_user_id,name,scope,membership_expression)
       SELECT shelf_id,$2::uuid,'D5 many Shelf ' || ordinal::text,'books',$3::jsonb
       FROM unnest($1::uuid[]) WITH ORDINALITY AS source(shelf_id,ordinal)`,
      [
        dynamicShelfIds,
        ownerId,
        JSON.stringify({
          type: "rule",
          field: "title",
          operator: "eq",
          value: "Shelf Test Book",
        }),
      ],
    );

    const explain = await pool.query(
      `EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON)
       SELECT shelf_id FROM shelf_items WHERE subject_type='book' AND subject_id=$1`,
      [bookId],
    );
    const plan = explain.rows[0]?.["QUERY PLAN"]?.[0];
    console.info(
      "D5 direct-reference plan",
      JSON.stringify({
        planningTime: plan?.["Planning Time"],
        executionTime: plan?.["Execution Time"],
        plan: plan?.Plan,
      }),
    );

    const querySpy = vi.spyOn(pool, "query");
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/subject?subjectType=book&subjectId=${bookId}&scope=books`,
      remoteAddress: "192.0.2.251",
      headers: { cookie: ownerCookie },
    });
    const queryCount = querySpy.mock.calls.length;
    querySpy.mockRestore();
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().data.shelves.length).toBeGreaterThanOrEqual(
      dynamicShelfIds.length,
    );
    expect(queryCount).toBeLessThan(30);
    console.info(
      `D5 reverse discovery: 1,001 accessible books, 251 dynamic Shelves, ${queryCount} database queries`,
    );
  });

  it("lists Universes with bounded searchable directory results", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      remoteAddress: "192.0.2.246",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Searchable D5 Universe A",
        kind: "universe",
        scope: "global",
        visibility: "private",
      },
    });
    expect(created.statusCode).toBe(200);
    const second = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      remoteAddress: "192.0.2.248",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Searchable D5 Universe B",
        kind: "universe",
        scope: "global",
        visibility: "private",
      },
    });
    expect(second.statusCode).toBe(200);
    const universeIds = [
      created.json().data.id as string,
      second.json().data.id as string,
    ];
    await pool.query(
      "UPDATE shelves SET artwork_mode='automatic' WHERE id=ANY($1::uuid[])",
      [universeIds],
    );
    await pool.query(
      `INSERT INTO shelf_items(shelf_id,subject_type,subject_id,sort_order)
       SELECT shelf_id,'book',$2::text,0 FROM unnest($1::uuid[]) AS shelf_id`,
      [universeIds, bookId],
    );
    const artworkQuerySpy = vi.spyOn(pool, "query");
    const artworkPage = await app.inject({
      method: "GET",
      url: "/api/v1/universes?q=Searchable%20D5&limit=10",
      remoteAddress: "192.0.2.250",
      headers: { cookie: ownerCookie },
    });
    const artworkQueryCount = artworkQuerySpy.mock.calls.length;
    artworkQuerySpy.mockRestore();
    expect(artworkPage.statusCode).toBe(200);
    expect(artworkPage.json().data.items).toHaveLength(2);
    expect(artworkQueryCount).toBeLessThan(30);
    console.info(
      `D5 Universe directory: 2 automatic-artwork Universes, ${artworkQueryCount} database queries`,
    );
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/universes?q=Searchable%20D5&limit=1",
      remoteAddress: "192.0.2.247",
      headers: { cookie: ownerCookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().data.items).toHaveLength(1);
    expect(response.json().data.items[0].name).toBe("Searchable D5 Universe A");
    expect(response.json().data.nextCursor).toBeTruthy();
    const next = await app.inject({
      method: "GET",
      url: `/api/v1/universes?q=Searchable%20D5&limit=1&cursor=${encodeURIComponent(response.json().data.nextCursor)}`,
      remoteAddress: "192.0.2.249",
      headers: { cookie: ownerCookie },
    });
    expect(next.statusCode).toBe(200);
    expect(next.json().data.items[0].name).toBe("Searchable D5 Universe B");
    expect(next.json().data.nextCursor).toBeNull();
  });

  it("returns current resolved Order positions through accessible Shelf context", async () => {
    const shelfForOrders = await createTestShelf("Order discovery shelf", {
      scope: "books",
      remoteAddress: "192.0.3.10",
    });
    const addToOrderShelf = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${shelfForOrders}/items`,
      remoteAddress: "192.0.3.11",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });
    expect(addToOrderShelf.statusCode).toBe(201);
    const orderIds: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const remoteAddress = `192.0.3.${20 + index}`;
      const created = await app.inject({
        method: "POST",
        url: "/api/v1/orders",
        remoteAddress,
        headers: {
          cookie: ownerCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: {
          name: `Context Work Order ${index}`,
          shelfId: shelfForOrders,
          entries: [{ title: "Shelf Test Book", domain: "book" }],
        },
      });
      expect(created.statusCode).toBe(201);
      const orderId = created.json().data.id as string;
      orderIds.push(orderId);
      const detail = await app.inject({
        method: "GET",
        url: `/api/v1/orders/${orderId}`,
        remoteAddress,
        headers: { cookie: ownerCookie },
      });
      const entryId = detail.json().data.entries[0].id as string;
      const resolved = await app.inject({
        method: "POST",
        url: `/api/v1/orders/${orderId}/entries/${entryId}/resolve`,
        remoteAddress,
        headers: {
          cookie: ownerCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: {
          expectedRevision: 1,
          subjectType: "book",
          subjectId: bookId,
        },
      });
      expect(resolved.statusCode).toBe(200);
    }

    const orderPlanResult = await pool.query(
      `EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON)
       SELECT revision_id,position FROM media_order_revision_entries
       WHERE resolution='resolved' AND resolved_subject_type='book' AND resolved_subject_id=$1`,
      [bookId],
    );
    const orderPlan = orderPlanResult.rows[0]?.["QUERY PLAN"]?.[0];
    console.info(
      "D5 Order-reference plan",
      JSON.stringify({
        planningTime: orderPlan?.["Planning Time"],
        executionTime: orderPlan?.["Execution Time"],
        plan: orderPlan?.Plan,
      }),
    );

    const querySpy = vi.spyOn(pool, "query");
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/subject?subjectType=book&subjectId=${bookId}&scope=books`,
      remoteAddress: "192.0.3.30",
      headers: { cookie: ownerCookie },
    });
    const queryCount = querySpy.mock.calls.length;
    querySpy.mockRestore();
    expect(response.statusCode).toBe(200);
    expect(response.json().data.orders).toHaveLength(3);
    expect(
      response
        .json()
        .data.orders.map((entry: { orderId: string }) => entry.orderId)
        .sort(),
    ).toEqual(orderIds.sort());
    expect(
      response
        .json()
        .data.orders.every(
          (entry: { position: number; shelfId: string }) =>
            entry.position === 0 && entry.shelfId === shelfForOrders,
        ),
    ).toBe(true);
    expect(queryCount).toBeLessThan(30);
    console.info(
      `D5 Work and Order discovery: 3 matching Orders in ${queryCount} database queries`,
    );
  });

  it("enforces nesting bounds and cycles transactionally, including concurrent edge writes", async () => {
    const config = await app.inject({
      method: "GET",
      url: "/api/v1/admin/system/configuration",
      headers: { cookie: adminCookie },
    });
    expect(config.json().data.shelfNestingLimit).toBe(2);
    const invalidLimit = await app.inject({
      method: "PATCH",
      url: "/api/v1/admin/system/configuration",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { shelfNestingLimit: 5 },
    });
    expect(invalidLimit.statusCode).toBe(400);
    const rootId = await createTestShelf("Depth root");
    const childId = await createTestShelf("Depth child");
    const grandchildId = await createTestShelf("Depth grandchild");
    const greatGrandchildId = await createTestShelf("Depth great grandchild");
    expect((await attachChild(rootId, childId)).statusCode).toBe(201);
    expect((await attachChild(childId, grandchildId)).statusCode).toBe(201);
    expect(
      (await attachChild(grandchildId, greatGrandchildId)).statusCode,
    ).toBe(422);
    expect((await attachChild(grandchildId, rootId)).statusCode).toBe(422);

    const deepRootId = await createTestShelf("Deep shared path root");
    const deepMiddleId = await createTestShelf("Deep shared path middle");
    const sharedParentId = await createTestShelf("Multiple path parent");
    const shallowRootId = await createTestShelf("Shallow shared path root");
    const leafId = await createTestShelf("Multiple path new leaf");
    expect((await attachChild(deepRootId, deepMiddleId)).statusCode).toBe(201);
    expect((await attachChild(deepMiddleId, sharedParentId)).statusCode).toBe(
      201,
    );
    expect((await attachChild(shallowRootId, sharedParentId)).statusCode).toBe(
      201,
    );
    expect((await attachChild(sharedParentId, leafId)).statusCode).toBe(422);

    const firstId = await createTestShelf("Concurrent first");
    const secondId = await createTestShelf("Concurrent second");
    const concurrent = await Promise.all([
      attachChild(firstId, secondId),
      attachChild(secondId, firstId),
    ]);
    expect(concurrent.map((response) => response.statusCode).sort()).toEqual([
      201, 422,
    ]);
    const edges = await pool.query(
      "SELECT count(*)::int AS count FROM shelf_relationships WHERE (parent_shelf_id=$1 AND child_shelf_id=$2) OR (parent_shelf_id=$2 AND child_shelf_id=$1)",
      [firstId, secondId],
    );
    expect(edges.rows[0].count).toBe(1);
  });

  it("honors an administrator depth limit without deleting existing relationships", async () => {
    const rootId = await createTestShelf("Lowering limit root");
    const childId = await createTestShelf("Lowering limit child");
    const grandchildId = await createTestShelf("Lowering limit grandchild");
    expect((await attachChild(rootId, childId)).statusCode).toBe(201);
    expect((await attachChild(childId, grandchildId)).statusCode).toBe(201);
    const current = await app.inject({
      method: "GET",
      url: "/api/v1/admin/system/configuration",
      headers: { cookie: adminCookie },
    });
    const lowered = await app.inject({
      method: "PATCH",
      url: "/api/v1/admin/system/configuration",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { shelfNestingLimit: 1, expectedToken: current.json().token },
    });
    expect(lowered.statusCode).toBe(200);
    const newChildId = await createTestShelf("Beyond lowered limit");
    expect((await attachChild(childId, newChildId)).statusCode).toBe(422);
    const stillNested = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${rootId}`,
      headers: { cookie: ownerCookie },
    });
    expect(stillNested.json().data.hierarchy.children).toHaveLength(1);
    expect(stillNested.json().data.items).toHaveLength(0);
    const secondLevel = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${childId}/hierarchy`,
      headers: { cookie: ownerCookie },
    });
    expect(
      secondLevel
        .json()
        .data.children.map(
          (entry: { shelf: { id: string } }) => entry.shelf.id,
        ),
    ).toEqual([grandchildId]);
    const restored = await app.inject({
      method: "PATCH",
      url: "/api/v1/admin/system/configuration",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { shelfNestingLimit: 2, expectedToken: lowered.json().token },
    });
    expect(restored.statusCode).toBe(200);
  });

  it("filters inherited subjects at each scope and hides private descendant metadata", async () => {
    const domainBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Shared hierarchy book", authors: [] },
    });
    const domainMovie = await app.inject({
      method: "POST",
      url: "/api/v1/movies",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Shared hierarchy movie" },
    });
    const scopedBookId = domainBook.json().data.id as string;
    const scopedMovieId = domainMovie.json().data.id as string;
    const rootId = await createTestShelf("Scoped books root", {
      cookie: adminCookie,
      scope: "books",
      visibility: "shared",
    });
    const childId = await createTestShelf("PRIVATE DESCENDANT NAME", {
      cookie: adminCookie,
    });
    const visibleChildId = await createTestShelf("Shared child", {
      cookie: adminCookie,
      visibility: "shared",
    });
    await pool.query(
      "INSERT INTO library_memberships (user_id,target_type,target_id) VALUES ($1,'book',$2) ON CONFLICT DO NOTHING",
      [otherId, scopedBookId],
    );
    expect((await attachChild(rootId, childId, adminCookie)).statusCode).toBe(
      201,
    );
    expect(
      (await attachChild(rootId, visibleChildId, adminCookie)).statusCode,
    ).toBe(201);
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${childId}/items`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: scopedBookId },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${visibleChildId}/items`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: scopedBookId },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${visibleChildId}/items`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "movie", subjectId: scopedMovieId },
    });

    const viewer = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${rootId}`,
      headers: { cookie: otherCookie },
    });
    expect(viewer.statusCode).toBe(200);
    expect(
      viewer
        .json()
        .data.items.map((item: { subjectType: string }) => item.subjectType),
    ).toEqual(["book"]);
    expect(
      viewer
        .json()
        .data.hierarchy.children.map(
          (entry: { shelf: { id: string } }) => entry.shelf.id,
        ),
    ).toEqual([visibleChildId]);
    expect(JSON.stringify(viewer.json().data)).not.toContain(childId);
    expect(JSON.stringify(viewer.json().data)).not.toContain(
      "PRIVATE DESCENDANT NAME",
    );
  });

  it("reorders child relationships and preserves children when a parent is deleted", async () => {
    const parentId = await createTestShelf("Ordering parent");
    const firstId = await createTestShelf("Ordering first child");
    const secondId = await createTestShelf("Ordering second child");
    expect((await attachChild(parentId, firstId)).statusCode).toBe(201);
    expect((await attachChild(parentId, secondId)).statusCode).toBe(201);
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${firstId}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });
    const reordered = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${parentId}/children/order`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        children: [
          { shelfId: secondId, sortOrder: 0 },
          { shelfId: firstId, sortOrder: 1 },
        ],
      },
    });
    expect(reordered.statusCode).toBe(200);
    const details = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${parentId}/hierarchy`,
      headers: { cookie: ownerCookie },
    });
    expect(
      details
        .json()
        .data.children.map(
          (entry: { shelf: { id: string } }) => entry.shelf.id,
        ),
    ).toEqual([secondId, firstId]);
    const targetParentId = await createTestShelf("Move destination");
    const moved = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${parentId}/children/${firstId}/move`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { targetParentShelfId: targetParentId },
    });
    expect(moved.statusCode).toBe(200);
    const movedFrom = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${parentId}/hierarchy`,
      headers: { cookie: ownerCookie },
    });
    expect(
      movedFrom
        .json()
        .data.children.map(
          (entry: { shelf: { id: string } }) => entry.shelf.id,
        ),
    ).toEqual([secondId]);
    const movedTo = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${targetParentId}/hierarchy`,
      headers: { cookie: ownerCookie },
    });
    expect(
      movedTo
        .json()
        .data.children.map(
          (entry: { shelf: { id: string } }) => entry.shelf.id,
        ),
    ).toEqual([firstId]);
    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/shelves/${parentId}`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
    });
    expect(deleted.statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/v1/shelves/${firstId}`,
          headers: { cookie: ownerCookie },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/v1/shelves/${secondId}`,
          headers: { cookie: ownerCookie },
        })
      ).statusCode,
    ).toBe(200);
    const retainedEdges = await pool.query(
      "SELECT parent_shelf_id, child_shelf_id FROM shelf_relationships WHERE child_shelf_id = ANY($1::uuid[]) ORDER BY child_shelf_id",
      [[firstId, secondId]],
    );
    expect(retainedEdges.rows).toEqual([
      { parent_shelf_id: targetParentId, child_shelf_id: firstId },
    ]);
    const retainedMembership = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${firstId}`,
      headers: { cookie: ownerCookie },
    });
    expect(
      retainedMembership
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toEqual([bookId]);
  });

  it("rejects invalid shelf icon ids", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Bad Icon Shelf",
        icon: "not-a-valid-icon",
        scope: "global",
        visibility: "private",
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("applies bounded bulk membership atomically and explicit add clears exclusions", async () => {
    const headers = {
      cookie: ownerCookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };
    const createdShelf = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers,
      payload: {
        name: `Bulk test ${generateId()}`,
        icon: "books",
        scope: "global",
        visibility: "private",
      },
    });
    const bulkShelfId = createdShelf.json().data.id as string;
    const inaccessibleBookId = generateId();
    const rejected = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${bulkShelfId}/items/bulk`,
      headers,
      payload: {
        action: "add",
        items: [
          { subjectType: "movie", subjectId: movieId },
          { subjectType: "book", subjectId: inaccessibleBookId },
        ],
      },
    });
    expect(rejected.statusCode).toBe(422);
    const afterRejected = await pool.query(
      "SELECT subject_type, subject_id FROM shelf_items WHERE shelf_id=$1 ORDER BY subject_type, subject_id",
      [bulkShelfId],
    );
    expect(afterRejected.rows).toEqual([]);

    const excluded = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${bulkShelfId}/items/bulk`,
      headers,
      payload: {
        action: "exclude",
        items: [{ subjectType: "book", subjectId: bookId }],
      },
    });
    expect(excluded.statusCode).toBe(200);
    const readded = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${bulkShelfId}/items/bulk`,
      headers,
      payload: {
        action: "add",
        items: [
          { subjectType: "book", subjectId: bookId },
          { subjectType: "movie", subjectId: movieId },
        ],
      },
    });
    expect(readded.statusCode).toBe(200);
    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${bulkShelfId}`,
      headers: { cookie: ownerCookie },
    });
    expect(
      detail
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toEqual(expect.arrayContaining([bookId, movieId]));
    const remainingExclusions = await pool.query(
      "SELECT subject_type, subject_id FROM shelf_excluded_items WHERE shelf_id=$1",
      [bulkShelfId],
    );
    expect(remainingExclusions.rows).toEqual([]);
    const removed = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${bulkShelfId}/items/bulk`,
      headers,
      payload: {
        action: "remove",
        items: [
          { subjectType: "book", subjectId: bookId },
          { subjectType: "movie", subjectId: movieId },
        ],
      },
    });
    expect(removed.statusCode).toBe(200);
    const afterRemove = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${bulkShelfId}?limit=50`,
      headers: { cookie: ownerCookie },
    });
    expect(afterRemove.json().data.page.total).toBe(0);
  });

  it("rejects bulk payloads over the documented limit", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${shelfId}/items/bulk`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        action: "remove",
        items: Array.from({ length: 101 }, (_, index) => ({
          subjectType: "book",
          subjectId: `nonexistent-${index}`,
        })),
      },
    });
    expect(response.statusCode).toBe(400);
  });

  it("resolves accessible Music Tracks and Artists with their domain navigation", async () => {
    const remoteAddress = "192.0.2.101";
    const headers = {
      cookie: ownerCookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };
    const album = await app.inject({
      method: "POST",
      url: "/api/v1/music/albums",
      remoteAddress,
      headers,
      payload: {
        title: `D1 Shelf Album ${generateId()}`,
        artistNames: ["D1 Shelf Artist"],
      },
    });
    expect(album.statusCode).toBe(201);
    const track = await app.inject({
      method: "POST",
      url: `/api/v1/music/albums/${album.json().data.slug}/tracks`,
      remoteAddress,
      headers,
      payload: { title: "D1 Shelf Track", trackNumber: 1 },
    });
    expect(track.statusCode).toBe(201);
    const artists = await app.inject({
      method: "GET",
      url: "/api/v1/music/artists?q=D1%20Shelf%20Artist",
      remoteAddress,
      headers: { cookie: ownerCookie },
    });
    const artist = artists
      .json()
      .data.find((entry: { name: string }) => entry.name === "D1 Shelf Artist");
    expect(artist).toBeTruthy();
    const id = await createTestShelf(`D1 Music ${generateId()}`, {
      remoteAddress,
    });
    const added = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items/bulk`,
      remoteAddress,
      headers,
      payload: {
        action: "add",
        items: [
          { subjectType: "track", subjectId: track.json().data.id },
          { subjectType: "artist", subjectId: artist.id },
        ],
      },
    });
    expect(added.statusCode).toBe(200);
    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      remoteAddress,
      headers: { cookie: ownerCookie },
    });
    expect(detail.statusCode).toBe(200);
    const resolved = detail.json().data.items;
    expect(resolved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          subjectType: "track",
          work: expect.objectContaining({
            href: `/music/albums/${album.json().data.slug}`,
          }),
        }),
        expect.objectContaining({
          subjectType: "artist",
          work: expect.objectContaining({
            href: `/music/artists/${artist.slug}`,
          }),
        }),
      ]),
    );
  });

  it("resolves TV Shows and Episodes through accessible show membership", async () => {
    const remoteAddress = "192.0.2.102";
    const showId = await tvService.createShow({
      title: `D1 Shelf TV ${generateId()}`,
    });
    const show = await database.query.tvShows.findFirst({
      where: eq(schema.tvShows.id, showId),
    });
    expect(show).toBeTruthy();
    const seasonId = crypto.randomUUID();
    await database.insert(schema.tvSeasons).values({
      id: seasonId,
      showId,
      seasonNumber: 1,
      title: "Season 1",
    });
    const episodeId = await tvService.createEpisode(showId, seasonId, {
      episodeNumber: 1,
      title: "Pilot",
    });
    await database.insert(schema.libraryMemberships).values({
      userId: ownerId,
      targetType: "show",
      targetId: showId,
    });
    const id = await createTestShelf(`D1 TV ${generateId()}`, {
      remoteAddress,
    });
    const headers = {
      cookie: ownerCookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };
    const added = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items/bulk`,
      remoteAddress,
      headers,
      payload: {
        action: "add",
        items: [
          { subjectType: "show", subjectId: showId },
          { subjectType: "tv_episode", subjectId: episodeId },
        ],
      },
    });
    expect(added.statusCode).toBe(200);
    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      remoteAddress,
      headers: { cookie: ownerCookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          subjectType: "show",
          work: expect.objectContaining({ href: `/tv/shows/${show!.slug}` }),
        }),
        expect.objectContaining({
          subjectType: "tv_episode",
          work: expect.objectContaining({
            href: `/tv/shows/${show!.slug}/s/1/e/1`,
          }),
        }),
      ]),
    );
  });

  it("evaluates exact Book Series and Movie Collection saved predicates", async () => {
    const remoteAddress = "192.0.2.103";
    const headers = {
      cookie: ownerCookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };
    const book = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      remoteAddress,
      headers,
      payload: { title: `D1 Exact Series ${generateId()}` },
    });
    const seriesId = crypto.randomUUID();
    await database.insert(schema.bookSeries).values({
      id: seriesId,
      name: `Exact Series ${generateId()}`,
    });
    await database.insert(schema.bookSeriesMembers).values({
      id: crypto.randomUUID(),
      seriesId,
      bookId: book.json().data.id,
      position: 1,
    });
    const movie = await app.inject({
      method: "POST",
      url: "/api/v1/movies",
      remoteAddress,
      headers,
      payload: { title: `D1 Exact Collection ${generateId()}` },
    });
    await database
      .insert(schema.libraryMemberships)
      .values({
        userId: ownerId,
        targetType: "movie",
        targetId: movie.json().data.id,
      })
      .onConflictDoNothing();
    const collection = await app.inject({
      method: "POST",
      url: "/api/v1/movies/collections",
      remoteAddress,
      headers,
      payload: { title: `Exact Collection ${generateId()}` },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/movies/collections/${collection.json().data.slug}/movies`,
      remoteAddress,
      headers,
      payload: { movieId: movie.json().data.id },
    });

    const seriesPreview = await app.inject({
      method: "POST",
      url: "/api/v1/shelves/view-preview",
      remoteAddress,
      headers,
      payload: {
        name: "Exact series preview",
        scope: "books",
        mode: "dynamic",
        sortLevels: [],
        expression: {
          type: "rule",
          field: "bookSeriesId",
          operator: "eq",
          value: seriesId,
        },
      },
    });
    expect(seriesPreview.statusCode).toBe(200);
    expect(seriesPreview.json().data.total).toBe(1);
    expect(seriesPreview.json().data.sample[0].subjectId).toBe(
      book.json().data.id,
    );

    const collectionPreview = await app.inject({
      method: "POST",
      url: "/api/v1/shelves/view-preview",
      remoteAddress,
      headers,
      payload: {
        name: "Exact collection preview",
        scope: "movies",
        mode: "dynamic",
        sortLevels: [],
        expression: {
          type: "rule",
          field: "movieCollectionId",
          operator: "eq",
          value: collection.json().data.id,
        },
      },
    });
    expect(collectionPreview.statusCode).toBe(200);
    expect(collectionPreview.json().data.total).toBe(1);
    expect(collectionPreview.json().data.sample[0].subjectId).toBe(
      movie.json().data.id,
    );
  });

  it("hides disabled-module Shelf subjects while preserving stored references", async () => {
    const remoteAddress = "192.0.2.104";
    const id = await createTestShelf(`D1 Disabled module ${generateId()}`, {
      remoteAddress,
    });
    const headers = {
      cookie: ownerCookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };
    const added = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items`,
      remoteAddress,
      headers,
      payload: { subjectType: "movie", subjectId: movieId },
    });
    expect(added.statusCode).toBe(201);
    const previous = await pool.query(
      "SELECT value FROM system_settings WHERE key='modules.enabled'",
    );
    await pool.query(
      `INSERT INTO system_settings(key,value) VALUES('modules.enabled',$1::jsonb)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=now()`,
      [JSON.stringify({ enabled: ["books"] })],
    );
    try {
      const hidden = await app.inject({
        method: "GET",
        url: `/api/v1/shelves/${id}?limit=50`,
        remoteAddress,
        headers: { cookie: ownerCookie },
      });
      expect(hidden.statusCode).toBe(200);
      expect(hidden.json().data.page.total).toBe(0);
      expect(hidden.json().data.items).toEqual([]);
      const retained = await pool.query(
        "SELECT count(*)::int AS total FROM shelf_items WHERE shelf_id=$1",
        [id],
      );
      expect(retained.rows[0]?.total).toBe(1);
    } finally {
      if (previous.rows.length > 0) {
        await pool.query(
          "UPDATE system_settings SET value=$1, updated_at=now() WHERE key='modules.enabled'",
          [previous.rows[0]?.value],
        );
      } else {
        await pool.query(
          "DELETE FROM system_settings WHERE key='modules.enabled'",
        );
      }
    }
    const restored = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}?limit=50`,
      remoteAddress,
      headers: { cookie: ownerCookie },
    });
    expect(restored.json().data.page.total).toBe(1);
    expect(restored.json().data.items[0].subjectId).toBe(movieId);
  });

  it("retains unsupported Photo/TTRPG references without resolving or exposing them", async () => {
    const remoteAddress = "192.0.2.105";
    const id = await createTestShelf(`D1 Unsupported refs ${generateId()}`, {
      remoteAddress,
    });
    const refs = [
      { subjectType: "photo", subjectId: generateId() },
      { subjectType: "ttrpg", subjectId: generateId() },
    ];
    const headers = {
      cookie: ownerCookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };
    const rejected = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items/bulk`,
      remoteAddress,
      headers,
      payload: { action: "add", items: refs },
    });
    expect(rejected.statusCode).toBe(422);
    await database
      .insert(schema.shelfItems)
      .values(refs.map((ref) => ({ shelfId: id, ...ref })));
    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}?limit=50`,
      remoteAddress,
      headers: { cookie: ownerCookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data.page.total).toBe(0);
    expect(detail.json().data.items).toEqual([]);
    const stored = await pool.query(
      "SELECT count(*)::int AS total FROM shelf_items WHERE shelf_id=$1",
      [id],
    );
    expect(stored.rows[0]?.total).toBe(2);
  });

  it("enforces Club-scoped Shelf roles, independent access, hierarchy privacy, viewer rules and deletion lifecycle", async () => {
    const adminHeaders = {
      cookie: adminCookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };
    const otherHeaders = {
      cookie: otherCookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };

    const clubResult = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: "/api/v1/clubs",
      headers: adminHeaders,
      payload: {
        name: `D2 Club ${generateId()}`,
        visibility: "public",
        context: "general",
      },
    });
    expect(clubResult.statusCode).toBe(201);
    const clubId = clubResult.json().data.id as string;

    const join = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/clubs/${clubId}/join`,
      headers: { cookie: otherCookie, origin: "http://localhost:5173" },
    });
    expect(join.statusCode).toBe(200);

    const createShelf = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/clubs/${clubId}/shelves`,
      headers: adminHeaders,
      payload: { name: `Club shelf ${generateId()}`, scope: "global" },
    });
    expect(createShelf.statusCode).toBe(201);
    const clubShelfId = createShelf.json().data.id as string;
    await database.insert(schema.clubShelves).values({
      clubId,
      shelfId: clubShelfId,
      createdByUserId: adminId,
    });
    const clubShelfRows = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/clubs/${clubId}/shelves`,
      headers: { cookie: adminCookie },
    });
    expect(
      clubShelfRows
        .json()
        .data.find(
          (row: { shelf: { id: string } }) => row.shelf.id === clubShelfId,
        )?.clubScoped,
    ).toBe(true);

    const memberView = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/shelves/${clubShelfId}?limit=10`,
      headers: { cookie: otherCookie },
    });
    expect(memberView.statusCode).toBe(200);
    expect(memberView.json().data.shelf.visibility).toBe("club");
    expect(memberView.json().data.shelf.clubId).toBe(clubId);
    expect(memberView.json().data.canEdit).toBe(false);

    const clubPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5yQAAAAASUVORK5CYII=",
      "base64",
    );
    const artworkBoundary = `----ClubShelfArtwork${generateId()}`;
    const clubArtworkUpload = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/shelves/${clubShelfId}/artwork`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": `multipart/form-data; boundary=${artworkBoundary}`,
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${artworkBoundary}\r\nContent-Disposition: form-data; name="file"; filename="club.png"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        clubPng,
        Buffer.from(`\r\n--${artworkBoundary}--\r\n`),
      ]),
    });
    expect(clubArtworkUpload.statusCode).toBe(200);
    const clubArtworkFileId = (await database.query.shelves.findFirst({
      where: eq(schema.shelves.id, clubShelfId),
    }))!.artworkFileId!;
    const memberClubArtwork = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/files/${clubArtworkFileId}/content`,
      headers: { cookie: otherCookie },
    });
    expect(memberClubArtwork.statusCode).toBe(200);

    const deniedEdit = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "PATCH",
      url: `/api/v1/shelves/${clubShelfId}`,
      headers: otherHeaders,
      payload: { name: "Unauthorized member edit" },
    });
    expect(deniedEdit.statusCode).toBe(403);

    const deniedBulk = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/shelves/${clubShelfId}/items/bulk`,
      headers: otherHeaders,
      payload: {
        action: "exclude",
        items: [{ subjectType: "book", subjectId: bookId }],
      },
    });
    expect(deniedBulk.statusCode).toBe(403);

    const inaccessibleBook = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: "/api/v1/books",
      headers: adminHeaders,
      payload: { title: `Private Club media ${generateId()}`, authors: [] },
    });
    expect(inaccessibleBook.statusCode).toBe(201);
    const privateBookId = inaccessibleBook.json().data.id as string;
    const addPrivateMedia = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/shelves/${clubShelfId}/items`,
      headers: adminHeaders,
      payload: { subjectType: "book", subjectId: privateBookId },
    });
    expect(addPrivateMedia.statusCode).toBe(201);
    const deniedBulkOnPrivateMedia = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/shelves/${clubShelfId}/items/bulk`,
      headers: otherHeaders,
      payload: {
        action: "exclude",
        items: [{ subjectType: "book", subjectId: privateBookId }],
      },
    });
    expect(deniedBulkOnPrivateMedia.statusCode).toBe(403);
    const privateMediaView = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/shelves/${clubShelfId}?limit=10`,
      headers: { cookie: otherCookie },
    });
    expect(privateMediaView.json().data.page.total).toBe(0);
    expect(JSON.stringify(privateMediaView.json().data)).not.toContain(
      privateBookId,
    );

    const privateChildResult = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: "/api/v1/shelves",
      headers: adminHeaders,
      payload: {
        name: `Private descendant ${generateId()}`,
        visibility: "private",
      },
    });
    const privateChildId = privateChildResult.json().data.id as string;
    const attachPrivateChild = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/shelves/${clubShelfId}/children`,
      headers: adminHeaders,
      payload: { childShelfId: privateChildId },
    });
    expect(attachPrivateChild.statusCode).toBe(201);
    const deniedHierarchyMutation = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/shelves/${clubShelfId}/children`,
      headers: otherHeaders,
      payload: { childShelfId: privateChildId },
    });
    expect(deniedHierarchyMutation.statusCode).toBe(403);
    const memberHierarchy = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/shelves/${clubShelfId}/hierarchy`,
      headers: { cookie: otherCookie },
    });
    expect(JSON.stringify(memberHierarchy.json().data)).not.toContain(
      privateChildId,
    );
    const memberItems = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/shelves/${clubShelfId}/items?limit=10`,
      headers: { cookie: otherCookie },
    });
    expect(memberItems.json().data.total).toBe(0);

    const ruleBook = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: "/api/v1/books",
      headers: adminHeaders,
      payload: { title: `Viewer state ${generateId()}`, authors: [] },
    });
    const ruleBookId = ruleBook.json().data.id as string;
    await ctx.libraryMembership.ensureWorkMembership(
      otherId,
      "book",
      ruleBookId,
    );
    await ctx.userState.setFavorite(otherId, "book", ruleBookId, true);
    await ctx.userState.setFavorite(adminId, "book", ruleBookId, false);
    const dynamicShelf = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/clubs/${clubId}/shelves`,
      headers: adminHeaders,
      payload: {
        name: `Viewer-scoped rule ${generateId()}`,
        scope: "global",
        membershipExpression: {
          type: "rule",
          field: "favorite",
          operator: "eq",
          value: true,
        },
      },
    });
    expect(dynamicShelf.statusCode).toBe(201);
    const dynamicShelfId = dynamicShelf.json().data.id as string;
    const memberRule = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/shelves/${dynamicShelfId}?limit=10`,
      headers: { cookie: otherCookie },
    });
    const ownerRule = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/shelves/${dynamicShelfId}?limit=10`,
      headers: { cookie: adminCookie },
    });
    expect(memberRule.json().data.page.total).toBe(1);
    expect(ownerRule.json().data.page.total).toBe(0);
    expect(memberRule.json().data.items[0].subjectId).toBe(ruleBookId);

    const promote = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "PATCH",
      url: `/api/v1/clubs/${clubId}/members/${otherId}`,
      headers: adminHeaders,
      payload: { role: "moderator" },
    });
    expect(promote.statusCode).toBe(200);
    const moderatorEdit = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "PATCH",
      url: `/api/v1/shelves/${clubShelfId}`,
      headers: otherHeaders,
      payload: { description: "Moderator managed" },
    });
    expect(moderatorEdit.statusCode).toBe(200);

    const demote = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "PATCH",
      url: `/api/v1/clubs/${clubId}/members/${otherId}`,
      headers: adminHeaders,
      payload: { role: "member" },
    });
    expect(demote.statusCode).toBe(200);
    const revokedEdit = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "PATCH",
      url: `/api/v1/shelves/${clubShelfId}`,
      headers: otherHeaders,
      payload: { description: "Revoked moderator" },
    });
    expect(revokedEdit.statusCode).toBe(403);

    const promoteForLink = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "PATCH",
      url: `/api/v1/clubs/${clubId}/members/${otherId}`,
      headers: adminHeaders,
      payload: { role: "moderator" },
    });
    expect(promoteForLink.statusCode).toBe(200);
    const secondClub = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: "/api/v1/clubs",
      headers: adminHeaders,
      payload: {
        name: `D2 destination ${generateId()}`,
        visibility: "public",
        context: "general",
      },
    });
    expect(secondClub.statusCode).toBe(201);
    const secondClubId = secondClub.json().data.id as string;
    const joinDestination = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/clubs/${secondClubId}/join`,
      headers: { cookie: otherCookie, origin: "http://localhost:5173" },
    });
    expect(joinDestination.statusCode).toBe(200);
    const promoteDestination = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "PATCH",
      url: `/api/v1/clubs/${secondClubId}/members/${otherId}`,
      headers: adminHeaders,
      payload: { role: "moderator" },
    });
    expect(promoteDestination.statusCode).toBe(200);
    const unauthorizedTransfer = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "PATCH",
      url: `/api/v1/shelves/${clubShelfId}`,
      headers: otherHeaders,
      payload: { clubId: secondClubId },
    });
    expect(unauthorizedTransfer.statusCode).toBe(403);
    expect(
      (
        await database.query.shelves.findFirst({
          where: eq(schema.shelves.id, clubShelfId),
        })
      )?.clubId,
    ).toBe(clubId);
    const privateIndependent = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: "/api/v1/shelves",
      headers: otherHeaders,
      payload: {
        name: `Independent private ${generateId()}`,
        visibility: "private",
        kind: "universe",
      },
    });
    const privateIndependentId = privateIndependent.json().data.id as string;
    const linkPrivate = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/clubs/${clubId}/shelf-links`,
      headers: otherHeaders,
      payload: { shelfId: privateIndependentId },
    });
    expect(linkPrivate.statusCode).toBe(201);
    const clubShelfList = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/clubs/${clubId}/shelves`,
      headers: { cookie: adminCookie },
    });
    expect(
      clubShelfList
        .json()
        .data.map((entry: { shelf: { id: string } }) => entry.shelf.id),
    ).not.toContain(privateIndependentId);
    const privateIndependentView = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/shelves/${privateIndependentId}`,
      headers: { cookie: adminCookie },
    });
    expect(privateIndependentView.statusCode).toBe(403);
    const demoteAfterLink = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "PATCH",
      url: `/api/v1/clubs/${clubId}/members/${otherId}`,
      headers: adminHeaders,
      payload: { role: "member" },
    });
    expect(demoteAfterLink.statusCode).toBe(200);

    const leave = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/clubs/${clubId}/leave`,
      headers: { cookie: otherCookie, origin: "http://localhost:5173" },
    });
    expect(leave.statusCode).toBe(200);
    const revokedClubArtwork = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/files/${clubArtworkFileId}/content`,
      headers: { cookie: otherCookie },
    });
    expect(revokedClubArtwork.statusCode).toBe(404);
    const revokedView = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/shelves/${clubShelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(revokedView.statusCode).toBe(403);
    const independentStillAccessible = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/shelves/${privateIndependentId}`,
      headers: { cookie: otherCookie },
    });
    expect(independentStillAccessible.statusCode).toBe(200);

    const rejoin = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: `/api/v1/clubs/${clubId}/join`,
      headers: { cookie: otherCookie, origin: "http://localhost:5173" },
    });
    expect(rejoin.statusCode).toBe(200);
    const removeMember = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "DELETE",
      url: `/api/v1/clubs/${clubId}/members/${otherId}`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
    });
    expect(removeMember.statusCode).toBe(200);
    const removedMemberView = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/shelves/${clubShelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(removedMemberView.statusCode).toBe(403);

    const orderResult = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "POST",
      url: "/api/v1/orders",
      headers: adminHeaders,
      payload: {
        name: `Club order ${generateId()}`,
        clubId,
        entries: [],
      },
    });
    expect(orderResult.statusCode).toBe(201);
    const orderId = orderResult.json().data.id as string;

    const deleteClub = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "DELETE",
      url: `/api/v1/clubs/${clubId}`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
    });
    expect(deleteClub.statusCode).toBe(200);
    const preservedShelf = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/shelves/${clubShelfId}?limit=10`,
      headers: { cookie: adminCookie },
    });
    expect(preservedShelf.statusCode).toBe(200);
    expect(preservedShelf.json().data.shelf.visibility).toBe("private");
    expect(preservedShelf.json().data.shelf.clubId).toBeNull();
    const preservedUniverse = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/shelves/${privateIndependentId}`,
      headers: { cookie: otherCookie },
    });
    expect(preservedUniverse.statusCode).toBe(200);
    expect(preservedUniverse.json().data.shelf.kind).toBe("universe");
    const rows = await pool.query(
      "SELECT count(*)::int AS total FROM shelf_relationships WHERE parent_shelf_id=$1 AND child_shelf_id=$2",
      [clubShelfId, privateChildId],
    );
    expect(rows.rows[0]?.total).toBe(1);
    const preservedOrder = await database.query.mediaOrders.findFirst({
      where: eq(schema.mediaOrders.id, orderId),
    });
    expect(preservedOrder).toBeTruthy();
    const clubOrderAssociation = await database.query.clubOrders.findFirst({
      where: eq(schema.clubOrders.orderId, orderId),
    });
    expect(clubOrderAssociation).toBeUndefined();
    const orderAfterClubDeletion = await app.inject({
      remoteAddress: "192.0.2.219",
      method: "GET",
      url: `/api/v1/orders/${orderId}`,
      headers: { cookie: adminCookie },
    });
    expect(orderAfterClubDeletion.statusCode).toBe(200);
    expect(orderAfterClubDeletion.json().data.revision.number).toBe(1);
  });

  it("clones dynamic Universe definitions, direct inclusions and local exclusions without materializing rule matches", async () => {
    const manualBook = await cloneInject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: `Manual clone inclusion ${generateId()}` },
    });
    expect(manualBook.statusCode).toBe(201);
    const manualBookId = manualBook.json().data.id as string;
    const hiddenSeriesBook = await cloneInject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: `Hidden series member ${generateId()}` },
    });
    expect(hiddenSeriesBook.statusCode).toBe(201);
    const hiddenBookId = hiddenSeriesBook.json().data.id as string;
    const hiddenSeriesId = generateId();
    await database.insert(schema.bookSeries).values({
      id: hiddenSeriesId,
      name: `Private series ${generateId()}`,
    });
    await database.insert(schema.bookSeriesMembers).values({
      id: generateId(),
      seriesId: hiddenSeriesId,
      bookId: hiddenBookId,
    });
    const expression = {
      type: "group",
      operator: "or",
      children: [
        {
          type: "group",
          operator: "and",
          children: [
            {
              type: "rule",
              field: "title",
              operator: "eq",
              value: "Shelf Test Book",
            },
            {
              type: "rule",
              field: "addedAt",
              operator: "gte",
              value: { type: "relative", amount: 365, unit: "day" },
            },
          ],
        },
        {
          type: "rule",
          field: "bookSeriesId",
          operator: "eq",
          value: hiddenSeriesId,
        },
      ],
    };
    const created = await cloneInject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        kind: "universe",
        name: `Dynamic Universe ${generateId()}`,
        description: "Universe clone description",
        icon: "books",
        scope: "books",
        visibility: "private",
        membershipExpression: expression,
        sortLevels: [{ field: "title", order: "desc" }],
      },
    });
    expect(created.statusCode, JSON.stringify(created.json())).toBe(200);
    const sourceId = created.json().data.id as string;
    await database.insert(schema.shelfItems).values({
      shelfId: sourceId,
      subjectType: "book",
      subjectId: hiddenBookId,
      sortOrder: 99,
    });
    const deniedPreview = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${sourceId}/clone/preview`,
      headers: { cookie: otherCookie, origin: "http://localhost:5173" },
      payload: {},
    });
    expect(deniedPreview.statusCode).toBe(403);
    expect(
      (
        await cloneInject({
          method: "POST",
          url: `/api/v1/shelves/${sourceId}/items`,
          headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
          payload: { subjectType: "book", subjectId: manualBookId },
        })
      ).statusCode,
    ).toBe(201);
    expect(
      (
        await cloneInject({
          method: "DELETE",
          url: `/api/v1/shelves/${sourceId}/items`,
          headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
          payload: { subjectType: "book", subjectId: bookId },
        })
      ).statusCode,
    ).toBe(200);

    const preview = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${sourceId}/clone/preview`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
      payload: { name: "Private Universe copy" },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().data).toMatchObject({
      name: "Private Universe copy",
      kind: "universe",
      descendantCount: 0,
      directItemCount: 1,
      exclusionCount: 1,
      orderCount: 0,
    });
    expect(JSON.stringify(preview.json())).not.toContain(hiddenBookId);
    const cloned = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${sourceId}/clone`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { name: "Private Universe copy" },
    });
    expect(cloned.statusCode).toBe(201);
    expect(cloned.json().data).toMatchObject({
      kind: "universe",
      shelfCount: 1,
      orderCount: 0,
    });
    const cloneId = cloned.json().data.id as string;
    const detail = await cloneInject({
      method: "GET",
      url: `/api/v1/shelves/${cloneId}`,
      headers: { cookie: ownerCookie },
    });
    expect(detail.statusCode, JSON.stringify(detail.json())).toBe(200);
    expect(detail.json().data.shelf).toMatchObject({
      name: "Private Universe copy",
      description: "Universe clone description",
      kind: "universe",
      visibility: "private",
      ownerUserId: ownerId,
      sortLevels: [{ field: "title", order: "desc" }],
    });
    expect(
      JSON.stringify(detail.json().data.shelf.membershipExpression),
    ).not.toContain(hiddenSeriesId);
    expect(
      JSON.stringify(detail.json().data.shelf.membershipExpression),
    ).toContain('"field":"inLibrary"');
    expect(detail.json().data.shelf.membershipExpression.children[0]).toEqual(
      expression.children[0],
    );
    expect(
      detail
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toEqual([manualBookId]);
    const counts = await pool.query(
      `SELECT
        (SELECT count(*)::int FROM shelf_items WHERE shelf_id=$1) AS direct_count,
        (SELECT count(*)::int FROM shelf_excluded_items WHERE shelf_id=$1) AS exclusion_count`,
      [cloneId],
    );
    expect(counts.rows[0]).toEqual({ direct_count: 1, exclusion_count: 1 });
    const sourceEdit = await cloneInject({
      method: "PATCH",
      url: `/api/v1/shelves/${sourceId}`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
      payload: { name: "Changed source" },
    });
    expect(sourceEdit.statusCode).toBe(200);
    const unchangedClone = await cloneInject({
      method: "GET",
      url: `/api/v1/shelves/${cloneId}`,
      headers: { cookie: ownerCookie },
    });
    expect(unchangedClone.json().data.shelf.name).toBe("Private Universe copy");
  });

  it("recursively clones accessible descendants once, preserves multi-parent ordering, omits private descendants and rolls back depth violations", async () => {
    const rootId = await createTestShelf(`Clone hierarchy ${generateId()}`, {
      remoteAddress: "192.0.2.231",
    });
    const childId = await createTestShelf(`Clone child ${generateId()}`, {
      remoteAddress: "192.0.2.231",
    });
    const leafId = await createTestShelf(`Clone leaf ${generateId()}`, {
      remoteAddress: "192.0.2.231",
    });
    const hiddenId = await createTestShelf(
      `Secret clone child ${generateId()}`,
      {
        cookie: otherCookie,
        remoteAddress: "192.0.2.231",
      },
    );
    expect(
      (await attachChild(rootId, childId, ownerCookie, "192.0.2.231"))
        .statusCode,
    ).toBe(201);
    expect(
      (await attachChild(rootId, leafId, ownerCookie, "192.0.2.231"))
        .statusCode,
    ).toBe(201);
    expect(
      (await attachChild(childId, leafId, ownerCookie, "192.0.2.231"))
        .statusCode,
    ).toBe(201);
    await database.insert(schema.shelfRelationships).values({
      parentShelfId: rootId,
      childShelfId: hiddenId,
      sortOrder: 99,
    });
    await database
      .update(schema.shelfRelationships)
      .set({ sortOrder: 7 })
      .where(eq(schema.shelfRelationships.childShelfId, childId));
    await database
      .update(schema.shelfRelationships)
      .set({ sortOrder: 3 })
      .where(eq(schema.shelfRelationships.parentShelfId, rootId));
    await database
      .update(schema.shelfRelationships)
      .set({ sortOrder: 7 })
      .where(
        and(
          eq(schema.shelfRelationships.parentShelfId, childId),
          eq(schema.shelfRelationships.childShelfId, leafId),
        ),
      );

    const preview = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${rootId}/clone/preview`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
      payload: { includeDescendants: true },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().data.descendantCount).toBe(2);
    expect(JSON.stringify(preview.json())).not.toContain(hiddenId);
    expect(JSON.stringify(preview.json())).not.toContain("Secret clone child");
    const cloned = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${rootId}/clone`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { includeDescendants: true },
    });
    expect(cloned.statusCode).toBe(201);
    expect(cloned.json().data.shelfCount).toBe(3);
    const cloneRootId = cloned.json().data.id as string;
    const rootHierarchy = await cloneInject({
      method: "GET",
      url: `/api/v1/shelves/${cloneRootId}/hierarchy`,
      headers: { cookie: ownerCookie },
    });
    const clonedChildId = rootHierarchy
      .json()
      .data.children.find((entry: { shelf: { name: string } }) =>
        entry.shelf.name.startsWith("Clone child"),
      ).shelf.id as string;
    const clonedLeafId = rootHierarchy
      .json()
      .data.children.find((entry: { shelf: { name: string } }) =>
        entry.shelf.name.startsWith("Clone leaf"),
      ).shelf.id as string;
    expect(clonedChildId).not.toBe(childId);
    expect(clonedLeafId).not.toBe(leafId);
    const childHierarchy = await cloneInject({
      method: "GET",
      url: `/api/v1/shelves/${clonedChildId}/hierarchy`,
      headers: { cookie: ownerCookie },
    });
    expect(
      childHierarchy
        .json()
        .data.children.map(
          (entry: { shelf: { id: string } }) => entry.shelf.id,
        ),
    ).toEqual([clonedLeafId]);
    const cloneEdges = await pool.query(
      `SELECT parent_shelf_id, child_shelf_id, sort_order FROM shelf_relationships
       WHERE parent_shelf_id = ANY($1::uuid[])
       ORDER BY parent_shelf_id, child_shelf_id`,
      [[cloneRootId, clonedChildId, clonedLeafId]],
    );
    expect(cloneEdges.rows).toHaveLength(3);
    expect(
      cloneEdges.rows.map((row) => row.sort_order).sort((a, b) => a - b),
    ).toEqual([3, 3, 7]);

    const deepIds = [0, 1, 2, 3].map((i) => `Depth clone ${i} ${generateId()}`);
    const createdDeep = await Promise.all(
      deepIds.map((name) =>
        createTestShelf(name, { remoteAddress: "192.0.2.231" }),
      ),
    );
    await database.insert(schema.shelfRelationships).values([
      {
        parentShelfId: createdDeep[0]!,
        childShelfId: createdDeep[1]!,
        sortOrder: 0,
      },
      {
        parentShelfId: createdDeep[1]!,
        childShelfId: createdDeep[2]!,
        sortOrder: 0,
      },
      {
        parentShelfId: createdDeep[2]!,
        childShelfId: createdDeep[3]!,
        sortOrder: 0,
      },
    ]);
    const before = await pool.query(
      "SELECT count(*)::int AS total FROM shelves WHERE owner_user_id=$1",
      [ownerId],
    );
    const rejected = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${createdDeep[0]}/clone`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { includeDescendants: true },
    });
    expect(rejected.statusCode).toBe(422);
    const after = await pool.query(
      "SELECT count(*)::int AS total FROM shelves WHERE owner_user_id=$1",
      [ownerId],
    );
    expect(after.rows[0]?.total).toBe(before.rows[0]?.total);

    const cyclicA = await createTestShelf(`Cycle clone A ${generateId()}`, {
      remoteAddress: "192.0.2.231",
    });
    const cyclicB = await createTestShelf(`Cycle clone B ${generateId()}`, {
      remoteAddress: "192.0.2.231",
    });
    await database.insert(schema.shelfRelationships).values([
      { parentShelfId: cyclicA, childShelfId: cyclicB, sortOrder: 0 },
      { parentShelfId: cyclicB, childShelfId: cyclicA, sortOrder: 0 },
    ]);
    const cyclicClone = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${cyclicA}/clone`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { includeDescendants: true },
    });
    expect(cyclicClone.statusCode).toBe(422);

    const oversizedRoot = await createTestShelf(
      `Oversized clone ${generateId()}`,
      { remoteAddress: "192.0.2.231" },
    );
    const oversizedChildIds = Array.from({ length: 100 }, () => generateId());
    await database.insert(schema.shelves).values(
      oversizedChildIds.map((id) => ({
        id,
        ownerUserId: ownerId,
        name: `Oversized child ${id}`,
        description: null,
        kind: "basic" as const,
        scope: "global",
        icon: "books",
        visibility: "private" as const,
        clubId: null,
        rules: null,
        membershipExpression: null,
        sortLevels: [],
      })),
    );
    await database.insert(schema.shelfRelationships).values(
      oversizedChildIds.map((childShelfId, sortOrder) => ({
        parentShelfId: oversizedRoot,
        childShelfId,
        sortOrder,
      })),
    );
    const oversizedClone = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${oversizedRoot}/clone`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { includeDescendants: true },
    });
    expect(oversizedClone.statusCode).toBe(422);
  });

  it("copies authorized associated Orders independently and redacts inaccessible local references", async () => {
    const sourceShelfId = await createTestShelf(
      `Order clone source ${generateId()}`,
      { remoteAddress: "192.0.2.231" },
    );
    const privateBook = await cloneInject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: `Private order reference ${generateId()}` },
    });
    expect(privateBook.statusCode).toBe(201);
    const privateBookId = privateBook.json().data.id as string;
    const order = await cloneInject({
      method: "POST",
      url: "/api/v1/orders",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: `Clone Order ${generateId()}`,
        type: "custom",
        shelfId: sourceShelfId,
        entries: [
          {
            id: "accessible-book",
            title: "Shelf Test Book",
            domain: "book",
            note: "Keep advanced notes",
            optional: true,
            alternatives: [{ title: "Alternate title", domain: "book" }],
            group: { id: "clone-group", name: "Part one", mode: "parallel" },
          },
          {
            id: "private-book",
            title: "Private referenced book",
            domain: "book",
          },
          {
            id: "unresolved-reference",
            title: "Portable unresolved reference",
            domain: "book",
            note: "Keep unresolved portable entries",
          },
        ],
      },
    });
    expect(order.statusCode).toBe(201);
    const sourceOrderId = order.json().data.id as string;
    const sourceDetail = await cloneInject({
      method: "GET",
      url: `/api/v1/orders/${sourceOrderId}`,
      headers: { cookie: ownerCookie },
    });
    expect(sourceDetail.statusCode).toBe(200);
    const visibleEntry = sourceDetail
      .json()
      .data.entries.find(
        (entry: { id: string }) => entry.id === "accessible-book",
      );
    const resolveVisible = await cloneInject({
      method: "POST",
      url: `/api/v1/orders/${sourceOrderId}/entries/accessible-book/resolve`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
      payload: {
        expectedRevision: 1,
        subjectType: "book",
        subjectId: bookId,
      },
    });
    expect(resolveVisible.statusCode).toBe(200);
    const currentRevision = await database.query.mediaOrderRevisions.findFirst({
      where: eq(schema.mediaOrderRevisions.orderId, sourceOrderId),
      orderBy: (revisions, { desc }) => [desc(revisions.revisionNumber)],
    });
    const privateEntryIdentity =
      await database.query.mediaOrderEntries.findFirst({
        where: eq(schema.mediaOrderEntries.stableId, "private-book"),
      });
    expect(currentRevision).toBeTruthy();
    expect(privateEntryIdentity).toBeTruthy();
    await database
      .update(schema.mediaOrderRevisionEntries)
      .set({
        resolution: "resolved",
        resolvedSubjectType: "book",
        resolvedSubjectId: privateBookId,
      })
      .where(
        and(
          eq(schema.mediaOrderRevisionEntries.revisionId, currentRevision!.id),
          eq(
            schema.mediaOrderRevisionEntries.orderEntryId,
            privateEntryIdentity!.id,
          ),
        ),
      );

    const clonePreview = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${sourceShelfId}/clone/preview`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
      payload: { copyOrders: true },
    });
    expect(clonePreview.statusCode).toBe(200);
    expect(clonePreview.json().data.orderCount).toBe(1);
    const cloned = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${sourceShelfId}/clone`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { copyOrders: true },
    });
    expect(cloned.statusCode).toBe(201);
    const cloneId = cloned.json().data.id as string;
    const cloneOrderAssociation = await database.query.shelfOrders.findFirst({
      where: eq(schema.shelfOrders.shelfId, cloneId),
    });
    expect(cloneOrderAssociation).toBeTruthy();
    const copiedDetail = await cloneInject({
      method: "GET",
      url: `/api/v1/orders/${cloneOrderAssociation!.orderId}`,
      headers: { cookie: ownerCookie },
    });
    expect(copiedDetail.statusCode).toBe(200);
    const copiedEntries = copiedDetail.json().data.entries;
    expect(copiedEntries).toHaveLength(3);
    expect(copiedEntries[0]).toMatchObject({
      id: "accessible-book",
      note: "Keep advanced notes",
      optional: true,
      group: { id: "clone-group", mode: "parallel" },
      resolution: { state: "resolved", subjectType: "book", subjectId: bookId },
    });
    expect(copiedEntries[0].alternatives[0].title).toBe("Alternate title");
    expect(copiedEntries[1].resolution).toMatchObject({
      state: "unavailable",
      subjectType: null,
      subjectId: null,
    });
    expect(copiedEntries[2]).toMatchObject({
      id: "unresolved-reference",
      title: "Portable unresolved reference",
      note: "Keep unresolved portable entries",
      resolution: { state: "unresolved", subjectType: null, subjectId: null },
    });
    expect(JSON.stringify(copiedDetail.json())).not.toContain(privateBookId);
    const cloneOrder = await database.query.mediaOrders.findFirst({
      where: eq(schema.mediaOrders.id, cloneOrderAssociation!.orderId),
    });
    expect(cloneOrder?.ownerUserId).toBe(ownerId);
    expect(cloneOrder?.currentRevisionNumber).toBe(1);
    const grants = await database.query.mediaOrderGrants.findMany({
      where: eq(
        schema.mediaOrderGrants.orderId,
        cloneOrderAssociation!.orderId,
      ),
    });
    expect(grants).toHaveLength(0);
    const sourceAfter = await database.query.mediaOrders.findFirst({
      where: eq(schema.mediaOrders.id, sourceOrderId),
    });
    expect(sourceAfter?.currentRevisionNumber).toBe(2);
    const sourceRevisionCount =
      await database.query.mediaOrderRevisions.findMany({
        where: eq(schema.mediaOrderRevisions.orderId, sourceOrderId),
      });
    expect(sourceRevisionCount).toHaveLength(2);
    const editCopy = await cloneInject({
      method: "PATCH",
      url: `/api/v1/orders/${cloneOrderAssociation!.orderId}`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
      payload: { expectedRevision: 1, name: "Edited copy" },
    });
    expect(editCopy.statusCode).toBe(200);
    const independent = await database.query.mediaOrders.findFirst({
      where: eq(schema.mediaOrders.id, sourceOrderId),
    });
    expect(independent?.currentRevisionNumber).toBe(2);
    expect(visibleEntry?.resolution.state).toBe("unresolved");
  });

  it("allows read-only Club members to make private copies and preserves D2 deletion ownership fallback", async () => {
    const club = await cloneInject({
      method: "POST",
      url: "/api/v1/clubs",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { name: `Clone Club ${generateId()}`, visibility: "private" },
    });
    expect(club.statusCode).toBe(201);
    const clubId = club.json().data.id as string;
    const member = await cloneInject({
      method: "POST",
      url: `/api/v1/clubs/${clubId}/invites`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
      payload: { username: "shelfowner" },
    });
    expect(member.statusCode).toBe(201);
    const invite = await database.query.clubInvites.findFirst({
      where: eq(schema.clubInvites.clubId, clubId),
    });
    expect(invite).toBeTruthy();
    const join = await cloneInject({
      method: "POST",
      url: `/api/v1/clubs/invites/${invite!.token}/accept`,
      headers: { cookie: ownerCookie, origin: "http://localhost:5173" },
    });
    expect(join.statusCode).toBe(200);
    const source = await cloneInject({
      method: "POST",
      url: `/api/v1/clubs/${clubId}/shelves`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { name: `Club source ${generateId()}`, scope: "global" },
    });
    expect(source.statusCode).toBe(201);
    const sourceId = source.json().data.id as string;
    const clone = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${sourceId}/clone`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {},
    });
    expect(clone.statusCode).toBe(201);
    const cloneRow = await database.query.shelves.findFirst({
      where: eq(schema.shelves.id, clone.json().data.id),
    });
    expect(cloneRow).toMatchObject({
      ownerUserId: ownerId,
      visibility: "private",
      clubId: null,
    });

    const deleteClub = await cloneInject({
      method: "DELETE",
      url: `/api/v1/clubs/${clubId}`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
    });
    expect(deleteClub.statusCode).toBe(200);
    const fallbackSource = await database.query.shelves.findFirst({
      where: eq(schema.shelves.id, sourceId),
    });
    expect(fallbackSource).toMatchObject({
      ownerUserId: adminId,
      visibility: "private",
      clubId: null,
    });
    const fallbackClone = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${sourceId}/clone`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {},
    });
    expect(fallbackClone.statusCode).toBe(201);
    const fallbackCloneRow = await database.query.shelves.findFirst({
      where: eq(schema.shelves.id, fallbackClone.json().data.id),
    });
    expect(fallbackCloneRow?.ownerUserId).toBe(adminId);
  });

  it("uploads protected artwork, shares file references safely through cloning, and falls back after reset or deletion", async () => {
    const shelf = await createTestShelf(`Artwork upload ${generateId()}`, {
      cookie: adminCookie,
      remoteAddress: "198.51.100.151",
    });
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5yQAAAAASUVORK5CYII=",
      "base64",
    );
    const boundary = `----ShelfArtwork${generateId()}`;
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="cover.png"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      png,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const upload = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${shelf}/artwork`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    expect(upload.statusCode, JSON.stringify(upload.json())).toBe(200);
    const originalFileId = (await database.query.shelves.findFirst({
      where: eq(schema.shelves.id, shelf),
    }))!.artworkFileId!;
    const replacementPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
      "base64",
    );
    const replacementBoundary = `----ShelfArtworkReplacement${generateId()}`;
    const replacementUpload = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${shelf}/artwork`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": `multipart/form-data; boundary=${replacementBoundary}`,
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${replacementBoundary}\r\nContent-Disposition: form-data; name="file"; filename="replacement.png"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        replacementPng,
        Buffer.from(`\r\n--${replacementBoundary}--\r\n`),
      ]),
    });
    expect(replacementUpload.statusCode).toBe(200);
    const uploaded = await database.query.shelves.findFirst({
      where: eq(schema.shelves.id, shelf),
    });
    expect(uploaded).toMatchObject({
      artworkMode: "upload",
      artworkSubjectType: null,
      artworkSubjectId: null,
    });
    const fileId = uploaded!.artworkFileId!;
    expect(fileId).not.toBe(originalFileId);
    const streamed = await cloneInject({
      method: "GET",
      url: `/api/v1/files/${fileId}/content`,
      headers: { cookie: adminCookie },
    });
    expect(streamed.statusCode).toBe(200);
    expect(streamed.headers["content-type"]).toContain("image/png");
    const denied = await cloneInject({
      method: "GET",
      url: `/api/v1/files/${fileId}/content`,
      headers: { cookie: otherCookie },
    });
    expect(denied.statusCode).toBe(404);
    const hiddenMetadata = await cloneInject({
      method: "GET",
      url: `/api/v1/files/${fileId}`,
      headers: { cookie: otherCookie },
    });
    expect(hiddenMetadata.statusCode).toBe(404);
    const unauthorizedEdit = await cloneInject({
      method: "PATCH",
      url: `/api/v1/shelves/${shelf}/artwork`,
      headers: { cookie: otherCookie, origin: "http://localhost:5173" },
      payload: { mode: "icon" },
    });
    expect(unauthorizedEdit.statusCode).toBe(403);
    expect(
      (
        await database.query.shelves.findFirst({
          where: eq(schema.shelves.id, shelf),
        })
      )?.artworkFileId,
    ).toBe(fileId);

    const shared = await cloneInject({
      method: "PATCH",
      url: `/api/v1/shelves/${shelf}`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
      payload: { visibility: "shared" },
    });
    expect(shared.statusCode).toBe(200);
    const sharedAsset = await cloneInject({
      method: "GET",
      url: `/api/v1/files/${fileId}/content`,
      headers: { cookie: otherCookie },
    });
    expect(sharedAsset.statusCode).toBe(200);
    await cloneInject({
      method: "PATCH",
      url: `/api/v1/shelves/${shelf}`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
      payload: { visibility: "private" },
    });
    const revokedAsset = await cloneInject({
      method: "GET",
      url: `/api/v1/files/${fileId}/content`,
      headers: { cookie: otherCookie },
    });
    expect(revokedAsset.statusCode).toBe(404);

    const clone = await cloneInject({
      method: "POST",
      url: `/api/v1/shelves/${shelf}/clone`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
      payload: { name: `Artwork clone ${generateId()}` },
    });
    expect(clone.statusCode).toBe(201);
    const cloneId = clone.json().data.id as string;
    const cloneRow = await database.query.shelves.findFirst({
      where: eq(schema.shelves.id, cloneId),
    });
    expect(cloneRow).toMatchObject({
      artworkMode: "upload",
      artworkFileId: fileId,
    });
    const reset = await cloneInject({
      method: "PATCH",
      url: `/api/v1/shelves/${shelf}/artwork`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
      payload: { mode: "icon" },
    });
    expect(reset.statusCode).toBe(200);
    await cloneInject({
      method: "DELETE",
      url: `/api/v1/shelves/${shelf}`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
    });
    const retained = await database.query.files.findFirst({
      where: eq(schema.files.id, fileId),
    });
    expect(retained).toBeTruthy();
    const cloneDetail = await cloneInject({
      method: "GET",
      url: `/api/v1/shelves/${cloneId}`,
      headers: { cookie: adminCookie },
    });
    expect(cloneDetail.json().data.shelf.artworkFileId).toBe(fileId);
    await cloneInject({
      method: "PATCH",
      url: `/api/v1/shelves/${cloneId}/artwork`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
      payload: { mode: "icon" },
    });
    expect(
      (
        await database.query.files.findFirst({
          where: eq(schema.files.id, fileId),
        })
      )?.id,
    ).toBe(fileId);
    const orphanedUpload = await cloneInject({
      method: "GET",
      url: `/api/v1/files/${fileId}/content`,
      headers: { cookie: otherCookie },
    });
    expect(orphanedUpload.statusCode).toBe(404);
  });

  it("uses accessible media and bounded batched member artwork for Shelf lists", async () => {
    const artworkTitle = `Artwork member ${generateId()}`;
    const accessibleBook = await cloneInject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: artworkTitle },
    });
    const subjectId = accessibleBook.json().data.id as string;
    const representationId = await createBookRepresentation(
      database,
      subjectId,
    );
    const storageLocationId = await ctx.files.getManagedStorageLocationId();
    expect(storageLocationId).toBeTruthy();
    const imageFileId = await ctx.files.storeDerivedFile({
      storageLocationId: storageLocationId!,
      relativePath: `artwork/test/${generateId()}.png`,
      data: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5yQAAAAASUVORK5CYII=",
        "base64",
      ),
      mediaType: "image/png",
    });
    await database.insert(schema.representationFiles).values({
      representationId,
      fileId: imageFileId,
      role: "cover",
      sortOrder: 0,
    });
    await database
      .update(schema.books)
      .set({ coverFileId: imageFileId })
      .where(eq(schema.books.id, subjectId));

    const mediaShelf = await createTestShelf(`Selected art ${generateId()}`, {
      cookie: adminCookie,
      visibility: "shared",
      remoteAddress: "198.51.100.152",
    });
    await database.insert(schema.shelfItems).values({
      shelfId: mediaShelf,
      subjectType: "book",
      subjectId,
    });
    const selected = await cloneInject({
      method: "PATCH",
      url: `/api/v1/shelves/${mediaShelf}/artwork`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
      payload: { mode: "media", subjectType: "book", subjectId },
    });
    expect(selected.statusCode).toBe(200);
    const ownerDetail = await cloneInject({
      method: "GET",
      url: `/api/v1/shelves/${mediaShelf}`,
      headers: { cookie: adminCookie },
    });
    expect(ownerDetail.json().data.shelf.artworkFileId).toBe(imageFileId);
    const otherDetail = await cloneInject({
      method: "GET",
      url: `/api/v1/shelves/${mediaShelf}`,
      headers: { cookie: otherCookie },
    });
    expect(otherDetail.json().data.shelf.artworkFileId).toBeNull();
    const inaccessibleMedia = await cloneInject({
      method: "GET",
      url: `/api/v1/files/${imageFileId}/content`,
      headers: { cookie: otherCookie },
    });
    expect(inaccessibleMedia.statusCode).toBe(403);

    const automaticIds = await Promise.all(
      Array.from({ length: 4 }, async (_, index) => {
        const id = await createTestShelf(`Auto art ${index} ${generateId()}`, {
          scope: "books",
          cookie: adminCookie,
          remoteAddress: `198.51.100.${160 + index}`,
          membershipExpression: {
            type: "rule",
            field: "title",
            operator: "eq",
            value: artworkTitle,
          },
        });
        const mode = await cloneInject({
          method: "PATCH",
          url: `/api/v1/shelves/${id}/artwork`,
          headers: { cookie: adminCookie, origin: "http://localhost:5173" },
          payload: { mode: "automatic" },
        });
        expect(mode.statusCode).toBe(200);
        return id;
      }),
    );
    const membership = (
      ctx.shelves as unknown as {
        membership: {
          getArtworkRepresentatives: (...args: unknown[]) => unknown;
        };
      }
    ).membership;
    const batchSpy = vi.spyOn(membership, "getArtworkRepresentatives");
    const instrumentedPool = pool as unknown as {
      query: (...args: unknown[]) => Promise<unknown>;
    };
    const originalQuery = instrumentedPool.query.bind(pool);
    let queryCount = 0;
    instrumentedPool.query = (...args) => {
      queryCount += 1;
      return originalQuery(...args);
    };
    const startedAt = performance.now();
    let shelfList: Awaited<ReturnType<typeof cloneInject>>;
    try {
      shelfList = await cloneInject({
        method: "GET",
        url: "/api/v1/shelves?scope=books",
        headers: { cookie: adminCookie },
      });
    } finally {
      instrumentedPool.query = originalQuery;
    }
    const elapsedMs = performance.now() - startedAt;
    expect(shelfList.statusCode).toBe(200);
    expect(batchSpy).toHaveBeenCalledTimes(1);
    expect(batchSpy.mock.calls[0]?.[1]).toHaveLength(4);
    expect(queryCount).toBeLessThanOrEqual(20);
    console.info("D4 automatic Shelf artwork page sample", {
      automaticShelves: 4,
      databaseQueries: queryCount,
      endpointMs: Number(elapsedMs.toFixed(2)),
      returnedShelves: shelfList.json().data.length,
    });
    batchSpy.mockRestore();
    const shelfById = new Map(
      shelfList.json().data.map((shelf: { id: string }) => [shelf.id, shelf]),
    );
    for (const id of automaticIds) {
      expect(shelfById.get(id)).toMatchObject({
        artworkMode: "automatic",
        artworkFileId: imageFileId,
      });
    }

    const privateDescendant = await createTestShelf(
      `Private art descendant ${generateId()}`,
      { cookie: adminCookie, remoteAddress: "198.51.100.175" },
    );
    await database.insert(schema.shelfItems).values({
      shelfId: privateDescendant,
      subjectType: "book",
      subjectId,
    });
    const sharedAutoRoot = await createTestShelf(
      `Shared auto art ${generateId()}`,
      {
        cookie: adminCookie,
        visibility: "shared",
        remoteAddress: "198.51.100.176",
      },
    );
    const attached = await attachChild(
      sharedAutoRoot,
      privateDescendant,
      adminCookie,
      "198.51.100.176",
    );
    expect(attached.statusCode).toBe(201);
    const autoRootMode = await cloneInject({
      method: "PATCH",
      url: `/api/v1/shelves/${sharedAutoRoot}/artwork`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
      payload: { mode: "automatic" },
    });
    expect(autoRootMode.statusCode).toBe(200);
    const otherAutoRoot = await cloneInject({
      method: "GET",
      url: `/api/v1/shelves/${sharedAutoRoot}`,
      headers: { cookie: otherCookie },
    });
    expect(otherAutoRoot.statusCode).toBe(200);
    expect(otherAutoRoot.json().data.shelf.artworkFileId).toBeNull();
    expect(JSON.stringify(otherAutoRoot.json())).not.toContain(
      privateDescendant,
    );

    await database
      .delete(schema.libraryMemberships)
      .where(
        and(
          eq(schema.libraryMemberships.userId, adminId),
          eq(schema.libraryMemberships.targetType, "book"),
          eq(schema.libraryMemberships.targetId, subjectId),
        ),
      );
    const revokedSelection = await cloneInject({
      method: "GET",
      url: `/api/v1/shelves/${mediaShelf}`,
      headers: { cookie: ownerCookie },
    });
    expect(revokedSelection.json().data.shelf.artworkFileId).toBeNull();
  });

  it("evaluates Comic completion in a Comics scoped dynamic Shelf", async () => {
    const comicId = generateId().replaceAll("-", "").slice(-6);
    await database.insert(schema.comics).values({
      id: comicId,
      slug: `shelf-comic-${comicId}`,
      title: "Completed Shelf Comic",
      sortTitle: "Completed Shelf Comic",
    });
    await database.insert(schema.libraryMemberships).values({
      userId: ownerId,
      targetType: "comic",
      targetId: comicId,
    });
    await database.insert(schema.workConsumptionRecords).values({
      id: generateId(),
      userId: ownerId,
      workType: "comic",
      workId: comicId,
      status: "completed",
    });

    const shelfId = await createTestShelf(`Completed Comics ${comicId}`, {
      scope: "comics",
      membershipExpression: {
        type: "rule",
        field: "status",
        operator: "eq",
        value: "completed",
      },
    });
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${shelfId}`,
      headers: { cookie: ownerCookie },
    });
    expect(response.statusCode).toBe(200);
    expect(
      response
        .json()
        .data.items.some(
          (item: { subjectType: string; subjectId: string }) =>
            item.subjectType === "comic" && item.subjectId === comicId,
        ),
    ).toBe(true);
  });
});

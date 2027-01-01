import { testDatabaseUrl } from "./helpers/test-database.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hash } from "@node-rs/argon2";
import { and, eq, inArray } from "drizzle-orm";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildApp } from "../src/server/http/app.js";
import { createDb, createPool } from "../src/server/db/client.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";

const DATABASE_URL = testDatabaseUrl();

describe("Shared Orders API", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let storageRoot = "";
  let adminCookie = "";
  let memberCookie = "";
  let editorCookie = "";
  let editorId = "";
  let sharedShelfId = "";
  let memberShelfId = "";
  let clubId = "";
  let orderId = "";
  let orderEntryIds: string[] = [];
  const suffix = generateId().slice(0, 8);
  const emails = [
    `orders-admin-${suffix}@test.local`,
    `orders-member-${suffix}@test.local`,
    `orders-editor-${suffix}@test.local`,
  ];

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-orders-"));
    process.env.STORAGE_ROOT = storageRoot;

    const initialPool = createPool(DATABASE_URL);
    const initialDb = createDb(initialPool);
    await migrate(initialDb, { migrationsFolder: "./drizzle" });
    await seed(initialDb);
    await initialPool.end();

    const built = await buildApp();
    app = built.app;
    pool = built.pool;
    const db = createDb(pool);

    async function setupUser(
      email: string,
      username: string,
      roleName: string,
    ) {
      const userId = generateId();
      await db.delete(schema.users).where(eq(schema.users.email, email));
      await db.insert(schema.users).values({
        id: userId,
        email,
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2065",
        profileHandle: `${username}${suffix}`,
        displayName: `${username}${suffix}`,
        passwordHash: await hash("password123"),
      });
      await db.insert(schema.userPreferences).values({ userId });
      const role = await db.query.roles.findFirst({
        where: eq(schema.roles.name, roleName),
      });
      if (!role) throw new Error(`Missing role ${roleName}`);
      await db.insert(schema.userRoles).values({ userId, roleId: role.id });
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: {
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: { email, password: "password123" },
      });
      expect(login.statusCode).toBe(200);
      return {
        id: userId,
        cookie: login.headers["set-cookie"]?.toString() ?? "",
      };
    }

    const admin = await setupUser(emails[0]!, `ordersadmin`, ROLE_NAMES.ADMIN);
    adminCookie = admin.cookie;
    const member = await setupUser(
      emails[1]!,
      `ordersmember`,
      ROLE_NAMES.MEMBER,
    );
    memberCookie = member.cookie;
    const editor = await setupUser(
      emails[2]!,
      `orderseditor`,
      ROLE_NAMES.MEMBER,
    );
    editorId = editor.id;
    editorCookie = editor.cookie;

    const sharedShelf = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: `Order Source ${suffix}`,
        scope: "global",
        visibility: "shared",
      },
    });
    expect(sharedShelf.statusCode).toBe(200);
    sharedShelfId = sharedShelf.json().data.id;

    const memberShelf = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: memberCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: `Member Shelf ${suffix}`,
        scope: "global",
        visibility: "private",
      },
    });
    expect(memberShelf.statusCode).toBe(200);
    memberShelfId = memberShelf.json().data.id;

    const club = await app.inject({
      method: "POST",
      url: "/api/v1/clubs",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: `Order Club ${suffix}`,
        visibility: "private",
        context: "book",
      },
    });
    expect(club.statusCode).toBe(201);
    clubId = club.json().data.id;

    const order = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Original Order",
        type: "publication",
        shelfId: sharedShelfId,
        entries: [
          { title: "The Lightning Thief", domain: "book", releaseYear: 2005 },
          { title: "The Lightning Thief", domain: "book", releaseYear: 2005 },
        ],
      },
    });
    expect(order.statusCode).toBe(201);
    orderId = order.json().data.id;

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}`,
      headers: { cookie: adminCookie },
    });
    expect(detail.statusCode).toBe(200);
    orderEntryIds = detail
      .json()
      .data.entries.map((entry: { id: string }) => entry.id);
  });

  afterAll(async () => {
    if (pool) {
      const db = createDb(pool);
      const admin = await db.query.users.findFirst({
        where: eq(schema.users.email, emails[0]!),
      });
      if (admin) {
        const ownedOrders = await db
          .select({ id: schema.mediaOrders.id })
          .from(schema.mediaOrders)
          .where(eq(schema.mediaOrders.ownerUserId, admin.id));
        if (ownedOrders.length) {
          const revisions = await db
            .select({ id: schema.mediaOrderRevisions.id })
            .from(schema.mediaOrderRevisions)
            .where(
              inArray(
                schema.mediaOrderRevisions.orderId,
                ownedOrders.map((order) => order.id),
              ),
            );
          if (revisions.length) {
            await db.delete(schema.mediaOrderRevisionEntries).where(
              inArray(
                schema.mediaOrderRevisionEntries.revisionId,
                revisions.map((revision) => revision.id),
              ),
            );
          }
        }
      }
      await db.delete(schema.users).where(eq(schema.users.email, emails[0]!));
      await db.delete(schema.users).where(eq(schema.users.email, emails[1]!));
      await db.delete(schema.users).where(eq(schema.users.email, emails[2]!));
    }
    if (app) await app.close();
    if (storageRoot) await fs.rm(storageRoot, { recursive: true, force: true });
  });

  it("keeps immutable revisions and stable entry identities", async () => {
    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}`,
      headers: { cookie: adminCookie },
    });
    const originalEntries = detail.json().data.entries;
    const entryDraft = (entry: Record<string, unknown>) => {
      return {
        id: entry.id,
        title: entry.title,
        domain: entry.domain,
        creator: entry.creator,
        releaseYear: entry.releaseYear,
        identifiers: entry.identifiers,
        source: entry.source,
        note: entry.note,
        optional: entry.optional,
        alternatives: entry.alternatives,
        group: entry.group,
      };
    };

    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${orderId}`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        expectedRevision: 1,
        name: "Reordered Order",
        entries: [
          entryDraft(originalEntries[1]),
          entryDraft(originalEntries[0]),
          { title: "The Sea of Monsters", domain: "book" },
        ],
      },
    });
    expect(updated.statusCode, JSON.stringify(updated.json())).toBe(200);
    expect(updated.json().data.revision).toBe(2);

    const current = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}`,
      headers: { cookie: adminCookie },
    });
    expect(
      current.json().data.entries.map((entry: { id: string }) => entry.id),
    ).toEqual([orderEntryIds[1], orderEntryIds[0], expect.any(String)]);

    const history = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}?revision=1`,
      headers: { cookie: adminCookie },
    });
    expect(history.statusCode).toBe(200);
    expect(
      history.json().data.entries.map((entry: { id: string }) => entry.id),
    ).toEqual(orderEntryIds);
    expect(history.json().data.order.name).toBe("Reordered Order");
    expect(history.json().data.revision.name).toBe("Original Order");

    const staleUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${orderId}`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { expectedRevision: 1, name: "Stale edit" },
    });
    expect(staleUpdate.statusCode).toBe(409);
  });

  it("continues across accessible Comics entries and skips live collected-edition coverage", async () => {
    const seriesTitle = `Order Comics ${suffix}`;
    async function createComic(issueNumberText: string, collected = false) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/comics",
        headers: {
          cookie: adminCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: {
          title: `${seriesTitle} ${issueNumberText}`,
          seriesTitle,
          issueNumberText,
          publicationKind: collected ? "trade_paperback" : "issue",
          isCollectedEdition: collected,
          externalSources: [],
        },
      });
      expect(response.statusCode).toBe(201);
      return response.json().data.id as string;
    }

    const firstComicId = await createComic("1");
    const secondComicId = await createComic("2");
    const order = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: `Comic crossover ${suffix}`,
        type: "custom",
        shelfId: sharedShelfId,
        entries: [
          { title: `${seriesTitle} 1`, domain: "comic" },
          { title: `${seriesTitle} 2`, domain: "comic" },
        ],
      },
    });
    expect(order.statusCode).toBe(201);
    const comicOrderId = order.json().data.id as string;
    const orderDetail = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${comicOrderId}`,
      headers: { cookie: adminCookie },
    });
    const [firstEntry, secondEntry] = orderDetail.json().data.entries as Array<{
      id: string;
    }>;
    expect(firstEntry?.id).toBeTruthy();
    expect(secondEntry?.id).toBeTruthy();
    const resolveFirst = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${comicOrderId}/entries/${firstEntry!.id}/resolve`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        expectedRevision: 1,
        subjectType: "comic",
        subjectId: firstComicId,
      },
    });
    expect(resolveFirst.statusCode).toBe(200);
    const resolveSecond = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${comicOrderId}/entries/${secondEntry!.id}/resolve`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        expectedRevision: 2,
        subjectType: "comic",
        subjectId: secondComicId,
      },
    });
    expect(resolveSecond.statusCode).toBe(200);

    const orderReadingState = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${comicOrderId}`,
      headers: { cookie: adminCookie },
    });
    expect(orderReadingState.json().data.entries[0]).toMatchObject({
      readingState: {
        direct: false,
        derived: false,
        partial: false,
        digital: false,
        physical: false,
        external: false,
      },
    });

    const next = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${comicOrderId}/comics/next?entry=${firstEntry!.id}`,
      headers: { cookie: adminCookie },
    });
    expect(next.statusCode).toBe(200);
    expect(next.json().data).toMatchObject({
      entryId: secondEntry!.id,
      publication: { id: secondComicId },
      href: expect.stringContaining("/comics/"),
    });

    const collectionId = await createComic("collection", true);
    const testDb = createDb(pool);
    await testDb.insert(schema.comicCollectionEntries).values({
      id: generateId(),
      collectionComicId: collectionId,
      collectedComicId: secondComicId,
      coverageType: "full",
      sortOrder: 0,
    });
    await testDb.insert(schema.workConsumptionRecords).values({
      id: generateId(),
      userId: (await testDb.query.users.findFirst({
        where: eq(schema.users.email, emails[0]!),
      }))!.id,
      workType: "comic",
      workId: collectionId,
      status: "completed",
    });
    const afterCollection = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${comicOrderId}/comics/next?entry=${firstEntry!.id}`,
      headers: { cookie: adminCookie },
    });
    expect(afterCollection.json().data).toBeNull();
  });

  it("separates context association permission from Order editing permission", async () => {
    const association = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/associations`,
      headers: {
        cookie: memberCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { shelfId: memberShelfId },
    });
    expect(association.statusCode).toBe(201);

    const forbiddenEdit = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${orderId}`,
      headers: {
        cookie: memberCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { expectedRevision: 2, name: "Context manager edit" },
    });
    expect(forbiddenEdit.statusCode).toBe(403);

    const addEditor = await app.inject({
      method: "PUT",
      url: `/api/v1/orders/${orderId}/editors`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { userIds: [editorId] },
    });
    expect(addEditor.statusCode).toBe(200);

    const editorUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${orderId}`,
      headers: {
        cookie: editorCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { expectedRevision: 2, name: "Edited by grant" },
    });
    expect(editorUpdate.statusCode).toBe(200);

    const memberOrderList = await app.inject({
      method: "GET",
      url: `/api/v1/orders?shelfId=${memberShelfId}&includeArchived=false`,
      headers: { cookie: memberCookie },
    });
    expect(memberOrderList.statusCode).toBe(200);
    expect(
      memberOrderList
        .json()
        .data.some(
          (item: { order: { id: string } }) => item.order.id === orderId,
        ),
    ).toBe(true);

    const clubAssociation = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/associations`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { clubId },
    });
    expect(clubAssociation.statusCode).toBe(201);
    const clubOrders = await app.inject({
      method: "GET",
      url: `/api/v1/orders?clubId=${clubId}`,
      headers: { cookie: adminCookie },
    });
    expect(clubOrders.statusCode).toBe(200);
    expect(
      clubOrders
        .json()
        .data.some(
          (item: { order: { id: string } }) => item.order.id === orderId,
        ),
    ).toBe(true);
  });

  it("previews accessible matches and requires explicit ambiguous resolution", async () => {
    const firstBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        title: "The Lightning Thief",
        authors: ["Rick Riordan"],
      },
    });
    expect(firstBook.statusCode).toBe(201);
    const firstBookId = firstBook.json().data.id;

    const singleMatch = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}/resolution-preview`,
      headers: { cookie: adminCookie },
    });
    expect(singleMatch.statusCode).toBe(200);
    const singleEntry = singleMatch
      .json()
      .data.entries.find((entry: { position: number }) => entry.position === 0);
    expect(singleEntry.state).toBe("resolved");
    expect(singleEntry.candidates).toHaveLength(1);

    const duplicateBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        title: "The Lightning Thief",
        authors: ["Another Author"],
      },
    });
    expect(duplicateBook.statusCode).toBe(201);

    const ambiguous = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}/resolution-preview`,
      headers: { cookie: adminCookie },
    });
    const ambiguousEntry = ambiguous
      .json()
      .data.entries.find((entry: { position: number }) => entry.position === 0);
    expect(ambiguousEntry.state).toBe("ambiguous");
    expect(ambiguousEntry.candidates).toHaveLength(2);

    const inaccessiblePreview = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}/resolution-preview`,
      headers: { cookie: memberCookie },
    });
    const inaccessibleEntry = inaccessiblePreview
      .json()
      .data.entries.find((entry: { position: number }) => entry.position === 0);
    expect(inaccessibleEntry.candidates).toHaveLength(0);
    expect(inaccessibleEntry.state).toBe("unresolved");

    const resolved = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${orderId}/entries/${orderEntryIds[0]}/resolve`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        expectedRevision: 3,
        subjectType: "book",
        subjectId: firstBookId,
      },
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json().data.revision).toBe(4);

    const memberDetail = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}`,
      headers: { cookie: memberCookie },
    });
    const memberEntry = memberDetail
      .json()
      .data.entries.find(
        (entry: { id: string }) => entry.id === orderEntryIds[0],
      );
    expect(memberEntry.resolution).toEqual({
      state: "unavailable",
      subjectType: null,
      subjectId: null,
    });
  });

  it("exports and imports a portable Order without local media identifiers", async () => {
    const exported = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}/export`,
      headers: { cookie: adminCookie },
    });
    expect(exported.statusCode).toBe(200);
    expect(exported.headers["content-type"]).toContain("application/yaml");
    expect(exported.body).not.toContain("local-book-id");
    expect(exported.body).not.toContain("subjectId");

    const yaml = exported.body.replace(
      /^id: .+$/m,
      "id: imported-order-" + suffix,
    );
    const preview = await app.inject({
      method: "POST",
      url: "/api/v1/orders/import/preview",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { yaml },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().data.entries).toHaveLength(3);
    expect(
      preview
        .json()
        .data.entries.every((entry: { match: { state: string } }) =>
          ["resolved", "ambiguous", "unresolved"].includes(entry.match.state),
        ),
    ).toBe(true);

    const imported = await app.inject({
      method: "POST",
      url: "/api/v1/orders/import",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { yaml, shelfId: sharedShelfId },
    });
    expect(imported.statusCode, JSON.stringify(imported.json())).toBe(201);
    const importedDetail = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${imported.json().data.id}`,
      headers: { cookie: adminCookie },
    });
    expect(importedDetail.statusCode).toBe(200);
    expect(
      importedDetail
        .json()
        .data.entries.map((entry: { id: string }) => entry.id),
    ).toEqual(
      preview.json().data.entries.map((entry: { id: string }) => entry.id),
    );

    const renamedYaml = yaml.replace(
      /^name: .+$/m,
      "name: Imported Percy Jackson Order",
    );
    const yamlUpdate = await app.inject({
      method: "PUT",
      url: `/api/v1/orders/${imported.json().data.id}/yaml`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { yaml: renamedYaml, expectedRevision: 1 },
    });
    expect(yamlUpdate.statusCode).toBe(200);
    expect(yamlUpdate.json().data.revision).toBe(2);
  });

  it("pins Club schedule occurrences to the selected Order revision and entries", async () => {
    const db = createDb(pool);
    const schedule = await app.inject({
      method: "POST",
      url: `/api/v1/clubs/${clubId}/schedules`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        mediaOrderId: orderId,
        title: "Order discussion",
        frequency: "once",
        startsAt: new Date(Date.now() + 86_400_000).toISOString(),
        consumption: { kind: "custom", label: "ignored" },
      },
    });
    expect(schedule.statusCode, JSON.stringify(schedule.json())).toBe(201);
    const scheduleId = schedule.json().data.id as string;
    const storedSchedule = await db.query.clubSchedules.findFirst({
      where: eq(schema.clubSchedules.id, scheduleId),
    });
    expect(storedSchedule?.mediaOrderId).toBe(orderId);
    expect(storedSchedule?.mediaOrderRevisionNumber).toBe(4);

    const stableEntry = await db.query.mediaOrderEntries.findFirst({
      where: and(
        eq(schema.mediaOrderEntries.orderId, orderId),
        eq(schema.mediaOrderEntries.stableId, orderEntryIds[1]!),
      ),
    });
    expect(stableEntry).toBeDefined();
    const occurrence = await db.query.clubScheduleOccurrences.findFirst({
      where: eq(schema.clubScheduleOccurrences.scheduleId, scheduleId),
    });
    expect(occurrence?.mediaOrderEntryId).toBe(stableEntry?.id);
    expect(occurrence?.mediaOrderRevisionNumber).toBe(4);

    const changed = await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/${orderId}`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { expectedRevision: 4, name: "Changed after schedule" },
    });
    expect(changed.statusCode).toBe(200);
    const pinned = await db.query.clubSchedules.findFirst({
      where: eq(schema.clubSchedules.id, scheduleId),
    });
    expect(pinned?.mediaOrderRevisionNumber).toBe(4);
  });

  it("does not expose an Order through an unrelated private context", async () => {
    const privateShelf = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: `Private Source ${suffix}`,
        scope: "global",
        visibility: "private",
      },
    });
    expect(privateShelf.statusCode).toBe(200);
    const privateOrder = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Private Order",
        shelfId: privateShelf.json().data.id,
        entries: [],
      },
    });
    expect(privateOrder.statusCode).toBe(201);

    const inaccessible = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${privateOrder.json().data.id}`,
      headers: { cookie: memberCookie },
    });
    expect(inaccessible.statusCode).toBe(403);

    const foreign = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      headers: {
        cookie: memberCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Unauthorized association",
        shelfId: sharedShelfId,
        entries: [],
      },
    });
    expect(foreign.statusCode).toBe(403);
  });

  it("archives without deleting revision history", async () => {
    const archived = await app.inject({
      method: "DELETE",
      url: `/api/v1/orders/${orderId}`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
      },
    });
    expect(archived.statusCode).toBe(200);

    const defaultList = await app.inject({
      method: "GET",
      url: `/api/v1/orders?shelfId=${sharedShelfId}`,
      headers: { cookie: adminCookie },
    });
    expect(
      defaultList
        .json()
        .data.some(
          (item: { order: { id: string } }) => item.order.id === orderId,
        ),
    ).toBe(false);

    const history = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}/revisions`,
      headers: { cookie: adminCookie },
    });
    expect(history.statusCode).toBe(200);
    expect(history.json().data).toHaveLength(5);
  });
});

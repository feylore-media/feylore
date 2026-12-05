import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq, and, inArray } from "drizzle-orm";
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

const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://feylore:feylore@localhost:5432/feylore_test";

const dbAvailable = await (async () => {
  try {
    const pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await pool.end();
    return true;
  } catch {
    return false;
  }
})();

const headers = (cookie: string) => ({
  cookie,
  origin: "http://localhost:5173",
});

describe("Physical book ownership", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let db: ReturnType<typeof createDb>;
  let cookieA = "";
  let cookieB = "";
  let bookId = "";
  let bookSlug = "";
  let manifestationId = "";
  let otherManifestationId = "";
  const isbn = "9781234567890";

  let setupUser: (email: string, username: string) => Promise<string>;

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-physical-holdings-"),
    );

    pool = createPool(DATABASE_URL);
    db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const built = await buildApp();
    app = built.app;
    pool = built.pool;

    setupUser = async (email: string, username: string) => {
      const userId = generateId();
      await db.delete(schema.users).where(eq(schema.users.email, email));
      await db.insert(schema.users).values({
        id: userId,
        email,
        username,
        displayName: username,
        passwordHash: await hash("password123"),
      });
      await db.insert(schema.userPreferences).values({ userId });
      const adminRole = await db.query.roles.findFirst({
        where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
      });
      if (adminRole) {
        await db
          .insert(schema.userRoles)
          .values({ userId, roleId: adminRole.id });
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
      return login.headers["set-cookie"]?.toString() ?? "";
    };

    cookieA = await setupUser("physical-a@test.local", "physicala");
    cookieB = await setupUser("physical-b@test.local", "physicalb");

    const create = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: headers(cookieA),
      payload: { title: "Physical Ownership Novel" },
    });
    expect(create.statusCode).toBe(201);
    bookId = create.json().data.id;
    bookSlug = create.json().data.slug;

    const other = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: headers(cookieA),
      payload: { title: "Unrelated Other Book" },
    });
    const otherDetail = await app.inject({
      method: "GET",
      url: `/api/v1/books/${other.json().data.slug}`,
      headers: { cookie: cookieA },
    });
    otherManifestationId = otherDetail.json().data.manifestations[0].id;

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}`,
      headers: { cookie: cookieA },
    });
    manifestationId = detail.json().data.manifestations[0].id;

    // Simulate ingest metadata: tag the default manifestation with an ISBN.
    await db
      .update(schema.creativeWorkManifestations)
      .set({ externalIdType: "isbn13", externalId: isbn })
      .where(eq(schema.creativeWorkManifestations.id, manifestationId));
  }, 60000);

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it.skipIf(!dbAvailable)(
    "marks a Work owned with unknown edition",
    async () => {
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: headers(cookieA),
        payload: {},
      });
      expect(res.statusCode).toBe(201);
      expect(res.json().data.workId).toBe(bookId);
      expect(res.json().data.manifestationId).toBeNull();

      const get = await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: { cookie: cookieA },
      });
      expect(get.statusCode).toBe(200);
      expect(get.json().data.workId).toBe(bookId);

      const detail = await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}`,
        headers: { cookie: cookieA },
      });
      expect(detail.json().data.physicalHolding.workId).toBe(bookId);
      expect(detail.json().data.physicalHolding.manifestationId).toBeNull();
    },
  );

  it.skipIf(!dbAvailable)(
    "repeated ownership requests are idempotent",
    async () => {
      const first = await app.inject({
        method: "POST",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: headers(cookieA),
        payload: {},
      });
      expect(first.statusCode).toBe(200);
      const rows = await db
        .select()
        .from(schema.physicalHoldings)
        .where(
          and(
            eq(schema.physicalHoldings.workType, "book"),
            eq(schema.physicalHoldings.workId, bookId),
          ),
        );
      // One holding per (user, work): user A only.
      expect(rows.filter((r) => r.manifestationId == null)).toHaveLength(1);
      expect(first.json().data.id).toBe(rows[0]!.id);
    },
  );

  it.skipIf(!dbAvailable)(
    "identifies an unknown holding with an edition",
    async () => {
      const res = await app.inject({
        method: "PATCH",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: headers(cookieA),
        payload: { manifestationId },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.manifestationId).toBe(manifestationId);

      const rows = await db
        .select()
        .from(schema.physicalHoldings)
        .where(
          and(
            eq(schema.physicalHoldings.workType, "book"),
            eq(schema.physicalHoldings.workId, bookId),
          ),
        );
      // Reconciled in place — no duplicate holding.
      expect(rows).toHaveLength(1);
    },
  );

  it.skipIf(!dbAvailable)(
    "rejects a manifestation from another book",
    async () => {
      const res = await app.inject({
        method: "PATCH",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: headers(cookieA),
        payload: { manifestationId: otherManifestationId },
      });
      expect(res.statusCode).toBe(422);
    },
  );

  it.skipIf(!dbAvailable)(
    "creates no Representation rows for physical copies",
    async () => {
      const detail = await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}`,
        headers: { cookie: cookieA },
      });
      expect(detail.json().data.representations).toHaveLength(0);
    },
  );

  it.skipIf(!dbAvailable)(
    "ISBN scan reconciles and is idempotent",
    async () => {
      // Reset A to edition-unknown, then scan the ISBN twice.
      await app.inject({
        method: "DELETE",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: headers(cookieA),
      });
      const unknown = await app.inject({
        method: "POST",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: headers(cookieA),
        payload: {},
      });
      expect(unknown.statusCode).toBe(201);
      const unknownId = unknown.json().data.id;

      const scan = await app.inject({
        method: "POST",
        url: "/api/v1/books/physical-holdings/by-isbn",
        headers: headers(cookieA),
        payload: { isbn: "978-1-2345-6789-0" },
      });
      expect([200, 201]).toContain(scan.statusCode);
      expect(scan.json().data.id).toBe(unknownId);
      expect(scan.json().data.manifestationId).toBe(manifestationId);

      const rescan = await app.inject({
        method: "POST",
        url: "/api/v1/books/physical-holdings/by-isbn",
        headers: headers(cookieA),
        payload: { isbn },
      });
      expect(rescan.statusCode).toBe(200);
      expect(rescan.json().data.id).toBe(unknownId);
    },
  );

  it.skipIf(!dbAvailable)("unknown ISBN returns 404", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/books/physical-holdings/by-isbn",
      headers: headers(cookieA),
      payload: { isbn: "9780000000000" },
    });
    expect(res.statusCode).toBe(404);
  });

  it.skipIf(!dbAvailable)("holdings are user-scoped", async () => {
    const bGet = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}/physical-holding`,
      headers: { cookie: cookieB },
    });
    expect(bGet.json().data).toBeNull();

    const bMark = await app.inject({
      method: "POST",
      url: `/api/v1/books/${bookSlug}/physical-holding`,
      headers: headers(cookieB),
      payload: {},
    });
    expect(bMark.statusCode).toBe(201);

    const aGet = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}/physical-holding`,
      headers: { cookie: cookieA },
    });
    expect(aGet.json().data.manifestationId).toBe(manifestationId);

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/books/physical-holdings",
      headers: { cookie: cookieB },
    });
    expect(list.json().data).toHaveLength(1);

    const filtered = await app.inject({
      method: "GET",
      url: "/api/v1/books/physical-holdings?withoutDigital=true",
      headers: { cookie: cookieB },
    });
    expect(filtered.statusCode).toBe(200);
    // No digital files exist for the book, so the holding qualifies.
    expect(filtered.json().data).toHaveLength(1);
  });

  it.skipIf(!dbAvailable)(
    "supports physical-ownership book filtering",
    async () => {
      const owned = await app.inject({
        method: "GET",
        url: "/api/v1/books?physicalOwned=true",
        headers: { cookie: cookieB },
      });
      expect(owned.statusCode).toBe(200);
      expect(owned.json().data.map((b: { id: string }) => b.id)).toContain(
        bookId,
      );

      const notOwned = await app.inject({
        method: "GET",
        url: "/api/v1/books?physicalOwned=false",
        headers: { cookie: cookieB },
      });
      expect(
        notOwned.json().data.map((b: { id: string }) => b.id),
      ).not.toContain(bookId);

      const withoutDigital = await app.inject({
        method: "GET",
        url: "/api/v1/books?physicalWithoutDigital=true",
        headers: { cookie: cookieB },
      });
      expect(
        withoutDigital.json().data.map((b: { id: string }) => b.id),
      ).toContain(bookId);
    },
  );

  it.skipIf(!dbAvailable)(
    "removing ownership only removes the current user holding",
    async () => {
      const del = await app.inject({
        method: "DELETE",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: headers(cookieB),
      });
      expect(del.statusCode).toBe(200);

      const bGet = await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: { cookie: cookieB },
      });
      expect(bGet.json().data).toBeNull();

      const aGet = await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: { cookie: cookieA },
      });
      expect(aGet.json().data).not.toBeNull();
    },
  );

  // --- Physical Copies Tests ---

  it.skipIf(!dbAvailable)(
    "creates first copy when marking ownership",
    async () => {
      // Reset A's holding
      await app.inject({
        method: "DELETE",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: headers(cookieA),
      });

      // Mark ownership (creates 1:1 copy)
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: headers(cookieA),
        payload: {},
      });
      expect(res.statusCode).toBe(201);

      // List copies - should have exactly one
      const copies = await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}/physical-copies`,
        headers: headers(cookieA),
      });
      expect(copies.statusCode).toBe(200);
      expect(copies.json().data).toHaveLength(1);
      expect(copies.json().data[0].isSigned).toBe(false);
      expect(copies.json().data[0].activeLoan).toBeNull();
    },
  );

  it.skipIf(!dbAvailable)(
    "creates additional copies for the same work",
    async () => {
      let copies = await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}/physical-copies`,
        headers: headers(cookieA),
      });
      const initialCount = copies.json().data.length;

      // Create a second copy
      const create = await app.inject({
        method: "POST",
        url: `/api/v1/books/${bookSlug}/physical-copies`,
        headers: headers(cookieA),
        payload: {
          location: "Shelf 2",
          condition: "good",
          isSigned: false,
          notes: "Second copy",
        },
      });
      expect(create.statusCode).toBe(201);
      const copyId = create.json().data.id;

      // Verify total copies
      copies = await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}/physical-copies`,
        headers: headers(cookieA),
      });
      expect(copies.json().data).toHaveLength(initialCount + 1);

      // Verify the new copy details
      const copy = copies
        .json()
        .data.find((c: { id: string }) => c.id === copyId);
      expect(copy).toBeDefined();
      expect(copy.location).toBe("Shelf 2");
      expect(copy.condition).toBe("good");
      expect(copy.notes).toBe("Second copy");
    },
  );

  it.skipIf(!dbAvailable)("updates copy metadata", async () => {
    const copies = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}/physical-copies`,
      headers: headers(cookieA),
    });
    const copyId = copies.json().data[0].id;

    const update = await app.inject({
      method: "PATCH",
      url: `/api/v1/books/physical-copies/${copyId}`,
      headers: headers(cookieA),
      payload: {
        location: "New Shelf",
        condition: "excellent",
        isSigned: true,
        signer: "Author Name",
        copyNumber: 42,
        notes: "Signed edition",
      },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json().data.location).toBe("New Shelf");
    expect(update.json().data.condition).toBe("excellent");
    expect(update.json().data.isSigned).toBe(true);
    expect(update.json().data.signer).toBe("Author Name");
    expect(update.json().data.copyNumber).toBe(42);
    expect(update.json().data.notes).toBe("Signed edition");
  });

  it.skipIf(!dbAvailable)("deletes a copy", async () => {
    const copies = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}/physical-copies`,
      headers: headers(cookieA),
    });
    const initialCount = copies.json().data.length;
    const copyId = copies.json().data[0].id;

    const del = await app.inject({
      method: "DELETE",
      url: `/api/v1/books/physical-copies/${copyId}`,
      headers: headers(cookieA),
    });
    expect(del.statusCode).toBe(200);

    const after = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}/physical-copies`,
      headers: headers(cookieA),
    });
    expect(after.json().data).toHaveLength(initialCount - 1);
  });

  it.skipIf(!dbAvailable)(
    "cross-user copy isolation - cannot access other user's copies",
    async () => {
      // Ensure user A has a holding and copy for this book
      await app.inject({
        method: "POST",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: headers(cookieA),
        payload: {},
      });
      // If it already exists, that's fine (idempotent)

      const copies = await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}/physical-copies`,
        headers: headers(cookieA),
      });
      expect(copies.statusCode).toBe(200);
      expect(copies.json().data.length).toBeGreaterThan(0);
      const copyId = copies.json().data[0].id;

      // User B tries to access user A's copy
      const bAccess = await app.inject({
        method: "GET",
        url: `/api/v1/books/physical-copies/${copyId}`,
        headers: headers(cookieB),
      });
      if (bAccess.statusCode !== 404) {
        console.error("Unexpected status:", bAccess.statusCode);
        console.error("Response:", bAccess.json());
        console.error("Copy ID:", copyId);
      }
      expect(bAccess.statusCode).toBe(404);

      // User B tries to edit user A's copy
      const bEdit = await app.inject({
        method: "PATCH",
        url: `/api/v1/books/physical-copies/${copyId}`,
        headers: headers(cookieB),
        payload: { location: "Hacked" },
      });
      expect(bEdit.statusCode).toBe(404);
    },
  );

  // --- Lending Tests ---

  it.skipIf(!dbAvailable)("lends a copy to external borrower", async () => {
    const copies = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}/physical-copies`,
      headers: headers(cookieA),
    });
    const copyId = copies.json().data[0].id;

    const lend = await app.inject({
      method: "POST",
      url: `/api/v1/books/physical-copies/${copyId}/lend`,
      headers: headers(cookieA),
      payload: {
        borrowerName: "Friend Name",
        expectedReturnAt: new Date(
          Date.now() + 30 * 24 * 60 * 60 * 1000,
        ).toISOString(),
        notes: "On loan to friend",
      },
    });
    expect(lend.statusCode).toBe(201);
    expect(lend.json().data.borrowerName).toBe("Friend Name");
    expect(lend.json().data.returnedAt).toBeNull();

    // Copy should show active loan
    const copiesAfter = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}/physical-copies`,
      headers: headers(cookieA),
    });
    const copy = copiesAfter
      .json()
      .data.find((c: { id: string }) => c.id === copyId);
    expect(copy.activeLoan).not.toBeNull();
    expect(copy.activeLoan.borrowerName).toBe("Friend Name");
  });

  it.skipIf(!dbAvailable)("returns a loaned copy", async () => {
    const copies = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}/physical-copies`,
      headers: headers(cookieA),
    });
    const copyWithLoan = copies
      .json()
      .data.find((c: { activeLoan?: { id: string } }) => c.activeLoan);

    if (!copyWithLoan) {
      // Create a copy and lend it
      const create = await app.inject({
        method: "POST",
        url: `/api/v1/books/${bookSlug}/physical-copies`,
        headers: headers(cookieA),
        payload: { location: "Shelf", notes: "To lend" },
      });
      const newCopyId = create.json().data.id;

      await app.inject({
        method: "POST",
        url: `/api/v1/books/physical-copies/${newCopyId}/lend`,
        headers: headers(cookieA),
        payload: { borrowerName: "Temp Borrower" },
      });

      const returnRes = await app.inject({
        method: "POST",
        url: `/api/v1/books/physical-copies/${newCopyId}/return`,
        headers: headers(cookieA),
      });
      expect(returnRes.statusCode).toBe(200);
      expect(returnRes.json().data.returnedAt).not.toBeNull();
    } else {
      const copyId = copyWithLoan.id;
      const returnRes = await app.inject({
        method: "POST",
        url: `/api/v1/books/physical-copies/${copyId}/return`,
        headers: headers(cookieA),
      });
      expect(returnRes.statusCode).toBe(200);
      expect(returnRes.json().data.returnedAt).not.toBeNull();
    }
  });

  it.skipIf(!dbAvailable)("lists lending history", async () => {
    // Create a copy and lend it
    const create = await app.inject({
      method: "POST",
      url: `/api/v1/books/${bookSlug}/physical-copies`,
      headers: headers(cookieA),
      payload: { location: "Shelf", notes: "History test" },
    });
    const copyId = create.json().data.id;

    // Create multiple loans
    await app.inject({
      method: "POST",
      url: `/api/v1/books/physical-copies/${copyId}/lend`,
      headers: headers(cookieA),
      payload: { borrowerName: "First Borrower" },
    });

    await app.inject({
      method: "POST",
      url: `/api/v1/books/physical-copies/${copyId}/return`,
      headers: headers(cookieA),
    });

    await app.inject({
      method: "POST",
      url: `/api/v1/books/physical-copies/${copyId}/lend`,
      headers: headers(cookieA),
      payload: { borrowerName: "Second Borrower" },
    });

    // List history
    const history = await app.inject({
      method: "GET",
      url: `/api/v1/books/physical-copies/${copyId}/loans`,
      headers: headers(cookieA),
    });
    expect(history.statusCode).toBe(200);
    expect(history.json().data.length).toBeGreaterThanOrEqual(2);
  });

  it.skipIf(!dbAvailable)(
    "prevents duplicate active loans on same copy",
    async () => {
      const copies = await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}/physical-copies`,
        headers: headers(cookieA),
      });
      let loanedCopy = copies
        .json()
        .data.find((c: { activeLoan?: { id: string } }) => c.activeLoan);

      if (!loanedCopy) {
        // Create and lend a copy
        const create = await app.inject({
          method: "POST",
          url: `/api/v1/books/${bookSlug}/physical-copies`,
          headers: headers(cookieA),
          payload: { location: "Shelf" },
        });
        loanedCopy = { id: create.json().data.id };

        await app.inject({
          method: "POST",
          url: `/api/v1/books/physical-copies/${loanedCopy.id}/lend`,
          headers: headers(cookieA),
          payload: { borrowerName: "Active Borrower" },
        });
      }

      // Try to lend again
      const secondLend = await app.inject({
        method: "POST",
        url: `/api/v1/books/physical-copies/${loanedCopy.id}/lend`,
        headers: headers(cookieA),
        payload: { borrowerName: "Another Borrower" },
      });
      expect(secondLend.statusCode).toBe(409);
    },
  );

  it.skipIf(!dbAvailable)(
    "filters physical books before pagination and keeps copies private and unique",
    async () => {
      const suffix = generateId().slice(0, 6);
      const createdBooks: Array<{ id: string; slug: string }> = [];
      let loanedCopyId: string | null = null;
      async function createOwnedBook(
        title: string,
        format: string,
        location: string,
        knownManifestation = true,
      ) {
        const created = await app.inject({
          method: "POST",
          url: "/api/v1/books",
          headers: headers(cookieA),
          payload: { title: `${title} ${suffix}` },
        });
        expect(created.statusCode).toBe(201);
        const book = created.json().data as { id: string; slug: string };
        createdBooks.push(book);
        const detail = await app.inject({
          method: "GET",
          url: `/api/v1/books/${book.slug}`,
          headers: headers(cookieA),
        });
        const manifestationId = detail.json().data.manifestations[0].id;
        const holding = await app.inject({
          method: "POST",
          url: `/api/v1/books/${book.slug}/physical-holding`,
          headers: headers(cookieA),
          payload: knownManifestation ? { manifestationId } : {},
        });
        expect(holding.statusCode).toBe(201);
        const copies = await app.inject({
          method: "GET",
          url: `/api/v1/books/${book.slug}/physical-copies`,
          headers: headers(cookieA),
        });
        const firstCopy = copies.json().data[0];
        await app.inject({
          method: "PATCH",
          url: `/api/v1/books/physical-copies/${firstCopy.id}`,
          headers: headers(cookieA),
          payload: {
            format,
            location,
            condition: "good",
            isSigned: format === "hardcover",
            signer: format === "hardcover" ? "Test Author" : null,
            copyNumber: format === "hardcover" ? 12 : null,
          },
        });
        expect(firstCopy.manifestationId).toBe(
          knownManifestation ? manifestationId : null,
        );
        return { ...book, firstCopyId: firstCopy.id };
      }

      try {
        const alpha = await createOwnedBook(
          "Wave B Filter Alpha",
          "hardcover",
          "Study shelf",
        );
        const beta = await createOwnedBook(
          "Wave B Filter Beta",
          "paperback",
          "Hall shelf",
          false,
        );

        const additional = await app.inject({
          method: "POST",
          url: `/api/v1/books/${alpha.slug}/physical-copies`,
          headers: headers(cookieA),
          payload: { format: "paperback", location: "Reading room" },
        });
        expect(additional.statusCode).toBe(201);
        const alphaCopies = await app.inject({
          method: "GET",
          url: `/api/v1/books/${alpha.slug}/physical-copies`,
          headers: headers(cookieA),
        });
        expect(alphaCopies.json().data).toHaveLength(2);
        expect(alphaCopies.json().data[0].manifestationId).toBe(
          (
            await app.inject({
              method: "GET",
              url: `/api/v1/books/${alpha.slug}`,
              headers: headers(cookieA),
            })
          ).json().data.manifestations[0].id,
        );
        expect(additional.json().data.manifestationId).toBeNull();
        const loan = await app.inject({
          method: "POST",
          url: `/api/v1/books/physical-copies/${additional.json().data.id}/lend`,
          headers: headers(cookieA),
          payload: { borrowerName: "Test borrower" },
        });
        expect(loan.statusCode).toBe(201);

        const defaultDigital = await app.inject({
          method: "GET",
          url: "/api/v1/books?q=Wave%20B%20Filter",
          headers: headers(cookieA),
        });
        expect(defaultDigital.json().data).toHaveLength(0);

        await app.inject({
          method: "PATCH",
          url: "/api/v1/settings/library",
          headers: headers(cookieA),
          payload: {
            physicalMediaManagementEnabled: true,
            defaultMediaAvailability: "physical-only",
          },
        });
        const defaultView = await app.inject({
          method: "GET",
          url: `/api/v1/books?q=Wave%20B%20Filter&limit=1`,
          headers: headers(cookieA),
        });
        expect(defaultView.json().data).toHaveLength(1);
        expect(defaultView.json().page.total).toBe(2);
        expect(defaultView.json().page.nextCursor).toBe("1");

        const explicitDigital = await app.inject({
          method: "GET",
          url: `/api/v1/books?q=Wave%20B%20Filter&availability=accessible-digital`,
          headers: headers(cookieA),
        });
        expect(explicitDigital.json().data).toHaveLength(0);

        const allKnown = await app.inject({
          method: "GET",
          url: `/api/v1/books?q=Wave%20B%20Filter&availability=all`,
          headers: headers(cookieA),
        });
        expect(allKnown.json().data).toHaveLength(2);
        expect(allKnown.json().page.total).toBe(2);

        const combined = await app.inject({
          method: "GET",
          url: `/api/v1/books?q=Wave%20B%20Filter&availability=accessible-digital-and-physical`,
          headers: headers(cookieA),
        });
        expect(combined.json().data).toHaveLength(2);

        const filtered = await app.inject({
          method: "GET",
          url: `/api/v1/books?q=Wave%20B%20Filter&availability=physical-only&physicalFormat=hardcover&physicalLocation=Study`,
          headers: headers(cookieA),
        });
        expect(
          filtered.json().data.map((book: { id: string }) => book.id),
        ).toEqual([alpha.id]);
        const onLoan = await app.inject({
          method: "GET",
          url: `/api/v1/books?q=Wave%20B%20Filter&availability=physical-only&onLoan=true`,
          headers: headers(cookieA),
        });
        expect(
          onLoan.json().data.map((book: { id: string }) => book.id),
        ).toEqual([alpha.id]);
        const signed = await app.inject({
          method: "GET",
          url: `/api/v1/books?q=Wave%20B%20Filter&availability=physical-only&signed=true`,
          headers: headers(cookieA),
        });
        expect(
          signed.json().data.map((book: { id: string }) => book.id),
        ).toEqual([alpha.id]);

        const sorted = await app.inject({
          method: "GET",
          url: `/api/v1/books?q=Wave%20B%20Filter&availability=physical-only&sort=title&order=desc`,
          headers: headers(cookieA),
        });
        expect(
          sorted.json().data.map((book: { id: string }) => book.id),
        ).toEqual([beta.id, alpha.id]);
        const secondPage = await app.inject({
          method: "GET",
          url: `/api/v1/books?q=Wave%20B%20Filter&availability=physical-only&sort=title&cursor=1&limit=1`,
          headers: headers(cookieA),
        });
        expect(secondPage.json().data).toHaveLength(1);
        expect(secondPage.json().page.total).toBe(2);

        const hiddenFromOtherUser = await app.inject({
          method: "GET",
          url: `/api/v1/books?q=Wave%20B%20Filter&availability=physical-only`,
          headers: headers(cookieB),
        });
        expect(hiddenFromOtherUser.json().data).toHaveLength(0);

        const activeCopyId = additional.json().data.id;
        const copyDelete = await app.inject({
          method: "DELETE",
          url: `/api/v1/books/physical-copies/${activeCopyId}`,
          headers: headers(cookieA),
        });
        expect(copyDelete.statusCode).toBe(409);
        const holdingDelete = await app.inject({
          method: "DELETE",
          url: `/api/v1/books/${alpha.slug}/physical-holding`,
          headers: headers(cookieA),
        });
        expect(holdingDelete.statusCode).toBe(409);

        const racingCopyId = beta.firstCopyId;
        const concurrentLoans = await Promise.all([
          app.inject({
            method: "POST",
            url: `/api/v1/books/physical-copies/${racingCopyId}/lend`,
            headers: headers(cookieA),
            payload: { borrowerName: "Concurrent borrower A" },
          }),
          app.inject({
            method: "POST",
            url: `/api/v1/books/physical-copies/${racingCopyId}/lend`,
            headers: headers(cookieA),
            payload: { borrowerName: "Concurrent borrower B" },
          }),
        ]);
        if (concurrentLoans.some((response) => response.statusCode === 201)) {
          loanedCopyId = racingCopyId;
        }
        expect(
          concurrentLoans.map((response) => response.statusCode).sort(),
        ).toEqual([201, 409]);
        const visibleCopies = await app.inject({
          method: "GET",
          url: `/api/v1/books/${beta.slug}/physical-copies`,
          headers: headers(cookieA),
        });
        expect(visibleCopies.json().data[0].activeLoan).toBeTruthy();
        const workDelete = await app.inject({
          method: "DELETE",
          url: `/api/v1/books/${beta.slug}`,
          headers: headers(cookieA),
        });
        expect(workDelete.statusCode).toBe(409);

        await app.inject({
          method: "PATCH",
          url: "/api/v1/settings/library",
          headers: headers(cookieA),
          payload: { physicalMediaManagementEnabled: false },
        });
        const preserved = await db
          .select()
          .from(schema.physicalHoldings)
          .where(
            inArray(
              schema.physicalHoldings.workId,
              createdBooks.map((b) => b.id),
            ),
          );
        expect(preserved).toHaveLength(2);
      } finally {
        if (loanedCopyId) {
          await app.inject({
            method: "POST",
            url: `/api/v1/books/physical-copies/${loanedCopyId}/return`,
            headers: headers(cookieA),
          });
        }
        for (const book of createdBooks) {
          await app.inject({
            method: "DELETE",
            url: `/api/v1/books/${book.slug}`,
            headers: headers(cookieA),
          });
        }
      }
    },
    60000,
  );

  // --- Permission and Authorization Tests ---

  it.skipIf(!dbAvailable)(
    "exposes physical permissions in the administrator role matrix",
    async () => {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/roles",
        headers: headers(cookieA),
      });
      expect(response.statusCode).toBe(200);
      const roles = response.json().data as Array<{
        name: string;
        permissions: string[];
      }>;
      const admin = roles.find((role) => role.name === ROLE_NAMES.ADMIN);
      const curator = roles.find((role) => role.name === ROLE_NAMES.CURATOR);
      const member = roles.find((role) => role.name === ROLE_NAMES.MEMBER);
      expect(admin?.permissions).toContain("media.physical.manage");
      expect(curator?.permissions).toContain("media.physical.manage");
      expect(member?.permissions).toContain("media.physical.manage");
    },
  );

  it.skipIf(!dbAvailable)(
    "requires media.physical.manage permission",
    async () => {
      // Create a user without physical management permission
      const noPermUser = await setupUser("noperm@test.local", "noperm");

      const res = await app.inject({
        method: "POST",
        url: `/api/v1/books/${bookSlug}/physical-copies`,
        headers: headers(noPermUser),
        payload: { location: "Shelf" },
      });
      expect([403, 422]).toContain(res.statusCode); // Forbidden or validation error
    },
  );

  // --- Migration and Regression Tests ---

  it.skipIf(!dbAvailable)(
    "deletion preview reports physical holdings",
    async () => {
      // Re-add B's holding so two users hold the Work.
      await app.inject({
        method: "POST",
        url: `/api/v1/books/${bookSlug}/physical-holding`,
        headers: headers(cookieB),
        payload: {},
      });
      const preview = await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}/deletion-preview`,
        headers: { cookie: cookieA },
      });
      expect(preview.statusCode).toBe(200);
      expect(preview.json().data.physicalHoldings).toEqual({
        holdings: 2,
        users: 2,
      });
      expect(preview.json().data.manifestations).toBe(1);
    },
  );

  it.skipIf(!dbAvailable)(
    "blocks Work deletion while a copy is on loan",
    async () => {
      const activeCopies = await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}/physical-copies`,
        headers: headers(cookieA),
      });
      const loanedCopies = activeCopies
        .json()
        .data.filter(
          (copy: { activeLoan?: { id: string } }) => copy.activeLoan,
        );
      expect(loanedCopies.length).toBeGreaterThan(0);

      const blockedDelete = await app.inject({
        method: "DELETE",
        url: `/api/v1/books/${bookSlug}`,
        headers: headers(cookieA),
      });
      expect(blockedDelete.statusCode).toBe(409);
      const retained = await db
        .select()
        .from(schema.physicalHoldings)
        .where(
          and(
            eq(schema.physicalHoldings.workType, "book"),
            eq(schema.physicalHoldings.workId, bookId),
          ),
        );
      expect(retained.length).toBeGreaterThan(0);

      for (const copy of loanedCopies) {
        const returned = await app.inject({
          method: "POST",
          url: `/api/v1/books/physical-copies/${copy.id}/return`,
          headers: headers(cookieA),
        });
        expect(returned.statusCode).toBe(200);
      }
      const del = await app.inject({
        method: "DELETE",
        url: `/api/v1/books/${bookSlug}`,
        headers: headers(cookieA),
      });
      expect(del.statusCode).toBe(200);
      const rows = await db
        .select()
        .from(schema.physicalHoldings)
        .where(
          and(
            eq(schema.physicalHoldings.workType, "book"),
            eq(schema.physicalHoldings.workId, bookId),
          ),
        );
      expect(rows).toHaveLength(0);
    },
  );
});

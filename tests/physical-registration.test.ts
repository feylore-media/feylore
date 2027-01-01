import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq, and, sql } from "drizzle-orm";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildApp } from "../src/server/http/app.js";
import { createDb, createPool } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { generateId } from "../src/server/security/crypto.js";
import { IdentityReviewError } from "../src/server/modules/media-extraction/errors.js";
import { registerBookFile } from "../src/server/modules/books/registration.js";
import { METADATA_PROVIDER_CONTRACT } from "../src/shared/metadata-contract/index.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

describe("Wave C physical registration", () => {
  let built: Awaited<ReturnType<typeof buildApp>>;
  let root: string;
  let admin = "",
    member = "",
    other = "",
    memberId = "",
    memberRoleId = "";
  let bookId = "",
    slug = "",
    copyId = "",
    manifestationId = "";
  let providerWorkId = "";
  const dbPool = createPool(testDatabaseUrl());
  const db = createDb(dbPool);
  const headers = (cookie: string) => ({
    cookie,
    origin: "http://localhost:5173",
  });
  const post = (url: string, cookie: string, payload: object) =>
    built.app.inject({
      method: "POST",
      url: `/api/v1${url}`,
      headers: headers(cookie),
      payload,
    });
  const get = (url: string, cookie: string) =>
    built.app.inject({
      method: "GET",
      url: `/api/v1${url}`,
      headers: headers(cookie),
    });
  const provider = vi.fn(async () => ({
    payload: {
      title: "Provider Novel",
      authors: ["A. Author"],
      isbn13: "9780306406157",
      publisher: "Fixture Press",
    },
  }));

  beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-wave-c-"));
    process.env.DATABASE_URL = testDatabaseUrl();
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "wave-c-test-secret-16-characters";
    process.env.STORAGE_ROOT = root;
    built = await buildApp();
    const roles = await db.select().from(schema.roles);
    memberRoleId = generateId();
    await db.insert(schema.roles).values({
      id: memberRoleId,
      name: "wave-c-physical",
      description: "Isolated physical-only fixture",
    });
    const grants = await db.select().from(schema.permissions);
    await db
      .insert(schema.rolePermissions)
      .values(
        grants
          .filter((p) =>
            ["books.read", "media.physical.manage"].includes(p.key),
          )
          .map((p) => ({ roleId: memberRoleId, permissionId: p.id })),
      );
    async function user(name: string, roleId: string) {
      const id = generateId();
      await db.insert(schema.users).values({
        id,
        email: `${name}@wave-c.test`,
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2069",
        profileHandle: name,
        displayName: name,
        passwordHash: await hash("password123"),
      });
      await db.insert(schema.userRoles).values({ userId: id, roleId });
      await db.insert(schema.userPreferences).values({ userId: id });
      const response = await post("/auth/login", "", {
        email: `${name}@wave-c.test`,
        password: "password123",
      });
      expect(response.statusCode).toBe(200);
      return { id, cookie: response.headers["set-cookie"]!.toString() };
    }
    admin = (
      await user("wavecadmin", roles.find((r) => r.name === "admin")!.id)
    ).cookie;
    const m = await user("wavecmember", memberRoleId);
    member = m.cookie;
    memberId = m.id;
    other = (await user("wavecother", memberRoleId)).cookie;
    // Enabled deterministic fixture uses the production provider registry and contracts.
    await db.update(schema.metadataProviders).set({ enabled: false });
    built.ctx.metadataRegistry.register({
      key: "wave-c-fixture",
      contractVersion: METADATA_PROVIDER_CONTRACT,
      provider: {
        key: "wave-c-fixture",
        contractVersion: METADATA_PROVIDER_CONTRACT,
        plugin: {
          version: "1.0.0",
          upstreamId: "wave-c-fixture",
          lookupMethods: ["search", "identifier"],
        },
        descriptor: {
          id: "wave-c-fixture",
          name: "Fixture",
          sourceType: "api",
          mediaModules: ["books"],
          fields: ["title", "authors"],
        },
        fetch: provider,
        lookup: provider,
        search: async () => [await provider()],
      },
    });
    await built.ctx.metadata.upsertProvider({
      key: "wave-c-fixture",
      contractVersion: METADATA_PROVIDER_CONTRACT,
      enabled: true,
    });
  }, 60000);
  afterAll(async () => {
    await built?.app.close();
    await dbPool.end();
    if (root) await fs.rm(root, { recursive: true, force: true });
  });

  it("creates a manual fileless reference and copy without jobs or digital assets", async () => {
    const counts = async () =>
      (
        await db.execute(
          sql`select (select count(*) from files) files,(select count(*) from representations) representations,(select count(*) from import_activity) ingest,(select count(*) from job_runs) jobs`,
        )
      ).rows[0];
    const before = await counts();
    copyId = generateId();
    const response = await post("/books/physical-registration", admin, {
      copyId,
      reference: { title: "Wave C Older Novel", authors: ["A. Author"] },
      copy: { location: "Private shelf", notes: "Private copy note" },
    });
    expect(response.statusCode).toBe(201);
    bookId = response.json().data.workId;
    slug = response.json().data.slug;
    expect(await counts()).toEqual(before);
    expect(
      (await get("/books", admin))
        .json()
        .data.some((b: { id: string }) => b.id === bookId),
    ).toBe(false);
    const physical = await get("/books?availability=physical-only", admin);
    expect(
      physical.json().data.some((b: { id: string }) => b.id === bookId),
    ).toBe(true);
    expect(
      (await get("/books?availability=physical-only", other)).json().data,
    ).toHaveLength(0);
    const detail = (await get(`/books/${slug}`, admin)).json().data;
    expect(detail.representations).toHaveLength(0);
    manifestationId = detail.manifestations[0].id;
  });
  it("searches locally before contacting enabled providers, including equivalent ISBNs", async () => {
    await db
      .update(schema.creativeWorkManifestations)
      .set({ externalIdType: "isbn10", externalId: "0-306-40615-2" })
      .where(eq(schema.creativeWorkManifestations.id, manifestationId));
    const local = await post("/books/physical-registration/search", member, {
      isbn: "978-0-306-40615-7",
    });
    expect(local.statusCode).toBe(200);
    expect(local.json().data.candidates[0].workId).toBe(bookId);
    expect(provider).not.toHaveBeenCalled();
    expect(
      (
        await post("/books/physical-registration/search", member, {
          title: "Wave C Older",
          author: "A. Author",
        })
      ).json().data.candidates,
    ).toHaveLength(1);
    expect(
      (
        await post("/books/physical-registration/search", member, {
          isbn: "9780306406158",
        })
      ).statusCode,
    ).toBe(400);
  });
  it("offers provider candidates for explicit confirmation without persisting identities", async () => {
    const before = await db.select().from(schema.books);
    const result = await post("/books/physical-registration/search", admin, {
      isbn: "9780306406157",
      providers: true,
    });
    expect(result.statusCode).toBe(200);
    expect(provider).toHaveBeenCalledOnce();
    const candidate = result
      .json()
      .data.candidates.find(
        (c: { source: string }) => c.source === "wave-c-fixture",
      );
    expect(candidate.title).toBe("Provider Novel");
    expect(await db.select().from(schema.books)).toHaveLength(before.length);
    const confirmed = await post("/books/physical-registration", admin, {
      copyId: generateId(),
      reference: { title: candidate.title, authors: candidate.authors },
      newEdition: { label: candidate.edition, isbn: candidate.isbn },
      copy: { format: "Hardcover" },
    });
    expect(confirmed.statusCode).toBe(201);
    providerWorkId = confirmed.json().data.workId;
  });
  it("registers existing Works without upload or global metadata permissions, with persistent retry protection", async () => {
    const id = generateId(),
      body = {
        copyId: id,
        workId: bookId,
        copy: {
          manifestationId,
          location: "Member location",
          condition: "Good",
          isSigned: true,
          signer: "A. Author",
          copyNumber: 3,
        },
      };
    const responses = await Promise.all([
      post("/books/physical-registration", member, body),
      post("/books/physical-registration", member, body),
    ]);
    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 201]);
    const second = await post("/books/physical-registration", member, {
      ...body,
      copyId: generateId(),
      copy: { location: "Other shelf" },
    });
    expect(second.statusCode).toBe(201);
    const copies = (await get(`/books/${slug}/physical-copies`, member)).json()
      .data;
    expect(copies).toHaveLength(2);
    expect(copies.find((c: { id: string }) => c.id === id)).toMatchObject(
      body.copy,
    );
    expect(
      (
        await post("/books/physical-registration", member, {
          copyId: generateId(),
          reference: { title: "Forbidden" },
          copy: {},
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await post("/books/physical-registration", member, {
          copyId: generateId(),
          workId: bookId,
          newEdition: { label: "Forbidden edition" },
          copy: {},
        })
      ).statusCode,
    ).toBe(403);
    expect((await post("/intake/upload", member, {})).statusCode).toBe(403);
  });

  it("keeps manual registration usable when a provider fails", async () => {
    provider.mockRejectedValueOnce(new Error("Fixture provider offline"));
    const lookup = await post("/books/physical-registration/search", admin, {
      title: "Offline manual reference",
      providers: true,
    });
    expect(lookup.statusCode).toBe(200);
    expect(lookup.json().data.providers).toContainEqual({
      source: "wave-c-fixture",
      outcome: "failed",
    });
    const registration = await post("/books/physical-registration", admin, {
      copyId: generateId(),
      reference: { title: "Offline manual reference" },
      copy: {},
    });
    expect(registration.statusCode).toBe(201);
  });

  it("rolls back reference creation when the chosen edition belongs to another Work", async () => {
    const before = await db.select({ id: schema.books.id }).from(schema.books);
    const registration = await post("/books/physical-registration", admin, {
      copyId: generateId(),
      reference: { title: "Must roll back" },
      copy: { manifestationId },
    });
    expect(registration.statusCode).toBe(422);
    expect(
      await db.select({ id: schema.books.id }).from(schema.books),
    ).toHaveLength(before.length);
  });
  it("creates a confirmed edition without merging other editions or Works sharing its ISBN", async () => {
    const priorExpressionIds = (
      await db
        .select({ id: schema.creativeWorkExpressions.id })
        .from(schema.creativeWorkExpressions)
        .where(eq(schema.creativeWorkExpressions.workId, bookId))
    ).map((e) => e.id);
    const translationId = generateId();
    await db.insert(schema.creativeWorkExpressions).values({
      id: translationId,
      workType: "book",
      workId: bookId,
      label: "Another translation",
    });
    const edition = await post("/books/physical-registration", admin, {
      copyId: generateId(),
      workId: bookId,
      newEdition: { label: "Special edition", isbn: "9780306406157" },
      copy: { format: "Hardcover" },
    });
    expect(edition.statusCode).toBe(201);
    const manifestation = await db.query.creativeWorkManifestations.findFirst({
      where: eq(
        schema.creativeWorkManifestations.id,
        edition.json().data.copy.manifestationId,
      ),
    });
    expect([...priorExpressionIds, translationId]).not.toContain(
      manifestation!.expressionId,
    );
    expect(edition.json().data.copy.manifestationId).not.toBe(manifestationId);
    expect(
      (await get(`/books/physical-copies/${copyId}`, admin)).json().data
        .manifestationId,
    ).toBeNull();
    const separate = await post("/books/physical-registration", admin, {
      copyId: generateId(),
      reference: { title: "A separate special edition Work" },
      newEdition: { label: "Shared identifier", isbn: "9780306406157" },
      copy: {},
    });
    expect(separate.statusCode).toBe(201);
    expect(separate.json().data.workId).not.toBe(bookId);
    const lookup = await post("/books/physical-registration/search", member, {
      isbn: "9780306406157",
    });
    expect(
      new Set(
        lookup.json().data.candidates.map((c: { workId: string }) => c.workId),
      ),
    ).toEqual(new Set([bookId, providerWorkId, separate.json().data.workId]));
  });

  it("keeps copy attributes and location suggestions private", async () => {
    expect(
      (await get("/books/physical-registration/locations", member)).json().data,
    ).toEqual(["Member location", "Other shelf"]);
    expect(
      (await get("/books/physical-registration/locations", other)).json().data,
    ).toEqual([]);
    const otherUser = await db.query.users.findFirst({
      where: eq(schema.users.profileHandle, "wavecother"),
    });
    await built.ctx.libraryMembership.ensureWorkMembership(
      otherUser!.id,
      "book",
      bookId,
    );
    const detail = (await get(`/books/${slug}`, other)).json().data;
    expect(detail.physicalHolding).toBeNull();
    expect(JSON.stringify(detail)).not.toContain("Private copy note");
    expect(
      (await get(`/books/physical-copies/${copyId}`, other)).statusCode,
    ).toBe(404);
    expect(
      (
        await post("/books/physical-registration", other, {
          copyId,
          workId: bookId,
          copy: {},
        })
      ).statusCode,
    ).toBe(404);
  });
  it("lends independently, rejects concurrent checkout, returns and retains private history", async () => {
    const data = {
      borrowerName: "Private borrower",
      lentAt: "2026-12-01T12:00:00Z",
      expectedReturnAt: "2026-12-31T12:00:00Z",
      notes: "Private loan note",
    };
    const results = await Promise.all([
      post(`/books/physical-copies/${copyId}/lend`, admin, data),
      post(`/books/physical-copies/${copyId}/lend`, admin, data),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(
      (await get(`/books/physical-copies/${copyId}`, admin)).json().data,
    ).toMatchObject({
      location: "Private shelf",
      activeLoan: {
        borrowerName: data.borrowerName,
        lentAt: data.lentAt.replace("Z", ".000Z"),
      },
    });
    expect(
      (await get(`/books/physical-copies/${copyId}/loans`, other)).statusCode,
    ).toBe(404);
    expect(
      (await post(`/books/physical-copies/${copyId}/return`, other, {}))
        .statusCode,
    ).toBe(404);
    expect(
      (await post(`/books/physical-copies/${copyId}/return`, admin, {}))
        .statusCode,
    ).toBe(200);
    const history = (
      await get(`/books/physical-copies/${copyId}/loans`, admin)
    ).json().data;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ notes: data.notes });
    expect(history[0].returnedAt).not.toBeNull();
  });
  it("reconciles subsequent digital identity with only the uploader's own physical Work", async () => {
    const metadata = {
      title: "Wave C Older Novel",
      authors: ["A. Author"],
      identifiers: [{ scheme: "isbn", value: "9780306406157" }],
    };
    const storageId = generateId();
    await db.insert(schema.storageLocations).values({
      id: storageId,
      name: "Wave C Physical Test Storage",
      kind: "managed",
      rootPath: root,
    });
    const libId = generateId();
    await db.insert(schema.libraries).values({
      id: libId,
      name: "Wave C Books",
      contentType: "book",
      storageLocationId: storageId,
    });
    const mkFile = (suffix: string) => ({
      storageLocationId: storageId,
      relativePath: `wave-c-reconcile-${suffix}.epub`,
      size: 128,
      checksum: `new-checksum-${suffix}`,
      mediaType: "application/epub+zip",
    });

    const otherUser = await db.query.users.findFirst({
      where: eq(schema.users.profileHandle, "wavecother"),
    });
    const otherReg = await registerBookFile(db, built.ctx.files, {
      userId: otherUser!.id,
      libraryId: libId,
      module: "books",
      format: "epub",
      file: mkFile("other"),
      metadata,
      duplicateHandling: "skip",
    });
    expect(otherReg.decision).toBe("registered");
    expect(otherReg.workId).not.toBe(bookId);

    const memberReg = await registerBookFile(db, built.ctx.files, {
      userId: memberId,
      libraryId: libId,
      module: "books",
      format: "epub",
      file: mkFile("member"),
      metadata,
      duplicateHandling: "skip",
    });
    expect(memberReg).toMatchObject({ decision: "edition", workId: bookId });

    const duplicate = await post("/books/physical-registration", admin, {
      copyId: generateId(),
      reference: { title: metadata.title, authors: metadata.authors },
      copy: {},
    });
    expect(duplicate.statusCode).toBe(201);
    const adminUser = await db.query.users.findFirst({
      where: eq(schema.users.profileHandle, "wavecadmin"),
    });
    await expect(
      registerBookFile(db, built.ctx.files, {
        userId: adminUser!.id,
        libraryId: libId,
        module: "books",
        format: "epub",
        file: mkFile("admin"),
        metadata,
        duplicateHandling: "skip",
      }),
    ).rejects.toBeInstanceOf(IdentityReviewError);
  });
  it("enforces permission revocation on the next registration and loan mutation", async () => {
    const permission = await db.query.permissions.findFirst({
      where: eq(schema.permissions.key, "media.physical.manage"),
    });
    await db
      .delete(schema.rolePermissions)
      .where(
        and(
          eq(schema.rolePermissions.roleId, memberRoleId),
          eq(schema.rolePermissions.permissionId, permission!.id),
        ),
      );
    expect(
      (
        await post("/books/physical-registration", member, {
          copyId: generateId(),
          workId: bookId,
          copy: {},
        })
      ).statusCode,
    ).toBe(403);
    const own = (await get(`/books/${slug}/physical-copies`, member)).json()
      .data[0];
    expect(
      (
        await post(`/books/physical-copies/${own.id}/lend`, member, {
          borrowerName: "Sam",
        })
      ).statusCode,
    ).toBe(403);
  });
});

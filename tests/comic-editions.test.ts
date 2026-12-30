import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import * as schema from "../src/server/db/schema.js";
import { PERMISSIONS } from "../src/shared/permissions.js";
import { ensureTestUser } from "./helpers/test-user.js";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
let test: IngestTestContext;
beforeAll(async () => {
  test = await createIngestTestContext("comic-editions@test.local");
});

it("separates shared edition editing from personal copies and enforces membership", async () => {
  const id = (
    await request("/comics", "POST", { title: "Private collector fixture" })
  ).json().data.id;
  const roleId = randomUUID();
  await test.ctx.db
    .insert(schema.roles)
    .values({ id: roleId, name: `collector-${roleId}` });
  for (const key of [
    PERMISSIONS.COMICS_READ,
    PERMISSIONS.MEDIA_PHYSICAL_MANAGE,
  ]) {
    const permission = await test.ctx.db.query.permissions.findFirst({
      where: eq(schema.permissions.key, key),
    });
    await test.ctx.db
      .insert(schema.rolePermissions)
      .values({ roleId, permissionId: permission!.id });
  }
  const email = `collector-${randomUUID()}@test.local`;
  const userId = await ensureTestUser(test.ctx.db, email, { roleId });
  const login = await test.app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, password: "password123" },
    headers: { origin: "http://localhost:5173" },
  });
  expect(login.statusCode).toBe(200);
  const cookie = login.headers["set-cookie"]!.toString().split(";")[0]!;
  const personal = (
    suffix: string,
    method: "GET" | "POST" = "GET",
    payload?: object,
  ) =>
    test.app.inject({
      method,
      url: `/api/v1/comics/${id}/${suffix}`,
      headers: { cookie, origin: "http://localhost:5173" },
      payload,
    });
  expect((await personal("editions")).statusCode).toBe(404);
  expect((await personal("physical-copies", "POST", {})).statusCode).toBe(404);
  await test.ctx.db
    .insert(schema.libraryMemberships)
    .values({ userId, targetType: "comic", targetId: id });
  expect((await personal("editions")).statusCode).toBe(200);
  expect(
    (await personal("editions", "POST", { label: "Blocked" })).statusCode,
  ).toBe(403);
  expect(
    (await personal("physical-copies", "POST", { printing: "Personal copy" }))
      .statusCode,
  ).toBe(201);
  expect((await personal("physical-copies")).json().data).toHaveLength(1);
  expect((await request(`/comics/${id}/physical-copies`)).json().data).toEqual(
    [],
  );
});
afterAll(async () => {
  await destroyIngestTestContext(test);
});
async function request(
  url: string,
  method: "GET" | "POST" | "PATCH" = "GET",
  payload?: object,
) {
  return test.app.inject({
    method,
    url: "/api/v1" + url,
    headers: {
      cookie: test.cookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    },
    payload,
  });
}

it("keeps editions, variants and copies on one canonical Comic and validates edition ownership", async () => {
  const created = await request("/comics", "POST", {
    title: "Edition fixture",
  });
  expect(created.statusCode, created.body).toBe(201);
  const id = created.json().data.id;
  const root = `/comics/${id}`;
  const first = await request(root + "/editions", "POST", {
    label: "First edition — Cover A",
    editionStatement: "First printing",
    physicalFormat: "Paperback",
  });
  const alternate = await request(root + "/editions", "POST", {
    label: "First edition — Cover B",
    editionStatement: "Second printing",
  });
  expect(first.statusCode, first.body).toBe(201);
  expect(alternate.statusCode, alternate.body).toBe(201);
  const firstId = first.json().data.id,
    alternateId = alternate.json().data.id;
  const copy = await request(root + "/physical-copies", "POST", {
    manifestationId: firstId,
    printing: "1",
    variantDescription: "Cover A",
  });
  expect(copy.statusCode, copy.body).toBe(201);
  expect(copy.json().data.manifestationId).toBe(firstId);
  const secondCopy = await request(root + "/physical-copies", "POST", {
    manifestationId: alternateId,
    printing: "2",
    variantDescription: "Cover B",
  });
  expect(secondCopy.statusCode, secondCopy.body).toBe(201);
  expect((await request(root + "/physical-copies")).json().data).toHaveLength(
    2,
  );
  expect((await request(root + "/editions")).json().data.editions).toHaveLength(
    2,
  );
  expect(
    (
      await request(root + "/editions/" + alternateId, "PATCH", {
        label: "Revised Cover B",
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (
      await request(root + "/physical-copies/" + copy.json().data.id, "PATCH", {
        manifestationId: alternateId,
      })
    ).json().data.manifestationId,
  ).toBe(alternateId);
  const other = (
    await request("/comics", "POST", { title: "Other publication" })
  ).json().data.id;
  expect(
    (
      await request(`/comics/${other}/physical-copies`, "POST", {
        manifestationId: firstId,
      })
    ).statusCode,
  ).toBe(422);
  expect(
    (
      await request(`/comics/${other}/editions/${firstId}`, "PATCH", {
        label: "Unauthorized reassignment",
      })
    ).statusCode,
  ).toBe(404);
  const cleared = await request(
    root + "/physical-copies/" + copy.json().data.id,
    "PATCH",
    {
      manifestationId: null,
      printing: null,
      variantDescription: null,
    },
  );
  expect(cleared.json().data).toMatchObject({
    manifestationId: null,
    printing: null,
    variantDescription: null,
  });
  expect(
    (await request(root + "/editions"))
      .json()
      .data.editions.map((edition: { label: string }) => edition.label),
  ).toEqual(["First edition — Cover A", "Revised Cover B"]);
  const anonymous = await test.app.inject({
    method: "GET",
    url: "/api/v1" + root + "/editions",
  });
  expect(anonymous.statusCode).toBe(401);
  const facts = await test.pool.query(
    "SELECT (SELECT count(*) FROM comics WHERE id=$1)::int AS works, (SELECT count(*) FROM reading_occurrences WHERE work_type='comic' AND work_id=$1)::int AS readings",
    [id],
  );
  expect(facts.rows[0]).toEqual({ works: 1, readings: 0 });
});

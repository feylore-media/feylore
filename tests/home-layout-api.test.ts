import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/server/http/app.js";
import { createDb } from "../src/server/db/client.js";
import { hash } from "@node-rs/argon2";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import {
  HOME_LAYOUT_CONTRACT_VERSION,
  cloneDefaultHomeLayoutDto,
} from "../src/shared/home-layout.js";

const database =
  process.env.FEYLORE_HOME_LAYOUT_TEST_DATABASE_URL ??
  process.env.TEST_DATABASE_URL;
if (!database || !/test/i.test(new URL(database).pathname)) {
  throw new Error(
    "Set an explicit isolated test database URL containing test in its name",
  );
}

describe("home layout persistence", () => {
  let built: Awaited<ReturnType<typeof buildApp>>;
  let cookie: string;
  const userId = randomUUID();
  const email = `home-layout-${userId}@example.invalid`;
  const headers = { origin: "http://localhost:5173" };

  beforeAll(async () => {
    process.env.DATABASE_URL = database;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "isolated-test-session-secret";
    built = await buildApp();
    const db = createDb(built.pool);
    await seed(db);
    await db.insert(schema.users).values({
      id: userId,
      email,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2041",
      profileHandle: `home${userId.replaceAll("-", "").slice(0, 12)}`,
      displayName: "Home Layout",
      passwordHash: await hash("isolated-password"),
    });
    const admin = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    if (!admin) throw new Error("Missing administrator role");
    await db.insert(schema.userRoles).values({ userId, roleId: admin.id });
    const login = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers,
      payload: { email, password: "isolated-password" },
    });
    expect(login.statusCode).toBe(200);
    cookie = String(login.headers["set-cookie"]);
  });

  afterAll(async () => {
    if (built) {
      await createDb(built.pool)
        .delete(schema.users)
        .where(eq(schema.users.id, userId));
      await built.app.close();
    }
  });

  it("returns the default layout before any save", async () => {
    const res = await built.app.inject({
      method: "GET",
      url: "/api/v1/home/layout",
      headers: { ...headers, cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.source).toBe("default");
    expect(res.json().data.storage).toBe("absent");
    expect(res.json().data.layout.contractVersion).toBe(
      HOME_LAYOUT_CONTRACT_VERSION,
    );
    expect(res.json().data.layout.items.length).toBeGreaterThan(0);
  });

  it("persists a custom layout across a new authenticated session", async () => {
    const layout = cloneDefaultHomeLayoutDto();
    layout.items = layout.items.map((item) =>
      item.id === "activity" ? { ...item, x: 0, y: 40, w: 12, h: 5 } : item,
    );

    const put = await built.app.inject({
      method: "PUT",
      url: "/api/v1/home/layout",
      headers: {
        ...headers,
        cookie,
        "content-type": "application/json",
      },
      payload: { layout },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().data.source).toBe("server");
    expect(put.json().data.storage).toBe("valid");
    expect(
      put
        .json()
        .data.layout.items.find(
          (item: { id: string }) => item.id === "activity",
        ),
    ).toMatchObject({ x: 0, y: 40, w: 12, h: 5 });

    const login = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers,
      payload: { email, password: "isolated-password" },
    });
    expect(login.statusCode).toBe(200);
    const nextCookie = String(login.headers["set-cookie"]);

    const get = await built.app.inject({
      method: "GET",
      url: "/api/v1/home/layout",
      headers: { ...headers, cookie: nextCookie },
    });
    expect(get.statusCode).toBe(200);
    expect(get.json().data.source).toBe("server");
    expect(get.json().data.storage).toBe("valid");
    expect(
      get
        .json()
        .data.layout.items.find(
          (item: { id: string }) => item.id === "activity",
        ),
    ).toMatchObject({ x: 0, y: 40, w: 12, h: 5 });
  });

  it("create-only migration refuses to overwrite an existing layout", async () => {
    const existing = cloneDefaultHomeLayoutDto();
    existing.items = existing.items.map((item) =>
      item.id === "shelves" ? { ...item, y: 60 } : item,
    );
    await built.app.inject({
      method: "PUT",
      url: "/api/v1/home/layout",
      headers: {
        ...headers,
        cookie,
        "content-type": "application/json",
      },
      payload: { layout: existing },
    });

    const challenger = cloneDefaultHomeLayoutDto();
    challenger.items = challenger.items.map((item) =>
      item.id === "shelves" ? { ...item, y: 1 } : item,
    );
    const createOnly = await built.app.inject({
      method: "PUT",
      url: "/api/v1/home/layout",
      headers: {
        ...headers,
        cookie,
        "content-type": "application/json",
      },
      payload: { layout: challenger, mode: "create-only" },
    });
    expect(createOnly.statusCode).toBe(200);
    expect(createOnly.json().data.created).toBe(false);
    expect(createOnly.json().data.storage).toBe("valid");
    expect(
      createOnly
        .json()
        .data.layout.items.find(
          (item: { id: string }) => item.id === "shelves",
        ),
    ).toMatchObject({ y: 60 });
  });

  it("rejects unknown widget definitions", async () => {
    const layout = cloneDefaultHomeLayoutDto();
    layout.items = [
      {
        id: "evil",
        definitionId: "not-a-widget" as never,
        x: 0,
        y: 0,
        w: 4,
        h: 4,
      },
    ];
    const put = await built.app.inject({
      method: "PUT",
      url: "/api/v1/home/layout",
      headers: {
        ...headers,
        cookie,
        "content-type": "application/json",
      },
      payload: { layout },
    });
    expect(put.statusCode).toBeGreaterThanOrEqual(400);
  });

  it("resets to the application default", async () => {
    const reset = await built.app.inject({
      method: "DELETE",
      url: "/api/v1/home/layout",
      headers: { ...headers, cookie },
    });
    expect(reset.statusCode).toBe(200);
    expect(reset.json().data.source).toBe("default");
    expect(reset.json().data.storage).toBe("absent");

    const get = await built.app.inject({
      method: "GET",
      url: "/api/v1/home/layout",
      headers: { ...headers, cookie },
    });
    expect(get.statusCode).toBe(200);
    expect(get.json().data.source).toBe("default");
    expect(get.json().data.storage).toBe("absent");
  });
});

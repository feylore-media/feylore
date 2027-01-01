import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/server/http/app.js";
import { createDb } from "../src/server/db/client.js";
import { hash } from "@node-rs/argon2";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";

const database =
  process.env.FEYLORE_THEME_TEST_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
if (!database || !/test/i.test(new URL(database).pathname)) {
  throw new Error(
    "Set an explicit isolated test database URL containing test in its name",
  );
}

describe("theme preference persistence", () => {
  let built: Awaited<ReturnType<typeof buildApp>>;
  let cookie: string;
  const userId = randomUUID();
  const email = `visual-${userId}@example.invalid`;
  const headers = { origin: "http://localhost:5173" };
  beforeAll(async () => {
    process.env.DATABASE_URL = database;
    process.env.NODE_ENV = "test";
    process.env.APP_URL = "http://localhost:5173";
    process.env.SESSION_SECRET = "isolated-test-session-secret";
    built = await buildApp();
    const db = createDb(built.pool);
    await seed(db);
    await db.insert(schema.users).values({
      id: userId,
      email,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2093",
      profileHandle: `visual${userId.replaceAll("-", "")}`,
      displayName: "Visual Theme",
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
  it("persists identity independently of appearance across authenticated sessions", async () => {
    const update = await built.app.inject({
      method: "PATCH",
      url: "/api/v1/settings/appearance",
      headers: { ...headers, cookie },
      payload: { theme: "light", themeId: "feylore:default" },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json().data).toEqual({
      theme: "light",
      themeId: "feylore:default",
      darkThemeId: null,
      lightThemeId: null,
      animationPreference: "follow-instance",
      motionProfile: null,
      applicationFontFamilyId: null,
    });
    const login = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers,
      payload: { email, password: "isolated-password" },
    });
    const nextCookie = String(login.headers["set-cookie"]);
    const read = await built.app.inject({
      method: "GET",
      url: "/api/v1/settings/appearance",
      headers: { cookie: nextCookie },
    });
    expect(read.json().data).toEqual({
      theme: "light",
      themeId: "feylore:default",
      darkThemeId: null,
      lightThemeId: null,
      animationPreference: "follow-instance",
      motionProfile: null,
      applicationFontFamilyId: null,
    });
    const follow = await built.app.inject({
      method: "PATCH",
      url: "/api/v1/settings/appearance",
      headers: { ...headers, cookie: nextCookie },
      payload: { themeId: null },
    });
    expect(follow.json().data).toEqual({
      theme: "light",
      themeId: null,
      darkThemeId: null,
      lightThemeId: null,
      animationPreference: "follow-instance",
      motionProfile: null,
      applicationFontFamilyId: null,
    });
    const invalid = await built.app.inject({
      method: "PATCH",
      url: "/api/v1/settings/appearance",
      headers: { ...headers, cookie: nextCookie },
      payload: { themeId: "unknown:theme" },
    });
    expect(invalid.statusCode).toBe(422);
    const previous = await built.app.inject({
      method: "GET",
      url: "/api/v1/admin/system/configuration",
      headers: { cookie: nextCookie },
    });
    expect(previous.statusCode).toBe(200);
    const defaultChange = await built.app.inject({
      method: "PATCH",
      url: "/api/v1/admin/system/configuration",
      headers: { ...headers, cookie: nextCookie },
      payload: { defaultThemeId: "feylore-dev:monochrome" },
    });
    expect(defaultChange.statusCode).toBe(200);
    const instance = await built.app.inject({
      method: "GET",
      url: "/api/v1/instance",
    });
    expect(instance.json().data.defaultThemeId).toBe("feylore-dev:monochrome");
    process.env.NODE_ENV = "production";
    try {
      const forbiddenDev = await built.app.inject({
        method: "PATCH",
        url: "/api/v1/settings/appearance",
        headers: { ...headers, cookie: nextCookie },
        payload: { themeId: "feylore-dev:monochrome" },
      });
      expect(forbiddenDev.statusCode).toBe(422);
    } finally {
      process.env.NODE_ENV = "test";
    }
    await built.app.inject({
      method: "PATCH",
      url: "/api/v1/admin/system/configuration",
      headers: { ...headers, cookie: nextCookie },
      payload: { defaultThemeId: previous.json().data.defaultThemeId },
    });
  });

  it("persists categorized dark/light themes, motion profiles, instance defaults, and account isolation", async () => {
    const db = createDb(built.pool);
    const secondUserId = randomUUID();
    const secondEmail = `visual-second-${secondUserId}@example.invalid`;
    await db.insert(schema.users).values({
      id: secondUserId,
      email: secondEmail,
      displayNameNormalized: `second-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2094",
      profileHandle: `visual2${secondUserId.replaceAll("-", "")}`,
      displayName: "Second Visual User",
      passwordHash: await hash("isolated-password-2"),
    });

    try {
      const secondLogin = await built.app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers,
        payload: { email: secondEmail, password: "isolated-password-2" },
      });
      expect(secondLogin.statusCode).toBe(200);
      const secondCookie = String(secondLogin.headers["set-cookie"]);

      // Update user 1 categorized themes & motionProfile
      const u1Patch = await built.app.inject({
        method: "PATCH",
        url: "/api/v1/settings/appearance",
        headers: { ...headers, cookie },
        payload: {
          theme: "dark",
          darkThemeId: "feylore:dark",
          lightThemeId: "feylore:light",
          motionProfile: "off",
        },
      });
      expect(u1Patch.statusCode).toBe(200);
      expect(u1Patch.json().data).toMatchObject({
        theme: "dark",
        darkThemeId: "feylore:dark",
        lightThemeId: "feylore:light",
        motionProfile: "off",
        animationPreference: "reduced",
      });

      // Verify user 2 remains completely isolated
      const u2Read = await built.app.inject({
        method: "GET",
        url: "/api/v1/settings/appearance",
        headers: { cookie: secondCookie },
      });
      expect(u2Read.statusCode).toBe(200);
      expect(u2Read.json().data).toEqual({
        theme: "system",
        themeId: null,
        darkThemeId: null,
        lightThemeId: null,
        animationPreference: "follow-instance",
        motionProfile: null,
        applicationFontFamilyId: null,
      });

      // Verify instance defaults for darkThemeId, lightThemeId, motionProfile
      const prevConfig = (
        await built.app.inject({
          method: "GET",
          url: "/api/v1/admin/system/configuration",
          headers: { cookie },
        })
      ).json().data;

      const patchInstance = await built.app.inject({
        method: "PATCH",
        url: "/api/v1/admin/system/configuration",
        headers: { ...headers, cookie },
        payload: {
          defaultDarkThemeId: "feylore:dark",
          defaultLightThemeId: "feylore:light",
          defaultMotionProfile: "reduced",
        },
      });
      expect(patchInstance.statusCode).toBe(200);

      const publicInstance = await built.app.inject({
        method: "GET",
        url: "/api/v1/instance",
      });
      expect(publicInstance.statusCode).toBe(200);
      expect(publicInstance.json().data).toMatchObject({
        defaultDarkThemeId: "feylore:dark",
        defaultLightThemeId: "feylore:light",
        defaultMotionProfile: "reduced",
      });

      // Restore instance defaults
      await built.app.inject({
        method: "PATCH",
        url: "/api/v1/admin/system/configuration",
        headers: { ...headers, cookie },
        payload: {
          defaultDarkThemeId: prevConfig.defaultDarkThemeId,
          defaultLightThemeId: prevConfig.defaultLightThemeId,
          defaultMotionProfile: prevConfig.defaultMotionProfile,
        },
      });
    } finally {
      await db.delete(schema.users).where(eq(schema.users.id, secondUserId));
    }
  });
});

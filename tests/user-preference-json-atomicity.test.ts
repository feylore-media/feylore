import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { hash } from "@node-rs/argon2";
import { createDb, createPool } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { HomeService } from "../src/server/modules/home/service.js";
import { PresenceService } from "../src/server/modules/presence/service.js";
import type { ProfileService } from "../src/server/modules/users/profile-service.js";
import {
  createOnlyUserPreferenceJsonKey,
  deleteUserPreferenceJsonKey,
  readUserPreferenceJsonKey,
  setUserPreferenceJsonKey,
} from "../src/server/modules/settings/user-preference-json.js";
import {
  HOME_LAYOUT_PREFERENCES_KEY,
  cloneDefaultHomeLayoutDto,
} from "../src/shared/home-layout.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

const DATABASE_URL = testDatabaseUrl();

describe("user preference JSON atomicity", () => {
  let pool: ReturnType<typeof createPool>;
  let db: ReturnType<typeof createDb>;
  let home: HomeService;
  let presence: PresenceService;
  const userId = randomUUID();

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    pool = createPool(DATABASE_URL);
    db = createDb(pool);
    await seed(db);
    await db.insert(schema.users).values({
      id: userId,
      email: `prefs-atomic-${userId}@example.invalid`,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2098",
      profileHandle: `prefs${userId.replaceAll("-", "").slice(0, 12)}`,
      displayName: "Prefs Atomic",
      passwordHash: await hash("isolated-password"),
    });
    home = new HomeService(
      db,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    presence = new PresenceService(db, {
      usersShareClub: async () => false,
    } as unknown as ProfileService);
  });

  afterAll(async () => {
    await db.delete(schema.users).where(eq(schema.users.id, userId));
    await pool.end();
  });

  it("preserves unrelated keys across concurrent Home save and Presence privacy update", async () => {
    await setUserPreferenceJsonKey(db, userId, "marker", { keep: true });

    const layout = cloneDefaultHomeLayoutDto();
    layout.items = layout.items.map((item) =>
      item.id === "activity" ? { ...item, y: 41 } : item,
    );

    await Promise.all([
      home.saveHomeLayout(userId, layout),
      presence.updatePreferences(userId, { visibility: "friends" }),
    ]);

    const settings = (
      await db.query.userPreferences.findFirst({
        where: eq(schema.userPreferences.userId, userId),
      })
    )?.settingsJson;
    expect(settings?.marker).toEqual({ keep: true });
    expect(settings?.presence).toMatchObject({ visibility: "friends" });
    expect(
      (settings?.[HOME_LAYOUT_PREFERENCES_KEY] as { items: { y: number }[] })
        ?.items,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "activity", y: 41 }),
      ]),
    );

    const prefs = await presence.getPreferences(userId);
    expect(prefs.visibility).toBe("friends");
    const storedLayout = await home.getHomeLayout(userId);
    expect(storedLayout.storage).toBe("valid");
    expect(
      storedLayout.layout.items.find((item) => item.id === "activity")?.y,
    ).toBe(41);
  });

  it("preserves unrelated keys when Presence commits before Home", async () => {
    await presence.updatePreferences(userId, { visibility: "private" });
    const layout = cloneDefaultHomeLayoutDto();
    layout.items = layout.items.map((item) =>
      item.id === "favorites" ? { ...item, y: 50 } : item,
    );
    await home.saveHomeLayout(userId, layout);

    const prefs = await presence.getPreferences(userId);
    expect(prefs.visibility).toBe("private");
    const marker = await readUserPreferenceJsonKey(db, userId, "marker");
    expect(marker).toEqual({ keep: true });
  });

  it("preserves unrelated keys across Home deletion and concurrent preference updates", async () => {
    await Promise.all([
      home.resetHomeLayout(userId),
      setUserPreferenceJsonKey(db, userId, "calendar", {
        view: "month",
        domains: ["books"],
        sources: [],
      }),
      presence.updatePreferences(userId, { enabled: false }),
    ]);

    const layout = await home.getHomeLayout(userId);
    expect(layout.storage).toBe("absent");
    expect(
      await readUserPreferenceJsonKey(db, userId, "calendar"),
    ).toMatchObject({
      view: "month",
    });
    expect((await presence.getPreferences(userId)).enabled).toBe(false);
    expect(await readUserPreferenceJsonKey(db, userId, "marker")).toEqual({
      keep: true,
    });
  });

  it("allows only one of two concurrent create-only migration attempts to create", async () => {
    await deleteUserPreferenceJsonKey(db, userId, HOME_LAYOUT_PREFERENCES_KEY);
    const layoutA = cloneDefaultHomeLayoutDto();
    layoutA.items = layoutA.items.map((item) =>
      item.id === "shortcuts" ? { ...item, y: 10 } : item,
    );
    const layoutB = cloneDefaultHomeLayoutDto();
    layoutB.items = layoutB.items.map((item) =>
      item.id === "shortcuts" ? { ...item, y: 20 } : item,
    );

    const [first, second] = await Promise.all([
      home.createHomeLayoutIfAbsent(userId, layoutA),
      home.createHomeLayoutIfAbsent(userId, layoutB),
    ]);

    const createdCount = [first, second].filter(
      (result) => result.created,
    ).length;
    expect(createdCount).toBe(1);
    const loser = first.created ? second : first;
    expect(loser.created).toBe(false);
    expect(loser.storage).toBe("valid");
    expect(loser.layout.items.find((item) => item.id === "shortcuts")?.y).toBe(
      first.created
        ? layoutA.items.find((item) => item.id === "shortcuts")?.y
        : layoutB.items.find((item) => item.id === "shortcuts")?.y,
    );
  });

  it("lets a normal layout save win over a racing create-only migration", async () => {
    await deleteUserPreferenceJsonKey(db, userId, HOME_LAYOUT_PREFERENCES_KEY);
    const migrateLayout = cloneDefaultHomeLayoutDto();
    migrateLayout.items = migrateLayout.items.map((item) =>
      item.id === "activity" ? { ...item, y: 7 } : item,
    );
    const saveLayout = cloneDefaultHomeLayoutDto();
    saveLayout.items = saveLayout.items.map((item) =>
      item.id === "activity" ? { ...item, y: 9 } : item,
    );

    const [created, saved] = await Promise.all([
      home.createHomeLayoutIfAbsent(userId, migrateLayout),
      home.saveHomeLayout(userId, saveLayout),
    ]);

    const current = await home.getHomeLayout(userId);
    expect(current.storage).toBe("valid");
    expect(current.layout.items.find((item) => item.id === "activity")?.y).toBe(
      9,
    );
    expect(saved.items.find((item) => item.id === "activity")?.y).toBe(9);
    if (created.created) {
      // Create-only may have inserted first; replace save still wins afterward.
      expect(
        current.layout.items.find((item) => item.id === "activity")?.y,
      ).toBe(9);
    } else {
      expect(
        created.layout.items.find((item) => item.id === "activity")?.y,
      ).toBe(9);
    }
  });

  it("preserves incompatible stored layouts until explicit replace or reset", async () => {
    await setUserPreferenceJsonKey(db, userId, HOME_LAYOUT_PREFERENCES_KEY, {
      contractVersion: 999,
      surface: "home",
      items: [],
    });

    const current = await home.getHomeLayout(userId);
    expect(current.storage).toBe("incompatible");
    expect(current.source).toBe("incompatible");

    const migrateAttempt = await home.createHomeLayoutIfAbsent(
      userId,
      cloneDefaultHomeLayoutDto(),
    );
    expect(migrateAttempt.created).toBe(false);
    expect(migrateAttempt.storage).toBe("incompatible");

    const raw = await readUserPreferenceJsonKey(
      db,
      userId,
      HOME_LAYOUT_PREFERENCES_KEY,
    );
    expect(raw).toMatchObject({ contractVersion: 999 });

    await home.resetHomeLayout(userId);
    const afterReset = await home.getHomeLayout(userId);
    expect(afterReset.storage).toBe("absent");
  });

  it("create-only helper reports exists without overwriting", async () => {
    await setUserPreferenceJsonKey(db, userId, "sharedKey", { v: 1 });
    const result = await createOnlyUserPreferenceJsonKey(
      db,
      userId,
      "sharedKey",
      { v: 2 },
    );
    expect(result).toEqual({ status: "exists", value: { v: 1 } });
  });
});

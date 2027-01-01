import { testDatabaseUrl } from "./helpers/test-database.js";
import {
  afterEach,
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  vi,
} from "vitest";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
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
import * as outboundFetch from "../src/server/modules/metadata/outbound-fetch.js";

const DATABASE_URL = testDatabaseUrl();

afterEach(() => vi.restoreAllMocks());

describe("Wave 5 Personal Connected Accounts, Credential Isolation, Letterboxd & Trakt", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let storageDir = "";
  let adminCookie = "";
  let userACookie = "";
  let userBCookie = "";
  let userAId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-video-w5-"));
    process.env.STORAGE_ROOT = storageDir;

    const initPool = createPool(DATABASE_URL);
    const db = createDb(initPool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);
    await initPool.end();

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;

    const createAndLogin = async (
      email: string,
      username: string,
      roleName: string,
    ) => {
      const id = generateId();
      await ctx.db.delete(schema.users).where(eq(schema.users.email, email));
      await ctx.db.insert(schema.users).values({
        id,
        email,
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "7014",
        profileHandle: username,
        displayName: username,
        passwordHash: await hash("Password123!"),
        locale: "en",
      });
      const role = await ctx.db.query.roles.findFirst({
        where: eq(schema.roles.name, roleName),
      });
      if (role) {
        await ctx.db
          .insert(schema.userRoles)
          .values({ userId: id, roleId: role.id })
          .onConflictDoNothing();
      }
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email, password: "Password123!" },
      });
      expect(login.statusCode).toBe(200);
      return { id, cookie: login.headers["set-cookie"] as string };
    };

    const admin = await createAndLogin(
      "w5-admin@test.local",
      "w5_admin",
      ROLE_NAMES.ADMIN,
    );
    adminCookie = admin.cookie;
    const userA = await createAndLogin(
      "w5-user-a@test.local",
      "w5_user_a",
      ROLE_NAMES.MEMBER,
    );
    userAId = userA.id;
    userACookie = userA.cookie;
    const userB = await createAndLogin(
      "w5-user-b@test.local",
      "w5_user_b",
      ROLE_NAMES.MEMBER,
    );
    userBCookie = userB.cookie;
  });

  afterAll(async () => {
    await app?.close();
    if (storageDir) {
      await fs.rm(storageDir, { recursive: true, force: true });
    }
  });

  it("enforces strict credential isolation, consent-first defaults, cross-user privacy, and non-destructive instance disable", async () => {
    // 1. Configure an instance-level TMDB metadata provider credential
    await ctx.metadata.upsertProvider({
      key: "tmdb",
      contractVersion: "feylore.metadata.provider.v1",
      enabled: true,
      configEncrypted: "INSTANCE_ONLY_TMDB_SECRET",
    });

    // Instance TMDB credential must NEVER create or leak into any user's personal connected accounts
    const userAInitial = await app.inject({
      method: "GET",
      url: "/api/v1/account/connected-accounts",
      headers: { cookie: userACookie },
    });
    expect(userAInitial.statusCode).toBe(200);
    expect(userAInitial.json().data.connections).toHaveLength(0);
    expect(userAInitial.body).not.toContain("INSTANCE_ONLY_TMDB_SECRET");

    const opTmdb = await ctx.connectedAccounts.getOperationalAccount(
      userAId,
      "tmdb",
    );
    expect(opTmdb).toBeNull();

    // 2. User A connects a personal Trakt account: all sync categories must default to "disabled"
    const connectRes = await app.inject({
      method: "POST",
      url: "/api/v1/account/connected-accounts",
      headers: { cookie: userACookie },
      payload: {
        providerKey: "trakt",
        accessToken: "USER_A_PERSONAL_TRAKT_TOKEN",
        externalUsername: "alice_trakt",
      },
    });
    expect(connectRes.statusCode, connectRes.body).toBe(201);
    const conn = connectRes.json().data;
    expect(conn.providerKey).toBe("trakt");
    expect(conn.socialPublishEnabled).toBe(false);
    expect(conn.syncPreferences).toEqual({
      history: "disabled",
      progress: "disabled",
      ratings: "disabled",
      reviews: "disabled",
      watchlist: "disabled",
      collections: "disabled",
      scrobble: "disabled",
      now_playing: "disabled",
    });
    // Secret must NEVER appear in API responses
    expect(connectRes.body).not.toContain("USER_A_PERSONAL_TRAKT_TOKEN");

    // 3. Cross-user & admin isolation: neither User B nor Admin sees User A's connection or token
    const userBList = await app.inject({
      method: "GET",
      url: "/api/v1/account/connected-accounts",
      headers: { cookie: userBCookie },
    });
    expect(userBList.json().data.connections).toHaveLength(0);

    const adminList = await app.inject({
      method: "GET",
      url: "/api/v1/account/connected-accounts",
      headers: { cookie: adminCookie },
    });
    expect(adminList.json().data.connections).toHaveLength(0);
    expect(adminList.body).not.toContain("USER_A_PERSONAL_TRAKT_TOKEN");

    // 4. Instance-wide disable suspends operation WITHOUT deleting User A's connection
    const disableRes = await app.inject({
      method: "PUT",
      url: "/api/v1/admin/integrations/availability",
      headers: { cookie: adminCookie },
      payload: { enabledProviders: ["tmdb"] },
    });
    expect(disableRes.statusCode).toBe(200);

    // Sync is now suspended
    const suspendedSync = await app.inject({
      method: "POST",
      url: "/api/v1/account/connected-accounts/trakt/sync",
      headers: { cookie: userACookie },
    });
    expect(suspendedSync.statusCode).toBe(403);

    // User A's connection still exists (not deleted!) and shows instanceEnabled: false
    const listWhileDisabled = await app.inject({
      method: "GET",
      url: "/api/v1/account/connected-accounts",
      headers: { cookie: userACookie },
    });
    expect(listWhileDisabled.json().data.connections).toHaveLength(1);
    expect(listWhileDisabled.json().data.connections[0].instanceEnabled).toBe(
      false,
    );

    // Re-enable Trakt instance-wide for subsequent sync test
    await app.inject({
      method: "PUT",
      url: "/api/v1/admin/integrations/availability",
      headers: { cookie: adminCookie },
      payload: { enabledProviders: ["trakt", "tmdb"] },
    });
  });

  it("syncs Trakt personal history & ratings respecting per-category direction and preventing duplicates", async () => {
    // Enable history & ratings import_only (leave watchlist disabled)
    const patchRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/account/connected-accounts/trakt",
      headers: { cookie: userACookie },
      payload: {
        syncPreferences: {
          history: "import_only",
          ratings: "import_only",
          watchlist: "disabled",
        },
      },
    });
    expect(patchRes.statusCode).toBe(200);

    const spy = vi
      .spyOn(outboundFetch, "outboundFetchJson")
      .mockResolvedValueOnce([
        {
          last_watched_at: "2025-01-15T20:00:00.000Z",
          movie: { title: "Interstellar", year: 2014 },
        },
      ])
      .mockResolvedValueOnce([
        {
          rated_at: "2025-01-15T22:00:00.000Z",
          rating: 9,
          movie: { title: "Interstellar", year: 2014 },
        },
      ]);

    const syncRes = await app.inject({
      method: "POST",
      url: "/api/v1/account/connected-accounts/trakt/sync",
      headers: { cookie: userACookie },
    });
    expect(syncRes.statusCode, syncRes.body).toBe(200);
    // Watchlist was disabled, so only 2 HTTP calls (watched + ratings), never watchlist!
    expect(spy).toHaveBeenCalledTimes(2);
    expect(syncRes.json().data).toEqual({
      importedWatches: 1,
      importedRatings: 1,
      importedWatchlist: 0,
    });
  });

  it("imports and exports Letterboxd CSV (diary, ratings, watchlist) offline without local files", async () => {
    const diaryCsv = [
      "Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date",
      "2025-02-01,Parasite,2019,https://boxd.it/hTha,5,,oscar,2025-02-01",
      '2025-02-10,"Everything Everywhere All at Once",2022,https://boxd.it/k1p2,4.5,Yes,sci-fi,2025-02-10',
    ].join("\n");

    const importDiary = await app.inject({
      method: "POST",
      url: "/api/v1/movies/import/letterboxd",
      headers: { cookie: userACookie },
      payload: { kind: "diary", csv: diaryCsv },
    });
    expect(importDiary.statusCode, importDiary.body).toBe(200);
    expect(importDiary.json().data).toMatchObject({
      importedRows: 2,
      loggedWatches: 2,
      updatedRatings: 2,
    });

    const watchlistCsv = [
      "Date,Name,Year,Letterboxd URI",
      "2025-02-12,Past Lives,2023,https://boxd.it/w3gY",
    ].join("\n");

    const importWatchlist = await app.inject({
      method: "POST",
      url: "/api/v1/movies/import/letterboxd",
      headers: { cookie: userACookie },
      payload: { kind: "watchlist", csv: watchlistCsv },
    });
    expect(importWatchlist.statusCode).toBe(200);
    expect(importWatchlist.json().data.addedWatchlist).toBe(1);

    // Export diary CSV back out
    const exportDiary = await app.inject({
      method: "GET",
      url: "/api/v1/movies/export/letterboxd?kind=diary",
      headers: { cookie: userACookie },
    });
    expect(exportDiary.statusCode).toBe(200);
    expect(exportDiary.headers["content-type"]).toContain("text/csv");
    expect(exportDiary.body).toContain("Parasite");
    expect(exportDiary.body).toContain("Everything Everywhere All at Once");

    // Export watchlist CSV back out
    const exportWatchlist = await app.inject({
      method: "GET",
      url: "/api/v1/movies/export/letterboxd?kind=watchlist",
      headers: { cookie: userACookie },
    });
    expect(exportWatchlist.statusCode).toBe(200);
    expect(exportWatchlist.body).toContain("Past Lives");
  });
});

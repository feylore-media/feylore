import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../src/server/db/schema.js";
import { createDb, createPool } from "../src/server/db/client.js";
import { ComicsService } from "../src/server/modules/comics/service.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";
import { ensureTestUser } from "./helpers/test-user.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

describe("Comics catalog membership boundary", () => {
  const pool = createPool(testDatabaseUrl());
  const db = createDb(pool);
  const comics = new ComicsService(db);
  const suffix = randomUUID();
  let ownerId = "";
  let otherId = "";
  let comicId = "";
  let seriesId = "";

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);
    ownerId = await ensureTestUser(db, `comic-owner-${suffix}@test.local`);
    otherId = await ensureTestUser(db, `comic-other-${suffix}@test.local`);
    seriesId = randomUUID();
    await db.insert(schema.comicSeries).values({
      id: seriesId,
      slug: `catalog-series-${suffix}`,
      title: "Catalog fixture series",
      sortTitle: "Catalog fixture series",
    });
    comicId = generateId();
    await db.insert(schema.comics).values({
      id: comicId,
      slug: `catalog-fixture-${suffix}`,
      title: "Catalog fixture comic",
      sortTitle: "Catalog fixture comic",
      seriesId,
    });
    await db.insert(schema.libraryMemberships).values({
      userId: ownerId,
      targetType: "comic",
      targetId: comicId,
    });
  });

  afterAll(async () => {
    if (comicId) await db.delete(schema.comics).where(eq(schema.comics.id, comicId));
    if (seriesId) await db.delete(schema.comicSeries).where(eq(schema.comicSeries.id, seriesId));
    if (ownerId) await db.delete(schema.users).where(eq(schema.users.id, ownerId));
    if (otherId) await db.delete(schema.users).where(eq(schema.users.id, otherId));
    await pool.end();
  });

  it("lists only Works with the requesting user's library membership", async () => {
    const ownerList = await comics.listForUser(ownerId, {
      page: 1,
      limit: 20,
    });
    const otherList = await comics.listForUser(otherId, {
      page: 1,
      limit: 20,
    });
    expect(ownerList.items.map((item) => item.id)).toContain(comicId);
    expect(otherList.items.map((item) => item.id)).not.toContain(comicId);
  });

  it("returns not found for a comic outside the user's membership", async () => {
    await expect(comics.getForUser(otherId, comicId)).rejects.toThrow(
      "Comic not found",
    );
    await expect(comics.getForUser(ownerId, comicId)).resolves.toMatchObject({
      id: comicId,
      title: "Catalog fixture comic",
    });
  });

  it("keeps series discovery and follow state scoped to visible library membership", async () => {
    const ownerSeries = await comics.listSeriesForUser(ownerId, {
      page: 1,
      limit: 20,
    });
    const otherSeries = await comics.listSeriesForUser(otherId, {
      page: 1,
      limit: 20,
    });
    expect(ownerSeries.items.map((series) => series.id)).toContain(seriesId);
    expect(otherSeries.items.map((series) => series.id)).not.toContain(seriesId);

    await expect(comics.followSeries(otherId, seriesId)).rejects.toThrow(
      "Comic series not found",
    );
    await comics.followSeries(ownerId, seriesId);
    const followed = await comics.listSeriesForUser(ownerId, {
      following: true,
      page: 1,
      limit: 20,
    });
    expect(followed.items.map((series) => series.id)).toContain(seriesId);
    await comics.unfollowSeries(ownerId, seriesId);
    const afterUnfollow = await comics.listSeriesForUser(ownerId, {
      following: true,
      page: 1,
      limit: 20,
    });
    expect(afterUnfollow.items).toHaveLength(0);
  });
});

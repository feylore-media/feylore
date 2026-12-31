import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../src/server/db/schema.js";
import { createDb, createPool } from "../src/server/db/client.js";
import { ComicsService } from "../src/server/modules/comics/service.js";
import { PostgresSearchIndex } from "../src/server/modules/search/index.js";
import { PhysicalHoldingService } from "../src/server/modules/books/physical-holdings.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { seed } from "../src/server/db/seed.js";
import { generateUniqueEntityId } from "../src/server/platform/media-identity/index.js";
import { ensureTestUser } from "./helpers/test-user.js";
import { testDatabaseUrl } from "./helpers/test-database.js";
import { parseComicNumber } from "../src/shared/comic-number.js";
import { ReaderTypographyService } from "../src/server/modules/fonts/reader-typography.js";
import { comicReadingStates } from "../src/server/modules/comics/reading-relationships.js";
import { comicGoalProvider } from "../src/server/modules/comics/goal-provider.js";
import { StatsService } from "../src/server/modules/stats/service.js";
import { ProfileService } from "../src/server/modules/users/profile-service.js";
import { ReadingHistoryService } from "../src/server/modules/reading-history/service.js";
import { StatsFactRecorder } from "../src/server/modules/stats/facts.js";
import { comicPullList } from "../src/server/modules/comics/pull-list.js";

describe("Comics catalog membership boundary", () => {
  const pool = createPool(testDatabaseUrl());
  const db = createDb(pool);
  const search = new PostgresSearchIndex(db);
  const comics = new ComicsService(db, undefined, undefined, search);
  const physical = new PhysicalHoldingService(db);
  const readerTypography = new ReaderTypographyService(db);
  const suffix = randomUUID();
  let ownerId = "";
  let otherId = "";
  let comicId = "";
  let seriesId = "";
  let externalComicId = "";
  let storyArcId = "";
  let collectionComicId = "";
  let gapComicId = "";
  let occurrenceComicId = "";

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
    comicId = await generateUniqueEntityId(
      async (candidate) =>
        (
          await db
            .select({ id: schema.comics.id })
            .from(schema.comics)
            .where(eq(schema.comics.id, candidate))
            .limit(1)
        ).length > 0,
    );
    await db.insert(schema.comics).values({
      id: comicId,
      slug: `catalog-fixture-${suffix}`,
      title: "Catalog fixture comic",
      sortTitle: "Catalog fixture comic",
      seriesId,
      issueNumberText: "1",
      issueSortKey: parseComicNumber("1").sortKey,
    });
    await db.insert(schema.libraryMemberships).values({
      userId: ownerId,
      targetType: "comic",
      targetId: comicId,
    });
  });

  afterAll(async () => {
    if (comicId)
      await db.delete(schema.comics).where(eq(schema.comics.id, comicId));
    if (externalComicId)
      await db
        .delete(schema.comics)
        .where(eq(schema.comics.id, externalComicId));
    if (collectionComicId)
      await db
        .delete(schema.comics)
        .where(eq(schema.comics.id, collectionComicId));
    if (gapComicId)
      await db.delete(schema.comics).where(eq(schema.comics.id, gapComicId));
    if (occurrenceComicId)
      await db
        .delete(schema.comics)
        .where(eq(schema.comics.id, occurrenceComicId));
    if (storyArcId)
      await db
        .delete(schema.comicStoryArcs)
        .where(eq(schema.comicStoryArcs.id, storyArcId));
    if (seriesId)
      await db
        .delete(schema.comicSeries)
        .where(eq(schema.comicSeries.id, seriesId));
    if (ownerId)
      await db.delete(schema.users).where(eq(schema.users.id, ownerId));
    if (otherId)
      await db.delete(schema.users).where(eq(schema.users.id, otherId));
    await pool.end();
  });

  it("lists only Works with the requesting user's library membership", async () => {
    const ownerList = await comics.listForUser(ownerId, {
      page: 1,
      limit: 20,
      readingStatus: "all",
    });
    const otherList = await comics.listForUser(otherId, {
      page: 1,
      limit: 20,
      readingStatus: "all",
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

  it("records actual Comic completion occurrences once without synthetic coverage activity", async () => {
    const history = new ReadingHistoryService(db, new StatsFactRecorder(db));
    const created = await comics.createForUser(ownerId, {
      title: "Occurrence fixture comic",
      publicationKind: "issue",
      isCollectedEdition: false,
      readingDirection: "inherit",
      tags: [],
      storyArcs: [],
      externalSources: [],
    });
    occurrenceComicId = created.id;
    const work = { workType: "comic", workId: occurrenceComicId };
    const input = {
      status: "completed" as const,
      completedAt: "2026-12-27T12:00:00.000Z",
    };
    const first = await history.createOccurrence(ownerId, work, input, {
      type: "test",
      recordId: `comic-completion-${suffix}`,
    });
    const retried = await history.createOccurrence(ownerId, work, input, {
      type: "test",
      recordId: `comic-completion-${suffix}`,
    });
    expect(retried.occurrences.at(-1)?.id).toBe(first.occurrences.at(-1)?.id);
    const occurrenceId = first.occurrences.at(-1)!.id;
    const facts = await db
      .select()
      .from(schema.userStatFacts)
      .where(
        and(
          eq(schema.userStatFacts.userId, ownerId),
          eq(schema.userStatFacts.source, "consumption_occurrences"),
          eq(schema.userStatFacts.sourceKey, occurrenceId),
        ),
      );
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({
      subjectType: "comic",
      subjectId: occurrenceComicId,
      mediaType: "comics",
    });
    await expect(
      history.getHistory(otherId, "comic", occurrenceComicId),
    ).resolves.toMatchObject({ occurrences: [] });
  });

  it("stores series and publication reader preferences independently per user", async () => {
    const representationId = randomUUID();
    const seriesSettings = await readerTypography.putWorkPreferences(
      ownerId,
      "comic_series",
      seriesId,
      {
        preferences: {
          v: 1,
          fontMode: "default",
          fontFamilyId: null,
          comicLayout: "spread",
          comicDirection: "rtl",
        },
      },
    );
    const publicationSettings = await readerTypography.putWorkPreferences(
      ownerId,
      "comic",
      comicId,
      {
        preferences: {
          v: 1,
          fontMode: "default",
          fontFamilyId: null,
          comicZoom: 150,
        },
      },
    );
    const representationSettings = await readerTypography.putWorkPreferences(
      ownerId,
      "comic_representation",
      representationId,
      {
        preferences: {
          v: 1,
          fontMode: "default",
          fontFamilyId: null,
          comicDirection: "rtl",
        },
      },
    );
    expect(seriesSettings.preferences).toMatchObject({
      comicLayout: "spread",
      comicDirection: "rtl",
    });
    expect(publicationSettings.preferences).toMatchObject({ comicZoom: 150 });
    expect(representationSettings.preferences).toMatchObject({
      comicDirection: "rtl",
    });
    expect(
      await readerTypography.getWorkPreferences(
        otherId,
        "comic_series",
        seriesId,
      ),
    ).toMatchObject({ preferences: null });
    expect(
      await readerTypography.getWorkPreferences(
        otherId,
        "comic_representation",
        representationId,
      ),
    ).toMatchObject({ preferences: null });
    expect(
      await readerTypography.getWorkPreferences(ownerId, "comic", comicId),
    ).toMatchObject({
      preferences: {
        v: 1,
        fontMode: "default",
        fontFamilyId: null,
        comicZoom: 150,
      },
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
    expect(otherSeries.items.map((series) => series.id)).not.toContain(
      seriesId,
    );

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

  it("creates fileless external chapters and deduplicates a release by provider identity", async () => {
    const input = {
      title: "External chapter 1",
      publicationKind: "chapter" as const,
      readingDirection: "rtl" as const,
      isCollectedEdition: false,
      tags: [],
      storyArcs: [],
      externalSources: [
        {
          provider: "fixture-feed",
          externalId: `release-${suffix}`,
          url: "https://example.test/chapter/1",
        },
      ],
    };
    const first = await comics.createForUser(ownerId, input);
    externalComicId = first.id;
    expect(first.deduplicated).toBe(false);
    const detail = await comics.getForUser(ownerId, first.id);
    expect(detail.representations).toEqual([]);
    expect(detail.externalSources).toHaveLength(1);
    await expect(
      search.query({
        userId: ownerId,
        q: "External chapter",
        types: ["comic"],
      }),
    ).resolves.toMatchObject({
      results: [expect.objectContaining({ type: "comic", id: first.id })],
    });
    await expect(
      search.query({
        userId: otherId,
        q: "External chapter",
        types: ["comic"],
      }),
    ).resolves.toMatchObject({ results: [] });
    await expect(comics.getForUser(otherId, first.id)).rejects.toThrow();

    const second = await comics.createForUser(otherId, {
      ...input,
      title: "Duplicate feed chapter",
    });
    expect(second.id).toBe(first.id);
    expect(second.deduplicated).toBe(true);
    expect(
      (await comics.getForUser(otherId, first.id)).externalSources,
    ).toHaveLength(1);
  });

  it("scopes story arc listings and member issues to library membership", async () => {
    storyArcId = randomUUID();
    await db.insert(schema.comicStoryArcs).values({
      id: storyArcId,
      slug: `catalog-arc-${suffix}`,
      title: "Catalog fixture arc",
    });
    await db
      .insert(schema.comicStoryArcMembers)
      .values({ storyArcId, comicId });
    const ownerArcs = await comics.listStoryArcsForUser(ownerId, {
      page: 1,
      limit: 20,
    });
    const otherArcs = await comics.listStoryArcsForUser(otherId, {
      page: 1,
      limit: 20,
    });
    expect(ownerArcs.items.map((arc) => arc.id)).toContain(storyArcId);
    expect(otherArcs.items.map((arc) => arc.id)).not.toContain(storyArcId);
    await expect(
      comics.getStoryArcForUser(otherId, storyArcId, { page: 1, limit: 20 }),
    ).rejects.toThrow("Comic story arc not found");
    await expect(
      comics.getStoryArcForUser(ownerId, storyArcId, { page: 1, limit: 20 }),
    ).resolves.toMatchObject({
      comics: [{ id: comicId }],
    });
  });

  it("keeps confirmed missing publication entries distinct and series-scoped", async () => {
    const created = await comics.addMissingIssueForUser(ownerId, seriesId, {
      issueNumberText: "1A",
      publicationKind: "issue",
      source: "manual",
    });
    await expect(
      comics.listMissingIssuesForUser(ownerId, seriesId),
    ).resolves.toContainEqual(
      expect.objectContaining({
        id: created.id,
        issueNumberText: "1A",
        source: "manual",
      }),
    );
    await expect(
      comics.listMissingIssuesForUser(otherId, seriesId),
    ).rejects.toThrow("Comic series not found");
    await expect(
      comics.addMissingIssueForUser(ownerId, seriesId, {
        issueNumberText: "1a",
        publicationKind: "issue",
        source: "manual",
      }),
    ).rejects.toThrow("confirmed publication already exists");
    await comics.removeMissingIssueForUser(ownerId, seriesId, created.id);
    await expect(
      comics.listMissingIssuesForUser(ownerId, seriesId),
    ).resolves.toEqual([]);
  });

  it("infers only internal integer gaps from visible local issues", async () => {
    const gapComic = await comics.createForUser(ownerId, {
      title: "Catalog fixture issue 3",
      seriesTitle: "Catalog fixture series",
      issueNumberText: "3",
      publicationKind: "issue",
      isCollectedEdition: false,
      readingDirection: "inherit",
      tags: [],
      storyArcs: [],
      externalSources: [],
    });
    gapComicId = gapComic.id;
    await expect(
      comics.getNextForUser(ownerId, comicId),
    ).resolves.toMatchObject({ id: gapComic.id });
    await expect(comics.getNextForUser(otherId, comicId)).rejects.toThrow(
      "Comic not found",
    );
    await expect(
      comics.listInferredGapsForUser(ownerId, seriesId),
    ).resolves.toEqual([{ issueNumber: 2, kind: "inferred" }]);
    await expect(
      comics.listInferredGapsForUser(otherId, seriesId),
    ).rejects.toThrow("Comic series not found");
  });

  it("keeps comic physical ownership user-scoped and uses shared copy and loan records", async () => {
    const { holding, created } = await physical.markComicOwned(
      ownerId,
      comicId,
      {
        format: "Variant cover",
        printing: "Second printing",
        variantDescription: "Foil",
        gradingAuthority: "CGC",
        grade: "9.8",
        slabCertNumber: "CERT-123",
        acquiredFrom: "Local shop",
        acquiredAt: "2026-01-02T03:04:05.000Z",
        purchasePriceCents: 2599,
      },
    );
    expect(created).toBe(true);
    expect(holding.workType).toBe("comic");
    const copies = await physical.listCopiesForHolding(holding.id);
    expect(copies).toHaveLength(1);
    expect(copies[0]?.format).toBe("Variant cover");
    expect(copies[0]).toMatchObject({
      printing: "Second printing",
      variantDescription: "Foil",
      gradingAuthority: "CGC",
      grade: "9.8",
      slabCertNumber: "CERT-123",
      acquiredFrom: "Local shop",
      purchasePriceCents: 2599,
    });
    expect(
      await physical.getComicHoldingForUser(otherId, comicId),
    ).toBeUndefined();
    const loan = await physical.lendCopy(copies[0]!.id, {
      borrowerName: "Test borrower",
    });
    expect(loan.borrowerName).toBe("Test borrower");
    await expect(physical.deleteCopy(copies[0]!.id)).rejects.toThrow("on loan");
    await physical.returnCopy(copies[0]!.id);
    await expect(physical.deleteCopy(copies[0]!.id)).resolves.toBe(true);
    await expect(
      physical.getComicHoldingForUser(ownerId, comicId),
    ).resolves.toBeUndefined();
  });

  it("keeps collected-edition coverage scoped and distinguishes unresolved references", async () => {
    const collection = await comics.createForUser(ownerId, {
      title: "Fixture collected edition",
      publicationKind: "trade_paperback",
      isCollectedEdition: true,
      readingDirection: "inherit",
      tags: [],
      storyArcs: [],
      externalSources: [],
    });
    collectionComicId = collection.id;
    const unresolved = await comics.addCollectionEntryForUser(
      ownerId,
      collection.id,
      {
        seriesTitle: "Catalog fixture series",
        issueNumberText: "1A",
        coverageType: "partial",
        sortOrder: 0,
      },
    );
    const resolved = await comics.addCollectionEntryForUser(
      ownerId,
      collection.id,
      {
        collectedComicId: comicId,
        coverageType: "full",
        sortOrder: 1,
      },
    );
    await db
      .insert(schema.workConsumptionRecords)
      .values({
        id: randomUUID(),
        userId: ownerId,
        workType: "comic",
        workId: collection.id,
        status: "completed",
      });
    const derivedEntries = await comics.listCollectionEntriesForUser(
      ownerId,
      collection.id,
    );
    expect(derivedEntries[0]).toMatchObject({
      id: unresolved.id,
      collectedComicId: null,
      coverageType: "partial",
      readingCoverage: "unresolved",
      coverageSource: "none",
    });
    expect(derivedEntries[1]).toMatchObject({
      id: resolved.id,
      collectedComicId: comicId,
      comic: { id: comicId },
      readingCoverage: "read",
      coverageSource: "collected-edition",
    });
    expect(
      await db
        .select()
        .from(schema.workConsumptionRecords)
        .where(eq(schema.workConsumptionRecords.workId, comicId)),
    ).toHaveLength(0);
    const readComics = await comics.listForUser(ownerId, {
      page: 1,
      limit: 100,
      readingStatus: "read",
    });
    const unreadComics = await comics.listForUser(ownerId, {
      page: 1,
      limit: 100,
      readingStatus: "unread",
    });
    expect(readComics.items.map((item) => item.id)).toContain(comicId);
    expect(unreadComics.items.map((item) => item.id)).not.toContain(comicId);
    expect(
      (await comicReadingStates(db, ownerId, [comicId])).get(comicId),
    ).toMatchObject({
      direct: false,
      derived: true,
      sourceId: collection.id,
      digital: false,
      physical: false,
      external: false,
    });
    expect(
      (await comicReadingStates(db, otherId, [comicId])).has(comicId),
    ).toBe(false);
    const stats = new StatsService(
      db,
      new ProfileService(db, undefined as never),
    );
    const derivedStats = await stats.getForUser(
      `comic-owner-${suffix}`,
      ownerId,
      "1970-01-01",
      null,
      "comics",
    );
    expect(derivedStats.headline.domainCounts).toContainEqual(
      expect.objectContaining({
        mediaType: "comics",
        count: 2,
        uniqueCount: 2,
      }),
    );
    const coverageCandidates = await comicGoalProvider(db).getCandidates({
      userId: ownerId,
      period: { startsAt: null, endsAt: null },
    });
    expect(coverageCandidates).toContainEqual(
      expect.objectContaining({
        workType: "comic",
        workId: comicId,
        distinctKey: `work:${comicId}`,
        attributes: expect.objectContaining({ derivedCoverage: true }),
      }),
    );
    await comics.removeCollectionEntryForUser(
      ownerId,
      collection.id,
      resolved.id,
    );
    expect(
      (await comicReadingStates(db, ownerId, [comicId])).get(comicId),
    ).toMatchObject({ direct: false, derived: false });
    expect(
      (
        await comics.listForUser(ownerId, {
          page: 1,
          limit: 100,
          readingStatus: "unread",
        })
      ).items.map((item) => item.id),
    ).toContain(comicId);
    const restored = await comics.addCollectionEntryForUser(
      ownerId,
      collection.id,
      { collectedComicId: comicId, coverageType: "full", sortOrder: 1 },
    );
    await new ReadingHistoryService(db, new StatsFactRecorder(db)).setStatus(
      ownerId,
      { workType: "comic", workId: comicId },
      "finished",
    );
    await expect(
      comics.listCollectionEntriesForUser(ownerId, collection.id),
    ).resolves.toContainEqual(
      expect.objectContaining({
        id: restored.id,
        readingCoverage: "read",
        coverageSource: "constituent",
      }),
    );
    expect(
      (await comicReadingStates(db, ownerId, [comicId])).get(comicId),
    ).toMatchObject({ direct: true, derived: true });
    const uniqueStats = await stats.getForUser(
      `comic-owner-${suffix}`,
      ownerId,
      "1970-01-01",
      null,
      "comics",
    );
    expect(uniqueStats.headline.domainCounts).toContainEqual(
      expect.objectContaining({
        mediaType: "comics",
        count: 2,
        uniqueCount: 2,
      }),
    );
    await expect(
      comics.listCollectionEntriesForUser(otherId, collection.id),
    ).rejects.toThrow("Comic not found");
    await expect(
      comics.removeCollectionEntryForUser(
        ownerId,
        collection.id,
        unresolved.id,
      ),
    ).resolves.toBeUndefined();
    await comics.removeCollectionEntryForUser(
      ownerId,
      collection.id,
      restored.id,
    );
    expect(
      (await comicReadingStates(db, ownerId, [comicId])).get(comicId),
    ).toMatchObject({ direct: true, derived: false });
  });

  it("reviews personal pull-list publications without treating catalog membership as a digital copy", async () => {
    await db
      .insert(schema.comicSeriesFollows)
      .values({ userId: ownerId, seriesId })
      .onConflictDoNothing();
    await db
      .insert(schema.userPlannedItems)
      .values({
        id: randomUUID(),
        userId: ownerId,
        subjectType: "comic",
        subjectId: comicId,
        intent: "acquisition_wishlist",
      })
      .onConflictDoNothing();
    const list = await comicPullList(db, ownerId, 1);
    expect(list.data).toContainEqual(
      expect.objectContaining({
        key: `publication:${comicId}`,
        wishlist: true,
        digital: false,
      }),
    );
    expect(
      (await comicPullList(db, otherId, 1)).data.some(
        (item) => item.key === `publication:${comicId}`,
      ),
    ).toBe(false);
    expect((await comicPullList(db, ownerId, 10000)).data).toEqual([]);
  });
});

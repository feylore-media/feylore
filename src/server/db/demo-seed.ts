import { randomBytes } from "node:crypto";
import { asc, eq, sql } from "drizzle-orm";
import { DEFAULT_ENABLED_MODULES } from "../../shared/media-modules.js";
import { DEFAULT_ENABLED_FEATURE_MODULES } from "../../shared/feature-modules.js";
import { ROLE_NAMES } from "../../shared/permissions.js";
import { generateId } from "../security/crypto.js";
import type { Database } from "./client.js";
import * as schema from "./schema.js";

const marker = "initialization.demo.v1";
const shortId = () => randomBytes(3).toString("hex");

/** Add metadata and personal activity once, after a real administrator exists. */
export async function initializeDemoData(db: Database, setupUserId?: string) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(1178949965)`);
    const existing = await tx.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, marker),
    });
    if (existing) return;
    const user = setupUserId
      ? await tx.query.users.findFirst({
          where: eq(schema.users.id, setupUserId),
        })
      : (
          await tx
            .select({ id: schema.users.id })
            .from(schema.users)
            .innerJoin(
              schema.userRoles,
              eq(schema.userRoles.userId, schema.users.id),
            )
            .innerJoin(
              schema.roles,
              eq(schema.roles.id, schema.userRoles.roleId),
            )
            .where(eq(schema.roles.name, ROLE_NAMES.ADMIN))
            .orderBy(asc(schema.users.createdAt))
            .limit(1)
        )[0];
    if (!user) return;
    const moduleSetting = await tx.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, "modules.enabled"),
    });
    const featureSetting = await tx.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, "feature_modules.enabled"),
    });
    const configuredModules = moduleSetting?.value.enabled;
    const configuredFeatures = featureSetting?.value.enabled;
    const modules = new Set(
      Array.isArray(configuredModules) && configuredModules.length
        ? configuredModules
        : DEFAULT_ENABLED_MODULES,
    );
    const features = new Set(
      Array.isArray(configuredFeatures) && configuredFeatures.length
        ? configuredFeatures
        : DEFAULT_ENABLED_FEATURE_MODULES,
    );
    const items: Array<{ type: string; id: string }> = [];

    if (modules.has("books")) {
      const seriesId = generateId();
      await tx.insert(schema.bookSeries).values({
        id: seriesId,
        name: "The Lantern Coast",
        description: "A fictional coastal mystery series.",
      });
      const books = [
        {
          title: "The Cartographer's Garden",
          author: "Mira Vale",
          description:
            "A mapmaker returns to a seaside town and finds a garden full of secrets.",
        },
        {
          title: "The House Beyond the Tide",
          author: "Mira Vale",
          description:
            "A family story about memory, migration, and a house by the sea.",
        },
        {
          title: "A Table for Every Season",
          author: "Elena Moss",
          description:
            "Recipes and stories for cooking together throughout the year.",
        },
      ];
      for (const [index, book] of books.entries()) {
        const id = shortId();
        await tx.insert(schema.books).values({
          id,
          slug: `demo-book-${id}`,
          slugStatus: "canonical",
          title: book.title,
          description: book.description,
        });
        await tx
          .insert(schema.bookAuthors)
          .values({ id: generateId(), bookId: id, name: book.author });
        if (index < 2)
          await tx.insert(schema.bookSeriesMembers).values({
            id: generateId(),
            seriesId,
            bookId: id,
            position: index + 1,
          });
        const expressionId = generateId();
        await tx.insert(schema.creativeWorkExpressions).values({
          id: expressionId,
          workType: "book",
          workId: id,
          label: "default",
        });
        await tx
          .insert(schema.creativeWorkManifestations)
          .values({ id: generateId(), expressionId, label: "default" });
        items.push({ type: "book", id });
        if (index === 0) {
          await tx.insert(schema.userRatings).values({
            userId: user.id,
            subjectType: "book",
            subjectId: id,
            rating: 4,
          });
          await tx.insert(schema.userReviews).values({
            id: generateId(),
            userId: user.id,
            workType: "book",
            workId: id,
            status: "published",
            summary: "A gentle, atmospheric mystery.",
            body:
              "The setting and the family relationships made this a lovely weekend read.",
            legacyRubricSnapshotJson: { finalRating: 4 },
            publishedAt: new Date(),
          });
          await tx.insert(schema.representationProgress).values({
            id: generateId(),
            userId: user.id,
            workType: "book",
            workId: id,
            isFilelessManual: true,
            locatorJson: {
              href: "urn:feylore:physical",
              type: "application/vnd.feylore.physical",
              locations: { totalProgression: 1 },
            },
            mappingQuality: "exact",
            completedAt: new Date(),
            sourceType: "manual",
          });
          await tx.insert(schema.userAnnotations).values({
            id: generateId(),
            userId: user.id,
            subjectType: "book",
            subjectId: id,
            locatorJson: { progression: 0.5 },
            note: "I loved the way the garden brought the family together.",
          });
        }
      }
    }
    if (modules.has("audiobooks")) {
      const id = shortId();
      await tx.insert(schema.audiobooks).values({
        id,
        slug: `demo-audiobook-${id}`,
        slugStatus: "canonical",
        title: "The Winter Orchard",
        description: "A quiet family tale told across three generations.",
      });
      await tx
        .insert(schema.audiobookAuthors)
        .values({ id: generateId(), audiobookId: id, name: "Rowan Bell" });
      items.push({ type: "audiobook", id });
      await tx.insert(schema.representationProgress).values({
        id: generateId(),
        userId: user.id,
        workType: "audiobook",
        workId: id,
        isFilelessManual: true,
        locatorJson: {
          href: "urn:feylore:media",
          type: "audio/mp4",
          locations: { fragments: ["t=720"] },
        },
        mappingQuality: "exact",
        sourceType: "playback",
      });
      const podcastId = shortId();
      await tx.insert(schema.podcastShows).values({
        id: podcastId,
        slug: `demo-podcast-${podcastId}`,
        slugStatus: "canonical",
        title: "The Listening Room",
        author: "Clara Park",
        description:
          "Conversations about books, music, and everyday creativity.",
      });
    }
    if (modules.has("music")) {
      const albumId = shortId();
      const artistId = shortId();
      await tx.insert(schema.albums).values({
        id: albumId,
        slug: `demo-album-${albumId}`,
        slugStatus: "canonical",
        title: "Evening Windows",
        description: "A small collection of instrumental songs.",
        releaseDate: "2024",
      });
      await tx.insert(schema.musicArtists).values({
        id: artistId,
        slug: `demo-artist-${artistId}`,
        slugStatus: "canonical",
        name: "The Paper Lanterns",
      });
      await tx
        .insert(schema.albumArtists)
        .values({ id: generateId(), albumId, artistId });
      for (const [index, title] of [
        "Coming Home",
        "Rain on the Glass",
        "Last Light",
      ].entries())
        await tx.insert(schema.musicTracks).values({
          id: generateId(),
          albumId,
          slug: `demo-track-${index + 1}`,
          title,
          trackNumber: index + 1,
        });
      items.push({ type: "album", id: albumId });
    }
    if (modules.has("video")) {
      const movieId = shortId();
      await tx.insert(schema.movies).values({
        id: movieId,
        slug: `demo-movie-${movieId}`,
        slugStatus: "canonical",
        title: "A Summer of Small Things",
        description: "Friends spend a summer restoring a neighborhood cinema.",
        releaseDate: "2023",
      });
      items.push({ type: "movie", id: movieId });
      const showId = shortId();
      const seasonId = generateId();
      await tx.insert(schema.tvShows).values({
        id: showId,
        slug: `demo-show-${showId}`,
        slugStatus: "canonical",
        title: "Along the River",
        description: "A documentary series about communities along a river.",
      });
      await tx
        .insert(schema.tvSeasons)
        .values({ id: seasonId, showId, seasonNumber: 1, title: "Season 1" });
      await tx.insert(schema.tvEpisodes).values({
        id: shortId(),
        showId,
        seasonId,
        episodeNumber: 1,
        title: "The Source",
      });
      items.push({ type: "tv_show", id: showId });
    }
    if (items.length) {
      await tx.insert(schema.libraryMemberships).values(
        items.map((item) => ({
          userId: user.id,
          targetType: item.type,
          targetId: item.id,
        })),
      );
      const shelfId = generateId();
      await tx.insert(schema.shelves).values({
        id: shelfId,
        ownerUserId: user.id,
        name: "Household favorites",
        description: "A few things to enjoy together.",
      });
      await tx.insert(schema.shelfItems).values(
        items.map((item, sortOrder) => ({
          shelfId,
          subjectType: item.type,
          subjectId: item.id,
          sortOrder,
        })),
      );
    }
    if (modules.has("books")) {
      const clubId = generateId();
      await tx.insert(schema.clubs).values({
        id: clubId,
        ownerUserId: user.id,
        name: "The Sunday Reading Circle",
        description: "A relaxed household book club.",
        visibility: "private",
        context: "book",
      });
      await tx
        .insert(schema.clubMembers)
        .values({ clubId, userId: user.id, role: "owner" });
      await tx.insert(schema.goals).values({
        id: generateId(),
        userId: user.id,
        title: "Read twelve books this year",
        metric: "works",
        target: 12,
        domains: ["books"],
      });
      if (features.has("challenges")) {
        const startsAt = new Date();
        const endsAt = new Date(startsAt.getTime() + 90 * 24 * 60 * 60 * 1000);
        const challengeId = generateId();
        await tx.insert(schema.challenges).values({
          id: challengeId,
          creatorUserId: user.id,
          title: "A season of stories",
          description: "Make time for a few good books.",
          visibility: "private",
          state: "active",
          startsAt,
          endsAt,
        });
        await tx.insert(schema.challengeObjectives).values({
          id: generateId(),
          challengeId,
          metric: "works",
          target: 3,
          domains: ["books"],
        });
        await tx
          .insert(schema.challengeParticipants)
          .values({ challengeId, userId: user.id });
      }
    }
    await tx
      .insert(schema.systemSettings)
      .values({ key: marker, value: { completed: true } });
  });
}

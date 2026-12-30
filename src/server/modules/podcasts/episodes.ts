import { eq, and, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { parsePodcastFeed } from "./feed-parser.js";
import {
  allocateEpisodeSlug,
  promotePodcastShowSlugIfPending,
} from "./identity.js";
import type { PostgresSearchIndex } from "../search/index.js";
import type { CoverPipeline } from "../metadata/cover.js";
import { PeopleService } from "../people/service.js";

export async function savePodcastEpisodes(
  db: Database,
  showId: string,
  xml: string,
  search: PostgresSearchIndex,
  coverPipeline?: CoverPipeline,
) {
  const parsed = await parsePodcastFeed(xml);
  const show = await db.query.podcastShows.findFirst({
    where: eq(schema.podcastShows.id, showId),
  });
  if (!show) throw new Error("Show not found");

  await db
    .update(schema.podcastShows)
    .set({
      title: parsed.title,
      description: parsed.description ?? show.description,
      author: parsed.author ?? show.author,
      podcastGuid: parsed.podcastGuid ?? show.podcastGuid,
      showType: parsed.showType,
      language: parsed.language ?? show.language,
      explicit: parsed.explicit,
      categoriesJson:
        parsed.categories.length > 0 ? parsed.categories : show.categoriesJson,
      fundingJson:
        parsed.funding.length > 0 ? parsed.funding : show.fundingJson,
      personsJson:
        parsed.persons.length > 0 ? parsed.persons : show.personsJson,
      websiteUrl: parsed.link ?? show.websiteUrl,
      updatedAt: new Date(),
    })
    .where(eq(schema.podcastShows.id, showId));

  await promotePodcastShowSlugIfPending(db, showId, parsed.title);

  const effectivePersons =
    parsed.persons.length > 0 ? parsed.persons : (show.personsJson ?? []);
  const podcastCreditEntries: Array<{
    name: string;
    role: string;
    sortOrder: number;
  }> = [];
  const seenNames = new Set<string>();
  for (const p of effectivePersons) {
    const name = p.name?.trim();
    if (!name) continue;
    seenNames.add(name.toLowerCase());
    podcastCreditEntries.push({
      name,
      role: p.role?.trim() || "host",
      sortOrder: podcastCreditEntries.length,
    });
  }
  const authorName = (parsed.author ?? show.author)?.trim();
  if (authorName && !seenNames.has(authorName.toLowerCase())) {
    podcastCreditEntries.push({
      name: authorName,
      role: "host",
      sortOrder: podcastCreditEntries.length,
    });
  }
  if (podcastCreditEntries.length > 0) {
    await new PeopleService(db).syncTargetCredits(
      "podcast",
      showId,
      podcastCreditEntries,
    );
  }

  const feedGuids = new Set(parsed.episodes.map((e) => e.guid));
  const newEpisodeIds: string[] = [];

  for (const item of parsed.episodes) {
    const existing = await db.query.podcastEpisodes.findFirst({
      where: and(
        eq(schema.podcastEpisodes.showId, showId),
        eq(schema.podcastEpisodes.guid, item.guid),
      ),
    });

    if (existing) {
      await db
        .update(schema.podcastEpisodes)
        .set({
          title: item.title,
          description: item.description,
          episodeType: item.episodeType,
          publishedAt: item.publishedAt,
          durationSeconds: item.durationSeconds ?? existing.durationSeconds,
          episodeNumber: item.episodeNumber ?? existing.episodeNumber,
          seasonNumber: item.seasonNumber ?? existing.seasonNumber,
          enclosureUrl: item.enclosureUrl ?? existing.enclosureUrl,
          enclosureMime: item.enclosureMime ?? existing.enclosureMime,
          enclosureBytes: item.enclosureBytes ?? existing.enclosureBytes,
          chaptersUrl: item.chaptersUrl ?? existing.chaptersUrl,
          transcriptsJson:
            item.transcripts.length > 0
              ? item.transcripts
              : existing.transcriptsJson,
          personsJson:
            item.persons.length > 0 ? item.persons : existing.personsJson,
          alternateEnclosuresJson:
            item.alternateEnclosures.length > 0
              ? item.alternateEnclosures
              : existing.alternateEnclosuresJson,
          fundingJson:
            item.funding.length > 0 ? item.funding : existing.fundingJson,
          soundbitesJson:
            item.soundbites.length > 0
              ? item.soundbites
              : existing.soundbitesJson,
          liveStatus: item.liveStatus,
          liveStartAt: item.liveStartAt ?? existing.liveStartAt,
          liveEndAt: item.liveEndAt ?? existing.liveEndAt,
          unavailableAt: null,
          updatedAt: new Date(),
        })
        .where(eq(schema.podcastEpisodes.id, existing.id));

      if (!show.isPrivate) {
        await search.upsert({
          entityType: "podcast_episode",
          entityId: existing.id,
          title: item.title,
          body: parsed.title,
        });
      }
      continue;
    }

    const episodeId = generateId();
    const slug = await allocateEpisodeSlug(db, showId, item.title);
    await db.insert(schema.podcastEpisodes).values({
      id: episodeId,
      showId: showId,
      slug,
      title: item.title,
      description: item.description,
      guid: item.guid,
      episodeType: item.episodeType,
      mediaStorageKind: "remote",
      publishedAt: item.publishedAt,
      durationSeconds: item.durationSeconds,
      episodeNumber: item.episodeNumber,
      seasonNumber: item.seasonNumber,
      enclosureUrl: item.enclosureUrl,
      enclosureMime: item.enclosureMime,
      enclosureBytes: item.enclosureBytes,
      chaptersUrl: item.chaptersUrl,
      transcriptsJson: item.transcripts,
      personsJson: item.persons,
      alternateEnclosuresJson: item.alternateEnclosures,
      fundingJson: item.funding,
      soundbitesJson: item.soundbites,
      liveStatus: item.liveStatus,
      liveStartAt: item.liveStartAt,
      liveEndAt: item.liveEndAt,
      prepareStatus: "none",
    });
    newEpisodeIds.push(episodeId);

    if (!show.isPrivate) {
      await search.upsert({
        entityType: "podcast_episode",
        entityId: episodeId,
        title: item.title,
        body: parsed.title,
      });
    }
  }

  // Mark dropped remote episodes unavailable, NEVER touching locally imported or cached episodes
  const existingEpisodes = await db
    .select({
      id: schema.podcastEpisodes.id,
      guid: schema.podcastEpisodes.guid,
      mediaStorageKind: schema.podcastEpisodes.mediaStorageKind,
      representationId: schema.podcastEpisodes.representationId,
    })
    .from(schema.podcastEpisodes)
    .where(eq(schema.podcastEpisodes.showId, showId));

  const toMarkUnavailable = existingEpisodes
    .filter(
      (e) =>
        !feedGuids.has(e.guid) &&
        e.mediaStorageKind === "remote" &&
        !e.representationId,
    )
    .map((e) => e.id);

  if (toMarkUnavailable.length > 0) {
    await db
      .update(schema.podcastEpisodes)
      .set({ unavailableAt: new Date(), updatedAt: new Date() })
      .where(inArray(schema.podcastEpisodes.id, toMarkUnavailable));
  }

  if (!show.isPrivate) {
    await search.upsert({
      entityType: "podcast",
      entityId: showId,
      title: parsed.title,
      body: [parsed.description, parsed.author, ...parsed.categories]
        .filter(Boolean)
        .join(" "),
    });
  }

  if (parsed.imageUrl && coverPipeline && !show.coverFileId) {
    await coverPipeline.fetchAndStorePodcastCover({
      showId: showId,
      coverUrl: parsed.imageUrl,
    });
  }

  return { newEpisodeIds, releaseIds: newEpisodeIds, locked: parsed.locked };
}

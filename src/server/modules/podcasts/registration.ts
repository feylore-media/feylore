import { createHash, randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { FileService } from "../files/service.js";
import { PostgresSearchIndex } from "../search/index.js";
import {
  allocateEpisodeSlug,
  generateUniquePodcastShowId,
  pendingPodcastShowIdentity,
} from "./identity.js";
import { IdentityReviewError } from "../media-extraction/errors.js";
import {
  attachCoverIfUnprotected,
  normIdentity,
  upsertFileRow,
  type FileRecordInput,
} from "../intake/identity-utils.js";
import type { IntakeDuplicateHandling } from "../../../shared/intake.js";

export interface LocalPodcastRegistrationInput {
  userId: string;
  libraryId: string;
  file: FileRecordInput;
  showTitle: string;
  title: string;
  authors?: string[];
  description?: string;
  guid?: string;
  episodeNumber?: number;
  seasonNumber?: number;
  publishedAt?: string;
  durationSeconds?: number;
  coverBytes?: { buffer: Buffer; mediaType: string };
  duplicateHandling: IntakeDuplicateHandling;
}

export interface LocalPodcastRegistrationResult {
  decision: "registered" | "edition" | "duplicate";
  workType: "podcast_episode";
  workId: string;
  showId: string;
  expressionId: string;
  manifestationId: string;
  representationId: string;
  fileId: string;
  title: string;
}

export function buildLocalEpisodeGuid(input: {
  showTitle?: string;
  title?: string;
  guid?: string;
  episodeNumber?: number;
  seasonNumber?: number;
  publishedAt?: string;
}): string {
  if (!input.showTitle || !input.title) {
    throw new IdentityReviewError(
      "Local podcast requires show and episode identity",
    );
  }
  if (input.guid) return "local:guid:" + input.guid;
  if (Number.isInteger(input.episodeNumber)) {
    return `local:number:${input.seasonNumber ?? 0}:${input.episodeNumber}`;
  }
  if (!input.publishedAt) {
    throw new IdentityReviewError(
      "Local episode requires a GUID, episode number or publication date",
    );
  }
  return (
    "local:metadata:" +
    createHash("sha256")
      .update(normIdentity(input.title) + ":" + input.publishedAt)
      .digest("hex")
  );
}

/** Domain-owned local Podcast episode registration (RSS sync retains its own services). */
export async function registerLocalPodcastFile(
  db: Database,
  files: FileService,
  input: LocalPodcastRegistrationInput,
): Promise<LocalPodcastRegistrationResult> {
  const guid = buildLocalEpisodeGuid(input);
  const client = await db.$client.connect();
  try {
    await client.query("BEGIN");
    const normShow = normIdentity(input.showTitle);
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 5))",
      [`podcast:${input.userId}:${normShow}`],
    );

    const txDb = drizzle(client, { schema }) as unknown as Database;
    const search = new PostgresSearchIndex(txDb);

    const existingRows = (
      await client.query<{
        work_id: string;
        show_id: string;
        expression_id: string;
        manifestation_id: string;
        representation_id: string;
        file_id: string;
        checksum: string | null;
        title: string;
      }>(
        `SELECT ep.id work_id, ep.show_id, e.id expression_id, m.id manifestation_id,
                r.id representation_id, f.id file_id, f.checksum, ep.title
         FROM podcast_shows sh
         JOIN podcast_episodes ep ON ep.show_id = sh.id
         JOIN creative_work_expressions e ON e.work_type = 'podcast_episode' AND e.work_id = ep.id::text
         JOIN creative_work_manifestations m ON m.expression_id = e.id
         JOIN representations r ON r.manifestation_id = m.id
         JOIN representation_files rf ON rf.representation_id = r.id AND rf.role = 'content'
         JOIN files f ON f.id = rf.file_id
         WHERE sh.local_owner_id = $1
           AND (($2::text IS NOT NULL AND f.checksum = $2)
                OR (lower(trim(sh.title)) = $3 AND ep.guid = $4))
         ORDER BY ep.id, r.id
         LIMIT 101`,
        [input.userId, input.file.checksum || null, normShow, guid],
      )
    ).rows;

    const exact = input.file.checksum
      ? existingRows.filter((r) => r.checksum === input.file.checksum)
      : [];
    if (exact.length > 0) {
      if (input.duplicateHandling === "review") {
        throw new IdentityReviewError(
          "Duplicate podcast episode requires review",
        );
      }
      if (input.duplicateHandling !== "keep") {
        const hit = exact[0]!;
        await client.query("COMMIT");
        return {
          decision: "duplicate",
          workType: "podcast_episode",
          workId: hit.work_id,
          showId: hit.show_id,
          expressionId: hit.expression_id,
          manifestationId: hit.manifestation_id,
          representationId: hit.representation_id,
          fileId: hit.file_id,
          title: hit.title,
        };
      }
    }

    const fileId = await upsertFileRow(client, input.file);
    const matched = exact[0] ?? existingRows[0];
    let showId = matched?.show_id;
    let episodeId = matched?.work_id ?? randomUUID();
    const isNewEpisode = !matched;

    if (!showId) {
      const shows = (
        await client.query<{ id: string }>(
          "SELECT id FROM podcast_shows WHERE local_owner_id = $1 AND lower(trim(title)) = $2 LIMIT 3",
          [input.userId, normShow],
        )
      ).rows;
      if (shows.length > 1) {
        throw new IdentityReviewError("Ambiguous local podcast show");
      }
      showId = shows[0]?.id ?? (await generateUniquePodcastShowId(txDb));
      if (!shows.length) {
        await txDb.insert(schema.podcastShows).values({
          ...pendingPodcastShowIdentity(showId),
          localOwnerId: input.userId,
          title: input.showTitle.normalize("NFKC").trim().replace(/\s+/g, " "),
          author: input.authors?.join(", ") || null,
        });
      }
    }

    if (isNewEpisode) {
      const prior = (
        await client.query<{ id: string }>(
          "SELECT id FROM podcast_episodes WHERE show_id = $1 AND guid = $2",
          [showId, guid],
        )
      ).rows[0];
      if (prior) {
        episodeId = prior.id;
      } else {
        await txDb.insert(schema.podcastEpisodes).values({
          id: episodeId,
          showId,
          guid,
          slug: await allocateEpisodeSlug(txDb, showId, input.title),
          title: input.title,
          description: input.description ?? null,
          episodeNumber: input.episodeNumber ?? null,
          seasonNumber: input.seasonNumber ?? null,
          publishedAt: input.publishedAt ? new Date(input.publishedAt) : null,
          durationSeconds:
            typeof input.durationSeconds === "number"
              ? Math.ceil(input.durationSeconds)
              : null,
        });
      }
    }

    const expressionId = matched?.expression_id ?? randomUUID();
    const manifestationId = matched?.manifestation_id ?? randomUUID();
    if (!matched) {
      await txDb.insert(schema.creativeWorkExpressions).values({
        id: expressionId,
        workType: "podcast_episode",
        workId: episodeId,
      });
      await txDb.insert(schema.creativeWorkManifestations).values({
        id: manifestationId,
        expressionId,
        externalIdType: "podcast_guid",
        externalId: guid,
      });
    }

    const representationId = randomUUID();
    await txDb.insert(schema.representations).values({
      id: representationId,
      manifestationId,
      format: "audio",
      domainModule: "podcasts",
    });
    await txDb.insert(schema.representationFiles).values({
      representationId,
      fileId,
      role: "content",
      sortOrder: 0,
    });

    for (const [targetType, targetId] of [
      ["podcast", showId],
      ["podcast_episode", episodeId],
    ] as const) {
      await txDb
        .insert(schema.libraryMemberships)
        .values({ userId: input.userId, targetType, targetId })
        .onConflictDoNothing();
    }

    await client.query(
      "UPDATE podcast_episodes SET representation_id = $2, media_storage_kind = 'local', prepare_status = 'ready', prepare_error = NULL, unavailable_at = NULL WHERE id = $1",
      [episodeId, representationId],
    );

    const showRow = (
      await client.query<{
        title: string;
        description: string | null;
        author: string | null;
      }>("SELECT title, description, author FROM podcast_shows WHERE id = $1", [
        showId,
      ])
    ).rows[0];
    if (showRow) {
      await search.upsert({
        entityType: "podcast",
        entityId: showId,
        title: showRow.title,
        body: [showRow.description, showRow.author].filter(Boolean).join(" "),
      });
    }
    await search.upsert({
      entityType: "podcast_episode",
      entityId: episodeId,
      title: input.title,
      body: input.description ?? input.showTitle,
    });

    await client.query("COMMIT");

    if (input.coverBytes) {
      const coverClient = await db.$client.connect();
      try {
        await attachCoverIfUnprotected(coverClient, files, {
          table: "podcast_episodes",
          subjectType: "podcast_episode",
          workId: episodeId,
          representationId,
          coverBytes: input.coverBytes,
        });
      } catch {
        // Non-fatal
      } finally {
        coverClient.release();
      }
    }

    return {
      decision: isNewEpisode ? "registered" : "edition",
      workType: "podcast_episode",
      workId: episodeId,
      showId,
      expressionId,
      manifestationId,
      representationId,
      fileId,
      title: input.title,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

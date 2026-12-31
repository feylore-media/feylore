import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { PostgresSearchIndex } from "../search/index.js";
import {
  generateUniqueTvEpisodeId,
  generateUniqueTvShowId,
  pendingTvShowIdentity,
} from "./identity.js";
import { IdentityReviewError } from "../media-extraction/errors.js";
import {
  normIdentity,
  upsertFileRow,
  type FileRecordInput,
} from "../intake/identity-utils.js";
import type { IntakeDuplicateHandling } from "../../../shared/intake.js";

export interface TvEpisodeRegistrationInput {
  userId: string;
  libraryId: string;
  format: string;
  file: FileRecordInput;
  showTitle: string;
  seasonNumber: number;
  episodeNumbers: number[];
  title: string;
  durationSeconds?: number;
  duplicateHandling: IntakeDuplicateHandling;
}

export interface TvEpisodeRegistrationResult {
  decision: "registered" | "edition" | "duplicate";
  workType: "tv_episode";
  workId: string;
  showId: string;
  episodeIds: string[];
  expressionId: string;
  manifestationId: string;
  representationId: string;
  fileId: string;
  title: string;
}

/** Domain-owned TV Show / Season / Episode registration (supports multi-episode files). */
export async function registerTvEpisodeFile(
  db: Database,
  input: TvEpisodeRegistrationInput,
): Promise<TvEpisodeRegistrationResult> {
  if (
    !input.showTitle ||
    !Number.isInteger(input.seasonNumber) ||
    !input.episodeNumbers.length
  ) {
    throw new IdentityReviewError(
      "TV episode registration requires show title, season number, and episode number(s)",
    );
  }
  const client = await db.$client.connect();
  try {
    await client.query("BEGIN");
    const normShow = normIdentity(input.showTitle);
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 4))",
      [`video:${input.userId}:tv:${normShow}`],
    );

    const txDb = drizzle(client, { schema }) as unknown as Database;
    const search = new PostgresSearchIndex(txDb);

    // Check exact checksum duplicate across this user's TV library
    if (input.file.checksum) {
      const exact = (
        await client.query<{
          work_id: string;
          show_id: string;
          expression_id: string;
          manifestation_id: string;
          representation_id: string;
          file_id: string;
          title: string;
        }>(
          `SELECT e.work_id, ep.show_id, e.id expression_id, m.id manifestation_id,
                  r.id representation_id, f.id file_id, ep.title
           FROM files f
           JOIN representation_files rf ON rf.file_id = f.id AND rf.role = 'content'
           JOIN representations r ON r.id = rf.representation_id AND r.domain_module = 'tv'
           JOIN creative_work_manifestations m ON m.id = r.manifestation_id
           JOIN creative_work_expressions e ON e.id = m.expression_id AND e.work_type = 'tv_episode'
           JOIN tv_episodes ep ON ep.id = e.work_id
           JOIN library_memberships lm ON lm.target_type = 'show' AND lm.target_id = ep.show_id AND lm.user_id = $1
           WHERE f.checksum = $2
           ORDER BY ep.episode_number`,
          [input.userId, input.file.checksum],
        )
      ).rows;

      if (exact.length > 0) {
        if (input.duplicateHandling === "review") {
          throw new IdentityReviewError("Duplicate TV episode requires review");
        }
        if (input.duplicateHandling !== "keep") {
          const hit = exact[0]!;
          await client.query("COMMIT");
          return {
            decision: "duplicate",
            workType: "tv_episode",
            workId: hit.work_id,
            showId: hit.show_id,
            episodeIds: [...new Set(exact.map((r) => r.work_id))],
            expressionId: hit.expression_id,
            manifestationId: hit.manifestation_id,
            representationId: hit.representation_id,
            fileId: hit.file_id,
            title: hit.title,
          };
        }
      }
    }

    const shows = (
      await client.query<{ id: string }>(
        `SELECT sh.id FROM tv_shows sh
         JOIN library_memberships lm ON lm.target_type = 'show' AND lm.target_id = sh.id AND lm.user_id = $1
         WHERE lower(trim(sh.title)) = $2
         LIMIT 3`,
        [input.userId, normShow],
      )
    ).rows;
    if (shows.length > 1) {
      throw new IdentityReviewError("Ambiguous series identity");
    }

    const showId = shows[0]?.id ?? (await generateUniqueTvShowId(txDb));
    if (!shows.length) {
      await txDb.insert(schema.tvShows).values({
        ...pendingTvShowIdentity(showId),
        title: input.showTitle,
      });
    }
    await txDb
      .insert(schema.libraryMemberships)
      .values({ userId: input.userId, targetType: "show", targetId: showId })
      .onConflictDoNothing();

    const seasonRow = (
      await client.query<{ id: string }>(
        "SELECT id FROM tv_seasons WHERE show_id = $1 AND season_number = $2",
        [showId, input.seasonNumber],
      )
    ).rows[0];
    const seasonId = seasonRow?.id ?? randomUUID();
    if (!seasonRow) {
      await txDb.insert(schema.tvSeasons).values({
        id: seasonId,
        showId,
        seasonNumber: input.seasonNumber,
      });
    }

    const fileId = await upsertFileRow(client, input.file);
    const runtime =
      typeof input.durationSeconds === "number"
        ? Math.ceil(input.durationSeconds)
        : null;

    const episodeIds: string[] = [];
    let primary:
      | {
          workId: string;
          expressionId: string;
          manifestationId: string;
          representationId: string;
        }
      | undefined;
    let anyNewEpisode = false;

    for (const epNumber of input.episodeNumbers) {
      const episodes = (
        await client.query<{
          id: string;
          title: string;
          description: string | null;
        }>(
          "SELECT id, title, description FROM tv_episodes WHERE season_id = $1 AND episode_number = $2 ORDER BY sort_order LIMIT 3",
          [seasonId, epNumber],
        )
      ).rows;
      if (episodes.length > 1) {
        throw new IdentityReviewError("Ambiguous episode order");
      }
      const epId = episodes[0]?.id ?? (await generateUniqueTvEpisodeId(txDb));
      if (!episodes.length) {
        anyNewEpisode = true;
        await txDb.insert(schema.tvEpisodes).values({
          id: epId,
          showId,
          seasonId,
          episodeNumber: epNumber,
          title: input.title,
          runtimeSeconds: runtime,
        });
      }
      episodeIds.push(epId);

      const existingWem = (
        await client.query<{ expression_id: string; manifestation_id: string }>(
          `SELECT e.id expression_id, m.id manifestation_id
           FROM creative_work_expressions e
           JOIN creative_work_manifestations m ON m.expression_id = e.id
           WHERE e.work_type = 'tv_episode' AND e.work_id = $1
           ORDER BY e.id, m.id LIMIT 1`,
          [epId],
        )
      ).rows[0];
      const expressionId = existingWem?.expression_id ?? randomUUID();
      const manifestationId = existingWem?.manifestation_id ?? randomUUID();
      if (!existingWem) {
        await txDb.insert(schema.creativeWorkExpressions).values({
          id: expressionId,
          workType: "tv_episode",
          workId: epId,
        });
        await txDb.insert(schema.creativeWorkManifestations).values({
          id: manifestationId,
          expressionId,
        });
      }

      const representationId = randomUUID();
      await txDb.insert(schema.representations).values({
        id: representationId,
        manifestationId,
        format: input.format,
        domainModule: "tv",
      });
      await txDb.insert(schema.representationFiles).values({
        representationId,
        fileId,
        role: "content",
        sortOrder: 0,
      });

      if (!primary) {
        primary = {
          workId: epId,
          expressionId,
          manifestationId,
          representationId,
        };
      }

      await search.upsert({
        entityType: "tv_episode",
        entityId: epId,
        title: episodes[0]?.title ?? input.title,
        body: `${input.showTitle} ${input.seasonNumber} ${epNumber} ${episodes[0]?.description ?? ""}`,
      });
    }

    const showRow = (
      await client.query<{
        title: string;
        description: string | null;
        studio: string | null;
        content_rating: string | null;
      }>(
        "SELECT title, description, studio, content_rating FROM tv_shows WHERE id = $1",
        [showId],
      )
    ).rows[0];
    if (showRow) {
      await search.upsert({
        entityType: "show",
        entityId: showId,
        title: showRow.title,
        body: [showRow.description, showRow.studio, showRow.content_rating]
          .filter(Boolean)
          .join(" "),
      });
    }

    await client.query("COMMIT");
    return {
      decision: anyNewEpisode ? "registered" : "edition",
      workType: "tv_episode",
      workId: primary!.workId,
      showId,
      episodeIds,
      expressionId: primary!.expressionId,
      manifestationId: primary!.manifestationId,
      representationId: primary!.representationId,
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

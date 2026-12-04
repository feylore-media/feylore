import { randomUUID } from "node:crypto";
import type pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { IdentityReviewError, type IdentityMatch } from "./identity.js";
import {
  generateUniqueMovieId,
  pendingMovieIdentity,
} from "../movies/identity.js";
import {
  generateUniqueTvShowId,
  generateUniqueTvEpisodeId,
  pendingTvShowIdentity,
} from "../tv/identity.js";
import { PostgresSearchIndex } from "../search/index.js";
import type { GroupBinding } from "./group-service.js";

const norm = (s: unknown) =>
  String(s ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
export function videoEvidence(
  metadata: Record<string, unknown>,
  group?: GroupBinding,
): Record<string, unknown> {
  return {
    ...metadata,
    ...(group ? { title: group.title, ...group.definition.video } : {}),
  };
}
export function videoIdentityKey(
  owner: string | null,
  module: string,
  evidence: Record<string, unknown>,
) {
  return `video:${owner}:${module}:${norm(module === "tv" ? evidence.showTitle : evidence.title)}`;
}

/** Resolve only this owner's canonical holdings. A shared file is not permission to reuse another library. */
export async function matchVideoIdentity(
  client: Pick<pg.Pool, "query"> | pg.PoolClient,
  owner: string | null,
  module: "movies" | "tv",
  evidence: Record<string, unknown>,
  checksum: string,
  policy: { identityHashing?: string; duplicateHandling?: string },
  group?: GroupBinding,
): Promise<IdentityMatch> {
  const workType = module === "movies" ? "movie" : "tv_episode";
  const rows = (
    await client.query(
      `SELECT e.work_id,e.id expression_id,m.id manifestation_id,r.id representation_id,f.id file_id,f.storage_location_id,f.relative_path,f.checksum,
      v.title,${module === "movies" ? "v.release_date" : "v.show_id,v.season_id,v.episode_number"}
      FROM creative_work_expressions e JOIN creative_work_manifestations m ON m.expression_id=e.id JOIN representations r ON r.manifestation_id=m.id
      JOIN representation_files rf ON rf.representation_id=r.id AND rf.role='content' JOIN files f ON f.id=rf.file_id
      JOIN ${module === "movies" ? "movies" : "tv_episodes"} v ON v.id=e.work_id
      JOIN library_memberships lm ON lm.target_type=$3 AND lm.target_id=${module === "movies" ? "v.id" : "v.show_id"} AND lm.user_id=$1
      WHERE e.work_type=$4 AND (f.checksum=$2 OR v.id=$5 ${module === "movies" ? "OR lower(trim(v.title))=$6" : "OR v.show_id IN (SELECT id FROM tv_shows WHERE lower(trim(title))=$6)"}) ORDER BY e.work_id,r.id LIMIT 257`,
      [
        owner,
        policy.identityHashing === "disabled" ? null : checksum,
        module === "movies" ? "movie" : "show",
        workType,
        group?.work_id ?? null,
        norm(module === "movies" ? evidence.title : evidence.showTitle),
      ],
    )
  ).rows;
  if (rows.length > 256)
    throw new IdentityReviewError("Video identity candidate limit");
  const exact = rows.filter(
    (r) =>
      r.checksum === checksum &&
      policy.identityHashing !== "disabled" &&
      (policy.identityHashing !== "on-demand" ||
        module === "tv" ||
        (norm(r.title) === norm(evidence.title) &&
          (!evidence.releaseDate || r.release_date === evidence.releaseDate))),
  );
  if (exact.length && policy.duplicateHandling === "review")
    throw new IdentityReviewError("Duplicate video requires review");
  if (module === "movies" && new Set(exact.map((r) => r.work_id)).size > 1)
    throw new IdentityReviewError("Conflicting video identities");
  if (module === "tv") {
    const episodes = evidence.episodeNumbers as number[] | undefined;
    if (
      !evidence.showTitle ||
      !Number.isInteger(evidence.seasonNumber) ||
      !episodes?.length
    )
      throw new IdentityReviewError(
        "TV numbering or series requires explicit declaration",
      );
    if (exact.length) {
      const known = (
        await client.query(
          "SELECT v.episode_number,s.season_number,sh.title FROM representation_files rf JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id AND e.work_type='tv_episode' JOIN tv_episodes v ON v.id=e.work_id JOIN tv_seasons s ON s.id=v.season_id JOIN tv_shows sh ON sh.id=v.show_id WHERE rf.file_id=$1 AND rf.role='content' ORDER BY v.episode_number",
          [exact[0].file_id],
        )
      ).rows;
      if (
        known.some(
          (r) =>
            norm(r.title) !== norm(evidence.showTitle) ||
            r.season_number !== evidence.seasonNumber,
        ) ||
        JSON.stringify([...new Set(known.map((r) => r.episode_number))]) !==
          JSON.stringify([...episodes].sort((a, b) => a - b))
      )
        throw new IdentityReviewError(
          "File bytes conflict with declared episode relationships",
        );
    }
  }
  const exactRow = exact[0];
  let row = exactRow;
  if (!row && group?.work_id)
    row = rows.find((r) => r.work_id === group.work_id);
  if (!row && module === "movies") {
    const same = rows.filter((r) => norm(r.title) === norm(evidence.title));
    const dated = same.filter(
      (r) => evidence.releaseDate && r.release_date === evidence.releaseDate,
    );
    if (
      new Set(dated.map((r) => r.work_id)).size > 1 ||
      (same.length && !evidence.releaseDate)
    )
      throw new IdentityReviewError("Movie title alone is ambiguous");
    row = dated[0];
  }
  if (row)
    return {
      decision:
        exactRow && policy.duplicateHandling !== "keep" ? "exact" : "edition",
      workType,
      workId: row.work_id,
      expressionId: row.expression_id,
      manifestationId: row.manifestation_id,
      representationId: row.representation_id,
      fileId: row.file_id,
      storageId: row.storage_location_id,
      relativePath: row.relative_path,
    };
  return { decision: "new", workType };
}

/** Runs on the orchestrator's fenced, verified-storage transaction. No canonical writes during extraction. */
export async function publishVideo(
  client: pg.PoolClient,
  input: {
    owner: string;
    module: "movies" | "tv";
    metadata: Record<string, unknown>;
    matched: IdentityMatch;
    group?: GroupBinding;
    fileId: string;
    format: string;
  },
) {
  const db = drizzle(client, { schema }) as unknown as Database,
    search = new PostgresSearchIndex(db);
  const metadata = videoEvidence(input.metadata, input.group),
    workType = input.module === "movies" ? "movie" : "tv_episode";
  const asset = !!input.group && input.group.role !== "content";
  const runtime =
    typeof metadata.durationSeconds === "number"
      ? Math.ceil(metadata.durationSeconds)
      : undefined;
  const canonicalId = input.group?.work_id ?? input.matched.workId;
  if (canonicalId) {
    const access = await client.query(
      input.module === "movies"
        ? "SELECT lm.user_id FROM library_memberships lm WHERE lm.user_id=$1 AND lm.target_type='movie' AND lm.target_id=$2 FOR SHARE"
        : "SELECT lm.user_id FROM library_memberships lm JOIN tv_episodes ep ON lm.target_type='show' AND lm.target_id=ep.show_id WHERE lm.user_id=$1 AND ep.id=$2 FOR SHARE OF lm,ep",
      [input.owner, canonicalId],
    );
    if (!access.rowCount)
      throw new IdentityReviewError("Video identity is no longer accessible");
  }
  const workIds: string[] = [];
  if (input.module === "movies") {
    const id = canonicalId ?? (await generateUniqueMovieId(db));
    if (!canonicalId)
      await db.insert(schema.movies).values({
        ...pendingMovieIdentity(id),
        title: String(metadata.title),
        releaseDate: metadata.releaseDate as string | undefined,
        runtimeSeconds: runtime,
      });
    workIds.push(id);
    await db
      .insert(schema.libraryMemberships)
      .values({ userId: input.owner, targetType: "movie", targetId: id })
      .onConflictDoNothing();
  } else {
    let showId: string, seasonId: string;
    if (input.group?.work_id) {
      const ep = (
        await client.query(
          "SELECT show_id,season_id FROM tv_episodes WHERE id=$1",
          [input.group.work_id],
        )
      ).rows[0];
      if (!ep) throw new IdentityReviewError("Group episode no longer exists");
      showId = ep.show_id;
      seasonId = ep.season_id;
    } else {
      const shows = (
        await client.query(
          "SELECT sh.id FROM tv_shows sh JOIN library_memberships lm ON lm.target_type='show' AND lm.target_id=sh.id AND lm.user_id=$1 WHERE lower(trim(sh.title))=$2 LIMIT 3",
          [input.owner, norm(metadata.showTitle)],
        )
      ).rows;
      if (shows.length > 1)
        throw new IdentityReviewError("Ambiguous series identity");
      showId = shows[0]?.id ?? (await generateUniqueTvShowId(db));
      if (!shows.length)
        await db.insert(schema.tvShows).values({
          ...pendingTvShowIdentity(showId),
          title: String(metadata.showTitle),
        });
      await db
        .insert(schema.libraryMemberships)
        .values({ userId: input.owner, targetType: "show", targetId: showId })
        .onConflictDoNothing();
      const season = (
        await client.query(
          "SELECT id FROM tv_seasons WHERE show_id=$1 AND season_number=$2",
          [showId, metadata.seasonNumber],
        )
      ).rows[0];
      seasonId = season?.id ?? randomUUID();
      if (!season)
        await db.insert(schema.tvSeasons).values({
          id: seasonId,
          showId,
          seasonNumber: Number(metadata.seasonNumber),
        });
    }
    for (const number of metadata.episodeNumbers as number[]) {
      const episodes = (
        await client.query(
          "SELECT id,title,description FROM tv_episodes WHERE season_id=$1 AND episode_number=$2 ORDER BY sort_order LIMIT 3",
          [seasonId, number],
        )
      ).rows;
      if (episodes.length > 1)
        throw new IdentityReviewError("Ambiguous episode order");
      const id = episodes[0]?.id ?? (await generateUniqueTvEpisodeId(db));
      if (!episodes.length)
        await db.insert(schema.tvEpisodes).values({
          id,
          showId,
          seasonId,
          episodeNumber: number,
          title: String(metadata.title),
          runtimeSeconds: runtime,
        });
      workIds.push(id);
      await search.upsert({
        entityType: "tv_episode",
        entityId: id,
        title: episodes[0]?.title ?? String(metadata.title),
        body: `${metadata.showTitle} ${metadata.seasonNumber} ${number} ${episodes[0]?.description ?? ""}`,
      });
    }
    const show = (
      await client.query(
        "SELECT title,description,studio,content_rating FROM tv_shows WHERE id=$1",
        [showId],
      )
    ).rows[0];
    await search.upsert({
      entityType: "show",
      entityId: showId,
      title: show.title,
      body: [show.description, show.studio, show.content_rating]
        .filter(Boolean)
        .join(" "),
    });
  }
  let primary:
    | {
        workId: string;
        expressionId: string;
        manifestationId: string;
        representationId: string;
      }
    | undefined;
  for (const workId of workIds) {
    const existing = (
      await client.query(
        "SELECT e.id expression_id,m.id manifestation_id FROM creative_work_expressions e JOIN creative_work_manifestations m ON m.expression_id=e.id WHERE e.work_type=$1 AND e.work_id=$2 ORDER BY e.id,m.id LIMIT 1",
        [workType, workId],
      )
    ).rows[0];
    const expressionId = existing?.expression_id ?? randomUUID(),
      manifestationId = existing?.manifestation_id ?? randomUUID();
    if (!existing) {
      await db
        .insert(schema.creativeWorkExpressions)
        .values({ id: expressionId, workType, workId });
      await db
        .insert(schema.creativeWorkManifestations)
        .values({ id: manifestationId, expressionId });
    }
    // Each episode has its own WEM access representation; multi-episode files are shared resources.
    const existingRep = input.group?.work_id
      ? (
          await client.query(
            "SELECT r.id FROM representations r WHERE r.manifestation_id=$1 AND (r.id=$2 OR EXISTS(SELECT 1 FROM representation_files member JOIN representation_files anchor ON anchor.file_id=member.file_id WHERE member.representation_id=r.id AND anchor.representation_id=$2 AND member.role='content' AND anchor.role='content')) ORDER BY r.id LIMIT 1",
            [manifestationId, input.group.representation_id],
          )
        ).rows[0]?.id
      : undefined;
    const representationId = existingRep ?? randomUUID();
    if (!existingRep)
      await db.insert(schema.representations).values({
        id: representationId,
        manifestationId,
        format: asset ? "companion" : input.format,
        domainModule: input.module,
      });
    await db.insert(schema.representationFiles).values({
      representationId,
      fileId: input.fileId,
      role: input.group?.role ?? "content",
      sortOrder: input.group
        ? (input.group.disc_number ?? 0) * 1000000 +
          (input.group.track_number ?? input.group.position) * 1000 +
          input.group.position
        : 0,
    });
    if (input.group?.role === "artwork")
      await client.query(
        `UPDATE ${workType === "movie" ? "movies" : "tv_episodes"} SET cover_file_id=$2 WHERE id=$1 AND cover_file_id IS NULL AND NOT EXISTS(SELECT 1 FROM field_overrides WHERE subject_type=$3 AND subject_id=$1 AND field IN ('coverFileId','cover_file_id','cover'))`,
        [workId, input.fileId, workType],
      );
    if (!primary)
      primary = { workId, expressionId, manifestationId, representationId };
    if (workType === "movie" && !input.matched.workId)
      await search.upsert({
        entityType: "movie",
        entityId: workId,
        title: String(metadata.title),
        body: String(metadata.releaseDate ?? ""),
      });
  }
  if (!primary) throw new IdentityReviewError("No video identity to publish");
  return {
    ...primary,
    workType,
    episodeIds: input.module === "tv" ? workIds : undefined,
  };
}

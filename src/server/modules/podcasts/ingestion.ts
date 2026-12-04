import { createHash, randomUUID } from "node:crypto";
import type pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { IdentityReviewError, type IdentityMatch } from "../ingest/identity.js";
import type { GroupBinding } from "../ingest/group-service.js";
import {
  allocateEpisodeSlug,
  generateUniquePodcastShowId,
  pendingPodcastShowIdentity,
} from "./identity.js";
import { PostgresSearchIndex } from "../search/index.js";

const norm = (s: unknown) =>
  String(s ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
export function podcastEvidence(
  metadata: Record<string, unknown>,
  group?: GroupBinding,
): Record<string, unknown> {
  return {
    ...metadata,
    ...(group ? { title: group.title, ...group.definition.podcast } : {}),
  };
}
export function localEpisodeGuid(evidence: Record<string, unknown>): string {
  if (!evidence.showTitle || !evidence.title)
    throw new IdentityReviewError(
      "Local podcast requires show and episode identity",
    );
  if (evidence.guid) return "local:guid:" + String(evidence.guid);
  if (Number.isInteger(evidence.episodeNumber))
    return `local:number:${evidence.seasonNumber ?? 0}:${evidence.episodeNumber}`;
  if (!evidence.publishedAt)
    throw new IdentityReviewError(
      "Local episode requires a GUID, episode number or publication date",
    );
  return (
    "local:metadata:" +
    createHash("sha256")
      .update(norm(evidence.title) + ":" + String(evidence.publishedAt))
      .digest("hex")
  );
}
export async function matchLocalPodcast(
  client: Pick<pg.Pool, "query"> | pg.PoolClient,
  owner: string | null,
  metadata: Record<string, unknown>,
  checksum: string,
  policy: { identityHashing?: string; duplicateHandling?: string },
  group?: GroupBinding,
): Promise<IdentityMatch> {
  const evidence = podcastEvidence(metadata, group),
    guid = localEpisodeGuid(evidence);
  const rows = (
    await client.query(
      `SELECT ep.id work_id,ep.guid,sh.title show_title,e.id expression_id,m.id manifestation_id,r.id representation_id,f.id file_id,f.checksum,f.storage_location_id,f.relative_path
    FROM podcast_shows sh JOIN podcast_episodes ep ON ep.show_id=sh.id JOIN creative_work_expressions e ON e.work_type='podcast_episode' AND e.work_id=ep.id::text JOIN creative_work_manifestations m ON m.expression_id=e.id JOIN representations r ON r.manifestation_id=m.id JOIN representation_files rf ON rf.representation_id=r.id AND rf.role='content' JOIN files f ON f.id=rf.file_id
    WHERE sh.local_owner_id=$1 AND (f.checksum=$2 OR (lower(trim(sh.title))=$3 AND ep.guid=$4)) ORDER BY ep.id,r.id LIMIT 101`,
      [
        owner,
        policy.identityHashing === "disabled" ? null : checksum,
        norm(evidence.showTitle),
        guid,
      ],
    )
  ).rows;
  if (rows.length > 100)
    throw new IdentityReviewError("Local podcast candidate limit");
  const same = rows.filter(
    (r) => norm(r.show_title) === norm(evidence.showTitle) && r.guid === guid,
  );
  const exact = rows.filter(
    (r) =>
      r.checksum === checksum &&
      policy.identityHashing !== "disabled" &&
      (policy.identityHashing !== "on-demand" || same.includes(r)),
  );
  if (new Set([...same, ...exact].map((r) => r.work_id)).size > 1)
    throw new IdentityReviewError("Conflicting local episode identities");
  if (exact.length && policy.duplicateHandling === "review")
    throw new IdentityReviewError("Duplicate episode requires review");
  const row = exact[0] ?? same[0];
  if (!row) return { decision: "new", workType: "podcast_episode" };
  return {
    decision:
      exact.length && policy.duplicateHandling !== "keep" ? "exact" : "edition",
    workType: "podcast_episode",
    workId: row.work_id,
    expressionId: row.expression_id,
    manifestationId: row.manifestation_id,
    representationId: row.representation_id,
    fileId: row.file_id,
    storageId: row.storage_location_id,
    relativePath: row.relative_path,
  };
}

/** Local intake only. RSS subscription, feed sync and enclosure preparation retain their existing services. */
export async function publishLocalPodcast(
  client: pg.PoolClient,
  input: {
    owner: string;
    metadata: Record<string, unknown>;
    matched: IdentityMatch;
    group?: GroupBinding;
    fileId: string;
  },
) {
  const db = drizzle(client, { schema }) as unknown as Database,
    evidence = podcastEvidence(input.metadata, input.group),
    search = new PostgresSearchIndex(db);
  const canonicalId = input.group?.work_id ?? input.matched.workId;
  let showId: string,
    episodeId = canonicalId ?? randomUUID();
  if (canonicalId) {
    const row = (
      await client.query(
        "SELECT ep.id,ep.show_id FROM podcast_episodes ep JOIN podcast_shows sh ON sh.id=ep.show_id WHERE ep.id=$1 AND sh.local_owner_id=$2 FOR SHARE OF ep,sh",
        [canonicalId, input.owner],
      )
    ).rows[0];
    if (!row) throw new IdentityReviewError("Local episode access changed");
    showId = row.show_id;
  } else {
    const shows = (
      await client.query(
        "SELECT id FROM podcast_shows WHERE local_owner_id=$1 AND lower(trim(title))=$2 LIMIT 3",
        [input.owner, norm(evidence.showTitle)],
      )
    ).rows;
    if (shows.length > 1) throw new IdentityReviewError("Ambiguous local show");
    showId = shows[0]?.id ?? (await generateUniquePodcastShowId(db));
    if (!shows.length)
      await db.insert(schema.podcastShows).values({
        ...pendingPodcastShowIdentity(showId),
        localOwnerId: input.owner,
        title: String(evidence.showTitle)
          .normalize("NFKC")
          .trim()
          .replace(/\s+/g, " "),
        author: (evidence.authors as string[])?.join(", "),
      });
    const guid = localEpisodeGuid(evidence),
      prior = (
        await client.query(
          "SELECT id FROM podcast_episodes WHERE show_id=$1 AND guid=$2",
          [showId, guid],
        )
      ).rows[0];
    episodeId = prior?.id ?? episodeId;
    if (!prior)
      await db.insert(schema.podcastEpisodes).values({
        id: episodeId,
        showId,
        guid,
        slug: await allocateEpisodeSlug(db, showId, String(evidence.title)),
        title: String(evidence.title),
        description: evidence.description as string | undefined,
        episodeNumber: evidence.episodeNumber as number | undefined,
        seasonNumber: evidence.seasonNumber as number | undefined,
        publishedAt: evidence.publishedAt
          ? new Date(String(evidence.publishedAt))
          : undefined,
        durationSeconds:
          typeof evidence.durationSeconds === "number"
            ? Math.ceil(evidence.durationSeconds)
            : undefined,
      });
  }
  const known = (
    await client.query(
      "SELECT e.id expression_id,m.id manifestation_id FROM creative_work_expressions e JOIN creative_work_manifestations m ON m.expression_id=e.id WHERE e.work_type='podcast_episode' AND e.work_id=$1 ORDER BY e.id LIMIT 1",
      [episodeId],
    )
  ).rows[0];
  const expressionId = known?.expression_id ?? randomUUID(),
    manifestationId = known?.manifestation_id ?? randomUUID();
  if (!known) {
    await db.insert(schema.creativeWorkExpressions).values({
      id: expressionId,
      workType: "podcast_episode",
      workId: episodeId,
    });
    await db.insert(schema.creativeWorkManifestations).values({
      id: manifestationId,
      expressionId,
      externalIdType: "podcast_guid",
      externalId: localEpisodeGuid(evidence),
    });
  }
  const representationId = input.group?.work_id
    ? (input.group.representation_id ?? randomUUID())
    : randomUUID();
  if (!(input.group?.work_id && input.group.representation_id))
    await db.insert(schema.representations).values({
      id: representationId,
      manifestationId,
      format: "audio",
      domainModule: "podcasts",
    });
  await db.insert(schema.representationFiles).values({
    representationId,
    fileId: input.fileId,
    role: input.group?.role ?? "content",
    sortOrder: input.group?.position ?? 0,
  });
  for (const [targetType, targetId] of [
    ["podcast", showId],
    ["podcast_episode", episodeId],
  ])
    await db
      .insert(schema.libraryMemberships)
      .values({
        userId: input.owner,
        targetType: targetType!,
        targetId: targetId!,
      })
      .onConflictDoNothing();
  if (!input.group || input.group.role === "content")
    await client.query(
      "UPDATE podcast_episodes SET representation_id=$2,prepare_status='ready',prepare_error=NULL,unavailable_at=NULL WHERE id=$1",
      [episodeId, representationId],
    );
  if (input.group?.role === "artwork" || input.group?.role === "show-artwork") {
    const show = input.group.role === "show-artwork";
    await client.query(
      `UPDATE ${show ? "podcast_shows" : "podcast_episodes"} SET cover_file_id=$2 WHERE id=$1 AND cover_file_id IS NULL AND NOT EXISTS(SELECT 1 FROM field_overrides WHERE subject_type=$3 AND subject_id=$1::text AND field IN ('coverFileId','cover_file_id','cover'))`,
      [
        show ? showId : episodeId,
        input.fileId,
        show ? "podcast" : "podcast_episode",
      ],
    );
  }
  const show = (
      await client.query(
        "SELECT title,description,author FROM podcast_shows WHERE id=$1",
        [showId],
      )
    ).rows[0],
    ep = (
      await client.query(
        "SELECT title,description FROM podcast_episodes WHERE id=$1",
        [episodeId],
      )
    ).rows[0];
  await search.upsert({
    entityType: "podcast",
    entityId: showId,
    title: show.title,
    body: [show.description, show.author].filter(Boolean).join(" "),
  });
  await search.upsert({
    entityType: "podcast_episode",
    entityId: episodeId,
    title: ep.title,
    body: ep.description ?? show.title,
  });
  return {
    workId: episodeId,
    workType: "podcast_episode" as const,
    showId,
    expressionId,
    manifestationId,
    representationId,
  };
}

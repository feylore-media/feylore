import { randomUUID } from "node:crypto";
import type pg from "pg";
import { eq, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { IdentityReviewError, type IdentityMatch } from "../ingest/identity.js";
import {
  generateUniqueArtistId,
  pendingArtistIdentity,
  allocateTrackSlug,
} from "./identity.js";
import { PostgresSearchIndex } from "../search/index.js";

const norm = (s: string) =>
  s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
export async function matchMusicIdentity(
  db: Pick<Database, "$client"> | { $client: pg.PoolClient },
  owner: string | null,
  evidence: Record<string, unknown>,
  checksum: string,
  policy: { identityHashing?: string; duplicateHandling?: string },
): Promise<IdentityMatch> {
  const release =
    typeof evidence.musicbrainzReleaseId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      evidence.musicbrainzReleaseId,
    )
      ? evidence.musicbrainzReleaseId.toLowerCase()
      : undefined;
  if (!owner) return { decision: "new", releaseId: release, workType: "album" };
  const rows = (
    await db.$client.query(
      `SELECT a.id work_id,a.title,e.id expression_id,m.id manifestation_id,m.external_id,r.id representation_id,f.id file_id,f.storage_location_id,f.relative_path,f.checksum,f.size,
    coalesce((SELECT jsonb_agg(ar.name ORDER BY aa.sort_order) FROM album_artists aa JOIN music_artists ar ON ar.id=aa.artist_id WHERE aa.album_id=a.id),'[]') artists
    FROM library_memberships lm JOIN albums a ON lm.target_type='album' AND lm.target_id=a.id JOIN creative_work_expressions e ON e.work_type='album' AND e.work_id=a.id JOIN creative_work_manifestations m ON m.expression_id=e.id JOIN representations r ON r.manifestation_id=m.id AND r.domain_module='music' JOIN representation_files rf ON rf.representation_id=r.id AND rf.role='content' JOIN files f ON f.id=rf.file_id
    WHERE lm.user_id=$1 AND (f.checksum=$2 OR (m.external_id_type='musicbrainz_release' AND m.external_id=$3) OR lower(trim(a.title))=$4) ORDER BY a.id,r.id LIMIT 101`,
      [
        owner,
        policy.identityHashing === "disabled" ? null : checksum,
        release ?? null,
        norm(String(evidence.title)),
      ],
    )
  ).rows;
  if (rows.length > 100)
    throw new IdentityReviewError("Music identity candidate limit");
  const same = (r: (typeof rows)[number]) =>
    norm(r.title) === norm(String(evidence.title)) &&
    JSON.stringify((r.artists as string[]).map(norm).sort()) ===
      JSON.stringify(((evidence.authors as string[]) ?? []).map(norm).sort());
  const strong = rows.filter((r) => release && r.external_id === release);
  const exact =
    policy.identityHashing === "disabled"
      ? []
      : rows.filter(
          (r) =>
            r.checksum === checksum &&
            (policy.identityHashing !== "on-demand" ||
              same(r) ||
              strong.includes(r)),
        );
  if (new Set([...exact, ...strong].map((r) => r.work_id)).size > 1)
    throw new IdentityReviewError("Conflicting Music identities");
  const row = exact[0] ?? strong[0];
  if (exact.length && policy.duplicateHandling === "review")
    throw new IdentityReviewError("Duplicate Music requires review");
  if (row) {
    if (!exact.length && !same(row))
      throw new IdentityReviewError(
        "Release identifier conflicts with embedded album metadata",
      );
    return {
      decision:
        exact.length && policy.duplicateHandling !== "keep"
          ? "exact"
          : "edition",
      workType: "album",
      workId: row.work_id,
      expressionId: row.expression_id,
      manifestationId: row.manifestation_id,
      representationId: row.representation_id,
      fileId: row.file_id,
      storageId: row.storage_location_id,
      relativePath: row.relative_path,
      releaseId: release,
    };
  }
  if (rows.some(same))
    throw new IdentityReviewError(
      "Probable album requires explicit group or identifier",
    );
  return { decision: "new", releaseId: release, workType: "album" };
}

/** Called only inside the orchestrator's verified-publication transaction. */
export async function publishMusicTrack(
  db: Database,
  input: {
    albumId: string;
    representationId: string;
    metadata: Record<string, unknown>;
    disc?: number;
    track?: number;
    newAlbum: boolean;
    artists?: string[];
  },
) {
  const { albumId, representationId, metadata } = input;
  const unique = (values: string[]) =>
    [
      ...new Map(values.map((name) => [norm(name), name.trim()])).values(),
    ].filter(Boolean);
  const trackNames = unique(
    (metadata.artists as string[] | undefined)?.length
      ? (metadata.artists as string[])
      : (input.artists ?? []),
  );
  const albumNames = unique(
    input.artists?.length
      ? input.artists
      : typeof metadata.albumArtist === "string"
        ? [metadata.albumArtist]
        : trackNames,
  );
  const names = unique([...albumNames, ...trackNames]);
  for (const name of [...names].sort((a, b) => norm(a).localeCompare(norm(b))))
    await db.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${"music-artist:" + norm(name)},0))`,
    );
  const artistIds = new Map<string, string>();
  for (const name of names) {
    const found = await db
      .select()
      .from(schema.musicArtists)
      .where(sql`lower(trim(${schema.musicArtists.name}))=${norm(name)}`)
      .limit(2);
    if (found.length > 1)
      throw new IdentityReviewError("Artist name is ambiguous");
    const id = found[0]?.id ?? (await generateUniqueArtistId(db));
    if (!found.length)
      await db
        .insert(schema.musicArtists)
        .values({ ...pendingArtistIdentity(id), name });
    artistIds.set(norm(name), id);
  }
  if (input.newAlbum)
    for (const [sortOrder, name] of albumNames.entries())
      await db
        .insert(schema.albumArtists)
        .values({
          id: randomUUID(),
          albumId,
          artistId: artistIds.get(norm(name))!,
          sortOrder,
        })
        .onConflictDoNothing();
  const id = randomUUID(),
    title = String(metadata.title);
  if (input.newAlbum && typeof metadata.releaseDate === "string")
    await db
      .update(schema.albums)
      .set({ releaseDate: metadata.releaseDate })
      .where(eq(schema.albums.id, albumId));
  await db.insert(schema.musicTracks).values({
    id,
    albumId,
    representationId,
    title,
    slug: await allocateTrackSlug(db, albumId, title),
    discNumber: input.disc ?? (metadata.discNumber as number | undefined),
    trackNumber: input.track ?? (metadata.trackNumber as number | undefined),
    durationSeconds: metadata.durationSeconds as number | undefined,
  });
  for (const [order, name] of trackNames.entries())
    await db.insert(schema.trackArtists).values({
      id: randomUUID(),
      trackId: id,
      artistId: artistIds.get(norm(name))!,
      sortOrder: order,
    });
  if (input.newAlbum)
    for (const name of (metadata.subjects as string[] | undefined) ?? [])
      await db
        .insert(schema.albumGenres)
        .values({ id: randomUUID(), albumId, name })
        .onConflictDoNothing();
  await new PostgresSearchIndex(db).upsert({
    entityType: "track",
    entityId: id,
    title,
    body: names.join(" "),
  });
  // Album fields edited by users are never rewritten while adding tracks.
  const album = await db.query.albums.findFirst({
    where: eq(schema.albums.id, albumId),
  });
  await new PostgresSearchIndex(db).upsert({
    entityType: "album",
    entityId: albumId,
    title: album!.title,
    body: names.join(" "),
  });
  return id;
}

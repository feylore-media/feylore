import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { FileService } from "../files/service.js";
import { PostgresSearchIndex } from "../search/index.js";
import {
  allocateAlbumCanonicalSlug,
  allocateTrackSlug,
  generateUniqueAlbumId,
  generateUniqueArtistId,
  pendingAlbumIdentity,
  pendingArtistIdentity,
} from "./identity.js";
import { IdentityReviewError } from "../media-extraction/errors.js";
import {
  attachCoverIfUnprotected,
  identityLockKey,
  normIdentity,
  upsertFileRow,
  type FileRecordInput,
} from "../intake/identity-utils.js";
import type { IntakeDuplicateHandling } from "../../../shared/intake.js";

export interface MusicTrackRegistrationInput {
  file: FileRecordInput;
  title: string;
  artists: string[];
  discNumber?: number;
  trackNumber?: number;
  durationSeconds?: number;
}

export interface MusicAlbumRegistrationInput {
  userId: string;
  libraryId: string;
  albumTitle: string;
  albumArtists: string[];
  releaseDate?: string;
  musicbrainzReleaseId?: string;
  genres?: string[];
  tracks: MusicTrackRegistrationInput[];
  coverBytes?: { buffer: Buffer; mediaType: string };
  duplicateHandling: IntakeDuplicateHandling;
}

export interface MusicAlbumRegistrationResult {
  decision: "registered" | "edition" | "duplicate";
  workType: "album";
  workId: string;
  expressionId: string;
  manifestationId: string;
  trackIds: string[];
  representationIds: string[];
  fileIds: string[];
  title: string;
}

/** Domain-owned Music Album & Track registration (multi-file album support without ingestion_groups). */
export async function registerMusicAlbum(
  db: Database,
  files: FileService,
  input: MusicAlbumRegistrationInput,
): Promise<MusicAlbumRegistrationResult> {
  if (!input.tracks.length) {
    throw new IdentityReviewError("Music registration requires at least one track");
  }
  const client = await db.$client.connect();
  try {
    await client.query("BEGIN");
    const releaseId =
      input.musicbrainzReleaseId &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        input.musicbrainzReleaseId,
      )
        ? input.musicbrainzReleaseId.toLowerCase()
        : undefined;

    const lockKey = identityLockKey(input.userId, {
      title: input.albumTitle,
      album: input.albumTitle,
      authors: input.albumArtists,
      musicbrainzReleaseId: releaseId,
    });
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 2))",
      [lockKey],
    );

    const txDb = drizzle(client, { schema }) as unknown as Database;
    const normTitle = normIdentity(input.albumTitle);
    const checksums = input.tracks
      .map((t) => t.file.checksum)
      .filter((c): c is string => Boolean(c));

    const rows = (
      await client.query<{
        work_id: string;
        title: string;
        expression_id: string;
        manifestation_id: string;
        external_id: string | null;
        representation_id: string;
        file_id: string;
        checksum: string | null;
        artists: string[];
      }>(
        `SELECT a.id work_id, a.title, e.id expression_id, m.id manifestation_id, m.external_id,
                r.id representation_id, f.id file_id, f.checksum,
                coalesce((SELECT jsonb_agg(ar.name ORDER BY aa.sort_order)
                          FROM album_artists aa JOIN music_artists ar ON ar.id = aa.artist_id
                          WHERE aa.album_id = a.id), '[]') artists
         FROM library_memberships lm
         JOIN albums a ON lm.target_type = 'album' AND lm.target_id = a.id
         JOIN creative_work_expressions e ON e.work_type = 'album' AND e.work_id = a.id
         JOIN creative_work_manifestations m ON m.expression_id = e.id
         JOIN representations r ON r.manifestation_id = m.id AND r.domain_module = 'music'
         JOIN representation_files rf ON rf.representation_id = r.id AND rf.role = 'content'
         JOIN files f ON f.id = rf.file_id
         WHERE lm.user_id = $1
           AND ((array_length($2::text[], 1) IS NOT NULL AND f.checksum = ANY($2::text[]))
                OR ($3::text IS NOT NULL AND m.external_id_type = 'musicbrainz_release' AND m.external_id = $3)
                OR lower(trim(a.title)) = $4)
         ORDER BY a.id, r.id
         LIMIT 101`,
        [input.userId, checksums, releaseId ?? null, normTitle],
      )
    ).rows;

    const existingChecksums = new Set(rows.map((r) => r.checksum).filter(Boolean));
    const allTracksDuplicate =
      checksums.length > 0 && checksums.every((c) => existingChecksums.has(c));

    const sameAlbumMeta = (r: { title: string; artists: string[] }) =>
      normIdentity(r.title) === normTitle &&
      JSON.stringify((r.artists ?? []).map(normIdentity).sort()) ===
        JSON.stringify(input.albumArtists.map(normIdentity).sort());

    const strong = releaseId
      ? rows.filter((r) => r.external_id === releaseId)
      : [];
    const exactRows = rows.filter(
      (r) => r.checksum && checksums.includes(r.checksum),
    );
    const metaMatch = rows.filter(sameAlbumMeta);

    if (allTracksDuplicate) {
      if (input.duplicateHandling === "review") {
        throw new IdentityReviewError("Duplicate music tracks require review");
      }
      if (input.duplicateHandling !== "keep") {
        const hit = exactRows[0]!;
        await client.query("COMMIT");
        return {
          decision: "duplicate",
          workType: "album",
          workId: hit.work_id,
          expressionId: hit.expression_id,
          manifestationId: hit.manifestation_id,
          trackIds: [],
          representationIds: [hit.representation_id],
          fileIds: [hit.file_id],
          title: hit.title,
        };
      }
    }

    const matchedAlbum = strong[0] ?? metaMatch[0] ?? exactRows[0];
    const isNewAlbum = !matchedAlbum;
    let albumId = matchedAlbum?.work_id;

    if (!albumId) {
      albumId = await generateUniqueAlbumId(txDb);
      const pending = pendingAlbumIdentity(albumId);
      const slug =
        (await allocateAlbumCanonicalSlug(txDb, input.albumTitle).catch(
          () => null,
        )) ?? pending.slug;
      await txDb.insert(schema.albums).values({
        id: albumId,
        slug,
        slugStatus: slug === pending.slug ? "pending" : "canonical",
        title: input.albumTitle,
        releaseDate: input.releaseDate ?? null,
      });
    }

    const expressionId = matchedAlbum?.expression_id ?? randomUUID();
    if (!matchedAlbum?.expression_id) {
      await txDb.insert(schema.creativeWorkExpressions).values({
        id: expressionId,
        workType: "album",
        workId: albumId,
      });
    }

    const manifestationId = matchedAlbum?.manifestation_id ?? randomUUID();
    if (!matchedAlbum?.manifestation_id) {
      await txDb.insert(schema.creativeWorkManifestations).values({
        id: manifestationId,
        expressionId,
        externalIdType: releaseId ? "musicbrainz_release" : null,
        externalId: releaseId ?? null,
      });
    }

    // Resolve or create artists with sorted advisory lock order
    const uniqueNames = (names: string[]) =>
      [
        ...new Map(names.map((n) => [normIdentity(n), n.trim()])).values(),
      ].filter(Boolean);
    const albumArtistNames = uniqueNames(
      input.albumArtists.length
        ? input.albumArtists
        : input.tracks.flatMap((t) => t.artists),
    );
    const allArtistNames = uniqueNames([
      ...albumArtistNames,
      ...input.tracks.flatMap((t) => t.artists),
    ]);

    for (const name of [...allArtistNames].sort((a, b) =>
      normIdentity(a).localeCompare(normIdentity(b)),
    )) {
      await txDb.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${"music-artist:" + normIdentity(name)}, 0))`,
      );
    }

    const artistIds = new Map<string, string>();
    for (const name of allArtistNames) {
      const found = await txDb
        .select()
        .from(schema.musicArtists)
        .where(sql`lower(trim(${schema.musicArtists.name})) = ${normIdentity(name)}`)
        .limit(2);
      const id = found[0]?.id ?? (await generateUniqueArtistId(txDb));
      if (!found.length) {
        await txDb
          .insert(schema.musicArtists)
          .values({ ...pendingArtistIdentity(id), name });
      }
      artistIds.set(normIdentity(name), id);
    }

    if (isNewAlbum) {
      for (const [sortOrder, name] of albumArtistNames.entries()) {
        await txDb
          .insert(schema.albumArtists)
          .values({
            id: randomUUID(),
            albumId,
            artistId: artistIds.get(normIdentity(name))!,
            sortOrder,
          })
          .onConflictDoNothing();
      }
      for (const genre of input.genres ?? []) {
        const trimmed = genre.trim();
        if (!trimmed) continue;
        await txDb
          .insert(schema.albumGenres)
          .values({ id: randomUUID(), albumId, name: trimmed })
          .onConflictDoNothing();
      }
    }

    const search = new PostgresSearchIndex(txDb);
    const trackIds: string[] = [];
    const representationIds: string[] = [];
    const fileIds: string[] = [];

    for (const track of input.tracks) {
      if (
        input.duplicateHandling !== "keep" &&
        track.file.checksum &&
        existingChecksums.has(track.file.checksum)
      ) {
        continue;
      }
      const fileId = await upsertFileRow(client, track.file);
      fileIds.push(fileId);

      const repId = randomUUID();
      representationIds.push(repId);
      await txDb.insert(schema.representations).values({
        id: repId,
        manifestationId,
        format: "audio",
        domainModule: "music",
      });
      await txDb.insert(schema.representationFiles).values({
        representationId: repId,
        fileId,
        role: "content",
        sortOrder: 0,
      });

      const trackId = randomUUID();
      trackIds.push(trackId);
      await txDb.insert(schema.musicTracks).values({
        id: trackId,
        albumId,
        representationId: repId,
        title: track.title,
        slug: await allocateTrackSlug(txDb, albumId, track.title),
        discNumber: track.discNumber ?? null,
        trackNumber: track.trackNumber ?? null,
        durationSeconds:
          typeof track.durationSeconds === "number"
            ? Math.ceil(track.durationSeconds)
            : null,
      });

      const trackArtists = uniqueNames(
        track.artists.length ? track.artists : albumArtistNames,
      );
      for (const [order, name] of trackArtists.entries()) {
        await txDb.insert(schema.trackArtists).values({
          id: randomUUID(),
          trackId,
          artistId: artistIds.get(normIdentity(name))!,
          sortOrder: order,
        });
      }

      await search.upsert({
        entityType: "track",
        entityId: trackId,
        title: track.title,
        body: trackArtists.join(" "),
      });
    }

    await txDb
      .insert(schema.libraryMemberships)
      .values({
        userId: input.userId,
        targetType: "album",
        targetId: albumId,
      })
      .onConflictDoNothing();

    const albumRow = await txDb.query.albums.findFirst({
      where: eq(schema.albums.id, albumId),
    });
    if (albumRow) {
      await search.upsert({
        entityType: "album",
        entityId: albumId,
        title: albumRow.title,
        body: allArtistNames.join(" "),
      });
    }

    await client.query("COMMIT");

    if (input.coverBytes) {
      const coverClient = await db.$client.connect();
      try {
        await attachCoverIfUnprotected(coverClient, files, {
          table: "albums",
          subjectType: "album",
          workId: albumId,
          coverBytes: input.coverBytes,
        });
      } catch {
        // Non-fatal
      } finally {
        coverClient.release();
      }
    }

    return {
      decision: isNewAlbum ? "registered" : "edition",
      workType: "album",
      workId: albumId,
      expressionId,
      manifestationId,
      trackIds,
      representationIds,
      fileIds,
      title: albumRow?.title ?? input.albumTitle,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

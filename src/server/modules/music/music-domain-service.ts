import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { NotFoundError } from "../../../shared/errors.js";
import { slugifyTitle } from "../../../shared/media-identity.js";
import {
  isQualifyingMusicPlay,
  type MusicListeningEventPublic,
  type MusicPhysicalCopyPublic,
  type MusicReleaseGroupPublic,
  type MusicReleasePrimaryType,
  type createMusicPhysicalCopySchema,
  type createReleaseGroupSchema,
  type logMusicListeningEventSchema,
} from "../../../shared/music-domain.js";
import type { TrackListItem } from "../../../shared/music.js";
import type { z } from "zod";
import { generateUniqueAlbumId } from "./identity.js";

/**
 * Music domain extensions: Release Groups, Discs, Recordings, Physical Music Holdings,
 * Qualifying Listening Events, Track Favorites, and Library Radio/Mixes.
 */
export class MusicDomainService {
  constructor(private readonly db: Database) {}

  // --- Release Groups ---

  async createReleaseGroup(
    input: z.infer<typeof createReleaseGroupSchema>,
  ): Promise<MusicReleaseGroupPublic> {
    const id = await generateUniqueAlbumId(this.db);
    const slug = `${slugifyTitle(input.title) || "release"}-${id}`;
    const [row] = await this.db
      .insert(schema.musicReleaseGroups)
      .values({
        id,
        slug,
        slugStatus: "canonical",
        title: input.title,
        primaryType: input.primaryType,
        secondaryTypesJson: input.secondaryTypes,
        firstReleaseDate: input.firstReleaseDate ?? null,
        description: input.description ?? null,
        musicbrainzReleaseGroupId: input.musicbrainzReleaseGroupId ?? null,
      })
      .returning();
    return this.toReleaseGroupPublic(row!, 0);
  }

  async getReleaseGroupDetail(ref: string) {
    const rg = await this.db.query.musicReleaseGroups.findFirst({
      where: sql`${schema.musicReleaseGroups.id} = ${ref} OR ${schema.musicReleaseGroups.slug} = ${ref}`,
    });
    if (!rg) throw new NotFoundError("Release group not found");
    const releases = await this.db
      .select()
      .from(schema.albums)
      .where(eq(schema.albums.releaseGroupId, rg.id))
      .orderBy(asc(schema.albums.releaseDate), asc(schema.albums.title));
    return {
      ...this.toReleaseGroupPublic(rg, releases.length),
      releases: releases.map((r) => ({
        id: r.id,
        slug: r.slug,
        title: r.title,
        editionLabel: r.editionLabel,
        releaseDate: r.releaseDate,
        releaseCountry: r.releaseCountry,
        mediaFormat: r.mediaFormat,
        recordLabel: r.recordLabel,
        catalogNumber: r.catalogNumber,
        coverFileId: r.coverFileId,
      })),
    };
  }

  async upsertDisc(
    albumId: string,
    input: {
      discNumber: number;
      title?: string | null;
      format?: string | null;
      trackCount?: number | null;
    },
  ) {
    const existing = await this.db.query.musicDiscs.findFirst({
      where: and(
        eq(schema.musicDiscs.albumId, albumId),
        eq(schema.musicDiscs.discNumber, input.discNumber),
      ),
    });
    if (existing) {
      const [updated] = await this.db
        .update(schema.musicDiscs)
        .set({
          title: input.title ?? existing.title,
          format: input.format ?? existing.format,
          trackCount: input.trackCount ?? existing.trackCount,
        })
        .where(eq(schema.musicDiscs.id, existing.id))
        .returning();
      return updated!;
    }
    const [inserted] = await this.db
      .insert(schema.musicDiscs)
      .values({
        id: generateId(),
        albumId,
        discNumber: input.discNumber,
        title: input.title ?? null,
        format: input.format ?? null,
        trackCount: input.trackCount ?? null,
      })
      .returning();
    return inserted!;
  }

  async findOrCreateRecording(input: {
    title: string;
    isrc?: string | null;
    durationSeconds?: number | null;
    musicbrainzRecordingId?: string | null;
    disambiguation?: string | null;
  }) {
    if (input.musicbrainzRecordingId) {
      const byMb = await this.db.query.musicRecordings.findFirst({
        where: eq(
          schema.musicRecordings.musicbrainzRecordingId,
          input.musicbrainzRecordingId,
        ),
      });
      if (byMb) return byMb;
    }
    if (input.isrc) {
      const byIsrc = await this.db.query.musicRecordings.findFirst({
        where: eq(schema.musicRecordings.isrc, input.isrc),
      });
      if (byIsrc) return byIsrc;
    }
    const [created] = await this.db
      .insert(schema.musicRecordings)
      .values({
        id: generateId(),
        title: input.title,
        isrc: input.isrc ?? null,
        durationSeconds: input.durationSeconds ?? null,
        musicbrainzRecordingId: input.musicbrainzRecordingId ?? null,
        disambiguation: input.disambiguation ?? null,
      })
      .returning();
    return created!;
  }

  // --- Physical Music Ownership (reuses shared physical_holdings & physical_copies) ---

  async listPhysicalCopies(
    userId: string,
    workType: "album" | "release_group",
    workId: string,
  ): Promise<MusicPhysicalCopyPublic[]> {
    const holding = await this.db.query.physicalHoldings.findFirst({
      where: and(
        eq(schema.physicalHoldings.userId, userId),
        eq(schema.physicalHoldings.workType, workType),
        eq(schema.physicalHoldings.workId, workId),
      ),
    });
    if (!holding) return [];
    const copies = await this.db
      .select()
      .from(schema.physicalCopies)
      .where(eq(schema.physicalCopies.holdingId, holding.id))
      .orderBy(desc(schema.physicalCopies.createdAt));
    return copies.map((c) => ({
      id: c.id,
      holdingId: c.holdingId,
      format: c.format,
      edition: c.edition,
      location: c.location,
      condition: c.condition,
      catalogNumber: c.catalogNumber,
      matrixRunout: c.matrixRunout,
      pressingCountry: c.pressingCountry,
      pressingYear: c.pressingYear,
      rpm: c.rpm,
      colorVariant: c.colorVariant,
      upcEan: c.upcEan,
      boxSetTitle: c.boxSetTitle,
      isSigned: c.isSigned,
      notes: c.notes,
      createdAt: c.createdAt.toISOString(),
    }));
  }

  async addPhysicalCopy(
    userId: string,
    workType: "album" | "release_group",
    workId: string,
    input: z.infer<typeof createMusicPhysicalCopySchema>,
  ): Promise<MusicPhysicalCopyPublic> {
    let holding = await this.db.query.physicalHoldings.findFirst({
      where: and(
        eq(schema.physicalHoldings.userId, userId),
        eq(schema.physicalHoldings.workType, workType),
        eq(schema.physicalHoldings.workId, workId),
      ),
    });
    if (!holding) {
      const [inserted] = await this.db
        .insert(schema.physicalHoldings)
        .values({
          id: generateId(),
          userId,
          workType,
          workId,
        })
        .returning();
      holding = inserted!;
    }
    const [copy] = await this.db
      .insert(schema.physicalCopies)
      .values({
        id: generateId(),
        holdingId: holding.id,
        format: input.format,
        edition: input.edition ?? null,
        location: input.location ?? null,
        condition: input.condition ?? null,
        catalogNumber: input.catalogNumber ?? null,
        matrixRunout: input.matrixRunout ?? null,
        pressingCountry: input.pressingCountry ?? null,
        pressingYear: input.pressingYear ?? null,
        rpm: input.rpm ?? null,
        colorVariant: input.colorVariant ?? null,
        upcEan: input.upcEan ?? null,
        boxSetTitle: input.boxSetTitle ?? null,
        isSigned: input.isSigned,
        notes: input.notes ?? null,
      })
      .returning();
    return {
      id: copy!.id,
      holdingId: copy!.holdingId,
      format: copy!.format,
      edition: copy!.edition,
      location: copy!.location,
      condition: copy!.condition,
      catalogNumber: copy!.catalogNumber,
      matrixRunout: copy!.matrixRunout,
      pressingCountry: copy!.pressingCountry,
      pressingYear: copy!.pressingYear,
      rpm: copy!.rpm,
      colorVariant: copy!.colorVariant,
      upcEan: copy!.upcEan,
      boxSetTitle: copy!.boxSetTitle,
      isSigned: copy!.isSigned,
      notes: copy!.notes,
      createdAt: copy!.createdAt.toISOString(),
    };
  }

  async deletePhysicalCopy(userId: string, copyId: string): Promise<void> {
    const copy = await this.db.query.physicalCopies.findFirst({
      where: eq(schema.physicalCopies.id, copyId),
    });
    if (!copy) throw new NotFoundError("Physical copy not found");
    const holding = await this.db.query.physicalHoldings.findFirst({
      where: and(
        eq(schema.physicalHoldings.id, copy.holdingId),
        eq(schema.physicalHoldings.userId, userId),
      ),
    });
    if (!holding) throw new NotFoundError("Physical copy not found");
    await this.db
      .delete(schema.physicalCopies)
      .where(eq(schema.physicalCopies.id, copyId));
  }

  // --- Qualifying Listening Events ---

  async logListeningEvent(
    userId: string,
    trackId: string,
    input: z.infer<typeof logMusicListeningEventSchema>,
  ): Promise<MusicListeningEventPublic> {
    const track = await this.db.query.musicTracks.findFirst({
      where: eq(schema.musicTracks.id, trackId),
    });
    if (!track) throw new NotFoundError("Track not found");

    const duration = input.durationSeconds ?? track.durationSeconds ?? null;
    const qualifying = isQualifyingMusicPlay(input.listenedSeconds, duration);
    const playedAt = input.playedAt ? new Date(input.playedAt) : new Date();

    const [event] = await this.db
      .insert(schema.musicListeningEvents)
      .values({
        id: generateId(),
        userId,
        trackId: track.id,
        recordingId: track.recordingId,
        albumId: track.albumId,
        listenedSeconds: input.listenedSeconds,
        durationSeconds: duration,
        qualifying,
        source: input.source,
        deviceId: input.deviceId ?? null,
        playedAt,
      })
      .returning();

    return {
      id: event!.id,
      trackId: event!.trackId,
      recordingId: event!.recordingId,
      albumId: event!.albumId,
      listenedSeconds: event!.listenedSeconds,
      durationSeconds: event!.durationSeconds,
      qualifying: event!.qualifying,
      source: event!.source,
      deviceId: event!.deviceId,
      playedAt: event!.playedAt.toISOString(),
    };
  }

  async listListeningHistory(
    userId: string,
    limit = 50,
  ): Promise<
    Array<
      MusicListeningEventPublic & {
        trackTitle: string | null;
        albumTitle: string | null;
        albumSlug: string | null;
      }
    >
  > {
    const rows = await this.db
      .select({
        event: schema.musicListeningEvents,
        trackTitle: schema.musicTracks.title,
        albumTitle: schema.albums.title,
        albumSlug: schema.albums.slug,
      })
      .from(schema.musicListeningEvents)
      .leftJoin(
        schema.musicTracks,
        eq(schema.musicListeningEvents.trackId, schema.musicTracks.id),
      )
      .leftJoin(
        schema.albums,
        eq(schema.musicListeningEvents.albumId, schema.albums.id),
      )
      .where(eq(schema.musicListeningEvents.userId, userId))
      .orderBy(desc(schema.musicListeningEvents.playedAt))
      .limit(Math.min(200, Math.max(1, limit)));

    return rows.map((r) => ({
      id: r.event.id,
      trackId: r.event.trackId,
      recordingId: r.event.recordingId,
      albumId: r.event.albumId,
      listenedSeconds: r.event.listenedSeconds,
      durationSeconds: r.event.durationSeconds,
      qualifying: r.event.qualifying,
      source: r.event.source,
      deviceId: r.event.deviceId,
      playedAt: r.event.playedAt.toISOString(),
      trackTitle: r.trackTitle ?? null,
      albumTitle: r.albumTitle ?? null,
      albumSlug: r.albumSlug ?? null,
    }));
  }

  // --- Library Radio / Instant Listening Mixes (local library, no external service required) ---

  async buildLibraryRadio(
    userId: string,
    options: {
      seedType: "genre" | "artist" | "favorites" | "recent" | "discovery";
      seed?: string;
      limit?: number;
    },
  ): Promise<TrackListItem[]> {
    const limit = Math.min(50, Math.max(1, options.limit ?? 25));
    const memberships = await this.db
      .select({ albumId: schema.libraryMemberships.targetId })
      .from(schema.libraryMemberships)
      .where(
        and(
          eq(schema.libraryMemberships.userId, userId),
          eq(schema.libraryMemberships.targetType, "album"),
        ),
      );
    let albumIds = memberships.map((m) => m.albumId);
    if (albumIds.length === 0) return [];

    if (options.seedType === "genre" && options.seed) {
      const genreMatches = await this.db
        .select({ albumId: schema.albumGenres.albumId })
        .from(schema.albumGenres)
        .where(
          and(
            inArray(schema.albumGenres.albumId, albumIds),
            sql`lower(${schema.albumGenres.name}) = lower(${options.seed})`,
          ),
        );
      albumIds = genreMatches.map((g) => g.albumId);
    } else if (options.seedType === "artist" && options.seed) {
      const artist = await this.db.query.musicArtists.findFirst({
        where: sql`${schema.musicArtists.id} = ${options.seed} OR ${schema.musicArtists.slug} = ${options.seed}`,
      });
      if (!artist) return [];
      const artistAlbums = await this.db
        .select({ albumId: schema.albumArtists.albumId })
        .from(schema.albumArtists)
        .where(
          and(
            inArray(schema.albumArtists.albumId, albumIds),
            eq(schema.albumArtists.artistId, artist.id),
          ),
        );
      albumIds = artistAlbums.map((a) => a.albumId);
    }

    if (albumIds.length === 0) return [];

    let tracks = await this.db
      .select({
        track: schema.musicTracks,
        albumTitle: schema.albums.title,
        albumSlug: schema.albums.slug,
        coverFileId: schema.albums.coverFileId,
      })
      .from(schema.musicTracks)
      .innerJoin(schema.albums, eq(schema.musicTracks.albumId, schema.albums.id))
      .where(inArray(schema.musicTracks.albumId, albumIds))
      .orderBy(sql`random()`)
      .limit(limit * 3);

    const favTracks = new Set(
      (
        await this.db
          .select({ subjectId: schema.userFavorites.subjectId })
          .from(schema.userFavorites)
          .where(
            and(
              eq(schema.userFavorites.userId, userId),
              eq(schema.userFavorites.subjectType, "track"),
            ),
          )
      ).map((f) => f.subjectId),
    );

    if (options.seedType === "favorites") {
      tracks = tracks.filter((t) => favTracks.has(t.track.id));
    } else if (options.seedType === "discovery") {
      const playedIds = new Set(
        (
          await this.db
            .select({ trackId: schema.musicListeningEvents.trackId })
            .from(schema.musicListeningEvents)
            .where(eq(schema.musicListeningEvents.userId, userId))
        )
          .map((e) => e.trackId)
          .filter((id): id is string => Boolean(id)),
      );
      const unplayed = tracks.filter((t) => !playedIds.has(t.track.id));
      if (unplayed.length > 0) tracks = unplayed;
    }

    const chosen = tracks.slice(0, limit);
    if (chosen.length === 0) return [];

    const albumArtistRows = await this.db
      .select({
        albumId: schema.albumArtists.albumId,
        name: schema.musicArtists.name,
      })
      .from(schema.albumArtists)
      .innerJoin(
        schema.musicArtists,
        eq(schema.albumArtists.artistId, schema.musicArtists.id),
      )
      .where(
        inArray(
          schema.albumArtists.albumId,
          [...new Set(chosen.map((c) => c.track.albumId))],
        ),
      );
    const artistsByAlbum = new Map<string, string[]>();
    for (const row of albumArtistRows) {
      const list = artistsByAlbum.get(row.albumId) ?? [];
      list.push(row.name);
      artistsByAlbum.set(row.albumId, list);
    }

    return chosen.map((row) => ({
      id: row.track.id,
      albumId: row.track.albumId,
      discId: row.track.discId,
      recordingId: row.track.recordingId,
      slug: row.track.slug,
      title: row.track.title,
      artistCreditText: row.track.artistCreditText,
      discNumber: row.track.discNumber,
      trackNumber: row.track.trackNumber,
      durationSeconds: row.track.durationSeconds,
      isrc: row.track.isrc,
      musicbrainzRecordingId: row.track.musicbrainzRecordingId,
      replaygainTrackGainDb: row.track.replaygainTrackGainDb,
      replaygainTrackPeak: row.track.replaygainTrackPeak,
      replaygainAlbumGainDb: row.track.replaygainAlbumGainDb,
      replaygainAlbumPeak: row.track.replaygainAlbumPeak,
      lyrics: row.track.lyrics,
      lyricsSynced: row.track.lyricsSynced,
      codec: row.track.codec,
      lossless: row.track.lossless,
      sampleRate: row.track.sampleRate,
      bitDepth: row.track.bitDepth,
      bitrateKbps: row.track.bitrateKbps,
      channels: row.track.channels,
      representationId: row.track.representationId,
      createdAt: row.track.createdAt.toISOString(),
      updatedAt: row.track.updatedAt.toISOString(),
      albumTitle: row.albumTitle,
      albumSlug: row.albumSlug,
      artists: artistsByAlbum.get(row.track.albumId) ?? [],
      favorite: favTracks.has(row.track.id),
      artworkUrl: row.coverFileId
        ? `/api/v1/files/${row.coverFileId}/content`
        : undefined,
    }));
  }

  private toReleaseGroupPublic(
    row: typeof schema.musicReleaseGroups.$inferSelect,
    releaseCount: number,
  ): MusicReleaseGroupPublic {
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      primaryType: row.primaryType as MusicReleasePrimaryType,
      secondaryTypes: row.secondaryTypesJson ?? [],
      firstReleaseDate: row.firstReleaseDate,
      description: row.description,
      coverFileId: row.coverFileId,
      musicbrainzReleaseGroupId: row.musicbrainzReleaseGroupId,
      releaseCount,
    };
  }
}

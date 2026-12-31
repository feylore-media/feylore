import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import * as schema from "../db/schema.js";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  createMusicPhysicalCopySchema,
  createReleaseGroupSchema,
  logMusicListeningEventSchema,
} from "../../shared/music-domain.js";
import {
  favoriteUpdateSchema,
  trackListQuerySchema,
} from "../../shared/music.js";
import {
  fetchLyricsFromLrclib,
  parseSyncedLrc,
} from "../modules/music/lrclib.js";
import {
  startAudioTranscodeStream,
  TRANSCODE_AUDIO_FORMATS,
  type TranscodeAudioFormat,
} from "../modules/music/transcode.js";
import {
  exportPlaylistM3u,
  exportPlaylistXspf,
  matchPlaylistEntries,
  MAX_PLAYLIST_IMPORT_BYTES,
  parseM3uPlaylist,
  parseXspfPlaylist,
} from "../modules/music/playlist-portability.js";
import { inArray } from "drizzle-orm";
import { NotFoundError, ValidationError } from "../../shared/errors.js";

export function registerMusicDomainRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  // --- Release Groups ---

  app.post("/api/v1/music/release-groups", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const body = createReleaseGroupSchema.parse(request.body);
    const data = await ctx.musicDomain.createReleaseGroup(body);
    return reply.status(201).send({ data });
  });

  app.get("/api/v1/music/release-groups/:ref", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { ref } = z.object({ ref: z.string().min(1) }).parse(request.params);
    const data = await ctx.musicDomain.getReleaseGroupDetail(ref);
    return { data };
  });

  // --- Dedicated Track Browsing ---

  app.get("/api/v1/music/tracks", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const query = trackListQuerySchema.parse(request.query);
    const data = await ctx.music.listTracksForUser(user.id, query);
    return { data: data.items, meta: { total: data.total } };
  });

  // --- Manual Album Listen (Physical-Only / Vinyl / CD / Cassette) ---

  app.post("/api/v1/music/albums/:slug/listen", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { slug } = z
      .object({ slug: z.string().min(1) })
      .parse(request.params);
    const body = z
      .object({
        playedAt: z.string().datetime().optional(),
        listenedSeconds: z.number().int().min(0).max(86400).optional(),
        source: z
          .enum(["manual", "physical", "vinyl", "cd", "cassette"])
          .default("manual"),
      })
      .parse(request.body ?? {});
    const album = await ctx.music.getAlbumByRef(slug);
    await ctx.music.ensureUserAccess(user.id, album.id);
    const tracks = await ctx.music.listTracksForAlbum(album.id);
    const totalDuration = tracks.reduce(
      (sum, t) => sum + (t.durationSeconds ?? 0),
      0,
    );
    const id = crypto.randomUUID();
    const playedAt = body.playedAt ? new Date(body.playedAt) : new Date();
    const listenedSeconds =
      body.listenedSeconds ?? (totalDuration > 0 ? totalDuration : 1800);
    await ctx.db.insert(schema.consumptionSessions).values({
      id,
      userId: user.id,
      mediaType: "music",
      workType: "album",
      workId: album.id,
      status: "ended",
      startedAt: new Date(playedAt.getTime() - listenedSeconds * 1000),
      endedAt: playedAt,
      elapsedSeconds: listenedSeconds,
      activeDurationSeconds: listenedSeconds,
      contentDurationConsumedSeconds: listenedSeconds,
      intervalPrecision: "unknown",
      completedDuringSession: true,
      sourceType: body.source,
      provenance: "observed",
      originalValuesJson: {
        albumId: album.id,
        trackId: null,
        recordingId: null,
        durationSeconds: totalDuration > 0 ? totalDuration : listenedSeconds,
        qualifying: true,
      },
    });
    return reply.status(201).send({
      data: {
        id,
        albumId: album.id,
        playedAt: playedAt.toISOString(),
        listenedSeconds,
        qualifying: true,
        source: body.source,
      },
    });
  });

  // --- Track-Level Favorites ---

  app.put("/api/v1/music/tracks/:id/favorite", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = favoriteUpdateSchema.parse(request.body);
    const track = await ctx.music.getTrack(id);
    await ctx.music.ensureUserAccess(user.id, track.albumId);
    await ctx.userState.setFavorite(user.id, "track", track.id, body.favorite);
    return { data: { trackId: track.id, favorite: body.favorite } };
  });

  // --- Qualifying Listening Events & Listening History ---

  app.post("/api/v1/music/tracks/:id/listen", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = logMusicListeningEventSchema.parse(request.body);
    const track = await ctx.music.getTrack(id);
    await ctx.music.ensureUserAccess(user.id, track.albumId);
    const data = await ctx.musicDomain.logListeningEvent(
      user.id,
      track.id,
      body,
    );
    let scrobble: Awaited<ReturnType<typeof ctx.scrobbling.dispatch>> | null =
      null;
    if (data.qualifying) {
      const album = await ctx.music.getAlbum(track.albumId);
      const artists = await ctx.music.getAlbumArtistNames(track.albumId);
      scrobble = await ctx.scrobbling.dispatch(user.id, {
        eventId: data.id,
        trackTitle: track.title,
        artistName: artists[0] ?? "Unknown Artist",
        albumName: album.title,
        durationSeconds: track.durationSeconds,
        playedAtUnix: Math.floor(new Date(data.playedAt).getTime() / 1000),
        musicbrainzRecordingId: track.musicbrainzRecordingId,
        musicbrainzReleaseId: album.musicbrainzReleaseId,
        mode: "scrobble",
      });
    }
    return reply.status(201).send({ data: { ...data, scrobble } });
  });

  app.get("/api/v1/music/listening-history", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const query = z
      .object({ limit: z.coerce.number().int().min(1).max(200).default(50) })
      .parse(request.query);
    const data = await ctx.musicDomain.listListeningHistory(
      user.id,
      query.limit,
    );
    return { data };
  });

  // --- Duplicate-Safe Playlist Entry Removal ---

  app.delete(
    "/api/v1/music/playlists/:slug/entries/:entryId",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
      const params = z
        .object({
          slug: z.string().min(1),
          entryId: z.string().uuid(),
        })
        .parse(request.params);
      await ctx.music.removePlaylistEntry(user.id, params.slug, params.entryId);
      return reply.status(204).send();
    },
  );

  // --- Physical Music Holdings (Vinyl, CD, SACD, Cassette, MiniDisc, Box Sets) ---

  app.get("/api/v1/music/albums/:slug/physical", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { slug } = z
      .object({ slug: z.string().min(1) })
      .parse(request.params);
    const album = await ctx.music.getAlbumByRef(slug);
    await ctx.music.ensureUserAccess(user.id, album.id);
    const data = await ctx.musicDomain.listPhysicalCopies(
      user.id,
      "album",
      album.id,
    );
    return { data };
  });

  app.post("/api/v1/music/albums/:slug/physical", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { slug } = z
      .object({ slug: z.string().min(1) })
      .parse(request.params);
    const album = await ctx.music.getAlbumByRef(slug);
    await ctx.music.ensureUserAccess(user.id, album.id);
    const body = createMusicPhysicalCopySchema.parse(request.body);
    const data = await ctx.musicDomain.addPhysicalCopy(
      user.id,
      "album",
      album.id,
      body,
    );
    return reply.status(201).send({ data });
  });

  app.delete(
    "/api/v1/music/physical/copies/:copyId",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
      const { copyId } = z
        .object({ copyId: z.string().uuid() })
        .parse(request.params);
      await ctx.musicDomain.deletePhysicalCopy(user.id, copyId);
      return reply.status(204).send();
    },
  );

  // --- Track Lyrics (Local + Manual Edit + Optional LRCLIB Lookup) ---

  app.get("/api/v1/music/tracks/:id/lyrics", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const track = await ctx.music.getTrack(id);
    await ctx.music.ensureUserAccess(user.id, track.albumId);
    return {
      data: {
        trackId: track.id,
        lyrics: track.lyrics ?? null,
        lyricsSynced: track.lyricsSynced,
        lines:
          track.lyrics && track.lyricsSynced
            ? parseSyncedLrc(track.lyrics)
            : [],
      },
    };
  });

  app.put("/api/v1/music/tracks/:id/lyrics", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        lyrics: z
          .string()
          .max(256 * 1024)
          .nullable(),
        lyricsSynced: z.boolean().optional(),
      })
      .parse(request.body);
    const track = await ctx.music.getTrack(id);
    await ctx.music.ensureUserAccess(user.id, track.albumId);
    const synced =
      body.lyricsSynced ??
      Boolean(
        body.lyrics && /\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/.test(body.lyrics),
      );
    await ctx.db
      .update(schema.musicTracks)
      .set({
        lyrics: body.lyrics,
        lyricsSynced: synced,
        updatedAt: new Date(),
      })
      .where(eq(schema.musicTracks.id, track.id));
    return {
      data: {
        trackId: track.id,
        lyrics: body.lyrics,
        lyricsSynced: synced,
        lines: body.lyrics && synced ? parseSyncedLrc(body.lyrics) : [],
      },
    };
  });

  app.post("/api/v1/music/tracks/:id/lyrics/fetch", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({ overwrite: z.boolean().default(false) })
      .parse(request.body ?? {});
    const track = await ctx.music.getTrack(id);
    await ctx.music.ensureUserAccess(user.id, track.albumId);
    if (track.lyrics && !body.overwrite) {
      return {
        data: {
          fetched: false,
          lyrics: track.lyrics,
          lyricsSynced: track.lyricsSynced,
          lines: track.lyricsSynced ? parseSyncedLrc(track.lyrics) : [],
        },
      };
    }
    const album = await ctx.music.getAlbum(track.albumId);
    const artists = await ctx.music.getAlbumArtistNames(track.albumId);
    const result = await fetchLyricsFromLrclib({
      trackName: track.title,
      artistName: artists[0] ?? "",
      albumName: album.title,
      durationSeconds: track.durationSeconds,
    });
    if (!result) {
      return {
        data: { fetched: false, lyrics: null, lyricsSynced: false, lines: [] },
      };
    }
    await ctx.db
      .update(schema.musicTracks)
      .set({
        lyrics: result.lyrics,
        lyricsSynced: result.lyricsSynced,
        updatedAt: new Date(),
      })
      .where(eq(schema.musicTracks.id, track.id));
    return {
      data: {
        fetched: true,
        lyrics: result.lyrics,
        lyricsSynced: result.lyricsSynced,
        lines: result.lyricsSynced ? parseSyncedLrc(result.lyrics) : [],
      },
    };
  });

  // --- Track Streaming (Direct Play + Optional Bounded FFmpeg Audio Transcode) ---

  app.get("/api/v1/music/tracks/:id/stream", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const query = z
      .object({
        format: z.enum(["raw", ...TRANSCODE_AUDIO_FORMATS]).default("raw"),
        bitrate: z.coerce.number().int().min(64).max(320).optional(),
        start: z.coerce.number().min(0).optional(),
      })
      .parse(request.query);

    const track = await ctx.music.getTrack(id);
    await ctx.music.ensureUserAccess(user.id, track.albumId);
    if (!track.representationId) {
      throw new NotFoundError("Track has no digital audio file");
    }
    const links = await ctx.representations.listFilesForRepresentation(
      track.representationId,
    );
    const fileId = links[0]?.fileId;
    if (!fileId) throw new NotFoundError("Audio file not found");
    const file = await ctx.files.getFile(fileId);

    if (query.format !== "raw") {
      const adapter = ctx.files.getStorageService().get(file.storageLocationId);
      const absPath = await adapter.resolve(file.relativePath);
      const handle = await startAudioTranscodeStream({
        sourcePath: absPath,
        format: query.format as TranscodeAudioFormat,
        bitrateKbps: query.bitrate,
        startSeconds: query.start,
      });
      if (handle) {
        request.raw.once("close", () => handle.cancel());
        return reply
          .header("Content-Type", handle.contentType)
          .send(handle.stream);
      }
    }

    const { stream } = await ctx.files.getStream(fileId);
    return reply
      .header("Content-Type", file.mediaType ?? "audio/mpeg")
      .header("Content-Length", String(file.size))
      .send(stream);
  });

  // --- M3U / M3U8 & XSPF Playlist Portability ---

  app.get("/api/v1/music/playlists/:slug/export", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { slug } = z
      .object({ slug: z.string().min(1) })
      .parse(request.params);
    const { format } = z
      .object({ format: z.enum(["m3u", "xspf"]).default("m3u") })
      .parse(request.query);
    const detail = await ctx.music.getPlaylistDetail(user.id, slug);
    if (format === "xspf") {
      return reply
        .header("Content-Type", "application/xspf+xml; charset=utf-8")
        .header(
          "Content-Disposition",
          `attachment; filename="${detail.slug}.xspf"`,
        )
        .send(exportPlaylistXspf(detail));
    }
    return reply
      .header("Content-Type", "audio/x-mpegurl; charset=utf-8")
      .header(
        "Content-Disposition",
        `attachment; filename="${detail.slug}.m3u8"`,
      )
      .send(exportPlaylistM3u(detail));
  });

  app.post("/api/v1/music/playlists/import", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const body = z
      .object({
        name: z.string().trim().min(1).max(200),
        format: z.enum(["m3u", "xspf"]),
        content: z.string().min(1).max(MAX_PLAYLIST_IMPORT_BYTES),
      })
      .parse(request.body);

    const parsed =
      body.format === "xspf"
        ? parseXspfPlaylist(body.content)
        : parseM3uPlaylist(body.content);
    if (parsed.length === 0) {
      throw new ValidationError("Playlist contains no readable track entries");
    }

    const memberships = await ctx.libraryMembership.listForUser(
      user.id,
      "album",
    );
    const albumIds = memberships.map((m) => m.targetId);
    const libraryTracks = albumIds.length
      ? await ctx.db
          .select({
            track: schema.musicTracks,
            albumTitle: schema.albums.title,
            albumSlug: schema.albums.slug,
          })
          .from(schema.musicTracks)
          .innerJoin(
            schema.albums,
            eq(schema.musicTracks.albumId, schema.albums.id),
          )
          .where(inArray(schema.musicTracks.albumId, albumIds))
      : [];

    const albumArtistRows = albumIds.length
      ? await ctx.db
          .select({
            albumId: schema.albumArtists.albumId,
            name: schema.musicArtists.name,
          })
          .from(schema.albumArtists)
          .innerJoin(
            schema.musicArtists,
            eq(schema.albumArtists.artistId, schema.musicArtists.id),
          )
          .where(inArray(schema.albumArtists.albumId, albumIds))
      : [];
    const artistsByAlbum = new Map<string, string[]>();
    for (const row of albumArtistRows) {
      const list = artistsByAlbum.get(row.albumId) ?? [];
      list.push(row.name);
      artistsByAlbum.set(row.albumId, list);
    }

    const candidates = libraryTracks.map((row) => ({
      ...row.track,
      createdAt: row.track.createdAt.toISOString(),
      updatedAt: row.track.updatedAt.toISOString(),
      albumTitle: row.albumTitle,
      albumSlug: row.albumSlug,
      artists: artistsByAlbum.get(row.track.albumId) ?? [],
    }));

    const { matchedTrackIds, unmatched } = matchPlaylistEntries(
      parsed,
      candidates,
    );
    const createdId = await ctx.music.createPlaylist(user.id, {
      name: body.name,
    });
    const plRow = await ctx.db.query.musicPlaylists.findFirst({
      where: eq(schema.musicPlaylists.id, createdId),
    });
    if (!plRow) throw new NotFoundError("Created playlist not found");
    for (const tid of matchedTrackIds) {
      await ctx.music.addTrackToPlaylist(user.id, plRow.slug, tid);
    }
    const detail = await ctx.music.getPlaylistDetail(user.id, plRow.slug);
    return reply.status(201).send({
      data: {
        playlist: detail,
        matchedCount: matchedTrackIds.length,
        unmatchedCount: unmatched.length,
        unmatched: unmatched.slice(0, 100),
      },
    });
  });

  // --- Library Radio & Instant Mixes ---

  app.get("/api/v1/music/radio", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const query = z
      .object({
        seedType: z
          .enum(["genre", "artist", "favorites", "recent", "discovery"])
          .default("discovery"),
        seed: z.string().max(200).optional(),
        limit: z.coerce.number().int().min(1).max(50).default(25),
      })
      .parse(request.query);
    const data = await ctx.musicDomain.buildLibraryRadio(user.id, query);
    return { data };
  });
}

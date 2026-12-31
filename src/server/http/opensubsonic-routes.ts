import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../context.js";
import * as schema from "../db/schema.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { createClientAppCredentialSchema } from "../../shared/music-domain.js";
import {
  startAudioTranscodeStream,
  TRANSCODE_AUDIO_FORMATS,
  type TranscodeAudioFormat,
} from "../modules/music/transcode.js";
import { parseSyncedLrc } from "../modules/music/lrclib.js";
import { generateId } from "../security/crypto.js";

const SUBSONIC_VERSION = "1.16.1";
const SERVER_TYPE = "feylore";
const SERVER_VERSION = "0.1.2";

function escapeXml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function jsonToSubsonicXml(tagName: string, obj: unknown): string {
  if (obj === null || obj === undefined) return "";
  if (Array.isArray(obj)) {
    return obj.map((item) => jsonToSubsonicXml(tagName, item)).join("");
  }
  if (typeof obj !== "object") {
    return `<${tagName}>${escapeXml(obj)}</${tagName}>`;
  }
  const attrs: string[] = [];
  const children: string[] = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "object") {
      children.push(jsonToSubsonicXml(k, v));
    } else {
      attrs.push(`${k}="${escapeXml(v)}"`);
    }
  }
  const attrStr = attrs.length ? ` ${attrs.join(" ")}` : "";
  if (children.length === 0) return `<${tagName}${attrStr}/>`;
  return `<${tagName}${attrStr}>${children.join("")}</${tagName}>`;
}

function sendSubsonic(
  reply: FastifyReply,
  format: string,
  payload: Record<string, unknown>,
  status: "ok" | "failed" = "ok",
) {
  const envelope: Record<string, unknown> = {
    status,
    version: SUBSONIC_VERSION,
    type: SERVER_TYPE,
    serverVersion: SERVER_VERSION,
    openSubsonic: true,
    ...payload,
  };
  if (format === "json") {
    return reply
      .type("application/json; charset=utf-8")
      .send({ "subsonic-response": envelope });
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<subsonic-response xmlns="http://subsonic.org/restapi" status="${status}" version="${SUBSONIC_VERSION}" type="${SERVER_TYPE}" serverVersion="${SERVER_VERSION}" openSubsonic="true">${Object.entries(
    payload,
  )
    .map(([k, v]) => jsonToSubsonicXml(k, v))
    .join("")}</subsonic-response>`;
  return reply.type("application/xml; charset=utf-8").send(xml);
}

function sendSubsonicError(
  reply: FastifyReply,
  format: string,
  code: number,
  message: string,
) {
  return sendSubsonic(reply, format, { error: { code, message } }, "failed");
}

function readParams(
  request: FastifyRequest,
): Record<string, string | string[]> {
  const q = (request.query ?? {}) as Record<string, string | string[]>;
  const b =
    request.body && typeof request.body === "object"
      ? (request.body as Record<string, string | string[]>)
      : {};
  return { ...q, ...b };
}

function firstParam(
  params: Record<string, string | string[]>,
  key: string,
): string | undefined {
  const v = params[key];
  if (Array.isArray(v)) return v[0];
  return typeof v === "string" ? v : undefined;
}

function allParams(
  params: Record<string, string | string[]>,
  key: string,
): string[] {
  const v = params[key];
  if (Array.isArray(v)) return v.filter((x) => typeof x === "string");
  return typeof v === "string" ? [v] : [];
}

export function registerOpenSubsonicRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  // --- Per-User Revocable OpenSubsonic Client App Credentials ---

  app.get("/api/v1/account/client-credentials", async (request) => {
    const user = requireAuth(request);
    const data = await ctx.clientCredentials.listForUser(user.id);
    return { data };
  });

  app.post("/api/v1/account/client-credentials", async (request, reply) => {
    const user = requireAuth(request);
    const body = createClientAppCredentialSchema.parse(request.body);
    if (body.clientType === "opds") {
      if (
        !user.permissions.has(PERMISSIONS.BOOKS_READ) &&
        !user.permissions.has(PERMISSIONS.COMICS_READ)
      ) {
        ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
      }
    }
    reply.header("Cache-Control", "no-store");
    const data = await ctx.clientCredentials.createForUser(
      user.id,
      body.clientLogin,
      body,
    );
    return reply.status(201).send({ data });
  });

  app.delete(
    "/api/v1/account/client-credentials/:id",
    async (request, reply) => {
      const user = requireAuth(request);
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      await ctx.clientCredentials.revokeForUser(user.id, id);
      return reply.status(204).send();
    },
  );

  // --- OpenSubsonic / Subsonic /rest/* API ---

  async function resolveOpenSubsonicUser(
    params: Record<string, string | string[]>,
  ) {
    const verified = await ctx.clientCredentials.verifyOpenSubsonic({
      u: firstParam(params, "u"),
      t: firstParam(params, "t"),
      s: firstParam(params, "s"),
      p: firstParam(params, "p"),
    });
    if (!verified) return null;
    const user = await ctx.db.query.users.findFirst({
      where: eq(schema.users.id, verified.userId),
    });
    if (!user || user.disabledAt) return null;
    const perms = await ctx.authz.loadUserPermissions(user.id);
    if (!perms.has(PERMISSIONS.MUSIC_READ)) return null;
    return {
      id: user.id,
      displayName: user.displayName,
      permissions: perms,
    };
  }

  async function handleRest(request: FastifyRequest, reply: FastifyReply) {
    const rawEndpoint = (request.params as { endpoint: string }).endpoint ?? "";
    const endpoint = rawEndpoint.replace(/\.view$/i, "");
    const params = readParams(request);
    const format = (firstParam(params, "f") ?? "xml").toLowerCase();

    const user = await resolveOpenSubsonicUser(params);
    if (!user) {
      return sendSubsonicError(
        reply,
        format,
        40,
        "Wrong username or client app password",
      );
    }

    switch (endpoint) {
      case "ping":
        return sendSubsonic(reply, format, {});

      case "getLicense":
        return sendSubsonic(reply, format, {
          license: { valid: true, email: `${user.id}@feylore.local` },
        });

      case "getOpenSubsonicExtensions":
        return sendSubsonic(reply, format, {
          openSubsonicExtensions: [
            { name: "transcodeOffset", versions: [1] },
            { name: "songLyrics", versions: [1] },
          ],
        });

      case "getMusicFolders":
        return sendSubsonic(reply, format, {
          musicFolders: {
            musicFolder: [{ id: 1, name: "Feylore Music Library" }],
          },
        });

      case "getArtists":
      case "getIndexes": {
        const res = await ctx.music.listArtistsForUser(user.id, {
          sort: "name",
          order: "asc",
          limit: 100,
        });
        const grouped = new Map<string, Array<Record<string, unknown>>>();
        for (const a of res.items) {
          const letter = (a.name[0] ?? "#").toUpperCase();
          const key = /^[A-Z]$/.test(letter) ? letter : "#";
          const bucket = grouped.get(key) ?? [];
          bucket.push({
            id: a.id,
            name: a.name,
            ...(a.coverFileId ? { coverArt: a.coverFileId } : {}),
            ...(a.musicbrainzArtistId
              ? { musicBrainzId: a.musicbrainzArtistId }
              : {}),
          });
          grouped.set(key, bucket);
        }
        const index = [...grouped.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([name, artist]) => ({ name, artist }));
        if (endpoint === "getIndexes") {
          return sendSubsonic(reply, format, {
            indexes: { lastModified: Date.now(), index },
          });
        }
        return sendSubsonic(reply, format, {
          artists: { index },
        });
      }

      case "getArtist": {
        const id = firstParam(params, "id");
        if (!id) return sendSubsonicError(reply, format, 10, "Missing id");
        try {
          const detail = await ctx.music.getArtistDetail(id, user.id);
          return sendSubsonic(reply, format, {
            artist: {
              id: detail.id,
              name: detail.name,
              albumCount: detail.albums.length,
              album: detail.albums.map((al) => ({
                id: al.id,
                name: al.title,
                artist: al.artists.join(", "),
                songCount: al.trackCount,
                year: al.releaseDate
                  ? Number(al.releaseDate.slice(0, 4)) || undefined
                  : undefined,
                ...(al.coverFileId ? { coverArt: al.coverFileId } : {}),
                created: al.createdAt,
              })),
            },
          });
        } catch {
          return sendSubsonicError(reply, format, 70, "Artist not found");
        }
      }

      case "getAlbum": {
        const id = firstParam(params, "id");
        if (!id) return sendSubsonicError(reply, format, 10, "Missing id");
        try {
          await ctx.music.ensureUserAccess(user.id, id);
          const detail = await ctx.music.getAlbumDetail(id, user.id);
          return sendSubsonic(reply, format, {
            album: {
              id: detail.id,
              name: detail.title,
              artist: detail.artists.map((a) => a.name).join(", "),
              artistId: detail.artists[0]?.id,
              songCount: detail.tracks.length,
              year: detail.releaseDate
                ? Number(detail.releaseDate.slice(0, 4)) || undefined
                : undefined,
              genre: detail.genres[0],
              ...(detail.coverFileId ? { coverArt: detail.coverFileId } : {}),
              created: detail.createdAt,
              song: detail.tracks.map((tr) => ({
                id: tr.id,
                parent: detail.id,
                albumId: detail.id,
                title: tr.title,
                album: detail.title,
                artist: tr.artists.join(", "),
                track: tr.trackNumber ?? undefined,
                discNumber: tr.discNumber ?? 1,
                duration: tr.durationSeconds ?? undefined,
                bitRate: tr.bitrateKbps ?? undefined,
                samplingRate: tr.sampleRate ?? undefined,
                bitDepth: tr.bitDepth ?? undefined,
                channelCount: tr.channels ?? undefined,
                ...(detail.coverFileId ? { coverArt: detail.coverFileId } : {}),
                ...(tr.favorite ? { starred: tr.updatedAt } : {}),
                isDir: false,
                type: "music",
              })),
            },
          });
        } catch {
          return sendSubsonicError(reply, format, 70, "Album not found");
        }
      }

      case "getSong": {
        const id = firstParam(params, "id");
        if (!id) return sendSubsonicError(reply, format, 10, "Missing id");
        try {
          const track = await ctx.music.getTrack(id);
          await ctx.music.ensureUserAccess(user.id, track.albumId);
          const album = await ctx.music.getAlbum(track.albumId);
          const artists = await ctx.music.getAlbumArtistNames(track.albumId);
          return sendSubsonic(reply, format, {
            song: {
              id: track.id,
              parent: album.id,
              albumId: album.id,
              title: track.title,
              album: album.title,
              artist: artists.join(", "),
              track: track.trackNumber ?? undefined,
              discNumber: track.discNumber ?? 1,
              duration: track.durationSeconds ?? undefined,
              bitRate: track.bitrateKbps ?? undefined,
              ...(album.coverFileId ? { coverArt: album.coverFileId } : {}),
              isDir: false,
              type: "music",
            },
          });
        } catch {
          return sendSubsonicError(reply, format, 70, "Song not found");
        }
      }

      case "getAlbumList":
      case "getAlbumList2": {
        const listType = firstParam(params, "type") ?? "newest";
        const size = Math.min(
          100,
          Math.max(1, Number(firstParam(params, "size") ?? 20)),
        );
        const sort =
          listType === "alphabeticalByName"
            ? "title"
            : listType === "alphabeticalByArtist"
              ? "artist"
              : "addedAt";
        const order =
          listType === "alphabeticalByName" ||
          listType === "alphabeticalByArtist"
            ? "asc"
            : "desc";
        const res = await ctx.music.listAlbumsForUser(user.id, {
          favorite: listType === "starred" ? true : undefined,
          sort,
          order,
          limit: size,
        });
        const albums = res.items.map((al) => ({
          id: al.id,
          name: al.title,
          title: al.title,
          artist: al.artists.join(", "),
          songCount: al.trackCount,
          year: al.releaseDate
            ? Number(al.releaseDate.slice(0, 4)) || undefined
            : undefined,
          genre: al.genres[0],
          ...(al.coverFileId ? { coverArt: al.coverFileId } : {}),
          created: al.createdAt,
        }));
        const key = endpoint === "getAlbumList2" ? "albumList2" : "albumList";
        return sendSubsonic(reply, format, { [key]: { album: albums } });
      }

      case "getRandomSongs": {
        const size = Math.min(
          50,
          Math.max(1, Number(firstParam(params, "size") ?? 20)),
        );
        const genre = firstParam(params, "genre");
        const tracks = await ctx.musicDomain.buildLibraryRadio(user.id, {
          seedType: genre ? "genre" : "discovery",
          seed: genre,
          limit: size,
        });
        return sendSubsonic(reply, format, {
          randomSongs: {
            song: tracks.map((tr) => ({
              id: tr.id,
              albumId: tr.albumId,
              title: tr.title,
              album: tr.albumTitle,
              artist: tr.artists.join(", "),
              duration: tr.durationSeconds ?? undefined,
              track: tr.trackNumber ?? undefined,
              isDir: false,
              type: "music",
            })),
          },
        });
      }

      case "getGenres": {
        const genres = await ctx.music.listGenresForUser(user.id);
        return sendSubsonic(reply, format, {
          genres: {
            genre: genres.map((name) => ({
              value: name,
              songCount: 0,
              albumCount: 0,
            })),
          },
        });
      }

      case "getStarred":
      case "getStarred2": {
        const [favAlbums, favTrackIds] = await Promise.all([
          ctx.music.listAlbumsForUser(user.id, {
            favorite: true,
            sort: "title",
            order: "asc",
            limit: 100,
          }),
          ctx.userState.favoriteIds(user.id, "track"),
        ]);
        const trackIds = [...favTrackIds];
        const trackRows = trackIds.length
          ? await ctx.db
              .select()
              .from(schema.musicTracks)
              .where(inArray(schema.musicTracks.id, trackIds))
          : [];
        const key = endpoint === "getStarred2" ? "starred2" : "starred";
        return sendSubsonic(reply, format, {
          [key]: {
            album: favAlbums.items.map((al) => ({
              id: al.id,
              name: al.title,
              artist: al.artists.join(", "),
              songCount: al.trackCount,
              ...(al.coverFileId ? { coverArt: al.coverFileId } : {}),
            })),
            song: trackRows.map((tr) => ({
              id: tr.id,
              albumId: tr.albumId,
              title: tr.title,
              duration: tr.durationSeconds ?? undefined,
              isDir: false,
              type: "music",
            })),
          },
        });
      }

      case "search3": {
        const q = (firstParam(params, "query") ?? "")
          .replace(/^"|"$/g, "")
          .trim();
        const [artistsRes, albumsRes] = await Promise.all([
          ctx.music.listArtistsForUser(user.id, {
            q,
            sort: "name",
            order: "asc",
            limit: 20,
          }),
          ctx.music.listAlbumsForUser(user.id, {
            q,
            favorite: undefined,
            sort: "title",
            order: "asc",
            limit: 20,
          }),
        ]);
        const albumIds = albumsRes.items.map((a) => a.id);
        const tracks = albumIds.length
          ? await ctx.db
              .select()
              .from(schema.musicTracks)
              .where(inArray(schema.musicTracks.albumId, albumIds))
              .limit(20)
          : [];
        return sendSubsonic(reply, format, {
          searchResult3: {
            artist: artistsRes.items.map((a) => ({ id: a.id, name: a.name })),
            album: albumsRes.items.map((al) => ({
              id: al.id,
              name: al.title,
              artist: al.artists.join(", "),
              songCount: al.trackCount,
              ...(al.coverFileId ? { coverArt: al.coverFileId } : {}),
            })),
            song: tracks.map((tr) => ({
              id: tr.id,
              albumId: tr.albumId,
              title: tr.title,
              duration: tr.durationSeconds ?? undefined,
              isDir: false,
              type: "music",
            })),
          },
        });
      }

      case "getPlaylists": {
        const playlists = await ctx.music.listPlaylistsForUser(user.id);
        return sendSubsonic(reply, format, {
          playlists: {
            playlist: playlists.map((p) => ({
              id: p.id,
              name: p.name,
              owner: user.displayName,
              songCount: p.trackCount,
              created: p.createdAt,
              changed: p.updatedAt,
            })),
          },
        });
      }

      case "getPlaylist": {
        const id = firstParam(params, "id");
        if (!id) return sendSubsonicError(reply, format, 10, "Missing id");
        const row = await ctx.db.query.musicPlaylists.findFirst({
          where: and(
            eq(schema.musicPlaylists.id, id),
            eq(schema.musicPlaylists.userId, user.id),
          ),
        });
        if (!row)
          return sendSubsonicError(reply, format, 70, "Playlist not found");
        const detail = await ctx.music.getPlaylistDetail(user.id, row.slug);
        return sendSubsonic(reply, format, {
          playlist: {
            id: detail.id,
            name: detail.name,
            owner: user.displayName,
            songCount: detail.tracks.length,
            created: detail.createdAt,
            changed: detail.updatedAt,
            entry: detail.tracks.map((tr) => ({
              id: tr.id,
              albumId: tr.albumId,
              title: tr.title,
              album: tr.albumTitle,
              artist: tr.artists.join(", "),
              duration: tr.durationSeconds ?? undefined,
              isDir: false,
              type: "music",
            })),
          },
        });
      }

      case "createPlaylist": {
        if (!user.permissions.has(PERMISSIONS.MUSIC_WRITE)) {
          return sendSubsonicError(reply, format, 50, "Permission denied");
        }
        const name = firstParam(params, "name")?.trim();
        if (!name) return sendSubsonicError(reply, format, 10, "Missing name");
        const songIds = allParams(params, "songId");
        const createdId = await ctx.music.createPlaylist(user.id, { name });
        const createdPl = await ctx.db.query.musicPlaylists.findFirst({
          where: eq(schema.musicPlaylists.id, createdId),
        });
        if (!createdPl) {
          return sendSubsonicError(
            reply,
            format,
            0,
            "Failed to create playlist",
          );
        }
        for (const sid of songIds) {
          await ctx.music
            .addTrackToPlaylist(user.id, createdPl.slug, sid)
            .catch(() => {});
        }
        const detail = await ctx.music.getPlaylistDetail(
          user.id,
          createdPl.slug,
        );
        return sendSubsonic(reply, format, {
          playlist: {
            id: detail.id,
            name: detail.name,
            owner: user.displayName,
            songCount: detail.tracks.length,
          },
        });
      }

      case "updatePlaylist": {
        if (!user.permissions.has(PERMISSIONS.MUSIC_WRITE)) {
          return sendSubsonicError(reply, format, 50, "Permission denied");
        }
        const playlistId = firstParam(params, "playlistId");
        if (!playlistId)
          return sendSubsonicError(reply, format, 10, "Missing playlistId");
        const pl = await ctx.db.query.musicPlaylists.findFirst({
          where: and(
            eq(schema.musicPlaylists.id, playlistId),
            eq(schema.musicPlaylists.userId, user.id),
          ),
        });
        if (!pl)
          return sendSubsonicError(reply, format, 70, "Playlist not found");
        const name = firstParam(params, "name");
        if (name) {
          await ctx.music.updatePlaylist(user.id, pl.slug, { name });
        }
        for (const sid of allParams(params, "songIdToAdd")) {
          await ctx.music
            .addTrackToPlaylist(user.id, pl.slug, sid)
            .catch(() => {});
        }
        const removeIndices = allParams(params, "songIndexToRemove")
          .map(Number)
          .filter((n) => Number.isInteger(n) && n >= 0);
        if (removeIndices.length > 0) {
          const entries = await ctx.db
            .select({ id: schema.musicPlaylistTracks.id })
            .from(schema.musicPlaylistTracks)
            .where(eq(schema.musicPlaylistTracks.playlistId, pl.id))
            .orderBy(asc(schema.musicPlaylistTracks.position));
          for (const idx of removeIndices) {
            const target = entries[idx];
            if (target) {
              await ctx.music.removePlaylistEntry(user.id, pl.slug, target.id);
            }
          }
        }
        return sendSubsonic(reply, format, {});
      }

      case "deletePlaylist": {
        if (!user.permissions.has(PERMISSIONS.MUSIC_WRITE)) {
          return sendSubsonicError(reply, format, 50, "Permission denied");
        }
        const id = firstParam(params, "id");
        if (!id) return sendSubsonicError(reply, format, 10, "Missing id");
        const pl = await ctx.db.query.musicPlaylists.findFirst({
          where: and(
            eq(schema.musicPlaylists.id, id),
            eq(schema.musicPlaylists.userId, user.id),
          ),
        });
        if (!pl)
          return sendSubsonicError(reply, format, 70, "Playlist not found");
        await ctx.music.deletePlaylist(user.id, pl.slug);
        return sendSubsonic(reply, format, {});
      }

      case "star":
      case "unstar": {
        const favorite = endpoint === "star";
        for (const id of allParams(params, "id")) {
          await ctx.userState.setFavorite(user.id, "track", id, favorite);
        }
        for (const albumId of allParams(params, "albumId")) {
          await ctx.userState.setFavorite(user.id, "album", albumId, favorite);
        }
        return sendSubsonic(reply, format, {});
      }

      case "setRating": {
        const id = firstParam(params, "id");
        const rating = Number(firstParam(params, "rating"));
        if (!id || !Number.isFinite(rating) || rating < 0 || rating > 5) {
          return sendSubsonicError(reply, format, 10, "Invalid id or rating");
        }
        const subjectType = /^[a-z0-9]{6}$/.test(id) ? "album" : "track";
        if (rating === 0) {
          await ctx.userRatings.clearRating(user.id, subjectType, id);
        } else {
          await ctx.userRatings.saveSimpleRating(user.id, subjectType, id, {
            mode: "simple",
            scale: "5_star_whole",
            value: Math.round(rating),
          });
        }
        return sendSubsonic(reply, format, {});
      }

      case "scrobble": {
        const id = firstParam(params, "id");
        if (!id) return sendSubsonicError(reply, format, 10, "Missing id");
        const submission = firstParam(params, "submission") !== "false";
        try {
          const track = await ctx.music.getTrack(id);
          await ctx.music.ensureUserAccess(user.id, track.albumId);
          const album = await ctx.music.getAlbum(track.albumId);
          const artists = await ctx.music.getAlbumArtistNames(track.albumId);
          if (submission) {
            const timeMs = Number(firstParam(params, "time"));
            const playedAt =
              Number.isFinite(timeMs) && timeMs > 0
                ? new Date(timeMs).toISOString()
                : undefined;
            const ev = await ctx.musicDomain.logListeningEvent(
              user.id,
              track.id,
              {
                listenedSeconds: track.durationSeconds ?? 240,
                durationSeconds: track.durationSeconds ?? undefined,
                source: "opensubsonic",
                playedAt,
              },
            );
            if (ev.qualifying) {
              await ctx.scrobbling.dispatch(user.id, {
                eventId: ev.id,
                trackTitle: track.title,
                artistName: artists[0] ?? "Unknown Artist",
                albumName: album.title,
                durationSeconds: track.durationSeconds,
                playedAtUnix: Math.floor(
                  new Date(ev.playedAt).getTime() / 1000,
                ),
                musicbrainzRecordingId: track.musicbrainzRecordingId,
                musicbrainzReleaseId: album.musicbrainzReleaseId,
                mode: "scrobble",
              });
            }
          } else {
            await ctx.scrobbling.dispatch(user.id, {
              trackTitle: track.title,
              artistName: artists[0] ?? "Unknown Artist",
              albumName: album.title,
              durationSeconds: track.durationSeconds,
              playedAtUnix: Math.floor(Date.now() / 1000),
              musicbrainzRecordingId: track.musicbrainzRecordingId,
              musicbrainzReleaseId: album.musicbrainzReleaseId,
              mode: "now_playing",
            });
          }
          return sendSubsonic(reply, format, {});
        } catch {
          return sendSubsonicError(reply, format, 70, "Song not found");
        }
      }

      case "getLyricsBySongId": {
        const id = firstParam(params, "id");
        if (!id) return sendSubsonicError(reply, format, 10, "Missing id");
        try {
          const track = await ctx.music.getTrack(id);
          await ctx.music.ensureUserAccess(user.id, track.albumId);
          const artists = await ctx.music.getAlbumArtistNames(track.albumId);
          if (!track.lyrics) {
            return sendSubsonic(reply, format, {
              lyricsList: { structuredLyrics: [] },
            });
          }
          const lines = track.lyricsSynced
            ? parseSyncedLrc(track.lyrics).map((l) => ({
                start: Math.round(l.timeSeconds * 1000),
                value: l.text,
              }))
            : track.lyrics.split(/\r?\n/).map((value) => ({ value }));
          return sendSubsonic(reply, format, {
            lyricsList: {
              structuredLyrics: [
                {
                  displayArtist: artists.join(", "),
                  displayTitle: track.title,
                  lang: "und",
                  synced: track.lyricsSynced,
                  line: lines,
                },
              ],
            },
          });
        } catch {
          return sendSubsonicError(reply, format, 70, "Song not found");
        }
      }

      case "getCoverArt": {
        const id = firstParam(params, "id");
        if (!id) return sendSubsonicError(reply, format, 10, "Missing id");
        try {
          let fileId = id;
          if (/^[a-z0-9]{6}$/.test(id)) {
            await ctx.music.ensureUserAccess(user.id, id);
            const album = await ctx.music.getAlbum(id);
            if (!album.coverFileId) {
              return sendSubsonicError(
                reply,
                format,
                70,
                "Cover art not found",
              );
            }
            fileId = album.coverFileId;
          }
          const file = await ctx.files.getFile(fileId);
          const { stream } = await ctx.files.getStream(fileId);
          return reply
            .header("Content-Type", file.mediaType ?? "image/jpeg")
            .header("Cache-Control", "private, max-age=3600")
            .send(stream);
        } catch {
          return sendSubsonicError(reply, format, 70, "Cover art not found");
        }
      }

      case "stream":
      case "download": {
        const id = firstParam(params, "id");
        if (!id) return sendSubsonicError(reply, format, 10, "Missing id");
        try {
          const track = await ctx.music.getTrack(id);
          await ctx.music.ensureUserAccess(user.id, track.albumId);
          if (!track.representationId) {
            return sendSubsonicError(
              reply,
              format,
              70,
              "Track has no digital file",
            );
          }
          const links = await ctx.representations.listFilesForRepresentation(
            track.representationId,
          );
          const fileId = links[0]?.fileId;
          if (!fileId) {
            return sendSubsonicError(reply, format, 70, "Audio file not found");
          }
          const file = await ctx.files.getFile(fileId);
          const reqFmt = firstParam(params, "format")?.toLowerCase();
          const maxBitRate = Number(firstParam(params, "maxBitRate") ?? 0);
          const timeOffset = Number(firstParam(params, "timeOffset") ?? 0);

          if (
            endpoint === "stream" &&
            reqFmt &&
            reqFmt !== "raw" &&
            (TRANSCODE_AUDIO_FORMATS as readonly string[]).includes(reqFmt)
          ) {
            const adapter = ctx.files
              .getStorageService()
              .get(file.storageLocationId);
            const absPath = await adapter.resolve(file.relativePath);
            const handle = await startAudioTranscodeStream({
              sourcePath: absPath,
              format: reqFmt as TranscodeAudioFormat,
              bitrateKbps: maxBitRate > 0 ? maxBitRate : undefined,
              startSeconds: timeOffset > 0 ? timeOffset : undefined,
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
        } catch {
          return sendSubsonicError(reply, format, 70, "Audio file not found");
        }
      }

      default:
        return sendSubsonicError(
          reply,
          format,
          0,
          `Unsupported OpenSubsonic endpoint: ${endpoint}`,
        );
    }
  }

  app.get("/rest/:endpoint", handleRest);
  app.post("/rest/:endpoint", handleRest);
}

// Keep unused generateId reference clean if needed in future extensions
void generateId;

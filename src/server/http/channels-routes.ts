import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "../../shared/errors.js";
import {
  FEYLORE_CHANNEL_KINDS,
  createChannelAnnouncementSchema,
  createFeyloreChannelSchema,
  muteChannelUserSchema,
  postChannelChatMessageSchema,
  replaceChannelBlocksSchema,
  setChannelManualOverrideSchema,
  updateFeyloreChannelSchema,
  upsertChannelMemberSchema,
} from "../../shared/live-tv-channels.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import type { AppContext } from "../context.js";
import * as schema from "../db/schema.js";
import type { AuthUser } from "../modules/authorization/service.js";
import { requireAuth } from "./auth-hooks.js";

function extractIptvClientCredentials(
  request: FastifyRequest,
): { username: string; password: string } | null {
  const authHeader = request.headers.authorization;
  if (authHeader?.toLowerCase().startsWith("basic ")) {
    try {
      const decoded = Buffer.from(
        authHeader.slice(6).trim(),
        "base64",
      ).toString("utf8");
      const colon = decoded.indexOf(":");
      if (colon > 0) {
        return {
          username: decoded.slice(0, colon),
          password: decoded.slice(colon + 1),
        };
      }
    } catch {
      // fall through
    }
  }
  const q = request.query as Record<string, unknown> | undefined;
  if (
    q &&
    typeof q.u === "string" &&
    typeof q.p === "string" &&
    q.u.trim() &&
    q.p.trim()
  ) {
    return { username: q.u.trim(), password: q.p.trim() };
  }
  return null;
}

async function authenticateIptvClient(
  request: FastifyRequest,
  ctx: AppContext,
): Promise<{ user: AuthUser; username: string; password: string }> {
  const creds = extractIptvClientCredentials(request);
  if (!creds) {
    throw new UnauthorizedError("IPTV client app credentials required");
  }
  const verified = await ctx.clientCredentials.verifyClientPassword(
    "iptv",
    creds.username,
    creds.password,
  );
  if (!verified) {
    throw new UnauthorizedError("Invalid or revoked IPTV client credentials");
  }

  const userRow = await ctx.db.query.users.findFirst({
    where: eq(schema.users.id, verified.userId),
  });
  if (!userRow || userRow.disabledAt) {
    throw new UnauthorizedError("User account disabled or unavailable");
  }

  const [permissions, roleNames] = await Promise.all([
    ctx.authz.loadUserPermissions(userRow.id),
    ctx.authz.loadUserRoleNames(userRow.id),
  ]);

  return {
    user: {
      id: userRow.id,
      email: userRow.email,
      displayName: userRow.displayName,
      discriminator: userRow.discriminator,
      profileHandle: userRow.profileHandle,
      locale: userRow.locale,
      permissions,
      roleNames,
      sessionId: `iptv:${verified.credentialId}`,
    },
    username: creds.username,
    password: creds.password,
  };
}

function resolveRequestBaseUrl(
  request: FastifyRequest,
  ctx: AppContext,
): string {
  const proto =
    (request.headers["x-forwarded-proto"] as string | undefined)
      ?.split(",")[0]
      ?.trim() ||
    request.protocol ||
    "http";
  const host =
    (request.headers["x-forwarded-host"] as string | undefined)
      ?.split(",")[0]
      ?.trim() || request.headers.host;
  if (host) {
    return `${proto}://${host}`;
  }
  return (ctx.config.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

export async function registerChannelsRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  const channels = ctx.feyloreChannels;

  // --- Browse, Discover & Collective Programming Guide ---

  app.get("/api/v1/channels", async (request) => {
    const user = requireAuth(request);
    const query = z
      .object({
        scope: z
          .enum(["discover", "following", "mine", "all_visible"])
          .default("discover"),
        clubId: z.string().uuid().optional(),
        q: z.string().trim().max(200).optional(),
        channelKind: z.enum(FEYLORE_CHANNEL_KINDS).optional(),
      })
      .parse(request.query);

    const list = await channels.listChannels(user, query);
    return { data: list };
  });

  app.get("/api/v1/channels/guide", async (request) => {
    const user = requireAuth(request);
    const query = z
      .object({
        start: z.string().datetime().optional(),
        end: z.string().datetime().optional(),
        scope: z
          .enum(["all_visible", "following", "mine"])
          .default("all_visible"),
        channelKind: z.enum(FEYLORE_CHANNEL_KINDS).optional(),
      })
      .parse(request.query);

    const guide = await channels.getCollectiveGuide(user, query);
    return { data: guide };
  });

  // --- Studio Picker Sources (Authorized Shelves, Orders, Playlists, Shows, Albums & Media Items) ---

  app.get("/api/v1/channels/studio/sources", async (request) => {
    const user = requireAuth(request);

    const [
      shelves,
      orders,
      playlists,
      clubs,
      movieMemberships,
      showMemberships,
      albumMemberships,
      liveGuide,
    ] = await Promise.all([
      ctx.db
        .select({
          id: schema.shelves.id,
          name: schema.shelves.name,
          visibility: schema.shelves.visibility,
        })
        .from(schema.shelves)
        .where(
          or(
            eq(schema.shelves.ownerUserId, user.id),
            eq(schema.shelves.visibility, "shared"),
            eq(schema.shelves.visibility, "collaborative"),
          ),
        )
        .orderBy(asc(schema.shelves.name))
        .limit(100),
      ctx.db
        .select({
          id: schema.mediaOrders.id,
          revNum: schema.mediaOrders.currentRevisionNumber,
        })
        .from(schema.mediaOrders)
        .where(
          and(
            eq(schema.mediaOrders.ownerUserId, user.id),
            isNull(schema.mediaOrders.archivedAt),
          ),
        )
        .limit(100),
      ctx.db
        .select({
          id: schema.musicPlaylists.id,
          name: schema.musicPlaylists.name,
        })
        .from(schema.musicPlaylists)
        .where(eq(schema.musicPlaylists.userId, user.id))
        .orderBy(asc(schema.musicPlaylists.name))
        .limit(100),
      ctx.clubs.listAccessible(user),
      user.permissions.has(PERMISSIONS.MOVIES_READ)
        ? ctx.libraryMembership.listForUser(user.id, "movie")
        : Promise.resolve([]),
      user.permissions.has(PERMISSIONS.TV_READ)
        ? ctx.libraryMembership.listForUser(user.id, "show")
        : Promise.resolve([]),
      user.permissions.has(PERMISSIONS.MUSIC_READ)
        ? ctx.libraryMembership.listForUser(user.id, "album")
        : Promise.resolve([]),
      user.permissions.has(PERMISSIONS.TV_READ)
        ? ctx.liveTv.getGuideWindow(user.id, { limit: 100 }, new Set())
        : Promise.resolve(null),
    ]);

    const orderNames: Array<{ id: string; name: string }> = [];
    for (const o of orders) {
      const rev = await ctx.db.query.mediaOrderRevisions.findFirst({
        where: and(
          eq(schema.mediaOrderRevisions.orderId, o.id),
          eq(schema.mediaOrderRevisions.revisionNumber, o.revNum),
        ),
      });
      if (rev) orderNames.push({ id: o.id, name: rev.name });
    }

    const movieIds = movieMemberships.map((m) => m.targetId).slice(0, 150);
    const movies =
      movieIds.length > 0
        ? await ctx.db
            .select({
              id: schema.movies.id,
              title: schema.movies.title,
              runtimeSeconds: schema.movies.runtimeSeconds,
            })
            .from(schema.movies)
            .where(inArray(schema.movies.id, movieIds))
            .orderBy(asc(schema.movies.title))
        : [];

    const showIds = showMemberships.map((m) => m.targetId).slice(0, 100);
    const shows =
      showIds.length > 0
        ? await ctx.db
            .select({
              id: schema.tvShows.id,
              title: schema.tvShows.title,
            })
            .from(schema.tvShows)
            .where(inArray(schema.tvShows.id, showIds))
            .orderBy(asc(schema.tvShows.title))
        : [];

    const episodes =
      showIds.length > 0
        ? await ctx.db
            .select({
              id: schema.tvEpisodes.id,
              title: schema.tvEpisodes.title,
              episodeNumber: schema.tvEpisodes.episodeNumber,
              seasonNumber: schema.tvSeasons.seasonNumber,
              showTitle: schema.tvShows.title,
              runtimeSeconds: schema.tvEpisodes.runtimeSeconds,
            })
            .from(schema.tvEpisodes)
            .innerJoin(
              schema.tvShows,
              eq(schema.tvShows.id, schema.tvEpisodes.showId),
            )
            .innerJoin(
              schema.tvSeasons,
              eq(schema.tvSeasons.id, schema.tvEpisodes.seasonId),
            )
            .where(inArray(schema.tvEpisodes.showId, showIds))
            .orderBy(
              asc(schema.tvShows.title),
              asc(schema.tvSeasons.seasonNumber),
              asc(schema.tvEpisodes.episodeNumber),
            )
            .limit(200)
        : [];

    const albumIds = albumMemberships.map((m) => m.targetId).slice(0, 100);
    const albums =
      albumIds.length > 0
        ? await ctx.db
            .select({
              id: schema.albums.id,
              title: schema.albums.title,
            })
            .from(schema.albums)
            .where(inArray(schema.albums.id, albumIds))
            .orderBy(asc(schema.albums.title))
        : [];

    const tracks =
      albumIds.length > 0
        ? await ctx.db
            .select({
              id: schema.musicTracks.id,
              title: schema.musicTracks.title,
              albumTitle: schema.albums.title,
              durationSeconds: schema.musicTracks.durationSeconds,
            })
            .from(schema.musicTracks)
            .innerJoin(
              schema.albums,
              eq(schema.albums.id, schema.musicTracks.albumId),
            )
            .where(inArray(schema.musicTracks.albumId, albumIds))
            .orderBy(
              asc(schema.albums.title),
              asc(schema.musicTracks.discNumber),
              asc(schema.musicTracks.trackNumber),
            )
            .limit(250)
        : [];

    return {
      data: {
        shelves,
        orders: orderNames,
        playlists,
        clubs: clubs.map((c) => ({ id: c.id, name: c.name })),
        shows,
        albums,
        movies,
        episodes: episodes.map((e) => ({
          id: e.id,
          label: `${e.showTitle} · S${String(e.seasonNumber).padStart(2, "0")}E${String(e.episodeNumber).padStart(2, "0")} — ${e.title}`,
          runtimeSeconds: e.runtimeSeconds,
        })),
        tracks: tracks.map((t) => ({
          id: t.id,
          label: `${t.title} — ${t.albumTitle}`,
          durationSeconds: t.durationSeconds,
        })),
        liveChannels: (liveGuide?.channels ?? []).map((lc) => ({
          id: lc.id,
          name: lc.name,
          mediaKind: lc.mediaKind,
        })),
      },
    };
  });

  // --- Channel CRUD & Studio ---

  app.post("/api/v1/channels", async (request, reply) => {
    const user = requireAuth(request);
    const body = createFeyloreChannelSchema.parse(request.body);
    const created = await channels.createChannel(user, body);
    reply.status(201);
    return { data: created };
  });

  app.get("/api/v1/channels/:slug", async (request) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const detail = await channels.getChannelPublic(slug, user);
    return { data: detail };
  });

  app.patch("/api/v1/channels/:slug", async (request) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const body = updateFeyloreChannelSchema.parse(request.body);
    const updated = await channels.updateChannel(slug, user, body);
    return { data: updated };
  });

  app.delete("/api/v1/channels/:slug", async (request) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    await channels.deleteChannel(slug, user);
    return { data: { ok: true } };
  });

  app.get("/api/v1/channels/:slug/tune-in", async (request) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const tuneIn = await channels.tuneIn(slug, user);
    return { data: tuneIn };
  });

  app.get("/api/v1/channels/:slug/studio", async (request) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const studio = await channels.getStudioDetail(slug, user);
    return { data: studio };
  });

  app.put("/api/v1/channels/:slug/blocks", async (request) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const body = replaceChannelBlocksSchema.parse(request.body);
    const studio = await channels.replaceBlocks(slug, user, body);
    return { data: studio };
  });

  app.put("/api/v1/channels/:slug/override", async (request) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const body = setChannelManualOverrideSchema.parse(request.body);
    const studio = await channels.setManualOverride(slug, user, body);
    return { data: studio };
  });

  app.delete("/api/v1/channels/:slug/override", async (request) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const studio = await channels.setManualOverride(slug, user, null);
    return { data: studio };
  });

  app.put("/api/v1/channels/:slug/follow", async (request) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const body = z
      .object({
        following: z.boolean().optional(),
        favorite: z.boolean().optional(),
      })
      .parse(request.body);
    const state = await channels.setFollowState(slug, user, body);
    return { data: state };
  });

  app.put("/api/v1/channels/:slug/members", async (request) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const body = upsertChannelMemberSchema.parse(request.body);
    await channels.upsertMember(slug, user, body);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/channels/:slug/members/:userId", async (request) => {
    const user = requireAuth(request);
    const { slug, userId } = z
      .object({ slug: z.string().min(1).max(160), userId: z.string().uuid() })
      .parse(request.params);
    await channels.removeMember(slug, user, userId);
    return { data: { ok: true } };
  });

  app.post("/api/v1/channels/:slug/announcements", async (request, reply) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const body = createChannelAnnouncementSchema.parse(request.body);
    const created = await channels.createAnnouncement(slug, user, body);
    reply.status(201);
    return { data: created };
  });

  app.delete(
    "/api/v1/channels/:slug/announcements/:announcementId",
    async (request) => {
      const user = requireAuth(request);
      const { slug, announcementId } = z
        .object({
          slug: z.string().min(1).max(160),
          announcementId: z.string().uuid(),
        })
        .parse(request.params);
      await channels.deleteAnnouncement(slug, announcementId, user);
      return { data: { ok: true } };
    },
  );

  // --- Moderated Chat & Realtime SSE Room ---

  app.get("/api/v1/channels/:slug/chat", async (request) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const messages = await channels.listChatMessages(slug, user);
    return { data: messages };
  });

  app.post("/api/v1/channels/:slug/chat", async (request, reply) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const body = postChannelChatMessageSchema.parse(request.body);
    const message = await channels.postChatMessage(slug, user, body.body);
    reply.status(201);
    return { data: message };
  });

  app.delete("/api/v1/channels/:slug/chat/:messageId", async (request) => {
    const user = requireAuth(request);
    const { slug, messageId } = z
      .object({
        slug: z.string().min(1).max(160),
        messageId: z.string().uuid(),
      })
      .parse(request.params);
    await channels.deleteChatMessage(slug, messageId, user);
    return { data: { ok: true } };
  });

  app.post("/api/v1/channels/:slug/mute/:userId", async (request) => {
    const user = requireAuth(request);
    const { slug, userId } = z
      .object({
        slug: z.string().min(1).max(160),
        userId: z.string().uuid(),
      })
      .parse(request.params);
    const body = muteChannelUserSchema.parse(request.body);
    await channels.muteUserInChannel(slug, userId, body.durationMinutes, user);
    return { data: { ok: true } };
  });

  app.get("/api/v1/channels/:slug/events", async (request, reply) => {
    const user = requireAuth(request);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const channel = await channels.requireChannelView(slug, user);

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const subId = randomUUID();
    let unsubscribe: () => void = () => {};
    try {
      unsubscribe = ctx.channelRealtime.subscribe(
        channel.id,
        user.id,
        subId,
        res,
        user.sessionId,
      );
    } catch (err) {
      res.end();
      throw err;
    }

    request.raw.on("close", () => {
      unsubscribe();
    });
  });

  // --- External IPTV Client Interoperability (Revocable App Passwords Only) ---

  const handleM3uExport = async (
    request: FastifyRequest,
    reply: import("fastify").FastifyReply,
  ) => {
    const auth = await authenticateIptvClient(request, ctx);
    const baseUrl = resolveRequestBaseUrl(request, ctx);
    const m3u = await channels.generateIptvM3uExport({
      viewer: auth.user,
      baseUrl,
      username: auth.username,
      token: auth.password,
    });
    reply.header("Content-Type", "audio/x-mpegurl; charset=utf-8");
    reply.header("Cache-Control", "no-store");
    return reply.send(m3u);
  };

  app.get("/api/iptv/channels.m3u", handleM3uExport);
  app.get("/api/iptv/channels.m3u8", handleM3uExport);

  app.get("/api/iptv/xmltv.xml", async (request, reply) => {
    const auth = await authenticateIptvClient(request, ctx);
    const xml = await channels.generateIptvXmltvExport(auth.user);
    reply.header("Content-Type", "application/xml; charset=utf-8");
    reply.header("Cache-Control", "no-store");
    return reply.send(xml);
  });

  app.get("/api/iptv/stream/feylore/:slug", async (request, reply) => {
    const auth = await authenticateIptvClient(request, ctx);
    const { slug } = z
      .object({ slug: z.string().min(1).max(160) })
      .parse(request.params);
    const tune = await channels.tuneIn(slug, auth.user);
    if (!tune.nowPlaying || !tune.nowPlaying.authorized) {
      throw new ForbiddenError(
        "Current scheduled slot is unavailable or outside your authorized library",
      );
    }
    const manifest = tune.nowPlaying.playbackManifest;
    const primarySource = manifest?.sources[0];
    if (!manifest || !primarySource) {
      throw new NotFoundError("No playable stream for current scheduled slot");
    }

    // If current item is a Live TV relay, serve its rewritten IPTV HLS manifest directly
    if (
      tune.nowPlaying.workType === "live_tv_channel" &&
      tune.nowPlaying.workId
    ) {
      const baseUrl = resolveRequestBaseUrl(request, ctx);
      const authQuery = `u=${encodeURIComponent(auth.username)}&p=${encodeURIComponent(auth.password)}`;
      reply.redirect(
        `${baseUrl}/api/iptv/stream/livetv/${encodeURIComponent(tune.nowPlaying.workId)}?${authQuery}`,
      );
      return;
    }

    // Local Feylore media file: verify file access and stream directly from storage
    const fileMatch = primarySource.url.match(
      /^\/api\/v1\/files\/([^/]+)\/content$/,
    );
    if (fileMatch?.[1]) {
      const fileId = fileMatch[1];
      await ctx.files.requireLibraryAccess(auth.user.id, fileId);
      const { file, stream } = await ctx.files.getStream(fileId);
      reply.header(
        "Content-Type",
        file.mediaType ?? primarySource.mimeType ?? "application/octet-stream",
      );
      reply.header("Cache-Control", "no-store");
      reply.header(
        "X-Feylore-Program-Offset-Seconds",
        String(tune.nowPlaying.offsetSeconds),
      );
      return reply.send(stream);
    }

    throw new NotFoundError(
      "Stream format not exportable to external IPTV client",
    );
  });

  app.get("/api/iptv/stream/livetv/:channelId", async (request, reply) => {
    const auth = await authenticateIptvClient(request, ctx);
    ctx.authz.require(auth.user, PERMISSIONS.TV_READ);
    const { channelId } = z
      .object({ channelId: z.string().uuid() })
      .parse(request.params);
    const ch = await ctx.liveTv.getChannel(channelId, auth.user.id);
    const authQuery = `u=${encodeURIComponent(auth.username)}&p=${encodeURIComponent(auth.password)}`;

    if (
      ch.streamFormat === "audio" ||
      (ch.mediaKind === "audio" && ch.streamFormat !== "hls")
    ) {
      const abort = new AbortController();
      const opened = await ctx.liveTv.openProxiedAudioStream(
        channelId,
        auth.user.id,
        abort.signal,
      );
      request.raw.on("close", () => {
        abort.abort();
        opened.release();
      });
      reply.header("Content-Type", opened.contentType);
      reply.header("Cache-Control", "no-store");
      const stream = Readable.fromWeb(
        opened.response.body as import("node:stream/web").ReadableStream,
      );
      stream.on("end", opened.release);
      stream.on("error", opened.release);
      return reply.send(stream);
    }

    const rawRewritten = await ctx.liveTv.fetchProxiedHlsEntryManifest(
      channelId,
      auth.user.id,
    );
    const baseUrl = resolveRequestBaseUrl(request, ctx);
    const iptvManifest = rawRewritten.replace(
      /\/api\/v1\/tv\/live\/channels\/([^/]+)\/hls-resource\?token=([^\s"]+)/g,
      `${baseUrl}/api/iptv/stream/livetv/$1/hls-resource?token=$2&${authQuery}`,
    );
    reply.header("Content-Type", "application/vnd.apple.mpegurl");
    reply.header("Cache-Control", "no-store");
    return reply.send(iptvManifest);
  });

  app.get(
    "/api/iptv/stream/livetv/:channelId/hls-resource",
    async (request, reply) => {
      const auth = await authenticateIptvClient(request, ctx);
      ctx.authz.require(auth.user, PERMISSIONS.TV_READ);
      const { channelId } = z
        .object({ channelId: z.string().uuid() })
        .parse(request.params);
      const { token } = z
        .object({ token: z.string().min(10).max(4096) })
        .parse(request.query);
      const abort = new AbortController();
      request.raw.on("close", () => abort.abort());
      const res = await ctx.liveTv.fetchProxiedHlsNestedResource(
        channelId,
        token,
        auth.user.id,
        abort.signal,
      );
      if (res.kind === "manifest") {
        const baseUrl = resolveRequestBaseUrl(request, ctx);
        const authQuery = `u=${encodeURIComponent(auth.username)}&p=${encodeURIComponent(auth.password)}`;
        const iptvBody = res.body.replace(
          /\/api\/v1\/tv\/live\/channels\/([^/]+)\/hls-resource\?token=([^\s"]+)/g,
          `${baseUrl}/api/iptv/stream/livetv/$1/hls-resource?token=$2&${authQuery}`,
        );
        reply.header("Content-Type", "application/vnd.apple.mpegurl");
        reply.header("Cache-Control", "no-store");
        return reply.send(iptvBody);
      }
      reply.header("Content-Type", res.contentType);
      reply.header("Cache-Control", "no-store");
      if (!res.response.body) return reply.send(Buffer.alloc(0));
      return reply.send(
        Readable.fromWeb(
          res.response.body as import("node:stream/web").ReadableStream,
        ),
      );
    },
  );
}

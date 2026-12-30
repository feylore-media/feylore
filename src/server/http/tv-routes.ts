import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { inArray } from "drizzle-orm";
import type { AppContext } from "../context.js";
import { registerEntityRelationshipRoutes } from "./relationship-routes.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { NotFoundError } from "../../shared/errors.js";
import * as schema from "../db/schema.js";
import {
  tvShowListQuerySchema,
  createTvShowSchema,
  updateTvShowSchema,
  createTvSeasonSchema,
  tvImportSchema,
  favoriteUpdateSchema,
  ratingUpdateSchema,
  createLiveTvPlaylistSchema,
  updateLiveTvPlaylistSchema,
  createLiveTvChannelSchema,
  updateLiveTvChannelSchema,
} from "../../shared/tv.js";
import {
  liveTvGuideQuerySchema,
  liveTvSearchQuerySchema,
  logLiveConsumptionSchema,
  testLiveTvSourceSchema,
} from "../../shared/live-tv-channels.js";

export async function registerTvRoutes(app: FastifyInstance, ctx: AppContext) {
  const liveTv = ctx.liveTv;

  async function showFromSlug(userId: string, slug: string) {
    const show = await ctx.tv.getShowByRef(slug);
    await ctx.tv.ensureUserAccess(userId, show.id);
    return show;
  }

  async function seasonFromNumber(showId: string, seasonNumber: number) {
    const seasons = await ctx.tv.listSeasonsForShow(showId);
    const season = seasons.find((s) => s.seasonNumber === seasonNumber);
    if (!season) throw new NotFoundError("TV season not found");
    return season;
  }

  app.get("/api/v1/tv/shows", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const query = tvShowListQuerySchema.parse(request.query);
    const result = await ctx.tv.listShowsForUser(user.id, query);
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor ?? null, prevCursor: null },
    };
  });

  app.post("/api/v1/tv/shows", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_WRITE);
    const body = createTvShowSchema.parse(request.body);
    const id = await ctx.tv.createShow(body);
    await ctx.libraryMembership.ensureWorkMembership(user.id, "show", id);
    const show = await ctx.tv.getShow(id);
    reply.status(201);
    return { data: ctx.tv.toShowPublic(show) };
  });

  app.get("/api/v1/tv/genres", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const memberships = await ctx.libraryMembership.listForUser(
      user.id,
      "show",
    );
    if (memberships.length === 0) return { data: [] };
    const showIds = memberships.map((m) => m.targetId);
    const rows = await ctx.db
      .select({ name: schema.tvGenres.name })
      .from(schema.tvGenres)
      .where(inArray(schema.tvGenres.showId, showIds));
    return {
      data: [...new Set(rows.map((r) => r.name))].sort((a, b) =>
        a.localeCompare(b),
      ),
    };
  });

  app.post("/api/v1/tv/import", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_WRITE);
    const body = tvImportSchema.parse(request.body);
    const items = await ctx.intake.importIndexedFileIds(
      user.id,
      body.targetLibraryId,
      body.fileIds,
    );
    reply.status(200);
    return { data: { items } };
  });

  function liveTvActor(user: ReturnType<typeof requireAuth>) {
    return {
      userId: user.id,
      canManageInstance: ctx.authz.can(user, PERMISSIONS.TV_WRITE),
    };
  }

  app.get("/api/v1/tv/live/guide", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const query = liveTvGuideQuerySchema.parse(request.query);
    const favorites = await ctx.userState.favoriteIds(
      user.id,
      "live_tv_channel",
    );
    const guide = await liveTv.getGuideWindow(user.id, query, favorites);
    return { data: guide };
  });

  app.get("/api/v1/tv/live/search", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const query = liveTvSearchQuerySchema.parse(request.query);
    const results = await liveTv.searchProgramsAndChannels(
      user.id,
      query.q,
      query.limit,
    );
    return { data: results };
  });

  app.post("/api/v1/tv/live/sources/test", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const body = testLiveTvSourceSchema.parse(request.body);
    const result = await liveTv.testSource(body);
    return { data: result };
  });

  app.post("/api/v1/tv/live/consumption", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const body = logLiveConsumptionSchema.parse(request.body);
    if (body.sourceType === "feylore_channel") {
      await ctx.feyloreChannels.requireChannelViewById(body.sourceId, user);
    }
    const result = await liveTv.logConsumptionEvent(user.id, body);
    return { data: result };
  });

  app.get("/api/v1/tv/live/playlists", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const playlists = await liveTv.listPlaylists(liveTvActor(user));
    return { data: playlists };
  });

  app.post("/api/v1/tv/live/playlists", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const body = createLiveTvPlaylistSchema.parse(request.body);
    if (body.visibility !== "personal") {
      ctx.authz.require(user, PERMISSIONS.TV_WRITE);
    }
    const actor = liveTvActor(user);
    const id = await liveTv.createPlaylist(body, actor);
    const playlist = await liveTv.getPlaylist(id, user.id);
    reply.status(201);
    return { data: playlist };
  });

  app.get("/api/v1/tv/live/playlists/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const playlist = await liveTv.getPlaylist(id, user.id);
    return { data: playlist };
  });

  app.patch("/api/v1/tv/live/playlists/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = updateLiveTvPlaylistSchema.parse(request.body);
    await liveTv.updatePlaylist(id, body, liveTvActor(user));
    return { data: { ok: true } };
  });

  app.delete("/api/v1/tv/live/playlists/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await liveTv.deletePlaylist(id, liveTvActor(user));
    return { data: { ok: true } };
  });

  app.post("/api/v1/tv/live/playlists/:id/sync", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const channelCount = await liveTv.syncPlaylist(id, liveTvActor(user));
    reply.status(202);
    return { data: { channelCount } };
  });

  app.get("/api/v1/tv/live/playlists/:id/channels", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const [channels, favorites] = await Promise.all([
      liveTv.listChannels(id, user.id),
      ctx.userState.favoriteIds(user.id, "live_tv_channel"),
    ]);
    return {
      data: channels.map((channel) => ({
        ...channel,
        favorite: favorites.has(channel.id),
      })),
    };
  });

  app.post("/api/v1/tv/live/playlists/:id/channels", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = createLiveTvChannelSchema.parse(request.body);
    const channelId = await liveTv.createChannel(id, body, liveTvActor(user));
    const channel = await liveTv.getChannel(channelId, user.id);
    reply.status(201);
    return { data: channel };
  });

  app.get("/api/v1/tv/live/channels/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const channel = await liveTv.getChannel(id, user.id);
    const favorite = await ctx.userState.getFavorite(
      user.id,
      "live_tv_channel",
      id,
    );
    return { data: { ...channel, favorite } };
  });

  app.put("/api/v1/tv/live/channels/:id/favorite", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { favorite } = favoriteUpdateSchema.parse(request.body);
    await liveTv.getChannel(id, user.id);
    await ctx.userState.setFavorite(user.id, "live_tv_channel", id, favorite);
    return { data: { favorite } };
  });

  app.patch("/api/v1/tv/live/channels/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = updateLiveTvChannelSchema.parse(request.body);
    await liveTv.updateChannel(id, body, liveTvActor(user));
    return { data: { ok: true } };
  });

  app.delete("/api/v1/tv/live/channels/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await liveTv.deleteChannel(id, liveTvActor(user));
    return { data: { ok: true } };
  });

  app.get("/api/v1/tv/live/channels/:id/logo", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { buffer, contentType } = await liveTv.getProxiedChannelLogo(
      id,
      user.id,
    );
    reply.header("Content-Type", contentType);
    reply.header("Cache-Control", "private, max-age=1800");
    return reply.send(buffer);
  });

  app.get("/api/v1/tv/live/channels/:id/playback", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const manifest = await liveTv.getPlaybackManifest(id, user.id);
    return { data: manifest };
  });

  app.get(
    "/api/v1/tv/live/channels/:id/programs/:programId/catchup",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.TV_READ);
      const { id, programId } = z
        .object({ id: z.string().uuid(), programId: z.string().uuid() })
        .parse(request.params);
      const manifest = await liveTv.getCatchupPlaybackManifest(
        id,
        programId,
        user.id,
      );
      return { data: manifest };
    },
  );

  app.get("/api/v1/tv/live/channels/:id/hls.m3u8", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const manifest = await liveTv.fetchProxiedHlsEntryManifest(id, user.id);
    reply.header("Content-Type", "application/vnd.apple.mpegurl");
    reply.header("Cache-Control", "no-store");
    return reply.send(manifest);
  });

  app.get(
    "/api/v1/tv/live/channels/:id/hls-resource",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.TV_READ);
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const { token } = z
        .object({ token: z.string().min(10).max(4096) })
        .parse(request.query);
      const abort = new AbortController();
      request.raw.on("close", () => abort.abort());
      const res = await liveTv.fetchProxiedHlsNestedResource(
        id,
        token,
        user.id,
        abort.signal,
      );
      if (res.kind === "manifest") {
        reply.header("Content-Type", "application/vnd.apple.mpegurl");
        reply.header("Cache-Control", "no-store");
        return reply.send(res.body);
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

  app.get(
    "/api/v1/tv/live/channels/:id/audio-stream",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.TV_READ);
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const abort = new AbortController();
      const opened = await liveTv.openProxiedAudioStream(
        id,
        user.id,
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
    },
  );

  app.get(
    "/api/v1/tv/live/channels/:id/remux/index.m3u8",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.TV_READ);
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const manifest = await liveTv.getRemuxManifest(id, user.id);
      reply.header("Content-Type", "application/vnd.apple.mpegurl");
      reply.header("Cache-Control", "no-store");
      return reply.send(manifest);
    },
  );

  app.get(
    "/api/v1/tv/live/channels/:id/remux/:sessionId/:segmentName",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.TV_READ);
      const { id, sessionId, segmentName } = z
        .object({
          id: z.string().uuid(),
          sessionId: z.string().uuid(),
          segmentName: z.string().max(64),
        })
        .parse(request.params);
      const bytes = await liveTv.getRemuxSegmentBytes(
        id,
        sessionId,
        segmentName,
        user.id,
      );
      reply.header("Content-Type", "video/mp2t");
      reply.header("Cache-Control", "no-store");
      return reply.send(bytes);
    },
  );

  app.get("/api/v1/tv/episodes/:id/next", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z
      .object({ id: z.string().regex(/^[a-z0-9]{6}$/) })
      .parse(request.params);
    const episode = await ctx.tv.getEpisodeById(id);
    await ctx.tv.ensureUserAccess(user.id, episode.showId);
    const detail = await ctx.tv.getEpisodeDetail(episode.showId, id, user.id);
    const next = detail.nextEpisode;
    if (!next) return { data: null };
    const rep = await ctx.tv.getPrimaryRepresentationId(
      next.episodeId,
      user.id,
    );
    if (!rep) return { data: null };
    return { data: await ctx.playback.getPlaybackManifest(user.id, rep) };
  });

  app.get("/api/v1/tv/episodes/:id/playback", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { id } = z
      .object({ id: z.string().regex(/^[a-z0-9]{6}$/) })
      .parse(request.params);
    const episode = await ctx.tv.getEpisodeById(id);
    await ctx.tv.ensureUserAccess(user.id, episode.showId);
    const representationId = await ctx.tv.getPrimaryRepresentationId(
      episode.id,
      user.id,
    );
    if (!representationId) {
      throw new NotFoundError("No playback representation");
    }
    const manifest = await ctx.playback.getPlaybackManifest(
      user.id,
      representationId,
    );
    return { data: manifest };
  });

  app.get("/api/v1/tv/shows/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { slug } = request.params as { slug: string };
    const show = await showFromSlug(user.id, slug);
    const detail = await ctx.tv.getShowDetail(show.id, user.id);
    return { data: detail };
  });

  app.patch("/api/v1/tv/shows/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_WRITE);
    const { slug } = request.params as { slug: string };
    const show = await showFromSlug(user.id, slug);
    const body = updateTvShowSchema.parse(request.body);
    const { genres, ...update } = body;
    await ctx.tv.updateShow(show.id, update);
    if (genres) await ctx.tv.setGenres(show.id, genres);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/tv/shows/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_WRITE);
    const { slug } = request.params as { slug: string };
    const show = await showFromSlug(user.id, slug);
    await ctx.tv.deleteShow(show.id);
    return { data: { ok: true } };
  });

  app.post("/api/v1/tv/shows/:slug/membership", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_WRITE);
    const { slug } = request.params as { slug: string };
    const show = await ctx.tv.getShowByRef(slug);
    await ctx.libraryMembership.ensureWorkMembership(user.id, "show", show.id);
    reply.status(201);
    return { data: { ok: true } };
  });

  app.get("/api/v1/tv/shows/:slug/favorite", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { slug } = request.params as { slug: string };
    const show = await showFromSlug(user.id, slug);
    const favorite = await ctx.userState.getFavorite(user.id, "show", show.id);
    return { data: { favorite } };
  });

  app.put("/api/v1/tv/shows/:slug/favorite", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_WRITE);
    const { slug } = request.params as { slug: string };
    const show = await showFromSlug(user.id, slug);
    const body = favoriteUpdateSchema.parse(request.body);
    await ctx.tv.setFavorite(user.id, show.id, body.favorite);
    return { data: { favorite: body.favorite } };
  });

  app.get("/api/v1/tv/shows/:slug/rating", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { slug } = request.params as { slug: string };
    const show = await showFromSlug(user.id, slug);
    const rating = await ctx.userState.getRating(user.id, "show", show.id);
    return { data: { rating } };
  });

  app.put("/api/v1/tv/shows/:slug/rating", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_WRITE);
    const { slug } = request.params as { slug: string };
    const show = await showFromSlug(user.id, slug);
    const body = ratingUpdateSchema.parse(request.body);
    await ctx.tv.setRating(user.id, show.id, body.rating);
    return { data: { rating: body.rating } };
  });

  app.get("/api/v1/tv/shows/:slug/seasons", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { slug } = request.params as { slug: string };
    const show = await showFromSlug(user.id, slug);
    const seasons = await ctx.tv.listSeasonsForShow(show.id);
    return {
      data: seasons.map((season) => ctx.tv.toSeasonPublic(season)),
    };
  });

  app.post("/api/v1/tv/shows/:slug/seasons", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_WRITE);
    const { slug } = request.params as { slug: string };
    const show = await showFromSlug(user.id, slug);
    const body = createTvSeasonSchema.parse(request.body);
    const seasonId = await ctx.tv.createSeason(show.id, body);
    const season = await ctx.tv.getSeason(show.id, seasonId);
    reply.status(201);
    return { data: ctx.tv.toSeasonPublic(season) };
  });

  app.get("/api/v1/tv/shows/:slug/s/:seasonNumber", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { slug, seasonNumber } = z
      .object({
        slug: z.string(),
        seasonNumber: z.coerce.number().int(),
      })
      .parse(request.params);
    const show = await showFromSlug(user.id, slug);
    const season = await seasonFromNumber(show.id, seasonNumber);
    const detail = await ctx.tv.getSeasonDetail(show.id, season.id, user.id);
    return { data: detail };
  });

  app.get(
    "/api/v1/tv/shows/:slug/s/:seasonNumber/e/:episodeNumber",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.TV_READ);
      const { slug, seasonNumber, episodeNumber } = z
        .object({
          slug: z.string(),
          seasonNumber: z.coerce.number().int(),
          episodeNumber: z.coerce.number().int(),
        })
        .parse(request.params);
      const sortOrder = z
        .object({
          sortOrder: z.coerce.number().int().min(0).optional().default(0),
        })
        .parse(request.query).sortOrder;
      await showFromSlug(user.id, slug);
      const { episode } = await ctx.tv.resolveEpisodeByNumbers(
        slug,
        seasonNumber,
        episodeNumber,
        sortOrder,
      );
      const detail = await ctx.tv.getEpisodeDetail(
        episode.showId,
        episode.id,
        user.id,
      );
      return { data: detail };
    },
  );

  registerEntityRelationshipRoutes(app, ctx, {
    prefix: "/api/v1/tv/shows/:slug",
    entityType: "tv",
    readPermission: PERMISSIONS.TV_READ,
    writePermission: PERMISSIONS.TV_WRITE,
    resolveEntityId: async (userId, request) => {
      const { slug } = request.params as { slug: string };
      const show = await showFromSlug(userId, slug);
      return show.id;
    },
  });
}

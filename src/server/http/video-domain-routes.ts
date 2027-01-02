import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppContext } from "../context.js";
import * as schema from "../db/schema.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  bulkMarkWatchedSchema,
  createVideoEditionSchema,
  createVideoExtraSchema,
  createVideoMarkerSchema,
  createVideoPhysicalCopySchema,
  logWatchOccurrenceSchema,
  PLANNED_INTENTS,
  updateVideoEditionSchema,
  upsertPlannedItemSchema,
  upsertTvEpisodeOrderSchema,
} from "../../shared/video-domain.js";
import { NotFoundError, ValidationError } from "../../shared/errors.js";

const videoWorkTypeParam = z.enum(["movie", "tv_episode"]);
const extraWorkTypeParam = z.enum(["movie", "show", "tv_season", "tv_episode"]);
const physicalWorkTypeParam = z.enum(["movie", "show", "movie_collection"]);

export function registerVideoDomainRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  function requireVideoRead(
    user: ReturnType<typeof requireAuth>,
    workType: string,
  ) {
    if (workType === "movie" || workType === "movie_collection") {
      ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    } else {
      ctx.authz.require(user, PERMISSIONS.TV_READ);
    }
  }

  function requireVideoWrite(
    user: ReturnType<typeof requireAuth>,
    workType: string,
  ) {
    if (workType === "movie" || workType === "movie_collection") {
      ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    } else {
      ctx.authz.require(user, PERMISSIONS.TV_WRITE);
    }
  }

  // --- Creative Editions / Cuts ---

  app.get("/api/v1/video/:workType/:workId/editions", async (request) => {
    const user = requireAuth(request);
    const params = z
      .object({ workType: videoWorkTypeParam, workId: z.string().min(1) })
      .parse(request.params);
    requireVideoRead(user, params.workType);
    const data = await ctx.videoDomain.listEditions(
      params.workType,
      params.workId,
    );
    return { data };
  });

  app.post(
    "/api/v1/video/:workType/:workId/editions",
    async (request, reply) => {
      const user = requireAuth(request);
      const params = z
        .object({ workType: videoWorkTypeParam, workId: z.string().min(1) })
        .parse(request.params);
      requireVideoWrite(user, params.workType);
      const body = createVideoEditionSchema.parse(request.body);
      const data = await ctx.videoDomain.createEdition(
        params.workType,
        params.workId,
        body,
      );
      return reply.status(201).send({ data });
    },
  );

  app.patch("/api/v1/video/editions/:editionId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { editionId } = z
      .object({ editionId: z.string().uuid() })
      .parse(request.params);
    const body = updateVideoEditionSchema.parse(request.body);
    const data = await ctx.videoDomain.updateEdition(editionId, body);
    return { data };
  });

  app.delete("/api/v1/video/editions/:editionId", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { editionId } = z
      .object({ editionId: z.string().uuid() })
      .parse(request.params);
    await ctx.videoDomain.deleteEdition(editionId);
    return reply.status(204).send();
  });

  // --- Supplementary Content (trailers, extras, deleted scenes, commentary) ---

  app.get("/api/v1/video/:workType/:workId/extras", async (request) => {
    const user = requireAuth(request);
    const params = z
      .object({ workType: extraWorkTypeParam, workId: z.string().min(1) })
      .parse(request.params);
    requireVideoRead(user, params.workType);
    const data = await ctx.videoDomain.listExtras(
      params.workType,
      params.workId,
    );
    return { data };
  });

  app.post("/api/v1/video/:workType/:workId/extras", async (request, reply) => {
    const user = requireAuth(request);
    const params = z
      .object({ workType: extraWorkTypeParam, workId: z.string().min(1) })
      .parse(request.params);
    requireVideoWrite(user, params.workType);
    const body = createVideoExtraSchema.parse(request.body);
    const data = await ctx.videoDomain.createExtra(
      params.workType,
      params.workId,
      body,
    );
    return reply.status(201).send({ data });
  });

  app.delete("/api/v1/video/extras/:extraId", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { extraId } = z
      .object({ extraId: z.string().uuid() })
      .parse(request.params);
    await ctx.videoDomain.deleteExtra(extraId);
    return reply.status(204).send();
  });

  // --- Physical Video Holdings & Box Sets ---

  app.get("/api/v1/video/:workType/:workId/physical", async (request) => {
    const user = requireAuth(request);
    const params = z
      .object({ workType: physicalWorkTypeParam, workId: z.string().min(1) })
      .parse(request.params);
    requireVideoRead(user, params.workType);
    const data = await ctx.videoDomain.listPhysicalCopies(
      user.id,
      params.workType,
      params.workId,
    );
    return { data };
  });

  app.post(
    "/api/v1/video/:workType/:workId/physical",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
      const params = z
        .object({ workType: physicalWorkTypeParam, workId: z.string().min(1) })
        .parse(request.params);
      const body = createVideoPhysicalCopySchema.parse(request.body);
      const data = await ctx.videoDomain.addPhysicalCopy(
        user.id,
        params.workType,
        params.workId,
        body,
      );
      return reply.status(201).send({ data });
    },
  );

  app.delete(
    "/api/v1/video/physical/copies/:copyId",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
      const { copyId } = z
        .object({ copyId: z.string().uuid() })
        .parse(request.params);
      await ctx.videoDomain.deletePhysicalCopy(user.id, copyId);
      return reply.status(204).send();
    },
  );

  // --- Named / Provider-Defined Alternate TV Episode Orders ---

  app.get("/api/v1/tv/shows/:showRef/orders", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { showRef } = z
      .object({ showRef: z.string().min(1) })
      .parse(request.params);
    const show = await ctx.tv.getShowByRef(showRef);
    const data = await ctx.videoDomain.listTvEpisodeOrders(show.id);
    return { data };
  });

  app.post("/api/v1/tv/shows/:showRef/orders", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_WRITE);
    const { showRef } = z
      .object({ showRef: z.string().min(1) })
      .parse(request.params);
    const show = await ctx.tv.getShowByRef(showRef);
    const body = upsertTvEpisodeOrderSchema.parse(request.body);
    const data = await ctx.videoDomain.upsertTvEpisodeOrder(show.id, body);
    return reply.status(201).send({ data });
  });

  app.get("/api/v1/tv/shows/:showRef/orders/:orderSlug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { showRef, orderSlug } = z
      .object({ showRef: z.string().min(1), orderSlug: z.string().min(1) })
      .parse(request.params);
    const show = await ctx.tv.getShowByRef(showRef);
    const data = await ctx.videoDomain.getTvEpisodeOrderDetail(
      show.id,
      orderSlug,
    );
    return { data };
  });

  app.delete(
    "/api/v1/tv/shows/:showRef/orders/:orderSlug",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.TV_WRITE);
      const { showRef, orderSlug } = z
        .object({ showRef: z.string().min(1), orderSlug: z.string().min(1) })
        .parse(request.params);
      const show = await ctx.tv.getShowByRef(showRef);
      await ctx.videoDomain.deleteTvEpisodeOrder(show.id, orderSlug);
      return reply.status(204).send();
    },
  );

  // --- Shared Planned Consumption (Watchlist / TBR) vs Acquisition Wishlist ---

  const ALLOWED_PLANNED_SUBJECT_TYPES = new Set([
    "book",
    "audiobook",
    "comic",
    "album",
    "movie",
    "show",
    "tv_show",
    "podcast",
  ]);

  function requirePlannedPermission(
    user: ReturnType<typeof requireAuth>,
    subjectType: string,
  ) {
    switch (subjectType) {
      case "book":
        ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
        break;
      case "audiobook":
        ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
        break;
      case "comic":
        ctx.authz.require(user, PERMISSIONS.COMICS_READ);
        break;
      case "album":
        ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
        break;
      case "movie":
        ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
        break;
      case "show":
      case "tv_show":
        ctx.authz.require(user, PERMISSIONS.TV_READ);
        break;
      case "podcast":
        ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
        break;
    }
  }

  app.get("/api/v1/planned", async (request) => {
    const user = requireAuth(request);
    const query = z
      .object({
        intent: z.enum(PLANNED_INTENTS).optional(),
        subjectType: z.string().min(1).max(40).optional(),
      })
      .parse(request.query);
    if (query.subjectType) {
      if (!ALLOWED_PLANNED_SUBJECT_TYPES.has(query.subjectType)) {
        return { data: [] };
      }
      requirePlannedPermission(user, query.subjectType);
    }
    let data = await ctx.videoDomain.listPlannedItems(user.id, query);
    if (!query.subjectType) {
      const comicIds = data
        .filter((item) => item.subjectType === "comic")
        .map((item) => item.subjectId);
      const visible = await ctx.comics.visibleComicIds(user.id, comicIds);
      data = data.filter(
        (item) => item.subjectType !== "comic" || visible.has(item.subjectId),
      );
    }
    return { data };
  });

  app.put("/api/v1/planned/:subjectType/:subjectId", async (request) => {
    const user = requireAuth(request);
    const params = z
      .object({
        subjectType: z.string().min(1).max(40),
        subjectId: z.string().min(1).max(64),
      })
      .parse(request.params);
    if (!ALLOWED_PLANNED_SUBJECT_TYPES.has(params.subjectType)) {
      throw new z.ZodError([
        {
          code: "custom",
          path: ["subjectType"],
          message: "Unsupported planned subject type",
        },
      ]);
    }
    requirePlannedPermission(user, params.subjectType);
    if (params.subjectType === "comic") {
      await ctx.comics.getForUser(user.id, params.subjectId);
    }
    const body = upsertPlannedItemSchema.parse(request.body ?? {});
    const data = await ctx.videoDomain.upsertPlannedItem(
      user.id,
      params.subjectType,
      params.subjectId,
      body,
    );
    return { data };
  });

  app.delete(
    "/api/v1/planned/:subjectType/:subjectId",
    async (request, reply) => {
      const user = requireAuth(request);
      const params = z
        .object({
          subjectType: z.string().min(1).max(40),
          subjectId: z.string().min(1).max(64),
        })
        .parse(request.params);
      if (!ALLOWED_PLANNED_SUBJECT_TYPES.has(params.subjectType)) {
        return reply.status(204).send();
      }
      requirePlannedPermission(user, params.subjectType);
      if (params.subjectType === "comic") {
        await ctx.comics.getForUser(user.id, params.subjectId);
      }
      const query = z
        .object({ intent: z.enum(PLANNED_INTENTS).default("planned") })
        .parse(request.query);
      await ctx.videoDomain.removePlannedItem(
        user.id,
        params.subjectType,
        params.subjectId,
        query.intent,
      );
      return reply.status(204).send();
    },
  );

  // --- Watch Occurrences, Rewatches, Intentional Progress Reset & Bulk Watched ---

  app.get("/api/v1/video/:subjectType/:subjectId/watches", async (request) => {
    const user = requireAuth(request);
    const params = z
      .object({ subjectType: videoWorkTypeParam, subjectId: z.string().min(1) })
      .parse(request.params);
    requireVideoRead(user, params.subjectType);
    const occurrences = await ctx.videoDomain.listWatchOccurrences(
      user.id,
      params.subjectType,
      params.subjectId,
    );
    return { data: { watchCount: occurrences.length, occurrences } };
  });

  app.post(
    "/api/v1/video/:subjectType/:subjectId/watches",
    async (request, reply) => {
      const user = requireAuth(request);
      const params = z
        .object({
          subjectType: videoWorkTypeParam,
          subjectId: z.string().min(1),
        })
        .parse(request.params);
      requireVideoRead(user, params.subjectType);
      const body = logWatchOccurrenceSchema.parse(request.body ?? {});
      const data = await ctx.videoDomain.logWatchOccurrence(
        user.id,
        params.subjectType,
        params.subjectId,
        body,
      );
      return reply.status(201).send({ data });
    },
  );

  app.delete("/api/v1/video/watches/:occurrenceId", async (request, reply) => {
    const user = requireAuth(request);
    const { occurrenceId } = z
      .object({ occurrenceId: z.string().uuid() })
      .parse(request.params);
    await ctx.videoDomain.deleteWatchOccurrence(user.id, occurrenceId);
    return reply.status(204).send();
  });

  app.post(
    "/api/v1/video/:subjectType/:subjectId/progress/reset",
    async (request, reply) => {
      const user = requireAuth(request);
      const params = z
        .object({
          subjectType: videoWorkTypeParam,
          subjectId: z.string().min(1),
        })
        .parse(request.params);
      requireVideoRead(user, params.subjectType);
      await ctx.videoDomain.resetProgress(
        user.id,
        params.subjectType,
        params.subjectId,
      );
      return reply.status(204).send();
    },
  );

  app.post("/api/v1/tv/shows/:showRef/mark-watched", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const { showRef } = z
      .object({ showRef: z.string().min(1) })
      .parse(request.params);
    const body = bulkMarkWatchedSchema.parse(request.body ?? {});
    const show = await ctx.tv.getShowByRef(showRef);
    const episodes = await ctx.db
      .select({ id: schema.tvEpisodes.id })
      .from(schema.tvEpisodes)
      .where(eq(schema.tvEpisodes.showId, show.id));
    const result = await ctx.videoDomain.bulkMarkEpisodesWatched(
      user.id,
      episodes.map((e) => e.id),
      {
        watchedAt: body.watchedAt ? new Date(body.watchedAt) : undefined,
        unwatched: body.unwatched,
        notes: body.notes,
      },
    );
    return { data: result };
  });

  app.post(
    "/api/v1/tv/shows/:showRef/seasons/:seasonNumber/mark-watched",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.TV_READ);
      const params = z
        .object({
          showRef: z.string().min(1),
          seasonNumber: z.coerce.number().int().min(0),
        })
        .parse(request.params);
      const body = bulkMarkWatchedSchema.parse(request.body ?? {});
      const show = await ctx.tv.getShowByRef(params.showRef);
      const season = await ctx.db.query.tvSeasons.findFirst({
        where: and(
          eq(schema.tvSeasons.showId, show.id),
          eq(schema.tvSeasons.seasonNumber, params.seasonNumber),
        ),
      });
      if (!season) throw new NotFoundError("Season not found");
      const episodes = await ctx.db
        .select({ id: schema.tvEpisodes.id })
        .from(schema.tvEpisodes)
        .where(eq(schema.tvEpisodes.seasonId, season.id));
      const result = await ctx.videoDomain.bulkMarkEpisodesWatched(
        user.id,
        episodes.map((e) => e.id),
        {
          watchedAt: body.watchedAt ? new Date(body.watchedAt) : undefined,
          unwatched: body.unwatched,
          notes: body.notes,
        },
      );
      return { data: result };
    },
  );

  // --- Episode Ratings & Favorites (works with or without local files) ---

  app.put(
    "/api/v1/tv/shows/:showRef/episodes/:episodeId/rating",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.TV_READ);
      const { showRef, episodeId } = z
        .object({ showRef: z.string().min(1), episodeId: z.string().min(1) })
        .parse(request.params);
      const show = await ctx.tv.getShowByRef(showRef);
      await ctx.tv.getEpisode(show.id, episodeId);
      const { rating } = z
        .object({ rating: z.number().min(0.5).max(5).nullable() })
        .parse(request.body);
      if (rating === null) {
        await ctx.userState.setRating(user.id, "tv_episode", episodeId, null);
      } else {
        await ctx.userState.setRating(user.id, "tv_episode", episodeId, rating);
      }
      return { data: { episodeId, rating } };
    },
  );

  app.put(
    "/api/v1/tv/shows/:showRef/episodes/:episodeId/favorite",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.TV_READ);
      const { showRef, episodeId } = z
        .object({ showRef: z.string().min(1), episodeId: z.string().min(1) })
        .parse(request.params);
      const show = await ctx.tv.getShowByRef(showRef);
      await ctx.tv.getEpisode(show.id, episodeId);
      const { favorite } = z
        .object({ favorite: z.boolean() })
        .parse(request.body);
      await ctx.userState.setFavorite(
        user.id,
        "tv_episode",
        episodeId,
        favorite,
      );
      return { data: { episodeId, favorite } };
    },
  );

  // --- Video Skip Markers (intro, recap, credits, post-credits, chapters) ---

  app.get("/api/v1/video/:subjectType/:subjectId/markers", async (request) => {
    const user = requireAuth(request);
    const params = z
      .object({ subjectType: videoWorkTypeParam, subjectId: z.string().min(1) })
      .parse(request.params);
    requireVideoRead(user, params.subjectType);
    const data = await ctx.videoDomain.listMarkers(
      params.subjectType,
      params.subjectId,
    );
    return { data };
  });

  app.post(
    "/api/v1/video/:subjectType/:subjectId/markers",
    async (request, reply) => {
      const user = requireAuth(request);
      const params = z
        .object({
          subjectType: videoWorkTypeParam,
          subjectId: z.string().min(1),
        })
        .parse(request.params);
      requireVideoWrite(user, params.subjectType);
      const parsed = createVideoMarkerSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues[0]?.message ?? "Invalid marker",
        );
      }
      const data = await ctx.videoDomain.createMarker(
        params.subjectType,
        params.subjectId,
        parsed.data,
      );
      return reply.status(201).send({ data });
    },
  );

  app.delete("/api/v1/video/markers/:markerId", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { markerId } = z
      .object({ markerId: z.string().uuid() })
      .parse(request.params);
    await ctx.videoDomain.deleteMarker(markerId);
    return reply.status(204).send();
  });
}

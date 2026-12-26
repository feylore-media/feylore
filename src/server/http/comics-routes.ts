import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  comicListQuerySchema,
  comicSeriesListQuerySchema,
} from "../../shared/comics.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";

export function registerComicsRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/comics/series", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const query = comicSeriesListQuerySchema.parse(request.query);
    const result = await ctx.comics.listSeriesForUser(user.id, query);
    return {
      data: result.items,
      page: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      },
    };
  });

  app.post("/api/v1/comics/series/:seriesId/follow", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { seriesId } = z
      .object({ seriesId: z.string().uuid() })
      .parse(request.params);
    await ctx.comics.followSeries(user.id, seriesId);
    return reply.status(204).send();
  });

  app.get("/api/v1/comics/series/:ref", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    const query = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(42),
      })
      .parse(request.query);
    return { data: await ctx.comics.getSeriesForUser(user.id, ref, query) };
  });

  app.delete("/api/v1/comics/series/:seriesId/follow", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_WRITE);
    const { seriesId } = z
      .object({ seriesId: z.string().uuid() })
      .parse(request.params);
    await ctx.comics.unfollowSeries(user.id, seriesId);
    return reply.status(204).send();
  });

  app.get("/api/v1/comics", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const query = comicListQuerySchema.parse(request.query);
    const result = await ctx.comics.listForUser(user.id, query);
    return {
      data: result.items,
      page: {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      },
    };
  });

  app.get("/api/v1/comics/:ref", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { ref } = z.object({ ref: z.string().min(1).max(250) }).parse(request.params);
    return { data: await ctx.comics.getForUser(user.id, ref) };
  });
}

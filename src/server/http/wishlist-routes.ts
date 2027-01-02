import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import {
  WISHLIST_MEDIUMS,
  WISHLIST_STATUSES,
  wishlistAcquireSchema,
  wishlistCreateSchema,
  wishlistGrantSchema,
  wishlistItemCreateSchema,
  wishlistItemUpdateSchema,
  wishlistUpdateSchema,
} from "../../shared/wishlist.js";

export async function registerWishlistRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  app.get("/api/v1/wishlists", async (request) => {
    const user = requireAuth(request);
    return { data: await ctx.wishlist.listWishlists(user) };
  });

  app.post("/api/v1/wishlists", async (request, reply) => {
    const user = requireAuth(request);
    const body = wishlistCreateSchema.parse(request.body);
    const created = await ctx.wishlist.createWishlist(user, body);
    return reply.status(201).send({ data: created });
  });

  app.patch("/api/v1/wishlists/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = wishlistUpdateSchema.parse(request.body);
    return { data: await ctx.wishlist.updateWishlist(user, id, body) };
  });

  app.delete("/api/v1/wishlists/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await ctx.wishlist.deleteWishlist(user, id);
    return { data: { deleted: true } };
  });

  app.put("/api/v1/wishlists/:id/grants", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = wishlistGrantSchema.parse(request.body);
    await ctx.wishlist.setGrant(user, id, body.userId, body.canEdit);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/wishlists/:id/grants/:userId", async (request) => {
    const user = requireAuth(request);
    const { id, userId } = z
      .object({ id: z.string().uuid(), userId: z.string().uuid() })
      .parse(request.params);
    await ctx.wishlist.removeGrant(user, id, userId);
    return { data: { deleted: true } };
  });

  app.get("/api/v1/wishlist-items", async (request) => {
    const user = requireAuth(request);
    const query = z
      .object({
        wishlistId: z.string().uuid().optional(),
        status: z.enum(WISHLIST_STATUSES).optional(),
        medium: z.enum(WISHLIST_MEDIUMS).optional(),
        subjectType: z.string().min(1).max(40).optional(),
      })
      .parse(request.query);
    return { data: await ctx.wishlist.listItems(user, query) };
  });

  app.post("/api/v1/wishlist-items", async (request, reply) => {
    const user = requireAuth(request);
    const body = wishlistItemCreateSchema.parse(request.body);
    const created = await ctx.wishlist.addItem(user, body);
    return reply.status(201).send({ data: created });
  });

  app.patch("/api/v1/wishlist-items/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = wishlistItemUpdateSchema.parse(request.body);
    return { data: await ctx.wishlist.updateItem(user, id, body) };
  });

  app.delete("/api/v1/wishlist-items/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await ctx.wishlist.removeItem(user, id);
    return { data: { deleted: true } };
  });

  app.post("/api/v1/wishlist-items/:id/acquire", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = wishlistAcquireSchema.parse(request.body);
    return { data: await ctx.wishlist.acquireItem(user, id, body) };
  });

  app.get("/api/v1/wishlist-items/match", async (request) => {
    const user = requireAuth(request);
    const query = z
      .object({
        subjectType: z.string().min(1).max(40),
        subjectId: z.string().min(1).max(200),
        manifestationId: z.string().uuid().optional(),
        medium: z.enum(["physical", "digital"]),
        format: z.string().max(80).optional(),
      })
      .parse(request.query);
    return {
      data: await ctx.wishlist.findMatchingCandidatesForAcquisition(
        user.id,
        query,
      ),
    };
  });
}

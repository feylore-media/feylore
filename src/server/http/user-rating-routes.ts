import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  createRatingTemplateSchema,
  RATING_MODULE_IDS,
  updateRatingTemplateSchema,
  upsertExperienceAttributesSchema,
  upsertRatingInputSchema,
  userRatingPreferencesSchema,
} from "../../shared/user-ratings.js";

export function registerUserRatingRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  // --- User-Owned Rating Preferences ---

  app.get("/api/v1/account/rating-preferences", async (request) => {
    const user = requireAuth(request);
    const data = await ctx.userRatings.getUserPreferences(user.id);
    return { data };
  });

  app.put("/api/v1/account/rating-preferences", async (request) => {
    const user = requireAuth(request);
    const data = await ctx.userRatings.setUserPreferences(
      user.id,
      request.body,
    );
    return { data };
  });

  // --- Admin Defaults for Newly Created Users ---

  app.get("/api/v1/admin/ratings/user-defaults", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const data = await ctx.userRatings.getInstanceUserDefaults();
    return { data };
  });

  app.put("/api/v1/admin/ratings/user-defaults", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const body = userRatingPreferencesSchema.parse(request.body);
    const data = await ctx.userRatings.setInstanceUserDefaults(body);
    return { data };
  });

  // --- Rating Templates (Built-In + User-Owned with Immutable Revisions) ---

  app.get("/api/v1/rating-templates", async (request) => {
    const user = requireAuth(request);
    const query = z
      .object({ moduleId: z.enum(RATING_MODULE_IDS).optional() })
      .parse(request.query);
    const data = await ctx.userRatings.listTemplatesForUser(
      user.id,
      query.moduleId,
    );
    return { data };
  });

  app.post("/api/v1/rating-templates", async (request, reply) => {
    const user = requireAuth(request);
    const body = createRatingTemplateSchema.parse(request.body);
    const data = await ctx.userRatings.createUserTemplate(user.id, body);
    return reply.status(201).send({ data });
  });

  app.patch("/api/v1/rating-templates/:templateId", async (request) => {
    const user = requireAuth(request);
    const { templateId } = z
      .object({ templateId: z.string().uuid() })
      .parse(request.params);
    const body = updateRatingTemplateSchema.parse(request.body);
    const data = await ctx.userRatings.updateUserTemplate(
      user.id,
      templateId,
      body,
    );
    return { data };
  });

  app.delete("/api/v1/rating-templates/:templateId", async (request, reply) => {
    const user = requireAuth(request);
    const { templateId } = z
      .object({ templateId: z.string().uuid() })
      .parse(request.params);
    await ctx.userRatings.deleteUserTemplate(user.id, templateId);
    return reply.status(204).send();
  });

  // --- Unified Simple + Advanced Subject Ratings & Cross-User Aggregates ---

  app.get("/api/v1/ratings/:subjectType/:subjectId", async (request) => {
    const user = requireAuth(request);
    const params = z
      .object({
        subjectType: z.string().min(1).max(40),
        subjectId: z.string().min(1).max(64),
      })
      .parse(request.params);
    const data = await ctx.userRatings.getSubjectRatingSummary(
      user.id,
      params.subjectType,
      params.subjectId,
    );
    return { data };
  });

  app.put("/api/v1/ratings/:subjectType/:subjectId", async (request) => {
    const user = requireAuth(request);
    const params = z
      .object({
        subjectType: z.string().min(1).max(40),
        subjectId: z.string().min(1).max(64),
      })
      .parse(request.params);
    const body = upsertRatingInputSchema.parse(request.body);
    if (body.mode === "advanced") {
      const data = await ctx.userRatings.saveAdvancedRating(
        user.id,
        params.subjectType,
        params.subjectId,
        body,
      );
      return { data };
    }
    const result = await ctx.userRatings.saveSimpleRating(
      user.id,
      params.subjectType,
      params.subjectId,
      body,
    );
    return { data: result.summary };
  });

  app.delete(
    "/api/v1/ratings/:subjectType/:subjectId",
    async (request, reply) => {
      const user = requireAuth(request);
      const params = z
        .object({
          subjectType: z.string().min(1).max(40),
          subjectId: z.string().min(1).max(64),
        })
        .parse(request.params);
      await ctx.userRatings.clearRating(
        user.id,
        params.subjectType,
        params.subjectId,
      );
      return reply.status(204).send();
    },
  );

  app.get(
    "/api/v1/ratings/:subjectType/:subjectId/history",
    async (request) => {
      const user = requireAuth(request);
      const params = z
        .object({
          subjectType: z.string().min(1).max(40),
          subjectId: z.string().min(1).max(64),
        })
        .parse(request.params);
      const data = await ctx.userRatings.getRatingHistory(
        user.id,
        params.subjectType,
        params.subjectId,
      );
      return { data };
    },
  );

  app.get(
    "/api/v1/ratings/:subjectType/:subjectId/experience-attributes",
    async (request) => {
      const user = requireAuth(request);
      const params = z
        .object({
          subjectType: z.string().min(1).max(40),
          subjectId: z.string().min(1).max(64),
        })
        .parse(request.params);
      const data = await ctx.userRatings.getExperienceAttributes(
        user.id,
        params.subjectType,
        params.subjectId,
      );
      return { data };
    },
  );

  app.put(
    "/api/v1/ratings/:subjectType/:subjectId/experience-attributes",
    async (request) => {
      const user = requireAuth(request);
      const params = z
        .object({
          subjectType: z.string().min(1).max(40),
          subjectId: z.string().min(1).max(64),
        })
        .parse(request.params);
      const body = upsertExperienceAttributesSchema.parse(request.body);
      const data = await ctx.userRatings.saveExperienceAttributes(
        user.id,
        params.subjectType,
        params.subjectId,
        body,
      );
      return { data };
    },
  );
}

import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { RELEASE_TRACK_SUBJECT_TYPES } from "../modules/user-state/release-tracks.js";

const subjectTypeSchema = z.enum(RELEASE_TRACK_SUBJECT_TYPES);

const followUpdateSchema = z.object({
  tracked: z.boolean().optional(),
  mediaDomains: z.array(z.string().min(1).max(30)).nullable().optional(),
  roleCategories: z.array(z.string().min(1).max(40)).nullable().optional(),
  releaseTypes: z.array(z.string().min(1).max(40)).nullable().optional(),
  filtersJson: z.record(z.string(), z.unknown()).nullable().optional(),
  showInCalendar: z.boolean().optional(),
  showInUpcoming: z.boolean().optional(),
  notifyReleases: z.boolean().optional(),
  notifyEvents: z.boolean().optional(),
  defaultReminderOffsetMinutes: z
    .number()
    .int()
    .min(0)
    .max(43200)
    .nullable()
    .optional(),
});

export async function registerFollowingRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  app.get("/api/v1/following", async (request) => {
    const user = requireAuth(request);
    return { data: await ctx.releaseTracks.listAllForUser(user.id) };
  });

  app.get("/api/v1/following/:subjectType/:subjectId", async (request) => {
    const user = requireAuth(request);
    const params = z
      .object({
        subjectType: subjectTypeSchema,
        subjectId: z.string().min(1).max(200),
      })
      .parse(request.params);
    return {
      data: await ctx.releaseTracks.getFollowPreferences(
        user.id,
        params.subjectType,
        params.subjectId,
      ),
    };
  });

  app.put("/api/v1/following/:subjectType/:subjectId", async (request) => {
    const user = requireAuth(request);
    const params = z
      .object({
        subjectType: subjectTypeSchema,
        subjectId: z.string().min(1).max(200),
      })
      .parse(request.params);
    const body = followUpdateSchema.parse(request.body ?? {});
    return {
      data: await ctx.releaseTracks.updateFollowPreferences(
        user.id,
        params.subjectType,
        params.subjectId,
        body,
      ),
    };
  });

  app.delete("/api/v1/following/:subjectType/:subjectId", async (request) => {
    const user = requireAuth(request);
    const params = z
      .object({
        subjectType: subjectTypeSchema,
        subjectId: z.string().min(1).max(200),
      })
      .parse(request.params);
    await ctx.releaseTracks.setTracked(
      user.id,
      params.subjectType,
      params.subjectId,
      false,
    );
    return { data: { tracked: false } };
  });
}

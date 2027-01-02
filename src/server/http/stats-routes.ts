import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { ValidationError } from "../../shared/errors.js";

const statsQuerySchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

const statsParamsSchema = z.object({
  userId: z.string().uuid(),
});

const statsDomainParamsSchema = statsParamsSchema.extend({
  domain: z.string().min(1),
});

const handleParamsSchema = z.object({
  handle: z.string().min(1).max(64),
});

const handleDomainParamsSchema = handleParamsSchema.extend({
  domain: z.string().min(1),
});

export function registerStatsRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/api/v1/u/:handle/stats/:domain", async (request) => {
    const viewer = requireAuth(request);
    const { handle, domain } = handleDomainParamsSchema.parse(request.params);
    const query = statsQuerySchema.parse(request.query);

    if (!ctx.stats.isStatsDomain(domain)) {
      throw new ValidationError("Unknown stats domain");
    }

    return {
      data: await ctx.stats.getForHandle(
        handle,
        viewer.id,
        query.from ?? null,
        query.to ?? null,
        domain,
      ),
    };
  });

  app.get("/api/v1/u/:handle/stats", async (request) => {
    const viewer = requireAuth(request);
    const { handle } = handleParamsSchema.parse(request.params);
    const query = statsQuerySchema.parse(request.query);

    return {
      data: await ctx.stats.getForHandle(
        handle,
        viewer.id,
        query.from ?? null,
        query.to ?? null,
      ),
    };
  });

  app.get("/api/v1/users/:userId/stats/:domain", async (request) => {
    const viewer = requireAuth(request);
    const { userId, domain } = statsDomainParamsSchema.parse(request.params);
    const query = statsQuerySchema.parse(request.query);

    if (!ctx.stats.isStatsDomain(domain)) {
      throw new ValidationError("Unknown stats domain");
    }

    return {
      data: await ctx.stats.getForUser(
        userId,
        viewer.id,
        query.from ?? null,
        query.to ?? null,
        domain,
      ),
    };
  });

  app.get("/api/v1/users/:userId/stats", async (request) => {
    const viewer = requireAuth(request);
    const { userId } = statsParamsSchema.parse(request.params);
    const query = statsQuerySchema.parse(request.query);

    return {
      data: await ctx.stats.getForUser(
        userId,
        viewer.id,
        query.from ?? null,
        query.to ?? null,
      ),
    };
  });
}

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { ValidationError } from "../../shared/errors.js";
import {
  getCuratedStatsLayout,
  statsLayoutPrefKey,
  statsSurfaceLayoutSchema,
} from "../../shared/stats-widgets.js";
import {
  deleteUserPreferenceJsonKey,
  readUserPreferenceJsonKey,
  setUserPreferenceJsonKey,
} from "../modules/settings/user-preference-json.js";

const statsQuerySchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  shelfId: z.string().uuid().optional(),
  universeId: z.string().uuid().optional(),
  genre: z.string().min(1).max(100).optional(),
  mood: z.string().min(1).max(100).optional(),
  theme: z.string().min(1).max(100).optional(),
  country: z.string().min(1).max(100).optional(),
  creator: z.string().min(1).max(120).optional(),
  format: z.string().min(1).max(40).optional(),
  consumptionKind: z.enum(["all", "original", "repeat"]).optional(),
});

const drilldownQuerySchema = statsQuerySchema.extend({
  domain: z.string().min(1).optional(),
  year: z.coerce.number().int().min(1000).max(3000).optional(),
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  ratingValue: z.coerce.number().min(0).max(10).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

function extractFilters(query: z.infer<typeof statsQuerySchema>) {
  const hasAny =
    query.shelfId ||
    query.universeId ||
    query.genre ||
    query.mood ||
    query.theme ||
    query.country ||
    query.creator ||
    query.format ||
    (query.consumptionKind && query.consumptionKind !== "all");
  if (!hasAny) return undefined;
  return {
    shelfId: query.shelfId ?? null,
    universeId: query.universeId ?? null,
    genre: query.genre ?? null,
    mood: query.mood ?? null,
    theme: query.theme ?? null,
    country: query.country ?? null,
    creator: query.creator ?? null,
    format: query.format ?? null,
    consumptionKind: query.consumptionKind ?? "all",
  };
}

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
  app.get("/api/v1/u/:handle/stats/works", async (request) => {
    const viewer = requireAuth(request);
    const { handle } = handleParamsSchema.parse(request.params);
    const query = drilldownQuerySchema.parse(request.query);
    if (query.domain && !ctx.stats.isStatsDomain(query.domain)) {
      throw new ValidationError("Unknown stats domain");
    }
    return {
      data: await ctx.stats.getContributingWorks(handle, viewer.id, {
        from: query.from ?? null,
        to: query.to ?? null,
        mediaType: query.domain,
        filters: extractFilters(query),
        year: query.year ?? null,
        day: query.day ?? null,
        ratingValue: query.ratingValue ?? null,
        limit: query.limit,
      }),
    };
  });

  app.get("/api/v1/u/:handle/stats/collection", async (request) => {
    const viewer = requireAuth(request);
    const { handle } = handleParamsSchema.parse(request.params);
    return {
      data: await ctx.stats.getCollectionOverview(handle, viewer.id),
    };
  });

  app.get("/api/v1/u/:handle/stats/recap", async (request) => {
    const viewer = requireAuth(request);
    const { handle } = handleParamsSchema.parse(request.params);
    const query = statsQuerySchema.parse(request.query);
    return {
      data: await ctx.stats.getRecap(
        handle,
        viewer.id,
        query.from ?? null,
        query.to ?? null,
      ),
    };
  });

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
        extractFilters(query),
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
        undefined,
        extractFilters(query),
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
        extractFilters(query),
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
        undefined,
        extractFilters(query),
      ),
    };
  });

  const statsLayoutQuerySchema = z.object({
    domain: z
      .enum([
        "overview",
        "books",
        "audiobooks",
        "comics",
        "music",
        "movies",
        "tv",
        "podcasts",
        "live_tv",
      ])
      .default("overview"),
    view: z.enum(["consumption", "collection", "recap"]).default("consumption"),
  });

  app.get("/api/v1/stats/layout", async (request) => {
    const user = requireAuth(request);
    const { domain, view } = statsLayoutQuerySchema.parse(request.query);
    const key = statsLayoutPrefKey(domain, view);
    const raw = await readUserPreferenceJsonKey(ctx.db, user.id, key);
    const parsed = raw ? statsSurfaceLayoutSchema.safeParse(raw) : null;
    if (parsed?.success) {
      return {
        data: { layout: parsed.data, source: "server" as const },
      };
    }
    return {
      data: {
        layout: getCuratedStatsLayout(domain, view),
        source: "default" as const,
      },
    };
  });

  app.put("/api/v1/stats/layout", async (request) => {
    const user = requireAuth(request);
    const body = z
      .object({ layout: statsSurfaceLayoutSchema })
      .parse(request.body);
    const key = statsLayoutPrefKey(body.layout.domain, body.layout.view);
    await setUserPreferenceJsonKey(ctx.db, user.id, key, body.layout);
    return {
      data: { layout: body.layout, source: "server" as const },
    };
  });

  app.delete("/api/v1/stats/layout", async (request) => {
    const user = requireAuth(request);
    const { domain, view } = statsLayoutQuerySchema.parse(request.query);
    const key = statsLayoutPrefKey(domain, view);
    await deleteUserPreferenceJsonKey(ctx.db, user.id, key);
    return {
      data: {
        layout: getCuratedStatsLayout(domain, view),
        source: "default" as const,
      },
    };
  });
}

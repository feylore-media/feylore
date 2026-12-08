import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { z } from "zod";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";

export async function registerMetadataEnrichmentRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  const enrichment = ctx.metadata.enrichment!;
  app.get("/api/v1/metadata/enrichment", async (request) => {
    ctx.authz.require(
      requireAuth(request),
      PERMISSIONS.METADATA_PROVIDERS_READ,
    );
    return { data: await enrichment.status() };
  });
  app.put("/api/v1/metadata/enrichment/settings", async (request) => {
    ctx.authz.require(
      requireAuth(request),
      PERMISSIONS.METADATA_PROVIDERS_WRITE,
    );
    return { data: await enrichment.configure(request.body) };
  });
  app.post("/api/v1/metadata/enrichment/control", async (request) => {
    ctx.authz.require(
      requireAuth(request),
      PERMISSIONS.METADATA_PROVIDERS_WRITE,
    );
    const body = z
      .object({
        enabled: z.boolean().optional(),
        paused: z.boolean().optional(),
      })
      .strict()
      .parse(request.body);
    return {
      data: await enrichment.configure({
        ...(await enrichment.settings()),
        ...body,
      }),
    };
  });
  app.post("/api/v1/metadata/enrichment/run", async (request, reply) => {
    ctx.authz.require(
      requireAuth(request),
      PERMISSIONS.METADATA_PROVIDERS_WRITE,
    );
    const jobId = await enrichment.tick(true);
    reply.code(202);
    return { data: { jobId } };
  });
  app.get("/api/v1/metadata/enrichment/subjects", async (request) => {
    ctx.authz.require(
      requireAuth(request),
      PERMISSIONS.METADATA_PROVIDERS_READ,
    );
    const query = z
      .object({
        limit: z.coerce.number().int().min(1).max(100).default(50),
        after: z.string().max(100).default(""),
        state: z
          .enum([
            "not_required",
            "pending",
            "processing",
            "completed",
            "failed",
            "disabled",
          ])
          .optional(),
      })
      .parse(request.query);
    return {
      data: await enrichment.subjects(query.limit, query.after, query.state),
    };
  });
  app.post(
    "/api/v1/metadata/enrichment/subjects/:type/:id/retry",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
      const { type, id } = z
        .object({
          type: z.enum([
            "book",
            "audiobook",
            "album",
            "movie",
            "tv_episode",
            "podcast_episode",
          ]),
          id: z.string().max(64),
        })
        .parse(request.params);
      await enrichment.retry(type, id, user.id);
      return { data: { ok: true } };
    },
  );
}

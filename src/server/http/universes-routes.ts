import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth, requireExpectedAccountMatch } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { ValidationError } from "../../shared/errors.js";
import { MAX_SHELF_ARTWORK_BYTES } from "../modules/shelves/artwork-validation.js";
import { universeDirectoryQuerySchema } from "../../shared/shelves.js";
import { universeContributionKindSchema } from "../../shared/universes.js";
import { imageDiscoveryQuerySchema } from "../../shared/image-discovery.js";

const uuidParamSchema = z.object({ id: z.string().uuid() });

export async function registerUniversesRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  // --- Shared Image Discovery ---

  app.get("/api/v1/images/discover", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const query = imageDiscoveryQuerySchema.parse(request.query);
    return {
      data: await ctx.imageDiscovery.search(query),
    };
  });

  // --- Rich Universe Directory ---

  app.get("/api/v1/universes/directory", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const query = universeDirectoryQuerySchema.parse(request.query);
    return {
      data: await ctx.universes.listDirectory(user, query),
    };
  });

  // --- Authorized Universe Asset Streaming (Hero / Emblem / World Maps) ---

  app.get("/api/v1/universes/assets/:fileId", async (request, reply) => {
    const user = requireAuth(request);
    const { fileId } = z
      .object({ fileId: z.string().uuid() })
      .parse(request.params);
    await ctx.universes.requireAssetFileAccess(user, fileId);
    const file = await ctx.files.getFile(fileId);
    const etag = `"${file.checksum ?? file.id}"`;
    reply.header("Content-Type", file.mediaType ?? "application/octet-stream");
    reply.header("ETag", etag);
    reply.header("Cache-Control", "private, max-age=3600, must-revalidate");
    if (request.headers["if-none-match"] === etag) {
      return reply.status(304).send();
    }
    const { stream } = await ctx.files.getStream(fileId);
    reply.header("Content-Length", file.size);
    return reply.send(stream);
  });

  // --- Universe YAML Portability ---

  app.post("/api/v1/universes/import/preview", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const body = z
      .object({
        yaml: z.string().min(1).max(1_000_000),
        mode: z.enum(["create", "merge", "replace"]).optional(),
        targetShelfId: z.string().uuid().optional(),
      })
      .strict()
      .parse(request.body);
    return {
      data: await ctx.universes.previewImport(user, body),
    };
  });

  app.post("/api/v1/universes/import", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const body = z
      .object({
        yaml: z.string().min(1).max(1_000_000),
        mode: z.enum(["create", "merge", "replace"]).default("create"),
        targetShelfId: z.string().uuid().optional(),
        visibility: z.enum(["private", "shared", "collaborative"]).optional(),
        approveRemoteAssets: z.boolean().default(false),
      })
      .strict()
      .parse(request.body);
    const result = await ctx.universes.applyImport(user, body);
    reply.status(201);
    return { data: result };
  });

  app.get("/api/v1/universes/:id/export", async (request, reply) => {
    const user = requireAuth(request);
    const { id } = uuidParamSchema.parse(request.params);
    const query = z
      .object({
        includeRules: z
          .enum(["true", "false"])
          .optional()
          .transform((v) => v !== "false"),
        includeSubShelves: z
          .enum(["true", "false"])
          .optional()
          .transform((v) => v !== "false"),
        includeOrders: z
          .enum(["true", "false"])
          .optional()
          .transform((v) => v !== "false"),
        includeMaps: z
          .enum(["true", "false"])
          .optional()
          .transform((v) => v !== "false"),
        includeResources: z
          .enum(["true", "false"])
          .optional()
          .transform((v) => v !== "false"),
        includePlaylists: z
          .enum(["true", "false"])
          .optional()
          .transform((v) => v !== "false"),
      })
      .parse(request.query);
    const yaml = await ctx.universes.exportYaml(user, id, query);
    reply.type("application/yaml; charset=utf-8");
    return yaml;
  });

  // --- Bounded Overview & Profile ---

  app.get("/api/v1/universes/:id/overview", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const { id } = uuidParamSchema.parse(request.params);
    return {
      data: await ctx.universes.getOverview(user, id),
    };
  });

  app.get("/api/v1/universes/:id/profile", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const { id } = uuidParamSchema.parse(request.params);
    return {
      data: await ctx.universes.getProfile(user, id),
    };
  });

  app.patch("/api/v1/universes/:id/profile", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = uuidParamSchema.parse(request.params);
    return {
      data: await ctx.universes.updateProfile(user, id, request.body),
    };
  });

  // --- Hero & Emblem Asset Management ---

  for (const slot of ["hero", "emblem"] as const) {
    app.post(`/api/v1/universes/:id/${slot}`, async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
      const { id } = uuidParamSchema.parse(request.params);
      const part = await request.file({
        limits: { fileSize: MAX_SHELF_ARTWORK_BYTES, files: 1 },
      });
      if (!part) throw new ValidationError("Choose an image to upload");
      const buffer = await part.toBuffer();
      return {
        data: await ctx.universes.uploadProfileAsset(
          user,
          id,
          slot,
          buffer,
          part.mimetype,
        ),
      };
    });

    app.post(`/api/v1/universes/:id/${slot}/import`, async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
      const { id } = uuidParamSchema.parse(request.params);
      return {
        data: await ctx.universes.importApprovedProfileAsset(
          user,
          id,
          slot,
          request.body,
        ),
      };
    });

    app.delete(`/api/v1/universes/:id/${slot}`, async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
      const { id } = uuidParamSchema.parse(request.params);
      return {
        data: await ctx.universes.clearProfileAsset(user, id, slot),
      };
    });
  }

  // --- Cross-Domain Canonical Relationships ---

  app.get("/api/v1/universes/:id/relationships", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const { id } = uuidParamSchema.parse(request.params);
    return {
      data: await ctx.universes.listUniverseRelationships(user, id),
    };
  });

  // --- World Maps ---

  app.get("/api/v1/universes/:id/maps", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const { id } = uuidParamSchema.parse(request.params);
    return {
      data: await ctx.universes.listMaps(user, id),
    };
  });

  app.post("/api/v1/universes/:id/maps", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = uuidParamSchema.parse(request.params);
    const created = await ctx.universes.createMap(user, id, request.body);
    reply.status(201);
    return { data: created };
  });

  app.patch("/api/v1/universes/:id/maps/:mapId", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id, mapId } = z
      .object({ id: z.string().uuid(), mapId: z.string().uuid() })
      .parse(request.params);
    return {
      data: await ctx.universes.updateMap(user, id, mapId, request.body),
    };
  });

  app.post("/api/v1/universes/:id/maps/:mapId/image", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id, mapId } = z
      .object({ id: z.string().uuid(), mapId: z.string().uuid() })
      .parse(request.params);
    const part = await request.file({
      limits: { fileSize: MAX_SHELF_ARTWORK_BYTES, files: 1 },
    });
    if (!part) throw new ValidationError("Choose an image to upload");
    const buffer = await part.toBuffer();
    return {
      data: await ctx.universes.uploadMapImage(
        user,
        id,
        mapId,
        buffer,
        part.mimetype,
      ),
    };
  });

  app.delete("/api/v1/universes/:id/maps/:mapId", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id, mapId } = z
      .object({ id: z.string().uuid(), mapId: z.string().uuid() })
      .parse(request.params);
    await ctx.universes.deleteMap(user, id, mapId);
    return { data: { ok: true } };
  });

  // --- Lore Resources ---

  app.get("/api/v1/universes/:id/resources", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const { id } = uuidParamSchema.parse(request.params);
    return {
      data: await ctx.universes.listResources(user, id),
    };
  });

  app.post("/api/v1/universes/:id/resources", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = uuidParamSchema.parse(request.params);
    const created = await ctx.universes.createResource(user, id, request.body);
    reply.status(201);
    return { data: created };
  });

  app.patch("/api/v1/universes/:id/resources/:resourceId", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id, resourceId } = z
      .object({ id: z.string().uuid(), resourceId: z.string().uuid() })
      .parse(request.params);
    return {
      data: await ctx.universes.updateResource(
        user,
        id,
        resourceId,
        request.body,
      ),
    };
  });

  app.delete("/api/v1/universes/:id/resources/:resourceId", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id, resourceId } = z
      .object({ id: z.string().uuid(), resourceId: z.string().uuid() })
      .parse(request.params);
    await ctx.universes.deleteResource(user, id, resourceId);
    return { data: { ok: true } };
  });

  // --- Explicitly Shared Community Contributions ---

  app.get("/api/v1/universes/:id/contributions", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const { id } = uuidParamSchema.parse(request.params);
    const query = z
      .object({
        kind: universeContributionKindSchema.optional(),
        featuredOnly: z
          .enum(["true", "false"])
          .optional()
          .transform((v) => v === "true"),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .parse(request.query);
    return {
      data: await ctx.universes.listContributions(user, id, query),
    };
  });

  app.post("/api/v1/universes/:id/contributions", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const { id } = uuidParamSchema.parse(request.params);
    const created = await ctx.universes.createContribution(
      user,
      id,
      request.body,
    );
    reply.status(201);
    return { data: created };
  });

  app.patch(
    "/api/v1/universes/:id/contributions/:contributionId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const { id, contributionId } = z
        .object({ id: z.string().uuid(), contributionId: z.string().uuid() })
        .parse(request.params);
      return {
        data: await ctx.universes.updateContribution(
          user,
          id,
          contributionId,
          request.body,
        ),
      };
    },
  );

  app.delete(
    "/api/v1/universes/:id/contributions/:contributionId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      const { id, contributionId } = z
        .object({ id: z.string().uuid(), contributionId: z.string().uuid() })
        .parse(request.params);
      await ctx.universes.deleteContribution(user, id, contributionId);
      return { data: { ok: true } };
    },
  );
}

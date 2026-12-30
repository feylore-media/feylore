import { comicOrderContinuation } from "../modules/comics/order-continuation.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ConflictError, ValidationError } from "../../shared/errors.js";
import {
  createOrderSchema,
  listOrdersQuerySchema,
  orderAssociationSchema,
  orderEditorsSchema,
  orderResolutionPreviewQuerySchema,
  resolveOrderEntrySchema,
  updateOrderSchema,
} from "../../shared/orders.js";
import type { AppContext } from "../context.js";
import {
  parsePortableOrderYaml,
  portableDocumentToCreateInput,
  portableDocumentToUpdateInput,
  serializePortableOrder,
} from "../modules/orders/portability.js";
import { requireAuth } from "./auth-hooks.js";

export async function registerOrdersRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  app.get("/api/v1/orders/:id/comics/next", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const query = z
      .object({
        entry: z.string().max(128).optional(),
        includeOptional: z.enum(["true", "false"]).optional(),
      })
      .parse(request.query);
    return {
      data: await comicOrderContinuation(
        ctx,
        user,
        id,
        query.entry,
        query.includeOptional === "true",
      ),
    };
  });
  app.get("/api/v1/orders", async (request) => {
    const user = requireAuth(request);
    const query = listOrdersQuerySchema.parse(request.query);
    return { data: await ctx.orders.listAccessible(user, query) };
  });

  app.post("/api/v1/orders", async (request, reply) => {
    const user = requireAuth(request);
    const body = createOrderSchema.parse(request.body);
    const id = await ctx.orders.create(user, body);
    reply.status(201);
    return { data: { id } };
  });

  app.get("/api/v1/orders/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const query = z
      .object({
        revision: z.coerce.number().int().min(1).optional(),
        offset: z.coerce.number().int().min(0).optional(),
        limit: z.coerce.number().int().min(1).max(500).optional(),
      })
      .parse(request.query);
    return {
      data: await ctx.orders.getDetail(
        user,
        id,
        query.revision,
        query.offset !== undefined || query.limit !== undefined
          ? { offset: query.offset ?? 0, limit: query.limit ?? 100 }
          : undefined,
      ),
    };
  });

  app.patch("/api/v1/orders/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const body = updateOrderSchema.parse(request.body);
    const revision = await ctx.orders.update(user, id, body);
    return { data: { revision } };
  });

  app.get("/api/v1/orders/:id/revisions", async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    return { data: await ctx.orders.listRevisions(user, id) };
  });

  app.get("/api/v1/orders/:id/progress", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const query = z
      .object({ revision: z.coerce.number().int().min(1).optional() })
      .parse(request.query);
    return {
      data: await ctx.orders.getProgressSummary(user, id, query.revision),
    };
  });

  app.post("/api/v1/orders/generate/preview", async (request) => {
    const user = requireAuth(request);
    return {
      data: await ctx.orders.generatePreviewFromShelf(user, request.body),
    };
  });

  app.get("/api/v1/orders/:id/export", async (request, reply) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const query = z
      .object({ revision: z.coerce.number().int().min(1).optional() })
      .parse(request.query);
    const detail = await ctx.orders.getDetail(user, id, query.revision);
    reply.type("application/yaml; charset=utf-8");
    return serializePortableOrder(detail);
  });

  app.post("/api/v1/orders/import/preview", async (request) => {
    const user = requireAuth(request);
    const body = z
      .object({ yaml: z.string().min(1).max(1_000_000) })
      .strict()
      .parse(request.body);
    const document = parsePortableOrderYaml(body.yaml);
    const matches = await ctx.orders.previewPortableOrder(
      user,
      document.entries,
    );
    return {
      data: {
        order: {
          id: document.id,
          name: document.name,
          type: document.type,
          source: document.source ?? null,
          continuity: document.continuity ?? null,
        },
        entries: document.entries.map((entry, position) => ({
          ...entry,
          position,
          match: matches[position],
        })),
      },
    };
  });

  app.post("/api/v1/orders/import", async (request, reply) => {
    const user = requireAuth(request);
    const body = z
      .object({
        yaml: z.string().min(1).max(1_000_000),
        shelfId: z.string().uuid().optional(),
        clubId: z.string().uuid().optional(),
      })
      .strict()
      .refine((value) => value.shelfId || value.clubId, {
        message: "An Order must be associated with a shelf or Club",
      })
      .parse(request.body);
    const document = parsePortableOrderYaml(body.yaml);
    const id = await ctx.orders.create(
      user,
      portableDocumentToCreateInput(document, {
        shelfId: body.shelfId,
        clubId: body.clubId,
      }),
    );
    reply.status(201);
    return { data: { id } };
  });

  app.put("/api/v1/orders/:id/yaml", async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const body = z
      .object({
        expectedRevision: z.number().int().min(1),
        yaml: z.string().min(1).max(1_000_000),
      })
      .strict()
      .parse(request.body);
    const document = parsePortableOrderYaml(body.yaml);
    const detail = await ctx.orders.getDetail(user, id);
    if (detail.order.portableId !== document.id) {
      throw new ValidationError("Portable Order ID cannot be changed");
    }
    if (detail.order.currentRevision !== body.expectedRevision) {
      throw new ConflictError("Order has changed; reload before saving");
    }
    const revision = await ctx.orders.update(
      user,
      id,
      portableDocumentToUpdateInput(document, body.expectedRevision),
    );
    return { data: { revision } };
  });

  app.get("/api/v1/orders/:id/resolution-preview", async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const query = orderResolutionPreviewQuerySchema.parse(request.query);
    return {
      data: await ctx.orders.previewResolution(
        user,
        id,
        query.offset,
        query.limit,
      ),
    };
  });

  app.post("/api/v1/orders/:id/entries/:entryId/resolve", async (request) => {
    const user = requireAuth(request);
    const { id, entryId } = request.params as {
      id: string;
      entryId: string;
    };
    const body = resolveOrderEntrySchema.parse(request.body);
    const revision = await ctx.orders.resolveEntry(user, id, entryId, body);
    return { data: { revision } };
  });

  app.put("/api/v1/orders/:id/entries/:entryId/state", async (request) => {
    const user = requireAuth(request);
    const { id, entryId } = request.params as {
      id: string;
      entryId: string;
    };
    const summary = await ctx.orders.setEntryUserState(
      user,
      id,
      entryId,
      request.body,
    );
    return { data: summary };
  });

  app.post("/api/v1/orders/:id/entries/bulk-state", async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const summary = await ctx.orders.setBulkEntryUserState(
      user,
      id,
      request.body,
    );
    return { data: summary };
  });

  app.post("/api/v1/orders/:id/associations", async (request, reply) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const body = orderAssociationSchema.parse(request.body);
    await ctx.orders.associate(user, id, body);
    reply.status(201);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/orders/:id/associations", async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const body = orderAssociationSchema.parse(request.body);
    await ctx.orders.disassociate(user, id, body);
    return { data: { ok: true } };
  });

  app.put("/api/v1/orders/:id/editors", async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const body = orderEditorsSchema.parse(request.body);
    await ctx.orders.setEditors(user, id, body.userIds);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/orders/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    await ctx.orders.archive(user, id);
    return { data: { ok: true } };
  });
}

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { ValidationError } from "../../shared/errors.js";
import { editionPatchSchema } from "../../shared/books.js";
import { requireAuth, requireExpectedAccountMatch } from "./auth-hooks.js";
import {
  enqueueAudiobookM4bJob,
  getAudiobookM4bStatus,
  m4bRestoreRequestSchema,
  m4bWriteRequestSchema,
  resolveM4bExportFile,
} from "../modules/audiobooks/m4b-operations.js";

export function registerAudiobookMaturityRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  // --- M4B Packaging, Reversible Chapter/Metadata Write-Back, Restore & Export ---

  app.get(
    "/api/v1/audiobooks/:slug/representations/:repId/m4b",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
      const { slug, repId } = request.params as { slug: string; repId: string };
      const data = await getAudiobookM4bStatus(ctx, user.id, slug, repId);
      return { data };
    },
  );

  app.post(
    "/api/v1/audiobooks/:slug/representations/:repId/m4b/convert",
    async (request, reply) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
      ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
      const { slug, repId } = request.params as { slug: string; repId: string };
      const jobId = await enqueueAudiobookM4bJob(
        ctx,
        user.id,
        slug,
        repId,
        "convert",
      );
      reply.status(202);
      return { data: { jobId } };
    },
  );

  app.post(
    "/api/v1/audiobooks/:slug/representations/:repId/m4b/write",
    async (request, reply) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
      ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
      const { slug, repId } = request.params as { slug: string; repId: string };
      const writeInput = m4bWriteRequestSchema.parse(request.body ?? {});
      const jobId = await enqueueAudiobookM4bJob(
        ctx,
        user.id,
        slug,
        repId,
        "write",
        { writeInput },
      );
      reply.status(202);
      return { data: { jobId } };
    },
  );

  app.post(
    "/api/v1/audiobooks/:slug/representations/:repId/m4b/restore",
    async (request, reply) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
      ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
      const { slug, repId } = request.params as { slug: string; repId: string };
      const body = m4bRestoreRequestSchema.parse(request.body ?? {});
      const jobId = await enqueueAudiobookM4bJob(
        ctx,
        user.id,
        slug,
        repId,
        "restore",
        { snapshotId: body.snapshotId },
      );
      reply.status(202);
      return { data: { jobId } };
    },
  );

  app.get(
    "/api/v1/audiobooks/:slug/representations/:repId/export.m4b",
    async (request, reply) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
      ctx.authz.require(user, PERMISSIONS.DOWNLOADS_MANAGE);
      const { slug, repId } = request.params as { slug: string; repId: string };
      const { file, filename } = await resolveM4bExportFile(
        ctx,
        user.id,
        slug,
        repId,
      );
      const { stream } = await ctx.files.getStream(file.id);
      reply
        .type("audio/mp4")
        .header(
          "Content-Disposition",
          `attachment; filename="${filename.replace(/"/g, "")}"`,
        );
      return reply.send(stream);
    },
  );

  // --- Audiobook Editions (Manifestations) ---

  app.post("/api/v1/audiobooks/:slug/editions", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const ab = await ctx.audiobooks.getAudiobookByRef(slug);
    await ctx.audiobooks.ensureUserAccess(user.id, ab.id);
    const body = editionPatchSchema.parse(request.body);
    const id = await ctx.editions.createEdition(
      "audiobook",
      ab.id,
      user.id,
      body,
    );
    reply.status(201);
    return { data: { id } };
  });

  // --- Audiobook Physical Holdings & Copies ---

  app.get("/api/v1/audiobooks/:slug/physical-copies", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const { slug } = request.params as { slug: string };
    const ab = await ctx.audiobooks.getAudiobookByRef(slug);
    const holding = await ctx.physicalHoldings.getAudiobookHoldingForUser(
      user.id,
      ab.id,
    );
    if (!holding) return { data: [] };
    const copies = await ctx.physicalHoldings.listCopiesForHolding(holding.id);
    return { data: copies };
  });

  app.post(
    "/api/v1/audiobooks/:slug/physical-holding",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
      const { slug } = request.params as { slug: string };
      const ab = await ctx.audiobooks.getAudiobookByRef(slug);
      const body = z
        .object({
          manifestationId: z.string().uuid().optional().nullable(),
          format: z.string().trim().min(1).max(80).optional(),
          edition: z.string().optional(),
          location: z.string().optional(),
          condition: z.string().optional(),
          isSigned: z.boolean().optional(),
          signer: z.string().optional(),
          copyNumber: z.number().int().positive().optional(),
          notes: z.string().optional(),
        })
        .parse(request.body ?? {});
      const result = await ctx.physicalHoldings.markAudiobookOwned(
        user.id,
        ab.id,
        body,
      );
      reply.status(result.created ? 201 : 200);
      return { data: result.holding };
    },
  );

  app.post(
    "/api/v1/audiobooks/:slug/physical-copies",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
      const { slug } = request.params as { slug: string };
      const ab = await ctx.audiobooks.getAudiobookByRef(slug);
      const holding = await ctx.physicalHoldings.getAudiobookHoldingForUser(
        user.id,
        ab.id,
      );
      if (!holding) {
        throw new ValidationError(
          "Must own work before creating copies (call POST /physical-holding first)",
        );
      }
      const body = z
        .object({
          manifestationId: z.string().uuid().optional().nullable(),
          format: z.string().trim().min(1).max(80).optional().nullable(),
          edition: z.string().optional().nullable(),
          location: z.string().optional().nullable(),
          condition: z.string().optional().nullable(),
          isSigned: z.boolean().optional().default(false),
          signer: z.string().optional().nullable(),
          copyNumber: z.number().int().positive().optional().nullable(),
          notes: z.string().optional().nullable(),
        })
        .parse(request.body ?? {});
      const copy = await ctx.physicalHoldings.createCopy(holding.id, body);
      reply.status(201);
      return { data: copy };
    },
  );
}

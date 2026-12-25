import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  conversionSettingsSchema,
  mediaAlignRequestSchema,
  mediaConvertRequestSchema,
  mediaEnrichRequestSchema,
  mediaOrganizeRequestSchema,
} from "../../shared/media-processing.js";
import { ctcPolicySchema } from "../../shared/storyteller-ctc.js";
import { testCtcConnection } from "../modules/media-processing/alignment.js";
import { JOB_TYPES } from "../modules/jobs/types.js";

/**
 * Independent media processing routes (conversion, alignment, organization, enrichment).
 * Operates on any registered media item without requiring an ingestion lifecycle.
 */
export async function registerMediaProcessingRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  app.post("/api/v1/processing/convert", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const body = mediaConvertRequestSchema.parse(request.body);
    const jobId = await ctx.jobs.enqueue(
      JOB_TYPES.MEDIA_CONVERT,
      {
        userId: user.id,
        representationId: body.representationId,
        targetFormat: body.targetFormat,
        validateOutput: body.validateOutput,
      },
      { actorUserId: user.id, trigger: "manual" },
    );
    return { data: { jobId } };
  });

  app.post("/api/v1/processing/align", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const body = mediaAlignRequestSchema.parse(request.body);
    const jobId = await ctx.jobs.enqueue(
      JOB_TYPES.MEDIA_ALIGN,
      {
        userId: user.id,
        bookId: body.bookId,
        audiobookId: body.audiobookId,
        bookRepresentationId: body.bookRepresentationId,
        audiobookRepresentationId: body.audiobookRepresentationId,
      },
      { actorUserId: user.id, trigger: "manual" },
    );
    return { data: { jobId } };
  });

  app.post("/api/v1/processing/organize", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const body = mediaOrganizeRequestSchema.parse(request.body);
    const result = await ctx.organization.organizeRepresentation({
      representationId: body.representationId,
      destinationStorageId: body.destinationStorageId,
      template: body.template,
      dryRun: body.dryRun,
    });
    return { data: result };
  });

  app.post("/api/v1/processing/enrich", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const body = mediaEnrichRequestSchema.parse(request.body);
    const jobId = await ctx.jobs.enqueue(
      JOB_TYPES.METADATA_ENRICHMENT_APPLY,
      {
        userId: user.id,
        subjectType: body.subjectType,
        subjectId: body.subjectId,
        mode: body.mode,
      },
      { actorUserId: user.id, trigger: "manual" },
    );
    return { data: { jobId } };
  });

  app.get("/api/v1/processing/settings", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    return {
      data: {
        settings: await ctx.intake.settings.getProcessingSettings(),
        epubcheckAvailable: ctx.conversion.isEpubcheckAvailable(),
        ctc: ctx.alignment.getStatus(),
      },
    };
  });

  app.put("/api/v1/processing/settings", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const patch = conversionSettingsSchema.partial().parse(request.body);
    const updated = await ctx.intake.settings.updateProcessingSettings(patch);
    await ctx.audit.log(user.id, "media.processing.settings.updated", updated);
    return { data: updated };
  });

  app.get("/api/v1/processing/ctc-status", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    return { data: ctx.alignment.getStatus() };
  });

  app.post("/api/v1/processing/ctc-test", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const policy = ctcPolicySchema.parse(request.body ?? {});
    return { data: await testCtcConnection(policy) };
  });
}

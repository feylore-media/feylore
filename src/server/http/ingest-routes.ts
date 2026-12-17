import { registerIndexedImport } from "./indexed-import.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { registerIngestionReportRoutes } from "./ingestion-report-routes.js";
import { IngestionReportingService } from "../modules/ingest/reporting.js";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  createIngestRootSchema,
  updateIngestRootSchema,
  updateLibrarySchema,
  ingestItemListQuerySchema,
  resolveIngestIdentitySchema,
} from "../../shared/ingest.js";
import {
  toIngestItemDetail,
  toIngestItemSummary,
} from "../modules/ingest/item-service.js";
import { generateId } from "../security/crypto.js";
import {
  NotFoundError,
  AppError,
  ForbiddenError,
} from "../../shared/errors.js";
import { IngestionStateService } from "../modules/ingest/state-service.js";
import { IngestionGroupService } from "../modules/ingest/group-service.js";
import { IngestIdentityResolutionService } from "../modules/ingest/identity-resolution.js";
import { ingestionGroupDefinition } from "../../shared/ingestion-groups.js";
import { ctcPolicySchema } from "../../shared/storyteller-ctc.js";
import {
  PROCESSING_MODULE_IDS,
  patchProcessingPolicySchema,
  type ProcessingModuleId,
} from "../../shared/processing-policy.js";
import { profileMatches } from "../../shared/ingestion-profiles.js";
import { libraryFormatModule } from "../../shared/media-formats.js";
import type { Permission } from "../../shared/permissions.js";

const uploadManifestSchema = z
  .object({
    version: z.literal(2),
    uploadId: z.uuid(),
    presetId: z.string().min(1).max(80),
    presetVersion: z.number().int().positive().optional(),
    groupId: z.uuid().optional(),
    files: z
      .array(
        z
          .object({
            clientFileId: z.uuid(),
            filename: z.string().min(1).max(1024),
            destinationLibraryId: z.uuid(),
            memberName: z.string().min(1).max(1024).optional(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

async function handleVersionedUpload(
  request: FastifyRequest,
  reply: FastifyReply,
  ctx: AppContext,
  user: ReturnType<typeof requireAuth>,
) {
  const limits = await ctx.ingest.getUploadLimits();
  const storageLocationId = await ctx.ingest.getUploadStorageLocationId();
  if (!storageLocationId)
    throw new AppError(
      "STORAGE_NOT_CONFIGURED",
      "No managed upload storage is configured.",
      503,
    );
  const parts = request.parts({
    limits: {
      files: limits.maxUploadFiles,
      fileSize: limits.maxUploadBytes,
      fields: 1,
      fieldSize: 2 * 1024 * 1024,
      parts: limits.maxUploadFiles + 1,
    },
  });
  const iterator = parts[Symbol.asyncIterator]();
  const first = await iterator.next();
  const manifestText =
    !first.done && first.value.type === "field" ? first.value.value : null;
  if (
    first.done ||
    first.value.type !== "field" ||
    first.value.fieldname !== "manifest" ||
    typeof manifestText !== "string" ||
    manifestText.length > 2 * 1024 * 1024
  )
    throw new AppError(
      "UPLOAD_CONTRACT_INVALID",
      "Upload manifest must be the first multipart field.",
      400,
    );
  let manifest: z.infer<typeof uploadManifestSchema>;
  try {
    manifest = uploadManifestSchema
      .extend({
        files: uploadManifestSchema.shape.files.max(limits.maxUploadFiles),
      })
      .parse(JSON.parse(manifestText));
  } catch {
    throw new AppError(
      "UPLOAD_CONTRACT_INVALID",
      "Upload manifest is invalid for the current upload limits.",
      400,
    );
  }
  if (
    new Set(manifest.files.map((file) => file.clientFileId)).size !==
      manifest.files.length ||
    (manifest.presetId === "quick-import") !==
      (manifest.presetVersion === undefined)
  )
    throw new AppError(
      "UPLOAD_CONTRACT_INVALID",
      "Upload manifest identities or preset revision are invalid.",
      400,
    );

  const selectedProfileId =
    manifest.presetId === "quick-import"
      ? undefined
      : /^profile:([a-z0-9][a-z0-9-]{0,63})$/.exec(manifest.presetId)?.[1];
  if (manifest.presetId !== "quick-import" && !selectedProfileId)
    throw new AppError(
      "INGEST_PRESET_UNAVAILABLE",
      "Preset is unavailable.",
      422,
    );

  const group = manifest.groupId
    ? await new IngestionGroupService(ctx.db).read(manifest.groupId, user.id)
    : null;
  const effective = [] as {
    file: (typeof manifest.files)[number];
    module: string;
    policy: Awaited<
      ReturnType<typeof ctx.processing.resolveEffectivePolicy>
    > | null;
    revision: { id: string; version: number } | null;
  }[];
  for (const file of manifest.files) {
    const destination = (
      await ctx.ingest.uploadDestinations(
        file.filename,
        user.id,
        manifest.groupId,
        file.memberName,
      )
    ).find((candidate) => candidate.id === file.destinationLibraryId);
    if (!destination || (group && destination.id !== group.library_id))
      throw new AppError(
        "UPLOAD_DESTINATION_INVALID",
        "Choose an authorized writable destination for every file.",
        422,
      );
    const prior = await ctx.ingest.uploadRetryState(
      manifest.uploadId,
      file.clientFileId,
      user.id,
    );
    if (prior) {
      const profileRevision = prior.profile
        ? { id: prior.profile.id!, version: prior.profile.version! }
        : null;
      if (
        prior.target_library_id !== file.destinationLibraryId ||
        prior.original_filename !==
          file.filename.replaceAll("\\", "/").split("/").at(-1) ||
        profileRevision?.id !== selectedProfileId ||
        profileRevision?.version !== manifest.presetVersion
      )
        throw new AppError(
          "UPLOAD_IDEMPOTENCY_CONFLICT",
          "This upload identity was already used for a different file or policy.",
          409,
        );
      effective.push({
        file,
        module: destination.module,
        policy: null,
        revision: profileRevision,
      });
      continue;
    }
    const module =
      destination.module === "ttrpg" ? "books" : destination.module;
    let policy: Awaited<
      ReturnType<typeof ctx.processing.resolveEffectivePolicy>
    > | null = null;
    if (selectedProfileId) {
      if (!PROCESSING_MODULE_IDS.includes(module as ProcessingModuleId))
        throw new AppError(
          "INGEST_PRESET_UNAVAILABLE",
          "This preset is not compatible with every uploaded file.",
          422,
        );
      policy = await ctx.processing.resolveEffectivePolicy(
        module as ProcessingModuleId,
        file.filename.split(".").at(-1)?.toLowerCase() ?? "",
        storageLocationId,
        selectedProfileId,
      );
      if (
        policy.profile?.id !== selectedProfileId ||
        policy.profile.version !== manifest.presetVersion
      )
        throw new AppError(
          "INGEST_PRESET_CHANGED",
          "The selected preset changed. Refresh preset choices and try again.",
          409,
        );
      for (const selection of Object.values(policy.profileSelections))
        for (const capabilityId of [
          ...selection.before,
          selection.primary,
          ...selection.after,
        ]) {
          const capability = ctx.ingest.capabilities
            .list()
            .find((candidate) => candidate.id === capabilityId);
          if (!capability?.available)
            throw new AppError(
              "INGEST_PRESET_UNAVAILABLE",
              "A required preset operation is unavailable.",
              409,
            );
          for (const permission of capability.permissions)
            ctx.authz.require(user, permission as Permission);
        }
    }
    effective.push({ file, module, policy, revision: policy?.profile ?? null });
  }

  const staged: {
    manifestFile: (typeof manifest.files)[number];
    stored: Awaited<ReturnType<typeof ctx.ingest.storeUploadFile>>;
  }[] = [];
  try {
    let fileIndex = 0;
    for await (const part of { [Symbol.asyncIterator]: () => iterator }) {
      if (part.type !== "file")
        throw new AppError(
          "UPLOAD_CONTRACT_INVALID",
          "Only the upload manifest may precede the file list.",
          400,
        );
      const expected = manifest.files[fileIndex];
      if (!expected || part.filename !== expected.filename)
        throw new AppError(
          "UPLOAD_MANIFEST_MISMATCH",
          "Uploaded files do not match the validated manifest.",
          400,
        );
      const stored = await ctx.ingest.storeUploadFile({
        uploadId: manifest.uploadId,
        filename: part.filename,
        stream: part.file,
        storageLocationId,
      });
      staged.push({ manifestFile: expected, stored });
      fileIndex++;
    }
    if (fileIndex !== manifest.files.length)
      throw new AppError(
        "UPLOAD_MANIFEST_MISMATCH",
        "Every manifest file must be included in the upload.",
        400,
      );
  } catch (error) {
    await Promise.allSettled(
      staged.map(({ stored }) =>
        ctx.ingest.discardUploadFile(storageLocationId, stored.relativePath),
      ),
    );
    throw error;
  }

  const receipts = [] as {
    clientFileId: string;
    filename: string;
    status: "accepted" | "rejected";
    ingestItemId?: string;
    destinationLibraryId: string;
    policyRevision: { id: string; version: number } | null;
    reason?: string;
  }[];
  try {
    for (const [index, entry] of effective.entries()) {
      const stagedFile = staged[index]!;
      try {
        const result = await ctx.ingest.reconcileUpload({
          uploadId: manifest.uploadId,
          clientFileId: entry.file.clientFileId,
          storageLocationId,
          relativePath: stagedFile.stored.relativePath,
          originalFilename: stagedFile.stored.safeName,
          size: stagedFile.stored.size,
          checksum: stagedFile.stored.checksum,
          userId: user.id,
          targetLibraryId: entry.file.destinationLibraryId,
          presetId: selectedProfileId,
          quickImport: manifest.presetId === "quick-import",
          resolvedPolicy: entry.policy ?? undefined,
          expectedPolicyRevision: entry.revision,
          groupId: manifest.groupId,
          memberName: entry.file.memberName ?? entry.file.filename,
        });
        if (!result.created)
          await ctx.ingest.discardUploadFile(
            storageLocationId,
            stagedFile.stored.relativePath,
          );
        receipts.push({
          clientFileId: entry.file.clientFileId,
          filename: stagedFile.stored.safeName,
          status: "accepted",
          ingestItemId: result.item.id,
          destinationLibraryId:
            result.item.targetLibraryId ?? entry.file.destinationLibraryId,
          policyRevision: entry.revision,
        });
      } catch (error) {
        await ctx.ingest.discardUploadFile(
          storageLocationId,
          stagedFile.stored.relativePath,
        );
        receipts.push({
          clientFileId: entry.file.clientFileId,
          filename: entry.file.filename,
          status: "rejected",
          destinationLibraryId: entry.file.destinationLibraryId,
          policyRevision: entry.revision,
          reason:
            error instanceof Error
              ? error.message
                  .replace(/[A-Za-z]:\\[^\s]*/g, "[storage]")
                  .slice(0, 240)
              : "The file could not be accepted. Review Import Activity for details.",
        });
      }
    }
  } finally {
    await new IngestionStateService(ctx.db).closeBatch(manifest.uploadId);
  }
  reply.status(202);
  return {
    data: {
      contractVersion: 2,
      uploadId: manifest.uploadId,
      items: receipts,
    },
  };
}

export async function registerIngestRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  registerIngestionReportRoutes(app, ctx);
  registerIndexedImport(app, ctx);

  app.post("/api/v1/ingest/upload-presets", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const limits = await ctx.ingest.getUploadLimits();
    const { files } = z
      .object({
        files: z
          .array(
            z.object({
              filename: z.string().min(1).max(1024),
              destinationLibraryId: z.uuid(),
            }),
          )
          .min(1)
          .max(limits.maxUploadFiles),
      })
      .strict()
      .parse(request.body);
    const eligible: {
      filename: string;
      format: string;
      module: ProcessingModuleId;
    }[] = [];
    for (const file of files) {
      const destination = (
        await ctx.ingest.uploadDestinations(file.filename, user.id)
      ).find((candidate) => candidate.id === file.destinationLibraryId);
      const processingModule =
        destination?.module === "ttrpg"
          ? "books"
          : PROCESSING_MODULE_IDS.includes(
                destination?.module as ProcessingModuleId,
              )
            ? (destination!.module as ProcessingModuleId)
            : null;
      const format = file.filename.split(".").at(-1)?.toLowerCase() ?? "";
      if (!destination || !processingModule || !/^[a-z0-9]{1,16}$/.test(format))
        throw new AppError(
          "UPLOAD_DESTINATION_INVALID",
          "Choose an authorized destination that supports every file",
          422,
        );
      eligible.push({
        filename: file.filename,
        format,
        module: processingModule as ProcessingModuleId,
      });
    }
    const sourceStorageId = await ctx.ingest.getUploadStorageLocationId();
    const capabilities = ctx.ingest.capabilities.list();
    const profiles = (await ctx.processing.getProfiles()).profiles;
    const compatible = [];
    for (const profile of profiles) {
      if (!profile.enabled || profile.id === "quick-import") continue;
      const fits = eligible.every((file) =>
        profileMatches(
          profile,
          file.module,
          file.format,
          sourceStorageId ?? undefined,
        ),
      );
      if (!fits) continue;
      let authorized = true;
      for (const selection of Object.values(
        profile.overrides.operationSelections ?? {},
      )) {
        for (const capabilityId of [
          ...selection.before,
          selection.primary,
          ...selection.after,
        ]) {
          const capability = capabilities.find(
            (candidate) => candidate.id === capabilityId && candidate.available,
          );
          if (
            !capability ||
            capability.permissions.some(
              (permission) => !user.permissions.has(permission as Permission),
            )
          ) {
            authorized = false;
            break;
          }
        }
        if (!authorized) break;
      }
      if (!authorized) continue;
      try {
        for (const file of eligible)
          await ctx.processing.previewEffectivePolicy(
            file.module,
            file.format,
            sourceStorageId ?? undefined,
            {
              schemaVersion: 1,
              revision: 0,
              profiles: [profile],
            },
          );
        compatible.push({
          id: `profile:${profile.id}`,
          name: profile.name,
          version: profile.version,
        });
      } catch {
        // Expose only presets that remain compatible with the current pipeline.
      }
    }
    return { data: { presets: compatible } };
  });

  app.post("/api/v1/ingest/items/:id/reprocess", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_RETRY);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const body = z
      .object({
        operation: z.enum([
          "metadata",
          "conversion",
          "enhancement",
          "organization",
          "storage",
        ]),
        override: patchProcessingPolicySchema.optional(),
        audiobookRepresentationId: z.uuid().optional(),
      })
      .strict()
      .parse(request.body);
    const item = await ctx.ingest.items.getById(id);
    if (
      !item ||
      item.submittedByUserId !== user.id ||
      item.publicationState !== "published"
    )
      throw new NotFoundError("Owned published intake required");
    const module = String(item.policySnapshot?.module) as ProcessingModuleId;
    const effective = await ctx.processing.resolveEffectivePolicy(
      module,
      item.originalFilename.split(".").at(-1)!,
      item.sourceStorageLocationId,
    );
    if (body.override)
      ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const policy = body.override
      ? ctx.processing.applyAuthorizedOverride(
          module,
          effective.policy,
          body.override,
        )
      : effective.policy;
    if (body.operation === "enhancement") {
      if (!body.audiobookRepresentationId)
        throw new AppError(
          "companion_required",
          "Audiobook representation required",
          422,
        );
      await ctx.ingest
        .getPipeline()
        .alignment.sources(id, body.audiobookRepresentationId, user.id);
      const runId = await ctx.jobs.enqueue(
        "ingest.align",
        {
          ingestItemId: id,
          audiobookRepresentationId: body.audiobookRepresentationId,
          userId: user.id,
          policy: ctcPolicySchema.parse(policy.readAlong?.ctc ?? {}),
        },
        { correlationId: id },
      );
      return { data: { runId } };
    }
    reply.status(202);
    const payload = {
      ingestItemId: id,
      userId: user.id,
      operation: body.operation,
      policy,
    };
    const runId = await ctx.jobs.enqueue(
      body.operation === "conversion" ? "ingest.convert" : "ingest.reprocess",
      body.operation === "conversion"
        ? { ingestItemId: id, reprocessing: payload }
        : payload,
      { correlationId: id, singletonKey: `reprocess:${id}:${body.operation}` },
    );
    return { data: { runId } };
  });
  app.post("/api/v1/ingest/items/:id/align", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const body = z
      .object({
        audiobookRepresentationId: z.uuid(),
        emissionsArtifactId: z.uuid().optional(),
        importId: z.uuid().optional(),
      })
      .strict()
      .parse(request.body);
    if (body.importId)
      ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const { book } = await ctx.ingest
      .getPipeline()
      .alignment.sources(id, body.audiobookRepresentationId, user.id);
    const settings = (await ctx.processing.getPolicy("books")).readAlong;
    const policy = ctcPolicySchema.parse(settings?.ctc ?? {});
    const available = ctx.ingest.capabilities
      .list()
      .filter((c) => c.available)
      .map((c) => c.id);
    if (
      !settings?.enabled ||
      policy.mode === "disabled" ||
      !available.includes("feylore.storyteller.ctc") ||
      (policy.mode === "precomputed"
        ? !(
            body.emissionsArtifactId ||
            (body.importId && process.env.FEYLORE_CTC_IMPORT_STORAGE_ID)
          )
        : !available.includes("feylore.storyteller.emit-" + policy.mode))
    )
      throw new AppError(
        "alignment_unavailable",
        "Alignment capability unavailable",
        409,
      );
    const runId = await ctx.jobs.enqueue(
      "ingest.align",
      { ingestItemId: id, userId: user.id, policy, ...body },
      {
        correlationId: id,
        singletonKey: "align:" + id + ":" + body.audiobookRepresentationId,
      },
    );
    return { data: { runId, workId: book.work_id } };
  });
  app.post("/api/v1/ingest/groups", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const body = z
      .object({
        libraryId: z.string().uuid(),
        definition: ingestionGroupDefinition,
      })
      .strict()
      .parse(request.body);
    const service = new IngestionGroupService(ctx.db),
      id = await service.define(
        user.id,
        body.libraryId,
        "explicit",
        body.definition,
      );
    return { data: await service.read(id, user.id) };
  });
  app.get("/api/v1/ingest/groups/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return { data: await new IngestionGroupService(ctx.db).read(id, user.id) };
  });
  app.post("/api/v1/ingest/groups/:id/retry", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_RETRY);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const group = await new IngestionGroupService(ctx.db).retry(id, user.id);
    await ctx.jobs.execution.replenishIngestion();
    return { data: group };
  });
  app.post("/api/v1/ingest/groups/:id/members", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_RETRY);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        itemId: z.string().uuid(),
        memberName: z.string().min(1).max(1024),
      })
      .strict()
      .parse(request.body);
    const groups = new IngestionGroupService(ctx.db);
    await groups.attach(id, body.itemId, user.id, body.memberName);
    await ctx.ingest.items.retry(body.itemId);
    await ctx.ingest.enqueueProcess(body.itemId);
    return { data: await groups.read(id, user.id) };
  });
  app.get("/api/v1/ingest/batches/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await new IngestionReportingService(ctx.db).requireBatch(id, user.id);
    const { cursor } = z
      .object({ cursor: z.string().uuid().optional() })
      .parse(request.query);
    const data = await new IngestionStateService(ctx.db).readBatch(
      id,
      cursor ?? null,
    );
    return { data };
  });
  app.post("/api/v1/ingest/batches/:id/control", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_RETRY);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await new IngestionReportingService(ctx.db).requireBatch(id, user.id);
    const { state } = z
      .object({ state: z.enum(["active", "paused", "cancelled"]) })
      .parse(request.body);
    const service = new IngestionStateService(ctx.db);
    await service.controlBatch(id, state);
    return { data: await service.readBatch(id) };
  });
  app.post("/api/v1/ingest/control", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const { paused } = z.object({ paused: z.boolean() }).parse(request.body);
    await new IngestionStateService(ctx.db).pauseIngestion(paused);
    return { data: { paused } };
  });
  app.get("/api/v1/ingest/capabilities", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    return { data: ctx.ingest.capabilities.list() };
  });
  app.get("/api/v1/ingest/upload-limits", async () => ({
    data: { ...(await ctx.ingest.getUploadLimits()), uploadContractVersion: 2 },
  }));

  app.get("/api/v1/ingest/upload-destinations", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const { filename } = z
      .object({ filename: z.string().min(1).max(1024) })
      .parse(request.query);
    const { groupId } = z
      .object({ groupId: z.uuid().optional() })
      .parse(request.query);
    return {
      data: await ctx.ingest.uploadDestinations(filename, user.id, groupId),
    };
  });

  app.get("/api/v1/ingest/items", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const query = ingestItemListQuerySchema.parse(request.query);
    const result = await ctx.ingest.items.list({
      userId: user.id,
      status: query.status,
      terminalState: query.terminalState,
      processing: query.processing,
      limit: query.limit,
      cursor: query.cursor,
    });
    return {
      data: result.data.map(toIngestItemSummary),
      page: { nextCursor: result.nextCursor },
    };
  });

  app.get("/api/v1/ingest/items/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await new IngestionReportingService(ctx.db).requireItem(
      id,
      user.id,
      user.roleNames.includes("admin"),
    );
    const item = await ctx.ingest.items.getById(id);
    if (!item) throw new NotFoundError("Ingest item not found");
    return { data: toIngestItemDetail(item) };
  });

  app.post("/api/v1/ingest/items/:id/retry", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_RETRY);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const admin = user.roleNames.includes("admin");
    await new IngestionReportingService(ctx.db).requireItem(id, user.id, admin);
    const current = await ctx.ingest.items.getById(id);
    if (!current) throw new NotFoundError("Ingest item not found");
    if (!current.terminalState && current.status !== "completed") {
      reply.status(202);
      return { data: { id: current.id, alreadyQueued: true } };
    }
    const item = await ctx.ingest.items.retry(id);
    if (!item) throw new NotFoundError("Ingest item cannot be retried");
    await ctx.ingest.enqueueProcess(item.id);
    reply.status(202);
    return { data: { id: item.id } };
  });

  app.post("/api/v1/ingest/items/:id/cancel", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_RETRY);
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const admin = user.roleNames.includes("admin");
    await new IngestionReportingService(ctx.db).requireItem(id, user.id, admin);
    const item = await ctx.ingest.items.getById(id);
    if (!item) throw new NotFoundError("Ingest item not found");
    if (item.publicationState === "published")
      throw new AppError(
        "INGEST_ALREADY_AVAILABLE",
        "Published media cannot be cancelled or removed by import cancellation",
        409,
      );
    if (item.error === "cancel_requested" || item.error === "batch_cancelled")
      return { data: { id, accepted: true, alreadyCancelled: true } };
    const runs = await ctx.db.$client.query(
      `SELECT id,cancel_requested_at FROM job_runs WHERE correlation_id=$1 AND type IN ('ingest.process','ingest.convert')
        AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 4`,
      [id],
    );
    if (runs.rows.some((run) => run.cancel_requested_at))
      return { data: { id, accepted: true, alreadyCancelled: true } };
    let accepted = false;
    for (const run of runs.rows)
      accepted = (await ctx.jobs.cancel(run.id)) || accepted;
    if (!accepted)
      throw new AppError(
        "INGEST_CANCELLATION_UNAVAILABLE",
        "This import cannot be cancelled in its current state",
        409,
      );
    return { data: { id, accepted: true, alreadyCancelled: false } };
  });

  app.get("/api/v1/ingest/items/:id/identity-candidates", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const admin = user.roleNames.includes("admin");
    await new IngestionReportingService(ctx.db).requireItem(id, user.id, admin);
    const ownerId = admin
      ? (
          await ctx.db.$client.query(
            "SELECT submitted_by_user_id FROM ingest_items WHERE id=$1",
            [id],
          )
        ).rows[0]?.submitted_by_user_id
      : user.id;
    if (!ownerId) throw new NotFoundError("Ingest item not found");
    return {
      data: await new IngestIdentityResolutionService(ctx.db).candidates(
        id,
        ownerId,
      ),
    };
  });

  app.post(
    "/api/v1/ingest/items/:id/identity-resolution",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.INGEST_READ);
      ctx.authz.require(user, PERMISSIONS.INGEST_RETRY);
      ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const admin = user.roleNames.includes("admin");
      await new IngestionReportingService(ctx.db).requireItem(
        id,
        user.id,
        admin,
      );
      const ownerId = admin
        ? (
            await ctx.db.$client.query(
              "SELECT submitted_by_user_id FROM ingest_items WHERE id=$1",
              [id],
            )
          ).rows[0]?.submitted_by_user_id
        : user.id;
      if (!ownerId) throw new NotFoundError("Ingest item not found");
      const body = resolveIngestIdentitySchema.parse(request.body);
      const item = await new IngestIdentityResolutionService(ctx.db).resolve(
        id,
        ownerId,
        body.workType,
        body.workId,
        user.id,
      );
      const retryRecordedDecision =
        item.status === "completed" &&
        item.terminal_state === "needs_attention" &&
        item.identity_resolution !== null;
      if (
        (item.status === "queued" && !item.terminal_state) ||
        retryRecordedDecision
      ) {
        if (item.group_id) {
          // Group admission and retry were committed atomically with the
          // identity decision. Only wake the worker after that transaction.
          const group = await new IngestionGroupService(ctx.db).read(
            item.group_id,
            ownerId,
          );
          if (["ready", "publishing"].includes(group.state))
            await ctx.jobs.execution.replenishIngestion();
        } else {
          if (retryRecordedDecision) await ctx.ingest.items.retry(id);
          await ctx.ingest.enqueueProcess(id);
        }
        reply.status(202);
      }
      return { data: { id, status: item.status } };
    },
  );

  app.post("/api/v1/ingest/upload", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const uploadContract = request.headers["x-feylore-upload-contract"];
    if (uploadContract !== undefined && uploadContract !== "2")
      throw new AppError(
        "UPLOAD_CONTRACT_UNSUPPORTED",
        "This upload contract version is unsupported.",
        426,
      );
    if (uploadContract === "2")
      return handleVersionedUpload(request, reply, ctx, user);
    const {
      targetLibraryId,
      destinationLibraryIds,
      presetId,
      groupId,
      memberName,
      policyOverride,
    } = z
      .object({
        targetLibraryId: z.string().uuid().optional(),
        destinationLibraryIds: z.string().max(2048).optional(),
        presetId: z.string().max(80).optional(),
        groupId: z.string().uuid().optional(),
        memberName: z.string().min(1).max(1024).optional(),
        policyOverride: z.string().max(4096).optional(),
      })
      .parse(request.query);
    if (policyOverride) {
      throw new AppError(
        "INGEST_POLICY_OVERRIDE_UNSUPPORTED",
        "Choose an available ingestion preset; ad hoc policy overrides are not supported",
        400,
      );
    }
    const selectedProfileId =
      presetId === undefined || presetId === "quick-import"
        ? undefined
        : /^profile:([a-z0-9][a-z0-9-]{0,63})$/.exec(presetId)?.[1];
    if (
      presetId !== undefined &&
      presetId !== "quick-import" &&
      !selectedProfileId
    )
      throw new AppError(
        "VALIDATION_ERROR",
        "Choose an available ingestion preset",
        400,
      );
    if (targetLibraryId && destinationLibraryIds)
      throw new AppError(
        "VALIDATION_ERROR",
        "Choose either one destination or per-file destinations",
        400,
      );
    let perFileDestinations: string[] | undefined;
    if (destinationLibraryIds) {
      try {
        perFileDestinations = z
          .array(z.string().uuid())
          .min(1)
          .max(50)
          .parse(JSON.parse(destinationLibraryIds));
      } catch {
        throw new AppError(
          "VALIDATION_ERROR",
          "Invalid per-file destinations",
          400,
        );
      }
    }
    if (memberName && !groupId)
      throw new AppError(
        "VALIDATION_ERROR",
        "A declared member name requires a group",
        400,
      );

    const limits = await ctx.ingest.getUploadLimits();
    if (
      perFileDestinations &&
      perFileDestinations.length > limits.maxUploadFiles
    )
      throw new AppError(
        "UPLOAD_LIMIT_EXCEEDED",
        `Upload permits at most ${limits.maxUploadFiles} files per request`,
        413,
      );
    const uploadGroup = groupId
      ? await new IngestionGroupService(ctx.db).read(groupId, user.id)
      : null;
    if (
      uploadGroup &&
      ((targetLibraryId && targetLibraryId !== uploadGroup.library_id) ||
        perFileDestinations?.some((id) => id !== uploadGroup.library_id))
    )
      throw new AppError(
        "UPLOAD_DESTINATION_INVALID",
        "The selected destination conflicts with the authorized group library.",
        422,
      );
    const parts = request.parts({
      limits: {
        files: limits.maxUploadFiles,
        fileSize: limits.maxUploadBytes,
        fields: 0,
        parts: limits.maxUploadFiles,
      },
    });
    const uploadId = generateId();
    const itemIds: string[] = [];
    let fileCount = 0;

    await ctx.files.loadStorageLocations();
    const storageLocationId = await ctx.ingest.getUploadStorageLocationId();
    if (!storageLocationId) {
      throw new AppError(
        "STORAGE_NOT_CONFIGURED",
        "No managed storage is configured. Set STORAGE_ROOT (and restart the API) or add a managed storage location.",
        503,
      );
    }

    try {
      for await (const part of parts) {
        if (part.type !== "file") continue;
        fileCount++;
        if (memberName && fileCount > 1)
          throw new AppError(
            "VALIDATION_ERROR",
            "A member selector applies to one uploaded file",
            400,
          );
        if (fileCount > limits.maxUploadFiles) {
          throw new AppError(
            "VALIDATION_ERROR",
            `Upload exceeds maximum of ${limits.maxUploadFiles} files`,
            400,
          );
        }

        let fileTargetLibraryId =
          uploadGroup?.library_id ??
          perFileDestinations?.[fileCount - 1] ??
          targetLibraryId;
        if (perFileDestinations && fileCount > perFileDestinations.length)
          throw new AppError(
            "VALIDATION_ERROR",
            "A destination is required for every uploaded file",
            400,
          );
        const candidates = await ctx.ingest.uploadDestinations(
          part.filename,
          user.id,
          groupId,
          fileCount === 1 ? memberName : undefined,
        );
        if (!fileTargetLibraryId) {
          if (candidates.length === 1) fileTargetLibraryId = candidates[0]!.id;
          else
            throw new AppError(
              "UPLOAD_DESTINATION_REQUIRED",
              "Choose an authorized library destination for this file before uploading",
              409,
              { destinations: candidates },
            );
        }
        if (
          !candidates.some(
            (destination) => destination.id === fileTargetLibraryId,
          )
        )
          throw groupId
            ? new ForbiddenError(
                "The uploaded file is not a declared group member",
              )
            : new AppError(
                "UPLOAD_DESTINATION_INVALID",
                "Choose an authorized destination that supports this file type",
                422,
              );

        let resolvedPolicy:
          | Awaited<ReturnType<typeof ctx.processing.resolveEffectivePolicy>>
          | undefined;
        if (selectedProfileId) {
          const destination = await ctx.libraries.getById(fileTargetLibraryId);
          const module = destination ? libraryFormatModule(destination) : null;
          if (!module)
            throw new AppError(
              "UPLOAD_DESTINATION_INVALID",
              "Choose an authorized destination that supports this file type",
              422,
            );
          const processingModule =
            module === "ttrpg" ? "books" : (module as ProcessingModuleId);
          const policy = await ctx.processing.resolveEffectivePolicy(
            processingModule,
            part.filename.split(".").at(-1)?.toLowerCase() ?? "",
            storageLocationId,
            selectedProfileId,
          );
          if (policy.profile?.id !== selectedProfileId)
            throw new AppError(
              "INGEST_PRESET_UNAVAILABLE",
              "This preset is no longer available for every selected file",
              409,
            );
          resolvedPolicy = policy;
          for (const selection of Object.values(policy.profileSelections))
            for (const capabilityId of [
              ...selection.before,
              selection.primary,
              ...selection.after,
            ]) {
              const capability = ctx.ingest.capabilities
                .list()
                .find((candidate) => candidate.id === capabilityId);
              if (!capability?.available)
                throw new AppError(
                  "INGEST_PRESET_UNAVAILABLE",
                  "A required preset operation is unavailable",
                  409,
                );
              for (const permission of capability.permissions)
                ctx.authz.require(user, permission as Permission);
            }
        }

        const stored = await ctx.ingest.storeUploadFile({
          uploadId,
          filename: part.filename,
          stream: part.file,
          storageLocationId,
        });

        const result = await ctx.ingest.reconcileUpload({
          uploadId,
          storageLocationId,
          relativePath: stored.relativePath,
          originalFilename: stored.safeName,
          size: stored.size,
          checksum: stored.checksum,
          userId: user.id,
          targetLibraryId: fileTargetLibraryId,
          presetId: selectedProfileId,
          quickImport: !selectedProfileId,
          resolvedPolicy,
          groupId,
          memberName,
        });
        itemIds.push(result.item.id);
      }
      if (perFileDestinations && fileCount !== perFileDestinations.length)
        throw new AppError(
          "VALIDATION_ERROR",
          "A destination is required for every uploaded file",
          400,
        );
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      if (
        [
          "FST_FILES_LIMIT",
          "FST_PARTS_LIMIT",
          "FST_FIELDS_LIMIT",
          "FST_REQ_FILE_TOO_LARGE",
        ].includes(code)
      )
        throw new AppError(
          "UPLOAD_LIMIT_EXCEEDED",
          `Upload permits at most ${limits.maxUploadFiles} files of ${limits.maxUploadBytes} bytes each`,
          413,
        );
      if (code === "ERR_STREAM_PREMATURE_CLOSE" || code === "ABORT_ERR")
        throw new AppError(
          "UPLOAD_INCOMPLETE",
          `Upload was interrupted or exceeded the limit of ${limits.maxUploadFiles} files of ${limits.maxUploadBytes} bytes each`,
          400,
        );
      throw error;
    } finally {
      await new IngestionStateService(ctx.db).closeBatch(uploadId);
    }

    if (fileCount === 0) {
      throw new AppError(
        "VALIDATION_ERROR",
        "No files received in upload",
        400,
      );
    }

    reply.status(202);
    return { data: { uploadId, ingestItemIds: itemIds } };
  });

  app.get("/api/v1/ingest/roots", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_READ);
    const rows = await ctx.ingest.listRoots();
    return { data: rows };
  });

  app.post("/api/v1/ingest/roots", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const body = createIngestRootSchema.parse(request.body);
    let defaultLibraryId = body.defaultLibraryId;
    if (!defaultLibraryId) {
      const library = await ctx.libraries.getDefaultBookLibrary();
      defaultLibraryId = library?.id;
    }
    const id = await ctx.ingest.createRoot({
      ...body,
      defaultLibraryId,
      ownerUserId: body.ownerUserId ?? user.id,
    });
    reply.status(201);
    return { data: { id } };
  });

  app.patch("/api/v1/ingest/roots/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = updateIngestRootSchema.parse(request.body);
    await ctx.ingest.updateRoot(id, body);
    return { data: { id } };
  });

  app.delete("/api/v1/ingest/roots/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await ctx.ingest.deleteRoot(id);
    return { data: { id } };
  });

  app.patch("/api/v1/libraries/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.LIBRARIES_WRITE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = updateLibrarySchema.parse(request.body);
    await ctx.libraries.update(id, body);
    return { data: { id } };
  });

  app.post("/api/v1/libraries/:id/scan", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.STORAGE_SCAN);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const storageLocationId = await ctx.libraries.scanLibrary(id);
    const jobId = await ctx.jobs.enqueue("library.scan", {
      storageLocationId,
      userId: user.id,
      libraryId: id,
    });
    reply.status(202);
    return { data: { jobId, kind: "library_scan" } };
  });

  app.post("/api/v1/libraries/:id/validate", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.LIBRARIES_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const result = await ctx.libraries.validate(id);
    return { data: result };
  });
}

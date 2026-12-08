import { processingPolicyToken } from "../modules/processing/policy-service.js";
import {
  testCtcConnection,
  ctcInstallationStatus,
} from "../modules/ingest/storyteller-ctc.js";
import { ctcPolicySchema } from "../../shared/storyteller-ctc.js";
import { previewStorage } from "../modules/processing/storage-preview.js";
import { patchProcessingPolicySchema } from "../../shared/processing-policy.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { isProcessingModuleId } from "../../shared/processing-policy.js";
import { ValidationError } from "../../shared/errors.js";
import { eq } from "drizzle-orm";
import * as schema from "../db/schema.js";
import {
  DEFAULT_RESOURCE_POLICY,
  RESOURCE_POLICY_KEY,
  resourcePolicySchema,
} from "../../shared/resource-policy.js";
import {
  authorizedBatchOverrideSchema,
  ingestionProfilesDocumentSchema,
} from "../../shared/ingestion-profiles.js";
import { createHash } from "node:crypto";
import {
  DEFAULT_INSTANCE_PRESETS,
  INSTANCE_PRESETS_KEY,
  instancePresetsDocumentSchema,
  presetIds,
} from "../../shared/instance-presets.js";
import { enrichmentSettingsSchema } from "../../shared/metadata-enrichment.js";

export async function registerProcessingRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  function operationPermissions(
    user: ReturnType<typeof requireAuth>,
    selections:
      | import("../../shared/processing-policy.js").OperationSelections
      | undefined,
  ) {
    for (const selection of Object.values(selections ?? {})) {
      for (const id of [
        ...selection.before,
        selection.primary,
        ...selection.after,
      ]) {
        for (const permission of ctx.ingest.capabilities
          .list()
          .find((c) => c.id === id)?.permissions ?? [])
          ctx.authz.require(
            user,
            permission as import("../../shared/permissions.js").Permission,
          );
      }
    }
  }
  app.post("/api/v1/processing/destination-preview", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const body = z
      .object({
        moduleId: z.enum([
          "books",
          "comics",
          "audiobooks",
          "music",
          "movies",
          "tv",
          "podcasts",
        ]),
        libraryId: z.uuid(),
        filename: z
          .string()
          .min(1)
          .max(255)
          .refine((name) => !name.includes("/") && !name.includes("\\")),
        mountId: z.uuid().optional(),
        metadata: z
          .record(
            z.string().max(80),
            z.union([
              z.string().max(1000),
              z.number(),
              z.array(z.string().max(1000)).max(50),
            ]),
          )
          .optional(),
        override: patchProcessingPolicySchema.optional(),
      })
      .strict()
      .parse(request.body);
    if (body.override)
      ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    return {
      data: await previewStorage(ctx.db, ctx.files, ctx.processing, body),
    };
  });
  const presetState = async (
    client: Pick<import("pg").PoolClient, "query">,
    presetId: string,
  ) => {
    const rows = await client.query(
      "SELECT key,value FROM system_settings WHERE key=ANY($1)",
      [[INSTANCE_PRESETS_KEY, RESOURCE_POLICY_KEY, "metadata.enrichment"]],
    );
    const values = new Map(
      rows.rows.map((row) => [row.key as string, row.value]),
    );
    const document = instancePresetsDocumentSchema.parse(
      values.get(INSTANCE_PRESETS_KEY) ?? DEFAULT_INSTANCE_PRESETS,
    );
    const preset = document.presets.find(
      (candidate) => candidate.id === presetId,
    );
    if (!preset) throw new ValidationError("Preset not found");
    const currentResources = resourcePolicySchema.parse(
      values.get(RESOURCE_POLICY_KEY) ?? DEFAULT_RESOURCE_POLICY,
    );
    const metadata = enrichmentSettingsSchema.parse(
      values.get("metadata.enrichment") ?? {},
    );
    const nextResources = {
      ...preset.resources,
      revision: currentResources.revision + 1,
    };
    const nextMetadata = { ...metadata, modules: { ...metadata.modules } };
    for (const [module, mode] of Object.entries(preset.metadataModes)) {
      const key = module as keyof typeof metadata.modules;
      nextMetadata.modules[key] = {
        ...metadata.modules[key],
        mode,
        bulkMode: mode,
      };
    }
    const token = createHash("sha256")
      .update(
        JSON.stringify({
          preset,
          documentRevision: document.revision,
          currentResources,
          metadata,
        }),
      )
      .digest("hex");
    return {
      document,
      preset,
      currentResources,
      metadata,
      nextResources,
      nextMetadata,
      token,
    };
  };

  app.get("/api/v1/admin/system/presets", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const row = await ctx.db.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, INSTANCE_PRESETS_KEY),
    });
    return {
      data: instancePresetsDocumentSchema.parse(
        row?.value ?? DEFAULT_INSTANCE_PRESETS,
      ),
    };
  });
  app.put("/api/v1/admin/system/presets", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const input = instancePresetsDocumentSchema.parse(request.body);
    if (
      new Set(input.presets.map((preset) => preset.id)).size !==
      presetIds.length
    )
      throw new ValidationError("All six unique presets are required");
    const client = await ctx.db.$client.connect();
    let next;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      const row = await client.query(
        "SELECT value FROM system_settings WHERE key=$1 FOR UPDATE",
        [INSTANCE_PRESETS_KEY],
      );
      const current = instancePresetsDocumentSchema.parse(
        row.rows[0]?.value ?? DEFAULT_INSTANCE_PRESETS,
      );
      if (input.revision !== current.revision)
        throw new ValidationError("Presets changed; reload before saving");
      for (const preset of input.presets) {
        const prior = current.presets.find((entry) => entry.id === preset.id)!;
        if (
          preset.version <= prior.version &&
          JSON.stringify(preset) !== JSON.stringify(prior)
        )
          throw new ValidationError(`Increment version for ${preset.id}`);
      }
      next = { ...input, revision: input.revision + 1 };
      await client.query(
        "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
        [INSTANCE_PRESETS_KEY, JSON.stringify(next)],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await ctx.audit.log(
      user.id,
      "system.presets.updated",
      { revision: next.revision },
      request.ip,
      "system_settings",
      INSTANCE_PRESETS_KEY,
    );
    return { data: next };
  });
  app.post("/api/v1/admin/system/presets/:id/preview", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const { id } = z.object({ id: z.enum(presetIds) }).parse(request.params);
    const state = await presetState(ctx.db.$client, id);
    if (Object.keys(state.preset.metadataModes).length)
      ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_READ);
    return {
      data: {
        token: state.token,
        preset: { id, version: state.preset.version },
        resources: {
          before: state.currentResources,
          after: state.nextResources,
        },
        metadataModes: Object.entries(state.preset.metadataModes).map(
          ([module, mode]) => ({
            module,
            before:
              state.metadata.modules[
                module as keyof typeof state.metadata.modules
              ].mode,
            after: mode,
          }),
        ),
      },
    };
  });
  app.post("/api/v1/admin/system/presets/:id/apply", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const { id } = z.object({ id: z.enum(presetIds) }).parse(request.params);
    const { token } = z
      .object({ token: z.string().regex(/^[a-f0-9]{64}$/) })
      .parse(request.body);
    const client = await ctx.db.$client.connect();
    let applied;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      const state = await presetState(client, id);
      if (Object.keys(state.preset.metadataModes).length)
        ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
      if (token !== state.token)
        throw new ValidationError("Preset preview is stale; preview again");
      await client.query(
        "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
        [RESOURCE_POLICY_KEY, JSON.stringify(state.nextResources)],
      );
      if (Object.keys(state.preset.metadataModes).length)
        await client.query(
          "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
          ["metadata.enrichment", JSON.stringify(state.nextMetadata)],
        );
      await client.query("COMMIT");
      applied = { id, version: state.preset.version };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await ctx.audit.log(
      user.id,
      "system.preset.applied",
      applied,
      request.ip,
      "system_settings",
      INSTANCE_PRESETS_KEY,
    );
    return { data: applied };
  });
  app.get("/api/v1/processing/profiles", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    return { data: await ctx.processing.getProfiles() };
  });

  app.put("/api/v1/processing/profiles", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const document = ingestionProfilesDocumentSchema.parse(request.body);
    for (const profile of document.profiles)
      operationPermissions(user, profile.overrides.operationSelections);
    const data = await ctx.processing.putProfiles(document);
    await ctx.audit.log(
      user.id,
      "ingestion.profiles.updated",
      {
        revision: data.revision,
        profileIds: data.profiles.map((profile) => profile.id),
      },
      request.ip,
      "system_settings",
      "ingestion.profiles.v1",
    );
    return { data };
  });

  app.get("/api/v1/processing/effective", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const query = z
      .object({
        moduleId: z.string(),
        filename: z.string().min(1).max(255),
        mountId: z.uuid().optional(),
        profileId: z.string().optional(),
      })
      .parse(request.query);
    if (!isProcessingModuleId(query.moduleId))
      throw new ValidationError("Invalid processing module");
    const [effective, resources] = await Promise.all([
      ctx.processing.resolveEffectivePolicy(
        query.moduleId,
        query.filename.split(".").at(-1)?.toLowerCase() ?? "",
        query.mountId,
      ),
      ctx.db.query.systemSettings.findFirst({
        where: eq(schema.systemSettings.key, RESOURCE_POLICY_KEY),
      }),
    ]);
    if (query.profileId) {
      const document = await ctx.processing.getProfiles();
      const selected = document.profiles.find((p) => p.id === query.profileId);
      if (!selected) throw new ValidationError("Profile not found");
      const preview = await ctx.processing.previewEffectivePolicy(
        query.moduleId,
        query.filename.split(".").at(-1)?.toLowerCase() ?? "",
        query.mountId,
        { ...document, profiles: [{ ...selected, enabled: true }] },
      );
      if (!preview.profile)
        throw new ValidationError("Profile does not match this context");
      Object.assign(effective, preview, {
        sources: ["selected-profile-preview", ...preview.sources],
      });
    }
    const settings = await ctx.metadata.enrichment!.settings();
    const enrichment = {
      ...settings.modules[query.moduleId],
      ...effective.enrichment,
    };
    return {
      data: {
        ...effective,
        metadataEligibility: {
          ...enrichment,
          enabled: settings.enabled,
          effectiveMode: settings.enabled ? enrichment.mode : "embedded-only",
        },
        inheritedResources: resourcePolicySchema.parse(
          resources?.value ?? DEFAULT_RESOURCE_POLICY,
        ),
      },
    };
  });
  app.post("/api/v1/processing/effective/preview", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const body = z
      .object({
        moduleId: z.string(),
        format: z.string().regex(/^[a-z0-9]{1,16}$/),
        mountId: z.uuid().optional(),
        document: ingestionProfilesDocumentSchema,
      })
      .parse(request.body);
    if (!isProcessingModuleId(body.moduleId))
      throw new ValidationError("Invalid processing module");
    const [effective, resources] = await Promise.all([
      ctx.processing.previewEffectivePolicy(
        body.moduleId,
        body.format,
        body.mountId,
        body.document,
      ),
      ctx.db.query.systemSettings.findFirst({
        where: eq(schema.systemSettings.key, RESOURCE_POLICY_KEY),
      }),
    ]);
    return {
      data: {
        ...effective,
        inheritedResources: resourcePolicySchema.parse(
          resources?.value ?? DEFAULT_RESOURCE_POLICY,
        ),
      },
    };
  });
  app.post("/api/v1/processing/batch-preview", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const body = z
      .object({
        moduleId: z.string(),
        format: z.string().regex(/^[a-z0-9]{1,16}$/),
        mountId: z.uuid().optional(),
        override: authorizedBatchOverrideSchema,
      })
      .parse(request.body);
    if (!isProcessingModuleId(body.moduleId))
      throw new ValidationError("Invalid processing module");
    const effective = await ctx.processing.resolveEffectivePolicy(
      body.moduleId,
      body.format,
      body.mountId,
    );
    const policy = body.override.processing
      ? ctx.processing.applyAuthorizedOverride(
          body.moduleId,
          effective.policy,
          body.override.processing,
        )
      : effective.policy;
    return {
      data: {
        ...effective,
        policy,
        enrichment: {
          ...(effective.enrichment ?? {}),
          ...(body.override.enrichment ?? {}),
        },
        constraints: await ctx.processing.previewMountConstraints(
          body.mountId,
          policy,
        ),
        sources: [...effective.sources, "authorized-batch-override"],
      },
    };
  });
  app.get("/api/v1/admin/operations/resources", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const row = await ctx.db.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, RESOURCE_POLICY_KEY),
    });
    return {
      data: resourcePolicySchema.parse(row?.value ?? DEFAULT_RESOURCE_POLICY),
    };
  });

  app.put("/api/v1/admin/operations/resources", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const policy = resourcePolicySchema.parse(request.body);
    const client = await ctx.db.$client.connect();
    let next;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      const current = await client.query(
        "SELECT value FROM system_settings WHERE key=$1 FOR UPDATE",
        [RESOURCE_POLICY_KEY],
      );
      const stored = resourcePolicySchema.parse(
        current.rows[0]?.value ?? DEFAULT_RESOURCE_POLICY,
      );
      if (stored.revision !== policy.revision)
        throw new ValidationError(
          "Resource settings changed; reload before saving",
        );
      next = { ...policy, revision: policy.revision + 1 };
      await client.query(
        "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
        [RESOURCE_POLICY_KEY, JSON.stringify(next)],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await ctx.audit.log(
      user.id,
      "system.resources.updated",
      { globalConcurrency: policy.globalConcurrency },
      request.ip,
      "system_settings",
      RESOURCE_POLICY_KEY,
    );
    return { data: next };
  });
  app.get("/api/v1/processing/modules", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const modules = await ctx.processing.listModules();
    return {
      data: modules.map((m) => ({
        ...m,
        token: processingPolicyToken(m.policy),
      })),
    };
  });

  app.post(
    "/api/v1/processing/ctc/test",
    { config: { rateLimit: { max: 4, timeWindow: "1 minute" } } },
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
      return {
        data: await testCtcConnection(
          ctcPolicySchema.parse(request.body),
          AbortSignal.timeout(15000),
        ),
      };
    },
  );
  app.get("/api/v1/processing/ctc/status", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    return { data: ctcInstallationStatus() };
  });
  app.get("/api/v1/processing/policies", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const modules = await ctx.processing.listModules();
    return {
      data: modules.map((m) => ({
        ...m,
        token: processingPolicyToken(m.policy),
      })),
    };
  });

  app.get("/api/v1/processing/policies/:moduleId/preview", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const { moduleId } = z
      .object({ moduleId: z.string() })
      .parse(request.params);
    if (!isProcessingModuleId(moduleId)) {
      throw new ValidationError("Invalid processing module");
    }
    const policy = await ctx.processing.getPolicy(moduleId);
    const preview = ctx.processing.preview(moduleId, policy);
    return { data: preview };
  });

  app.patch("/api/v1/processing/policies/:moduleId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const { moduleId } = z
      .object({ moduleId: z.string() })
      .parse(request.params);
    if (!isProcessingModuleId(moduleId)) {
      throw new ValidationError("Invalid processing module");
    }
    const { expectedToken, ...patch } = z
      .object({ expectedToken: z.string().length(64).optional() })
      .passthrough()
      .parse(request.body);
    const parsed = patchProcessingPolicySchema.parse(patch);
    operationPermissions(user, parsed.operationSelections);
    const updated = await ctx.processing.updatePolicy(
      moduleId,
      parsed,
      expectedToken,
    );
    return { data: updated, token: processingPolicyToken(updated) };
  });
}

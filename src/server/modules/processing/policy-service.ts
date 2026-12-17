import { MEDIA_FORMATS } from "../../../shared/media-formats.js";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import {
  createDefaultPolicy,
  getProcessingModuleDefinition,
  isProcessingModuleId,
  normalizePolicy,
  patchProcessingPolicySchema,
  PROCESSING_MODULES,
  PROCESSING_TEMPLATE_FIELDS,
  resolveEnabledProcessingModules,
  type ModuleProcessingPolicy,
  type ProcessingModuleId,
} from "../../../shared/processing-policy.js";
import {
  renderPathTemplate,
  renderTitleTemplate,
  SAMPLE_METADATA,
  validateTemplateFields,
  type ProcessingTemplateMetadata,
} from "../../../shared/processing-templates.js";
import { ValidationError, ConflictError } from "../../../shared/errors.js";
import type { SystemSettingsService } from "../settings/system-service.js";
import type { FileService } from "../files/service.js";
import { archiveOriginalToTarGz } from "../ingest/original-retention.js";
import type { CapabilityRegistry } from "../ingest/capability-registry.js";
import { DEFAULT_EPUB_VALIDATOR } from "../../../shared/publication-validation.js";
import {
  EMPTY_INGESTION_PROFILES,
  INGESTION_PROFILES_KEY,
  ingestionProfilesDocumentSchema,
  profileMatches,
  selectIngestionProfile,
  type IngestionProfilesDocument,
} from "../../../shared/ingestion-profiles.js";
import { getCanonicalFieldsForModule } from "../../../shared/metadata-fields.js";
import {
  metadataModule,
  type EnrichmentModule,
} from "../../../shared/metadata-enrichment.js";
import {
  ProcessingDestinationResolver,
  type StorageLocationInfo,
} from "./destination-resolver.js";

const PROCESSING_POLICIES_KEY = "processing.policies";

export interface ProcessingModuleCapabilities {
  ingestAvailable: boolean;
  conversionAvailable: boolean;
  archiveAvailable: boolean;
  readAlongAvailable: boolean;
}

export interface ProcessingModuleView {
  moduleId: ProcessingModuleId;
  name: string;
  i18nKey: string;
  policy: ModuleProcessingPolicy;
  templateFields: readonly string[];
  destination: ReturnType<
    ProcessingDestinationResolver["resolveModuleDestination"]
  >;
  archiveDestination: ReturnType<
    ProcessingDestinationResolver["resolveArchiveDestination"]
  > | null;
  capabilities: ProcessingModuleCapabilities;
}

export class ProcessingPolicyService {
  private readonly destinationResolver = new ProcessingDestinationResolver();

  constructor(
    private readonly db: Database,
    private readonly systemSettings: SystemSettingsService,
    private readonly capabilities?: CapabilityRegistry,
  ) {}

  async getPoliciesRecord(): Promise<
    Partial<Record<ProcessingModuleId, ModuleProcessingPolicy>>
  > {
    const row = await this.db.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, PROCESSING_POLICIES_KEY),
    });
    const raw = row?.value as
      | { policies?: Partial<Record<string, ModuleProcessingPolicy>> }
      | undefined;
    return (raw?.policies ?? {}) as Partial<
      Record<ProcessingModuleId, ModuleProcessingPolicy>
    >;
  }

  async getPolicy(
    moduleId: ProcessingModuleId,
  ): Promise<ModuleProcessingPolicy> {
    const record = await this.getPoliciesRecord();
    return normalizePolicy(moduleId, record[moduleId]);
  }

  async getProfiles(): Promise<IngestionProfilesDocument> {
    const row = await this.db.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, INGESTION_PROFILES_KEY),
    });
    return ingestionProfilesDocumentSchema.parse(
      row?.value ?? EMPTY_INGESTION_PROFILES,
    );
  }

  async putProfiles(raw: unknown): Promise<IngestionProfilesDocument> {
    await this.capabilities?.refreshAvailability();
    const input = ingestionProfilesDocumentSchema.parse(raw);
    for (let i = 0; i < input.profiles.length; i++)
      for (const other of input.profiles.slice(i + 1)) {
        const p = input.profiles[i]!;
        const intersects = (a: string[], b: string[]) =>
          !a.length || !b.length || a.some((v) => b.includes(v));
        if (
          p.enabled &&
          other.enabled &&
          p.priority === other.priority &&
          intersects(p.formats, other.formats) &&
          intersects(p.modules, other.modules) &&
          intersects(p.mountIds, other.mountIds)
        )
          throw new ValidationError(
            "Equal-priority profiles have ambiguous routing",
          );
      }
    if (
      new Set(input.profiles.map((profile) => profile.id)).size !==
      input.profiles.length
    )
      throw new ValidationError("Profile IDs must be unique");
    for (const profile of input.profiles) {
      if (
        profile.formats.some(
          (format) => !MEDIA_FORMATS.some((entry) => entry.id === format),
        )
      )
        throw new ValidationError("Profile file type is not registered");
      await this.validateStorageReferences(profile.overrides);
      for (const mountId of profile.mountIds) {
        const mount = await this.db.query.storageLocations.findFirst({
          where: eq(schema.storageLocations.id, mountId),
        });
        if (!mount)
          throw new ValidationError(
            `Profile ${profile.id} references an unknown mount`,
          );
        if (
          mount.kind !== "managed" &&
          (profile.overrides.sourceRetirement === "delete-after-publication" ||
            ["retire", "period"].includes(
              profile.overrides.storage?.retention.mode ?? "",
            ))
        )
          throw new ValidationError(
            `Profile ${profile.id} cannot retire sources on a non-managed mount`,
          );
      }
      for (const moduleId of profile.modules.length
        ? profile.modules
        : PROCESSING_MODULES.map((module) => module.id)) {
        this.validatePolicyPatch(moduleId, profile.overrides);
        if (profile.overrides.operationSelections) {
          try {
            this.capabilities?.validateSelections(
              profile.overrides.operationSelections,
              moduleId,
              profile.formats,
            );
          } catch (error) {
            throw new ValidationError(
              error instanceof Error
                ? error.message
                : "Invalid operation selection",
            );
          }
        }
        if (profile.enrichment) {
          const available = new Set(
            getCanonicalFieldsForModule(
              metadataModule(moduleId as EnrichmentModule),
            ).map((field) => field.id),
          );
          if (
            [
              ...(profile.enrichment.requiredIdentity ?? []),
              ...(profile.enrichment.desiredFields ?? []),
            ].some((field) => !available.has(field))
          )
            throw new ValidationError(
              `Enrichment field is unavailable for ${moduleId}`,
            );
        }
        const policy = normalizePolicy(moduleId, {
          ...(await this.getPolicy(moduleId)),
          ...profile.overrides,
        });
        if (profile.enabled && policy.conversion.enabled) {
          for (const format of profile.formats) {
            const available =
              this.capabilities
                ?.list()
                .filter(
                  (capability) =>
                    capability.available &&
                    capability.operation === "publication-convert" &&
                    capability.modules.includes(moduleId) &&
                    capability.formats.includes(format) &&
                    capability.targets?.includes("epub-3.3"),
                ) ?? [];
            const selected =
              policy.conversion.implementations?.[
                format as keyof typeof policy.conversion.implementations
              ];
            if (
              selected
                ? !available.some((capability) => capability.id === selected)
                : available.length !== 1
            )
              throw new ValidationError(
                `No unambiguous available converter for ${moduleId}/${format}`,
              );
          }
          const validator =
            policy.conversion.validator?.implementation ??
            DEFAULT_EPUB_VALIDATOR;
          if (
            !this.capabilities
              ?.list()
              .some(
                (capability) =>
                  capability.id === validator &&
                  capability.available &&
                  capability.operation === "publication-conformance" &&
                  capability.modules.includes(moduleId),
              )
          )
            throw new ValidationError(
              `Publication validator ${validator} is unavailable`,
            );
        }
      }
    }
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      const current = await client.query(
        "SELECT value FROM system_settings WHERE key=$1 FOR UPDATE",
        [INGESTION_PROFILES_KEY],
      );
      const stored = ingestionProfilesDocumentSchema.parse(
        current.rows[0]?.value ?? EMPTY_INGESTION_PROFILES,
      );
      if (input.revision !== stored.revision)
        throw new ValidationError("Profiles changed; reload before saving");
      for (const profile of input.profiles) {
        const previous = stored.profiles.find(
          (candidate) => candidate.id === profile.id,
        );
        if (
          previous &&
          profile.version <= previous.version &&
          JSON.stringify(profile) !== JSON.stringify(previous)
        )
          throw new ValidationError(
            `Increment version for changed profile ${profile.id}`,
          );
      }
      const next = { ...input, revision: stored.revision + 1 };
      await client.query(
        "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
        [INGESTION_PROFILES_KEY, JSON.stringify(next)],
      );
      await client.query("COMMIT");
      return next;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async resolveEffectivePolicy(
    moduleId: ProcessingModuleId,
    format: string,
    mountId?: string,
    selectedProfileId?: string,
  ) {
    const base = await this.getPolicy(moduleId);
    const profiles = (await this.getProfiles()).profiles;
    const profile = selectedProfileId
      ? profiles.find(
          (candidate) =>
            candidate.id === selectedProfileId &&
            profileMatches(candidate, moduleId, format, mountId),
        )
      : selectIngestionProfile(profiles, moduleId, format, mountId);
    if (selectedProfileId && !profile)
      throw new ValidationError(
        "Selected ingestion preset is unavailable for this file and destination",
      );
    if (profile) this.validatePolicyPatch(moduleId, profile.overrides);
    const policy = profile
      ? normalizePolicy(moduleId, {
          ...base,
          ...profile.overrides,
          operationSelections: {
            ...base.operationSelections,
            ...profile.overrides.operationSelections,
          },
        })
      : base;
    const constraints = await this.previewMountConstraints(mountId, policy);
    return {
      policy,
      enrichment: profile?.enrichment ?? null,
      constraints,
      profile: profile ? { id: profile.id, version: profile.version } : null,
      profileSelections: profile?.overrides.operationSelections ?? {},
      sources: profile
        ? ["module", `profile:${profile.id}@${profile.version}`]
        : ["module"],
    };
  }

  async previewEffectivePolicy(
    moduleId: ProcessingModuleId,
    format: string,
    mountId: string | undefined,
    raw: unknown,
  ) {
    const document = ingestionProfilesDocumentSchema.parse(raw);
    const base = await this.getPolicy(moduleId);
    const profile = selectIngestionProfile(
      document.profiles,
      moduleId,
      format,
      mountId,
    );
    const policy = profile
      ? normalizePolicy(moduleId, {
          ...base,
          ...profile.overrides,
          operationSelections: {
            ...base.operationSelections,
            ...profile.overrides.operationSelections,
          },
        })
      : base;
    if (profile) this.validatePolicyPatch(moduleId, profile.overrides);
    if (policy.conversion.enabled) {
      const available =
        this.capabilities
          ?.list()
          .filter(
            (capability) =>
              capability.available &&
              capability.operation === "publication-convert" &&
              capability.modules.includes(moduleId) &&
              capability.formats.includes(format) &&
              capability.targets?.includes("epub-3.3"),
          ) ?? [];
      const requested =
        policy.conversion.implementations?.[
          format as keyof typeof policy.conversion.implementations
        ];
      if (
        requested
          ? !available.some((capability) => capability.id === requested)
          : available.length !== 1
      )
        throw new ValidationError(
          `No unambiguous available converter for ${moduleId}/${format}`,
        );
    }
    const constraints = await this.previewMountConstraints(mountId, policy);
    return {
      policy,
      enrichment: profile?.enrichment ?? null,
      constraints,
      profile: profile ? { id: profile.id, version: profile.version } : null,
      sources: profile
        ? ["module", `profile:${profile.id}@${profile.version}`]
        : ["module"],
    };
  }

  applyAuthorizedOverride(
    moduleId: ProcessingModuleId,
    base: ModuleProcessingPolicy,
    raw: unknown,
  ): ModuleProcessingPolicy {
    const patch = patchProcessingPolicySchema.parse(raw);
    this.validatePolicyPatch(moduleId, patch);
    return normalizePolicy(moduleId, { ...base, ...patch });
  }

  async previewMountConstraints(
    mountId: string | undefined,
    policy: ModuleProcessingPolicy,
  ) {
    if (!mountId)
      return {
        source: null,
        warnings: ["Select a source mount to inspect mount constraints"],
      };
    const mount = await this.db.query.storageLocations.findFirst({
      where: eq(schema.storageLocations.id, mountId),
    });
    if (!mount) throw new ValidationError("Source mount not found");
    const warnings: string[] = [];
    if (
      mount.kind !== "managed" &&
      (policy.sourceRetirement === "delete-after-publication" ||
        ["retire", "period"].includes(policy.storage?.retention.mode ?? ""))
    )
      warnings.push("Source retirement is forbidden for this mount");
    if (!mount.hashEnabled && policy.identityHashing !== "disabled")
      warnings.push(
        "Mount hashing is disabled; identity hashing cannot be enabled here",
      );
    return {
      source: {
        id: mount.id,
        name: mount.name,
        kind: mount.kind,
        hashEnabled: mount.hashEnabled,
        operations: mount.operations,
      },
      warnings,
    };
  }

  async getAllPolicies(): Promise<
    Record<ProcessingModuleId, ModuleProcessingPolicy>
  > {
    const record = await this.getPoliciesRecord();
    const result = {} as Record<ProcessingModuleId, ModuleProcessingPolicy>;
    for (const mod of PROCESSING_MODULES) {
      result[mod.id] = normalizePolicy(mod.id, record[mod.id]);
    }
    return result;
  }

  private validatePolicyPatch(
    moduleId: ProcessingModuleId,
    patch: Partial<ModuleProcessingPolicy>,
  ): void {
    if (
      patch.sourceRetirement === "delete-after-publication" &&
      moduleId !== "books"
    )
      throw new ValidationError(
        "Legacy source retirement is limited to books; use storage.retention for other modules",
      );
    if (patch.readAlong !== undefined && moduleId !== "books") {
      throw new ValidationError(
        "readAlong is only supported for the books module",
      );
    }

    if (patch.conversion?.enabled) {
      const capabilities = this.capabilities?.list() ?? [];
      const converters = capabilities.filter(
        (entry) =>
          entry.operation === "publication-convert" &&
          entry.available &&
          entry.modules.includes(moduleId) &&
          entry.targets?.includes("epub-3.3"),
      );
      if (!converters.length)
        throw new ValidationError(`No available converter for ${moduleId}`);
      for (const [format, id] of Object.entries(
        patch.conversion.implementations ?? {},
      ))
        if (
          !converters.some(
            (entry) => entry.id === id && entry.formats.includes(format),
          )
        )
          throw new ValidationError(
            `Converter ${id} is unavailable for ${moduleId}/${format}`,
          );
      const validator =
        patch.conversion.validator?.implementation ?? DEFAULT_EPUB_VALIDATOR;
      if (
        !capabilities.some(
          (entry) =>
            entry.id === validator &&
            entry.operation === "publication-conformance" &&
            entry.available &&
            entry.modules.includes(moduleId),
        )
      )
        throw new ValidationError(
          `Publication validator ${validator} is unavailable`,
        );
    }

    const current = createDefaultPolicy(moduleId);
    const merged = normalizePolicy(moduleId, {
      ...current,
      ...patch,
      fileOperations: { ...current.fileOperations, ...patch.fileOperations },
      conversion: { ...current.conversion, ...patch.conversion },
      originalRetention: {
        ...current.originalRetention,
        ...patch.originalRetention,
      },
    });

    for (const [label, template] of [
      ["titleTemplate", merged.titleTemplate],
      ["pathTemplate", merged.pathTemplate],
    ] as const) {
      const fieldError = validateTemplateFields(moduleId, template);
      if (fieldError) {
        throw new ValidationError(`${label}: ${fieldError}`);
      }
    }

    const titlePreview = renderTitleTemplate(
      merged.titleTemplate,
      SAMPLE_METADATA[moduleId],
      moduleId,
      "epub",
    );
    if (!titlePreview || titlePreview === "Untitled.epub") {
      if (!merged.titleTemplate.includes("{Title}")) {
        // allow templates without title if other fields present
      }
    }
  }

  private async validateStorageReferences(
    policy: Partial<ModuleProcessingPolicy>,
  ) {
    const storage = policy.storage;
    if (!storage) return;
    for (const [id, archive] of [
      [storage.destinationStorageLocationId, false],
      [storage.retention.archiveStorageLocationId, true],
    ] as const) {
      if (!id) continue;
      const mount = await this.db.query.storageLocations.findFirst({
        where: eq(schema.storageLocations.id, id),
      });
      if (!mount) throw new ValidationError("Unknown storage policy mount");
      if (archive && (mount.kind !== "managed" || !mount.operations.write))
        throw new ValidationError("Archive requires a writable managed mount");
      if (
        !archive &&
        storage.operation !== "reference" &&
        (mount.kind !== "managed" || !mount.operations.write)
      )
        throw new ValidationError(
          "Managed operation requires a writable managed mount",
        );
    }
  }

  async updatePolicy(
    moduleId: ProcessingModuleId,
    patch: unknown,
    expectedToken?: string,
  ): Promise<ModuleProcessingPolicy> {
    await this.capabilities?.refreshAvailability();
    if (!isProcessingModuleId(moduleId)) {
      throw new ValidationError("Invalid processing module");
    }
    const parsed = patchProcessingPolicySchema.parse(patch);
    if (parsed.operationSelections)
      for (const [operation, selection] of Object.entries(
        parsed.operationSelections,
      )) {
        const formats =
          this.capabilities?.list().find((c) => c.id === selection.primary)
            ?.formats ?? [];
        try {
          this.capabilities?.validateSelections(
            { [operation]: selection },
            moduleId,
            formats,
          );
        } catch (error) {
          throw new ValidationError(
            error instanceof Error
              ? error.message
              : "Invalid operation selection",
          );
        }
      }
    this.validatePolicyPatch(moduleId, parsed);
    await this.validateStorageReferences(parsed);

    const client = await this.db.$client.connect();
    let updated: ModuleProcessingPolicy;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      const record =
        (
          await client.query(
            "SELECT value FROM system_settings WHERE key=$1 FOR UPDATE",
            [PROCESSING_POLICIES_KEY],
          )
        ).rows[0]?.value?.policies ?? {};
      if (
        expectedToken &&
        expectedToken !==
          processingPolicyToken(normalizePolicy(moduleId, record[moduleId]))
      )
        throw new ConflictError(
          "Module defaults changed; reload before saving",
        );
      updated = normalizePolicy(moduleId, { ...record[moduleId], ...parsed });
      record[moduleId] = updated;
      await client.query(
        "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
        [PROCESSING_POLICIES_KEY, { policies: record }],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await this.syncLibraryPolicy(moduleId, updated);
    return updated;
  }

  private async syncLibraryPolicy(
    moduleId: ProcessingModuleId,
    policy: ModuleProcessingPolicy,
  ): Promise<void> {
    const contentTypeMap: Partial<
      Record<
        ProcessingModuleId,
        "book" | "audiobook" | "music" | "movies" | "tv"
      >
    > = {
      books: "book",
      comics: "book",
      audiobooks: "audiobook",
      music: "music",
      movies: "movies",
      tv: "tv",
    };
    const contentType = contentTypeMap[moduleId];
    if (!contentType) return;

    const libraries = await this.db
      .select()
      .from(schema.libraries)
      .where(eq(schema.libraries.contentType, contentType));

    const target = libraries[0];
    if (!target) return;

    await this.db
      .update(schema.libraries)
      .set({
        organizationPolicy: {
          ...target.organizationPolicy,
          mode: policy.fileOperations.organizeIntoLibrary
            ? "managed"
            : "in_place",
          template: policy.pathTemplate,
        },
        normalizationPolicy:
          moduleId === "books" && policy.conversion.enabled
            ? { epub: { enabled: true, target: "epub-3.3" } }
            : { epub: { enabled: false, target: "epub-3.3" } },
        updatedAt: new Date(),
      })
      .where(eq(schema.libraries.id, target.id));
  }

  async listStorageLocations(): Promise<StorageLocationInfo[]> {
    const rows = await this.db.select().from(schema.storageLocations);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      rootPath: r.rootPath,
      kind: r.kind,
    }));
  }

  async listModules(): Promise<ProcessingModuleView[]> {
    const enabledMedia = await this.systemSettings.getEnabledModules();
    const enabled = resolveEnabledProcessingModules(enabledMedia);
    const policies = await this.getAllPolicies();
    const locations = await this.listStorageLocations();

    return enabled.map((moduleId) => {
      const def = getProcessingModuleDefinition(moduleId);
      const policy = policies[moduleId];
      const destination = this.destinationResolver.resolveModuleDestination(
        moduleId,
        locations,
      );
      const archiveIntent = policy.originalRetention.archiveDestinationIntent;
      const archiveDestination = archiveIntent
        ? this.destinationResolver.resolveArchiveDestination(
            archiveIntent,
            locations,
          )
        : null;

      return {
        moduleId,
        name: def.name,
        i18nKey: def.i18nKey,
        policy,
        templateFields: PROCESSING_TEMPLATE_FIELDS[moduleId],
        destination,
        archiveDestination,
        capabilities: {
          ingestAvailable: def.ingestAvailable,
          conversionAvailable:
            !!this.capabilities
              ?.list()
              .some(
                (d) =>
                  d.operation === "publication-convert" &&
                  d.modules.includes(moduleId) &&
                  d.available,
              ) &&
            !!this.capabilities
              ?.list()
              .some(
                (d) =>
                  d.id ===
                    (policy.conversion.validator?.implementation ??
                      DEFAULT_EPUB_VALIDATOR) && d.available,
              ),
          archiveAvailable: false,
          readAlongAvailable:
            moduleId === "books" &&
            !!this.capabilities
              ?.list()
              .some((c) => c.id === "feylore.storyteller.ctc" && c.available),
        },
      };
    });
  }

  preview(
    moduleId: ProcessingModuleId,
    policy: ModuleProcessingPolicy,
    metadata?: ProcessingTemplateMetadata,
    extension = "epub",
  ): { title: string; path: string; fullPath: string | null } {
    const sample = metadata ?? SAMPLE_METADATA[moduleId];
    const title = renderTitleTemplate(
      policy.titleTemplate,
      sample,
      moduleId,
      extension,
    );
    const dir = renderPathTemplate(policy.pathTemplate, sample, moduleId);
    return {
      title,
      path: dir,
      fullPath: dir ? `${dir}/${title}` : title,
    };
  }

  async archiveOriginalIfEnabled(params: {
    moduleId: ProcessingModuleId;
    files: FileService;
    sourceStorageLocationId: string;
    sourceRelativePath: string;
    archiveBasename: string;
  }): Promise<string[]> {
    if (params.moduleId !== "books") return [];

    const policy = await this.getPolicy(params.moduleId);
    if (!policy.originalRetention.enabled) return [];

    const intent = policy.originalRetention.archiveDestinationIntent;
    if (!intent) {
      return ["original-archive-skipped-no-intent"];
    }

    const locations = await this.listStorageLocations();
    const archiveDest = this.destinationResolver.resolveArchiveDestination(
      intent,
      locations,
    );
    if (!archiveDest.storageLocationId) {
      return ["original-archive-skipped-unresolved"];
    }

    const sourceAdapter = params.files
      .getStorageService()
      .getAdapter(params.sourceStorageLocationId);
    const destAdapter = params.files
      .getStorageService()
      .getAdapter(archiveDest.storageLocationId);

    const archiveRelative = `${intent}/${params.archiveBasename}`;
    await archiveOriginalToTarGz({
      sourceAdapter,
      sourceRelativePath: params.sourceRelativePath,
      destAdapter,
      destRelativeArchivePath: archiveRelative,
    });

    return [`original-archived:${archiveRelative}.tar.gz`];
  }
}

export const processingPolicyToken = (policy: ModuleProcessingPolicy) =>
  createHash("sha256").update(JSON.stringify(policy)).digest("hex");

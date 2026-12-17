import { eq, and, isNull, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { metadataWriteScope } from "../../db/execution-fence.js";
import { AuthorizationService } from "../authorization/service.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import { ForbiddenError } from "../../../shared/errors.js";
import type { MetadataProviderRegistry } from "./registry.js";
import type { MetadataEnrichmentService } from "./enrichment.js";
import { getMetadataSourceCategory } from "../../../shared/metadata-source-category.js";
import type { MetadataFetchContext } from "../../../shared/metadata-contract/index.js";
import type { MetadataSourceDescriptor } from "../../../shared/metadata-contract/index.js";
import type { MediaModuleId } from "../../../shared/media-modules.js";
import {
  mergeMetadataFields,
  extractPayloadValueForField,
  permitsMetadataFieldUpdate,
  type MergeInput,
} from "./merge.js";
import { MetadataFormattingService } from "./formatting.js";
import { applyIngestFormatting } from "./apply-ingest-formatting.js";
import { resolveEditionFormatPreference } from "../../../shared/metadata-edition-preference.js";
import { readConfiguredEditionFormatPreference } from "./edition-preference.js";
import { decryptConfig, encryptConfig } from "../../security/secrets.js";
import { redactMetadataDiagnostic } from "./diagnostics.js";
import type {
  ConnectionStatus,
  SourceAvailabilityStatus,
} from "../../../shared/metadata-settings.js";

export class MetadataService {
  enrichment?: MetadataEnrichmentService;
  getDb() {
    return this.db;
  }
  async permitsRemoteArtwork(sourceKey: string | undefined) {
    if (!sourceKey || !this.registry.get(sourceKey)) return false;
    return (
      !this.registry.datasets ||
      (await this.registry.datasets.retrievalPolicy(sourceKey)) ===
        "local-cache-remote"
    );
  }
  async getEditionIdentifiers(manifestationId: string) {
    const row = await this.db.query.creativeWorkManifestations.findFirst({
      where: eq(schema.creativeWorkManifestations.id, manifestationId),
    });
    if (row?.externalId && row.externalIdType === "isbn") {
      const value = row.externalId.replace(/[-\s]/g, "");
      if (/^97[89]\d{10}$/.test(value)) return { isbn13: value };
      if (/^\d{9}[\dXx]$/.test(value)) return { isbn10: value };
    }
    return row?.externalId &&
      (row.externalIdType === "isbn10" ||
        row.externalIdType === "isbn13" ||
        row.externalIdType === "asin")
      ? { [row.externalIdType]: row.externalId }
      : {};
  }
  async withSubjectWrite<T>(
    type: string,
    id: string,
    write: () => Promise<T>,
  ): Promise<T> {
    const key = `metadata:${type}:${id}`;
    const current = metadataWriteScope.getStore();
    if (current?.active && current.pool === this.db.$client) {
      if (!current.subjects.has(key)) {
        await current.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
          [key],
        );
        current.subjects.add(key);
      }
      return write();
    }
    const client = await this.db.$client.connect();
    let pending = Promise.resolve();
    const scope = {
      pool: this.db.$client,
      client,
      subjects: new Set([key]),
      active: true,
      query: (query: import("pg").QueryConfig | string, values?: unknown[]) => {
        const result = pending.then(() => client.query(query, values));
        pending = result.then(
          () => {},
          () => {},
        );
        return result;
      },
      drain: () => pending,
    };
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [key],
      );
      const result = await metadataWriteScope.run(scope, write);
      scope.active = false;
      await scope.drain();
      await client.query("COMMIT");
      return result;
    } catch (error) {
      scope.active = false;
      await scope.drain();
      await client.query("ROLLBACK");
      throw error;
    } finally {
      scope.active = false;
      client.release();
    }
  }
  /** The same alias vocabulary is applied before voting, for every resolution entry point. */
  async reconcileFields(
    input: MergeInput,
    subject?: { type: string; id: string },
    preview = false,
  ) {
    const sourcePayloads = new Map<string, Record<string, unknown>>();
    const formatting = new MetadataFormattingService(this.db);
    for (const [key, payload] of input.sourcePayloads) {
      const normalized = structuredClone(payload);
      await applyIngestFormatting(
        formatting,
        normalized,
        input.overriddenFields,
        { source: key },
        preview,
      );
      sourcePayloads.set(key, normalized);
    }
    // Recheck persisted protection after provider I/O, including explicit null overrides.
    const protectedFields = new Set(input.overriddenFields);
    const overrides = subject
      ? await this.getOverrides(subject.type, subject.id)
      : [];
    if (subject)
      for (const override of overrides) protectedFields.add(override.field);
    const existingValues: MergeInput["existingValues"] =
      input.existingValues ??
      (subject?.type === "book"
        ? await this.db.query.books.findFirst({
            where: eq(schema.books.id, subject.id),
          })
        : subject?.type === "audiobook"
          ? await this.db.query.audiobooks.findFirst({
              where: eq(schema.audiobooks.id, subject.id),
            })
          : subject?.type === "album"
            ? await this.db.query.albums.findFirst({
                where: eq(schema.albums.id, subject.id),
              })
            : subject?.type === "movie"
              ? await this.db.query.movies.findFirst({
                  where: eq(schema.movies.id, subject.id),
                })
              : subject?.type === "tv_episode"
                ? await this.db.query.tvEpisodes.findFirst({
                    where: eq(schema.tvEpisodes.id, subject.id),
                  })
                : subject?.type === "podcast_episode"
                  ? await this.db.query.podcastEpisodes.findFirst({
                      where: eq(schema.podcastEpisodes.id, subject.id),
                    })
                  : undefined);
    if (subject?.type === "book" && existingValues && !input.existingValues) {
      existingValues.authors = (
        await this.db
          .select({ name: schema.bookAuthors.name })
          .from(schema.bookAuthors)
          .where(eq(schema.bookAuthors.bookId, subject.id))
      ).map((row) => row.name);
      existingValues.genres = (
        await this.db
          .select({ name: schema.bookGenres.name })
          .from(schema.bookGenres)
          .where(eq(schema.bookGenres.bookId, subject.id))
      ).map((row) => row.name);
      existingValues.tags = (
        await this.db
          .select({ name: schema.bookTags.name })
          .from(schema.bookTags)
          .where(eq(schema.bookTags.bookId, subject.id))
      ).map((r) => r.name);
    }
    const comparableExisting = existingValues
      ? (structuredClone(existingValues) as Record<string, unknown>)
      : undefined;
    if (comparableExisting && "coverFileId" in comparableExisting)
      comparableExisting.cover = comparableExisting.coverFileId;
    if (comparableExisting && "runtimeSeconds" in comparableExisting)
      comparableExisting.runtime = comparableExisting.runtimeSeconds;
    if (comparableExisting && subject) {
      // Explicit relational mappings keep fill-only-missing policy aware of existing collections.
      const associations: Record<string, Array<[string, string]>> = {
        book: [
          [
            "contributors",
            "SELECT name FROM book_contributors WHERE book_id=$1 ORDER BY sort_order",
          ],
          ["tags", "SELECT name FROM book_tags WHERE book_id=$1 ORDER BY name"],
        ],
        audiobook: [
          [
            "authors",
            "SELECT name FROM audiobook_authors WHERE audiobook_id=$1 ORDER BY sort_order",
          ],
          [
            "narrator",
            "SELECT name FROM audiobook_narrators WHERE audiobook_id=$1 ORDER BY sort_order",
          ],
          [
            "genres",
            "SELECT name FROM audiobook_genres WHERE audiobook_id=$1 ORDER BY name",
          ],
        ],
        album: [
          [
            "authors",
            "SELECT a.name FROM music_artists a JOIN album_artists r ON r.artist_id=a.id WHERE r.album_id=$1 ORDER BY r.sort_order",
          ],
          [
            "genres",
            "SELECT name FROM album_genres WHERE album_id=$1 ORDER BY name",
          ],
        ],
        movie: [
          [
            "genres",
            "SELECT name FROM movie_genres WHERE movie_id=$1 ORDER BY name",
          ],
        ],
      };
      for (const [field, query] of associations[subject.type] ?? [])
        comparableExisting[field] = (
          await this.db.$client.query(query, [subject.id])
        ).rows.map((row) => row.name);
      if (subject.type === "book") {
        const series = (
          await this.db.$client.query(
            "SELECT s.name,m.position FROM book_series s JOIN book_series_members m ON m.series_id=s.id WHERE m.book_id=$1 ORDER BY s.id LIMIT 1",
            [subject.id],
          )
        ).rows[0];
        comparableExisting.series = series?.name;
        comparableExisting.seriesPosition = series?.position;
      }
      if ("cover_file_id" in comparableExisting)
        comparableExisting.cover = comparableExisting.cover_file_id;
      if ("runtime_seconds" in comparableExisting)
        comparableExisting.runtime = comparableExisting.runtime_seconds;
    }
    if (comparableExisting)
      for (const override of overrides)
        comparableExisting[override.field] = override.value;
    if (comparableExisting)
      await applyIngestFormatting(
        formatting,
        comparableExisting,
        protectedFields,
        undefined,
        preview,
      );
    const result = mergeMetadataFields({
      ...input,
      existingValues: comparableExisting,
      sourcePayloads,
      overriddenFields: protectedFields,
    });
    if (preview)
      for (const [field, candidates] of Object.entries(result.candidates))
        for (const candidate of candidates) {
          const original = input.sourcePayloads.get(candidate.source);
          candidate.raw = original
            ? (extractPayloadValueForField(
                original,
                field as import("../../../shared/metadata-fields.js").CanonicalFieldId,
              ) ?? null)
            : null;
        }
    if (subject && !preview)
      await this.storeRecord({
        providerKey: "feylore.reconciliation",
        subjectType: subject.type,
        subjectId: subject.id,
        payload: {
          version: 1,
          normalizationVersion: 1,
          values: result.values,
          provenance: result.provenance,
          fields: result.evidence,
          policy: input.matchingRules,
        },
      });
    return {
      ...result,
      writableFields: [...input.fieldPolicies.keys()].filter((field) =>
        permitsMetadataFieldUpdate(
          field,
          comparableExisting?.[field],
          input.matchingRules,
          protectedFields,
        ),
      ),
      preview: preview
        ? {
            normalized: Object.fromEntries(sourcePayloads),
            existing: comparableExisting,
            protectedFields: [...protectedFields],
          }
        : undefined,
    };
  }
  private connectionCache = new Map<
    string,
    { status: ConnectionStatus; message?: string; at: number }
  >();

  constructor(
    private readonly db: Database,
    private readonly registry: MetadataProviderRegistry,
    private readonly encryptionSecret: string,
  ) {}

  async listProviders() {
    return this.db
      .select({
        id: schema.metadataProviders.id,
        key: schema.metadataProviders.key,
        contractVersion: schema.metadataProviders.contractVersion,
        enabled: schema.metadataProviders.enabled,
        hasConfig: schema.metadataProviders.configEncrypted,
      })
      .from(schema.metadataProviders);
  }

  async getProviderRow(key: string) {
    return this.db.query.metadataProviders.findFirst({
      where: eq(schema.metadataProviders.key, key),
    });
  }

  async upsertProvider(input: {
    key: string;
    contractVersion: string;
    enabled?: boolean;
    configEncrypted?: string;
  }) {
    const existing = await this.db.query.metadataProviders.findFirst({
      where: eq(schema.metadataProviders.key, input.key),
    });
    if (existing) {
      await this.db
        .update(schema.metadataProviders)
        .set({
          enabled: input.enabled ?? existing.enabled,
          configEncrypted: input.configEncrypted ?? existing.configEncrypted,
          updatedAt: new Date(),
        })
        .where(eq(schema.metadataProviders.id, existing.id));
      return existing.id;
    }
    const id = generateId();
    await this.db.insert(schema.metadataProviders).values({
      id,
      key: input.key,
      contractVersion: input.contractVersion,
      enabled: input.enabled ?? false,
      configEncrypted: input.configEncrypted,
    });
    return id;
  }

  async getEnabledProviderKeys(): Promise<string[]> {
    const rows = await this.db
      .select({ key: schema.metadataProviders.key })
      .from(schema.metadataProviders)
      .where(eq(schema.metadataProviders.enabled, true));
    return rows.map((r) => r.key);
  }

  async getEnabledProviderKeysForModule(
    mediaModule: MediaModuleId,
  ): Promise<string[]> {
    const enabled = await this.getEnabledProviderKeys();
    return enabled.filter((key) => {
      const d = this.registry.getDescriptor(key);
      if (!d?.mediaModules.includes(mediaModule)) return false;
      if (d.implemented === false) return false;
      return getMetadataSourceCategory(d) === "provider";
    });
  }

  decryptProviderConfig(encrypted: string | null | undefined) {
    if (!encrypted) return undefined;
    try {
      return decryptConfig(this.encryptionSecret, encrypted);
    } catch {
      try {
        return JSON.parse(
          Buffer.from(encrypted, "base64").toString("utf8"),
        ) as Record<string, unknown>;
      } catch {
        return undefined;
      }
    }
  }

  encryptProviderConfig(config: Record<string, unknown>): string {
    return encryptConfig(this.encryptionSecret, config);
  }

  async loadProviderConfigs(): Promise<Map<string, Record<string, unknown>>> {
    const rows = await this.listProviders();
    const configs = new Map<string, Record<string, unknown>>();
    for (const row of rows) {
      if (!row.hasConfig) continue;
      const config = this.decryptProviderConfig(row.hasConfig);
      if (config) configs.set(row.key, config);
    }
    return configs;
  }

  getAvailabilityStatus(
    descriptor: MetadataSourceDescriptor,
    enabled: boolean,
    configured: boolean,
  ): SourceAvailabilityStatus {
    if (descriptor.implemented === false) return "not_implemented";
    const requiresConfig = descriptor.configSchema?.some((f) => f.required);
    if (requiresConfig && !configured) return "configuration_required";
    if (configured) return "configured";
    if (enabled) return "available";
    return "available";
  }

  getConnectionStatus(key: string): ConnectionStatus {
    const cached = this.connectionCache.get(key);
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) {
      return cached.status;
    }
    return "unknown";
  }

  setConnectionStatus(
    key: string,
    status: ConnectionStatus,
    message?: string,
  ): void {
    this.connectionCache.set(key, { status, message, at: Date.now() });
  }

  async listProvidersWithDescriptors(mediaModule?: MediaModuleId) {
    const dbRows = await this.listProviders();
    const dbByKey = new Map(dbRows.map((r) => [r.key, r]));
    const descriptors = this.registry.listDescriptors(mediaModule);

    return descriptors.map((descriptor) => {
      const row = dbByKey.get(descriptor.id);
      const enabled = row?.enabled ?? false;
      const required =
        descriptor.configSchema?.filter((field) => field.required) ?? [];
      const config = this.decryptProviderConfig(row?.hasConfig);
      const configured = required.length
        ? required.every((field) => {
            const value = config?.[field.key];
            return typeof value === "string"
              ? !!value.trim()
              : value !== undefined && value !== null;
          })
        : !!row?.hasConfig;
      return {
        key: descriptor.id,
        implementationVersion: this.registry.get(descriptor.id)?.plugin.version,
        upstreamId: this.registry.get(descriptor.id)?.plugin.upstreamId,
        lookupMethods: this.registry.get(descriptor.id)?.plugin.lookupMethods,
        datasets:
          this.registry
            .get(descriptor.id)
            ?.datasets?.map((d) => ({ id: d.id, name: d.name })) ?? [],
        artwork:
          descriptor.fields.includes("cover") ||
          descriptor.fields.includes("photo"),
        ratings:
          descriptor.fields.includes("rating") ||
          !!descriptor.providerFields?.some((field) => field.kind === "rating"),
        providerFields: descriptor.providerFields ?? [],
        name: descriptor.name,
        sourceType: descriptor.sourceType,
        sourceCategory: getMetadataSourceCategory(descriptor),
        mediaModules: descriptor.mediaModules,
        fields: descriptor.fields,
        region: descriptor.region,
        configSchema: descriptor.configSchema,
        enabled,
        configured,
        implemented: descriptor.implemented !== false,
        availabilityStatus: this.getAvailabilityStatus(
          descriptor,
          enabled,
          configured,
        ),
        connectionStatus: this.getConnectionStatus(descriptor.id),
        contractVersion: row?.contractVersion ?? "feylore.metadata.provider.v1",
      };
    });
  }

  async testProviderConnection(
    key: string,
    configOverride?: Record<string, unknown>,
  ) {
    const provider = this.registry.get(key);
    if (!provider?.testConnection) {
      if (provider?.descriptor.implemented === false) {
        return { ok: false, message: "Not yet implemented" };
      }
      return {
        ok: false,
        message: "No connection test is implemented for this source",
      };
    }
    const row = await this.getProviderRow(key);
    const stored = this.decryptProviderConfig(row?.configEncrypted) ?? {};
    const config = configOverride ? { ...stored, ...configOverride } : stored;
    await this.registry.infrastructure?.retryAuthentication(provider, config);
    const result = this.registry.infrastructure
      ? await this.registry.infrastructure.executeRequests(
          provider,
          { priority: "interactive" },
          () => provider.testConnection!(config),
          undefined,
          config,
        )
      : await provider.testConnection(config);
    this.setConnectionStatus(
      key,
      result.ok ? "connected" : "error",
      result.message,
    );
    const secrets = (provider.descriptor.configSchema ?? [])
      .filter((field) => field.type === "secret")
      .map((field) => config[field.key])
      .filter((value): value is string => typeof value === "string");
    return {
      ok: result.ok,
      message: redactMetadataDiagnostic(result.message, secrets) as
        string | undefined,
    };
  }

  async storeRecord(input: {
    providerKey: string;
    externalId?: string;
    subjectType?: string;
    subjectId?: string;
    payload: Record<string, unknown>;
  }) {
    const subjectConditions = [
      eq(schema.metadataRecords.providerKey, input.providerKey),
      input.subjectType
        ? eq(schema.metadataRecords.subjectType, input.subjectType)
        : isNull(schema.metadataRecords.subjectType),
      input.subjectId
        ? eq(schema.metadataRecords.subjectId, input.subjectId)
        : isNull(schema.metadataRecords.subjectId),
    ];

    const existing = await this.db.query.metadataRecords.findFirst({
      where: and(...subjectConditions),
    });

    if (existing) {
      await this.db
        .update(schema.metadataRecords)
        .set({
          externalId: input.externalId ?? existing.externalId,
          payload: input.payload,
          fetchedAt: new Date(),
        })
        .where(eq(schema.metadataRecords.id, existing.id));
      return existing.id;
    }

    const id = generateId();
    await this.db.insert(schema.metadataRecords).values({
      id,
      providerKey: input.providerKey,
      externalId: input.externalId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      payload: input.payload,
    });
    return id;
  }

  async setOverride(input: {
    subjectType: string;
    subjectId: string;
    field: string;
    value: unknown;
    userId: string;
  }) {
    return this.withSubjectWrite(input.subjectType, input.subjectId, () =>
      this.setOverrideLocked(input),
    );
  }

  private async setOverrideLocked(input: {
    subjectType: string;
    subjectId: string;
    field: string;
    value: unknown;
    userId: string;
  }) {
    const existing = await this.db.query.fieldOverrides.findFirst({
      where: and(
        eq(schema.fieldOverrides.subjectType, input.subjectType),
        eq(schema.fieldOverrides.subjectId, input.subjectId),
        eq(schema.fieldOverrides.field, input.field),
      ),
    });
    if (existing) {
      await this.db
        .update(schema.fieldOverrides)
        .set({
          value: input.value === null ? sql`'null'::jsonb` : input.value,
          setByUserId: input.userId,
        })
        .where(eq(schema.fieldOverrides.id, existing.id));
    } else {
      await this.db.insert(schema.fieldOverrides).values({
        id: generateId(),
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        field: input.field,
        value: input.value === null ? sql`'null'::jsonb` : input.value,
        setByUserId: input.userId,
      });
    }
  }

  async getOverrides(subjectType: string, subjectId: string) {
    return this.db
      .select()
      .from(schema.fieldOverrides)
      .where(
        and(
          eq(schema.fieldOverrides.subjectType, subjectType),
          eq(schema.fieldOverrides.subjectId, subjectId),
        ),
      );
  }

  async clearOverride(subjectType: string, subjectId: string, field: string) {
    return this.withSubjectWrite(subjectType, subjectId, () =>
      this.clearOverrideLocked(subjectType, subjectId, field),
    );
  }
  private async clearOverrideLocked(
    subjectType: string,
    subjectId: string,
    field: string,
  ) {
    await this.db
      .delete(schema.fieldOverrides)
      .where(
        and(
          eq(schema.fieldOverrides.subjectType, subjectType),
          eq(schema.fieldOverrides.subjectId, subjectId),
          eq(schema.fieldOverrides.field, field),
        ),
      );
  }

  async refreshMetadata(
    subjectType: string,
    subjectId: string,
    context: MetadataFetchContext,
    mediaModule: MediaModuleId = "books",
  ) {
    const outcomes = await this.collectCandidates(mediaModule, context);
    if (outcomes.some((outcome) => outcome.outcome === "cancelled"))
      throw new Error("Metadata lookup cancelled");
    await this.storeRecord({
      providerKey: "feylore.provider-outcomes",
      subjectType,
      subjectId,
      payload: {
        outcomes: outcomes.map(({ providerKey, outcome, error }) => ({
          providerKey,
          outcome,
          error,
        })),
        at: new Date().toISOString(),
      },
    });
    const results = outcomes.flatMap((outcome) =>
      outcome.result
        ? [{ providerKey: outcome.providerKey, ...outcome.result }]
        : [],
    );
    for (const result of results) {
      const payload = { ...result.payload };
      if (Object.keys(payload).length > 0) {
        await this.storeRecord({
          providerKey: result.providerKey,
          externalId: result.externalId,
          subjectType,
          subjectId,
          payload,
        });
      }
    }
    return results;
  }
  async collectCandidates(
    mediaModule: MediaModuleId,
    context: MetadataFetchContext,
  ) {
    const fetchContext = await this.buildFetchContext(context, mediaModule);
    return this.registry.lookup(
      await this.getEnabledProviderKeysForModule(mediaModule),
      fetchContext,
      await this.loadProviderConfigs(),
    );
  }

  async fetchForSubject(
    context: MetadataFetchContext,
    mediaModule: MediaModuleId = "books",
  ) {
    const fetchContext = await this.buildFetchContext(context, mediaModule);
    const enabledKeys = await this.getEnabledProviderKeysForModule(mediaModule);
    const configs = await this.loadProviderConfigs();
    return this.registry.fetchFromEnabled(enabledKeys, fetchContext, configs);
  }

  private async buildFetchContext(
    context: MetadataFetchContext,
    mediaModule: MediaModuleId,
  ): Promise<MetadataFetchContext> {
    if (context.cacheMode === "refresh") {
      const permissions = context.userId
        ? await new AuthorizationService(this.db).loadUserPermissions(
            context.userId,
          )
        : new Set();
      if (!permissions.has(PERMISSIONS.METADATA_PROVIDERS_WRITE))
        throw new ForbiddenError(
          "Provider cache bypass requires metadata provider administration permission",
        );
    }
    let editionFormatPreference = context.editionFormatPreference;
    if (!editionFormatPreference && context.userId) {
      const configured = await readConfiguredEditionFormatPreference(
        this.db,
        context.userId,
      );
      editionFormatPreference = resolveEditionFormatPreference(
        mediaModule,
        configured,
      );
    } else if (!editionFormatPreference) {
      editionFormatPreference = resolveEditionFormatPreference(mediaModule);
    }

    return {
      ...context,
      mediaModule,
      editionFormatPreference,
    };
  }

  async storeTechnicalMetadata(
    fileId: string,
    extractor: string,
    payload: Record<string, unknown>,
  ) {
    const existing = await this.db.query.fileTechnicalMetadata.findFirst({
      where: and(
        eq(schema.fileTechnicalMetadata.fileId, fileId),
        eq(schema.fileTechnicalMetadata.extractor, extractor),
      ),
    });

    if (existing) {
      await this.db
        .update(schema.fileTechnicalMetadata)
        .set({ payload, extractedAt: new Date() })
        .where(eq(schema.fileTechnicalMetadata.id, existing.id));
      return existing.id;
    }

    const id = generateId();
    await this.db.insert(schema.fileTechnicalMetadata).values({
      id,
      fileId,
      extractor,
      payload,
    });
    return id;
  }

  async storeExtractorRecord(input: {
    providerKey: string;
    subjectType: string;
    subjectId: string;
    payload: Record<string, unknown>;
    externalId?: string;
  }) {
    await this.storeRecord({
      providerKey: input.providerKey,
      externalId: input.externalId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      payload: input.payload,
    });
  }
}

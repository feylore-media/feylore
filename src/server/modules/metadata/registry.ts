import type {
  MetadataProvider,
  MetadataProviderRegistration,
  MetadataSourceDescriptor,
} from "../../../shared/metadata-contract/index.js";
import type { MediaModuleId } from "../../../shared/media-modules.js";
import { z } from "zod";
import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataFetchContext,
  type MetadataLookupOutcome,
} from "../../../shared/metadata-contract/index.js";
import { metadataRequestScope, OutboundFetchError } from "./outbound-fetch.js";
import { executionScope } from "../../db/execution-fence.js";
import { MEDIA_MODULE_IDS } from "../../../shared/media-modules.js";
import { CANONICAL_FIELD_IDS } from "../../../shared/metadata-fields.js";
import {
  MetadataProviderInfrastructure,
  ProviderUnavailableError,
} from "./provider-infrastructure.js";
import { metadataProviderPolicyPatchSchema } from "../../../shared/metadata-provider-policy.js";
import type { MetadataDatasetService } from "./datasets.js";
import { retrievalPolicySchema } from "../../../shared/metadata-datasets.js";

const payloadSchema = z
  .object({
    $identity: z
      .object({
        workId: z.string().optional(),
        editionId: z.string().optional(),
        isbn10: z.string().optional(),
        isbn13: z.string().optional(),
        asin: z.string().optional(),
        fieldScopes: z
          .partialRecord(
            z.enum(CANONICAL_FIELD_IDS),
            z.enum(["work", "edition"]),
          )
          .optional(),
      })
      .optional(),
    title: z.string().nullish(),
    subtitle: z.string().nullish(),
    description: z.string().nullish(),
    authors: z.array(z.string()).nullish(),
    genres: z.array(z.string()).nullish(),
    tags: z.array(z.string()).nullish(),
    isbn10: z.string().nullish(),
    isbn13: z.string().nullish(),
    language: z.string().nullish(),
    pageCount: z.number().finite().nullish(),
    seriesPosition: z.number().finite().nullish(),
  })
  .catchall(z.json());

const resultSchema = z
  .object({ externalId: z.string().optional(), payload: payloadSchema })
  .nullable();

const contextSchema = z
  .object({
    hints: z.record(z.string(), z.unknown()).optional(),
    mediaModule: z.enum(MEDIA_MODULE_IDS).optional(),
    lookupMethod: z.enum(["search", "identifier"]).optional(),
    signal: z.instanceof(AbortSignal).optional(),
  })
  .passthrough();

export interface ProviderOperationDescriptor {
  id: string;
  pluginId: string;
  implementationVersion: string;
  contractVersion: 1;
  stage: "metadata";
  operation:
    | "metadata-lookup"
    | "metadata-artwork"
    | "metadata-ratings"
    | "metadata-local-dataset";
  modules: string[];
  permissions: string[];
  resource: "io" | "network";
  available: boolean;
}

function configurationFor(provider: MetadataProvider) {
  return (
    provider.configuration ??
    z.object(
      Object.fromEntries(
        (provider.descriptor.configSchema ?? []).map((field) => [
          field.key,
          field.required ? z.string().min(1) : z.string().optional(),
        ]),
      ),
    )
  );
}

export class MetadataProviderRegistry {
  datasets?: MetadataDatasetService;
  private providers = new Map<string, MetadataProviderRegistration>();
  private descriptors = new Map<string, ProviderOperationDescriptor>();
  readonly infrastructure?: MetadataProviderInfrastructure;

  /** Light read-only descriptor view (no CapabilityRegistry or z.toJSONSchema cloning). */
  readonly capabilities = {
    list: () => [...this.descriptors.values()],
  };

  constructor(
    first?: MetadataProviderInfrastructure | unknown,
    second?: MetadataProviderInfrastructure,
  ) {
    this.infrastructure =
      first instanceof MetadataProviderInfrastructure ? first : second;
  }

  register(registration: MetadataProviderRegistration) {
    const provider = registration.provider;
    const datasets = z
      .array(
        z.object({
          id: z.string().regex(/^[a-z][a-z0-9-]{0,50}$/),
          name: z.string().min(1),
          license: z.string().min(1),
          documentation: z.url(),
          format: z.string().regex(/^[a-z][a-z0-9.-]+$/),
          containers: z.array(z.enum(["plain", "gzip", "tar.xz"])).min(1),
          archiveEntry: z.string().optional(),
        }),
      )
      .parse(provider.datasets ?? []);
    if (
      new Set(datasets.map((dataset) => dataset.id)).size !== datasets.length
    ) {
      throw new Error("Duplicate provider dataset descriptor");
    }
    metadataProviderPolicyPatchSchema.parse(provider.infrastructure ?? {});
    z.enum(["configuration", "user"]).optional().parse(provider.cacheScope);
    z.object({
      minIntervalMs: z.number().int().min(0).max(60_000).optional(),
      maxConcurrency: z.number().int().min(1).max(16).optional(),
    })
      .optional()
      .parse(provider.requirements);
    z.object({
      version: z.string().regex(/^\d+\.\d+\.\d+$/),
      upstreamId: z.string().regex(/^[a-z][a-z0-9.-]+$/),
      lookupMethods: z.array(z.enum(["search", "identifier"])),
    }).parse(provider.plugin);
    if (
      registration.key !== provider.key ||
      provider.key !== provider.descriptor.id ||
      registration.contractVersion !== METADATA_PROVIDER_CONTRACT ||
      provider.contractVersion !== METADATA_PROVIDER_CONTRACT ||
      this.providers.has(provider.key)
    ) {
      throw new Error("Invalid or duplicate metadata plugin");
    }

    const operations = [
      ["metadata-lookup", provider.plugin.lookupMethods.length > 0],
      ["metadata-artwork", Boolean(provider.artwork)],
      ["metadata-ratings", Boolean(provider.ratings)],
      [
        "metadata-local-dataset",
        Boolean(provider.localDataset || provider.datasets?.length),
      ],
    ] as const;

    for (const [operation, enabled] of operations) {
      if (!enabled) continue;
      const id = this.capabilityId(provider.key, operation);
      this.descriptors.set(id, {
        id,
        pluginId: provider.key,
        implementationVersion: provider.plugin.version,
        contractVersion: 1,
        stage: "metadata",
        operation,
        modules: [...provider.descriptor.mediaModules],
        permissions: [
          operation === "metadata-local-dataset" ||
          ["embedded", "local"].includes(provider.descriptor.sourceType)
            ? "metadata.read"
            : "network.outbound",
        ],
        resource: operation === "metadata-local-dataset" ? "io" : "network",
        available: provider.descriptor.implemented !== false,
      });
    }

    this.providers.set(registration.key, registration);
    this.infrastructure?.declare(provider);
  }

  private capabilityId(key: string, operation = "metadata-lookup") {
    return `metadata.${key}${operation === "metadata-lookup" ? "" : `.${operation}`}`;
  }

  get(key: string): MetadataProvider | undefined {
    return this.providers.get(key)?.provider;
  }

  getDescriptor(id: string): MetadataSourceDescriptor | undefined {
    return this.providers.get(id)?.provider.descriptor;
  }

  listDescriptors(mediaModule?: MediaModuleId): MetadataSourceDescriptor[] {
    const all = [...this.providers.values()].map((r) => r.provider.descriptor);
    if (!mediaModule) return all;
    return all.filter((d) => d.mediaModules.includes(mediaModule));
  }

  list(): Array<{ key: string; contractVersion: string }> {
    return [...this.providers.values()].map((r) => ({
      key: r.key,
      contractVersion: r.contractVersion,
    }));
  }

  private async runProviderOperation(
    provider: MetadataProvider,
    operation:
      | "metadata-lookup"
      | "metadata-artwork"
      | "metadata-ratings"
      | "metadata-local-dataset",
    context: MetadataFetchContext,
    parsedConfig: Record<string, unknown>,
    signal: AbortSignal,
  ) {
    const validatedContext = {
      ...(contextSchema.parse(context) as MetadataFetchContext),
      signal,
    };
    signal.throwIfAborted();
    const res = await metadataRequestScope.run(signal, async () => {
      if (operation === "metadata-local-dataset") {
        if (provider.localDataset) {
          return provider.localDataset(validatedContext, parsedConfig);
        }
        if (provider.datasets?.length) {
          return this.datasets?.lookup(provider, validatedContext) ?? null;
        }
        return null;
      }
      if (operation === "metadata-artwork" && provider.artwork) {
        return provider.artwork(validatedContext, parsedConfig);
      }
      if (operation === "metadata-ratings" && provider.ratings) {
        return provider.ratings(validatedContext, parsedConfig);
      }
      if (validatedContext.lookupMethod === "search" && provider.search) {
        return (
          (await provider.search(validatedContext, parsedConfig))[0] ?? null
        );
      }
      if (validatedContext.lookupMethod === "identifier" && provider.lookup) {
        return provider.lookup(validatedContext, parsedConfig);
      }
      return provider.fetch(validatedContext, parsedConfig);
    });
    signal.throwIfAborted();
    return res;
  }

  async fetchFromEnabled(
    enabledKeys: string[],
    context: Parameters<MetadataProvider["fetch"]>[0],
    configs: Map<string, Record<string, unknown>> = new Map(),
  ) {
    const outcomes = await this.lookup(enabledKeys, context, configs);
    if (outcomes.some((outcome) => outcome.outcome === "cancelled")) {
      throw new Error("Metadata lookup cancelled");
    }
    return outcomes.flatMap((outcome) =>
      outcome.result
        ? [{ providerKey: outcome.providerKey, ...outcome.result }]
        : [],
    );
  }

  async lookup(
    keys: string[],
    context: MetadataFetchContext,
    configs = new Map<string, Record<string, unknown>>(),
  ): Promise<MetadataLookupOutcome[]> {
    retrievalPolicySchema.optional().parse(context.retrievalPolicy);
    const signal =
      context.signal ??
      executionScope.getStore()?.controller.signal ??
      new AbortController().signal;
    const outcomes: MetadataLookupOutcome[] = [];
    for (const key of new Set(keys)) {
      const provider = this.get(key);
      const retrievalPolicy =
        (await this.datasets?.retrievalPolicy(key, context.retrievalPolicy)) ??
        context.retrievalPolicy ??
        "local-cache-remote";
      const effectiveRetrieval =
        context.remoteBlockedProviders?.includes(key) &&
        retrievalPolicy === "local-cache-remote"
          ? "local-cache"
          : retrievalPolicy;
      if (retrievalPolicy === "embedded-only") {
        outcomes.push({
          providerKey: key,
          outcome: "unavailable",
          error: { code: "unavailable", reason: "policy", retryable: false },
        });
        continue;
      }
      if (signal.aborted) {
        outcomes.push({ providerKey: key, outcome: "cancelled" });
        break;
      }
      if (
        !provider ||
        provider.descriptor.implemented === false ||
        (context.mediaModule &&
          !provider.descriptor.mediaModules.includes(context.mediaModule)) ||
        (context.lookupMethod &&
          provider.plugin &&
          !provider.plugin.lookupMethods.includes(context.lookupMethod))
      ) {
        outcomes.push({ providerKey: key, outcome: "unavailable" });
        continue;
      }
      const operation = context.operation ?? "metadata-lookup";
      const capabilityId = this.capabilityId(key, operation);
      if (!this.descriptors.has(capabilityId)) {
        outcomes.push({ providerKey: key, outcome: "unavailable" });
        continue;
      }
      const configuration = configurationFor(provider);
      const config = configuration.safeParse(configs.get(key) ?? {});
      if (
        !config.success ||
        (provider.cacheScope === "user" && !context.userId)
      ) {
        outcomes.push({
          providerKey: key,
          outcome: "failed",
          error: { code: "configuration", retryable: false },
        });
        continue;
      }
      try {
        const localOnly =
          context.operation === "metadata-local-dataset" ||
          retrievalPolicy === "local-only";
        if (
          (context.operation === undefined ||
            context.operation === "metadata-lookup" ||
            localOnly) &&
          (provider.datasets?.length || provider.localDataset)
        ) {
          const rawLocal = await this.runProviderOperation(
            provider,
            "metadata-local-dataset",
            context,
            config.data as Record<string, unknown>,
            signal,
          );
          const result = resultSchema.parse(rawLocal);
          if (result) {
            result.payload.$provider = {
              key,
              upstreamId: provider.plugin.upstreamId,
              version: provider.plugin.version,
              contractVersion: METADATA_PROVIDER_CONTRACT,
              externalId: result.externalId ?? null,
              retrievedAt: new Date().toISOString(),
              transport: "dataset",
            };
            outcomes.push({ providerKey: key, outcome: "completed", result });
            continue;
          }
        }
        if (localOnly) {
          outcomes.push({
            providerKey: key,
            outcome: "unavailable",
            error: {
              code: "unavailable",
              reason: "local-miss",
              retryable: false,
            },
          });
          continue;
        }
        const invoke = async (invocationSignal: AbortSignal) => {
          const raw = await this.runProviderOperation(
            provider,
            operation,
            context,
            config.data as Record<string, unknown>,
            invocationSignal,
          );
          const result = resultSchema.parse(raw);
          if (result) {
            result.payload.$provider = {
              key,
              upstreamId: provider.plugin.upstreamId,
              version: provider.plugin.version,
              contractVersion: METADATA_PROVIDER_CONTRACT,
              externalId: result.externalId ?? null,
              retrievedAt: new Date().toISOString(),
            };
          }
          return result;
        };
        const candidate = this.infrastructure
          ? await this.infrastructure.lookup(
              provider,
              { ...context, signal, retrievalPolicy: effectiveRetrieval },
              config.data as Record<string, unknown>,
              invoke,
            )
          : retrievalPolicy === "local-cache"
            ? (() => {
                throw new ProviderUnavailableError("policy");
              })()
            : await invoke(signal);
        const result = resultSchema.parse(candidate);
        outcomes.push({
          providerKey: key,
          outcome: result ? "completed" : "no-match",
          ...(result ? { result } : {}),
        });
      } catch (error) {
        if (error instanceof ProviderUnavailableError) {
          outcomes.push({
            providerKey: key,
            outcome: "unavailable",
            error: {
              code: "unavailable",
              reason: error.reason,
              retryable: !["policy", "authentication"].includes(error.reason),
              retryAt: error.retryAt?.toISOString(),
            },
          });
          continue;
        }
        const malformed =
          error instanceof z.ZodError ||
          error instanceof SyntaxError ||
          error instanceof TypeError;
        const retryable =
          !malformed &&
          !(
            error instanceof OutboundFetchError &&
            (error.code === "upstream" ||
              (error.status !== undefined &&
                error.status < 500 &&
                error.status !== 429))
          );
        outcomes.push({
          providerKey: key,
          outcome: signal.aborted ? "cancelled" : "failed",
          error: {
            code: malformed ? "invalid-response" : "request",
            retryable,
          },
        });
      }
    }
    return outcomes;
  }
}

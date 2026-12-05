import { z } from "zod";
import { openLibraryDataset } from "./dataset.js";
import {
  resolveEditionFormatPreference,
  type EditionFormatPreference,
} from "../../shared/metadata-edition-preference.js";
import type { MediaModuleId } from "../../shared/media-modules.js";
import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataFetchContext,
  type MetadataProvider,
} from "../../shared/metadata-contract/index.js";
import {
  fetchOpenLibraryRecords,
  testOpenLibraryConnection,
} from "./client.js";
import { openLibraryDescriptor } from "./descriptor.js";
import { parseOpenLibraryRecords } from "./parser.js";
import { buildSearchPlan } from "./search-strategy.js";
import type { EditionSelectionOptions } from "./edition-resolution.js";

function resolvePreference(
  context: MetadataFetchContext,
): EditionFormatPreference {
  if (context.editionFormatPreference) return context.editionFormatPreference;
  const mediaModule = (context.mediaModule ?? "books") as MediaModuleId;
  return resolveEditionFormatPreference(mediaModule);
}

function selectionOptionsFromContext(
  context: MetadataFetchContext,
): EditionSelectionOptions {
  const hints = context.hints;
  const fileFormat =
    typeof hints?.format === "string" ? hints.format : undefined;
  const language =
    typeof hints?.language === "string" ? hints.language : undefined;
  return { fileFormat, language };
}

export const openLibraryProvider: MetadataProvider = {
  datasets: [openLibraryDataset],
  plugin: {
    version: "1.0.0",
    upstreamId: "open-library",
    lookupMethods: ["search", "identifier"],
  },
  configuration: z.object({}),
  key: openLibraryDescriptor.id,
  contractVersion: METADATA_PROVIDER_CONTRACT,
  infrastructure: {
    concurrency: 1,
    minIntervalMs: 1000,
    requestsPerWindow: 60,
    dailyBudget: 5000,
  },
  requirements: { minIntervalMs: 1000 },
  descriptor: openLibraryDescriptor,
  cacheKey(context) {
    const plan = buildSearchPlan(
      context.hints,
      context.lookupMethod === "search"
        ? { ...context.matchingRules, preferIsbnMatching: false }
        : context.matchingRules,
    );
    return {
      plan:
        plan?.type === "title"
          ? {
              ...plan,
              title: plan.title
                .normalize("NFKC")
                .trim()
                .replace(/\s+/g, " ")
                .toLowerCase(),
              author: plan.author
                ?.normalize("NFKC")
                .trim()
                .replace(/\s+/g, " ")
                .toLowerCase(),
            }
          : plan,
      format: context.hints?.format,
      language: context.hints?.language,
      edition: context.editionFormatPreference,
    };
  },
  async search(context) {
    const result = await openLibraryProvider.fetch({
      ...context,
      lookupMethod: "search",
    });
    return result ? [result] : [];
  },
  async lookup(context) {
    return openLibraryProvider.fetch({
      ...context,
      lookupMethod: "identifier",
    });
  },
  async fetch(context: MetadataFetchContext) {
    const plan = buildSearchPlan(
      context.hints,
      context.lookupMethod === "search"
        ? { ...context.matchingRules, preferIsbnMatching: false }
        : context.matchingRules,
    );
    if (!plan) return null;
    if (context.lookupMethod === "identifier" && plan.type === "title")
      return null;

    const records = await fetchOpenLibraryRecords(
      plan,
      resolvePreference(context),
      selectionOptionsFromContext(context),
    );
    if (!records) return null;

    return parseOpenLibraryRecords(records);
  },
  async testConnection() {
    await testOpenLibraryConnection();
    return { ok: true, message: "Connected" };
  },
};

import { z } from "zod";
import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataFetchContext,
  type MetadataProvider,
} from "../../shared/metadata-contract/index.js";
import { fetchHardcoverRecords, testHardcoverConnection } from "./client.js";
import { hardcoverDescriptor } from "./descriptor.js";
import { parseHardcoverRecords } from "./parser.js";
import { buildSearchPlan } from "./search-strategy.js";

export const hardcoverProvider: MetadataProvider = {
  plugin: {
    version: "1.0.0",
    upstreamId: "hardcover",
    lookupMethods: ["search", "identifier"],
  },
  configuration: z.object({ apiKey: z.string().trim().min(1) }),
  key: hardcoverDescriptor.id,
  contractVersion: METADATA_PROVIDER_CONTRACT,
  infrastructure: {
    concurrency: 1,
    minIntervalMs: 1000,
    requestsPerWindow: 60,
    dailyBudget: 5000,
  },
  requirements: { minIntervalMs: 1000 },
  descriptor: hardcoverDescriptor,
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
            }
          : plan,
      format: context.hints?.format,
      language: context.hints?.language,
      edition: context.editionFormatPreference,
    };
  },
  async search(context, config) {
    const result = await hardcoverProvider.fetch(
      { ...context, lookupMethod: "search" },
      config,
    );
    return result ? [result] : [];
  },
  async lookup(context, config) {
    return hardcoverProvider.fetch(
      { ...context, lookupMethod: "identifier" },
      config,
    );
  },
  async fetch(context: MetadataFetchContext, config?: Record<string, unknown>) {
    const apiKey = config?.apiKey;
    if (typeof apiKey !== "string" || !apiKey) return null;

    const plan = buildSearchPlan(
      context.hints,
      context.lookupMethod === "search"
        ? { ...context.matchingRules, preferIsbnMatching: false }
        : context.matchingRules,
    );
    if (!plan) return null;
    if (context.lookupMethod === "identifier" && plan.type === "title")
      return null;

    const records = await fetchHardcoverRecords(plan, apiKey);
    if (!records) return null;

    return parseHardcoverRecords(records, context.hints);
  },
  async testConnection(config: Record<string, unknown>) {
    const apiKey = config.apiKey;
    if (typeof apiKey !== "string" || !apiKey) {
      return { ok: false, message: "API key is required" };
    }
    return testHardcoverConnection(apiKey);
  },
};

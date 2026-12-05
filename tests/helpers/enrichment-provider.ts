import type { MetadataProvider } from "../../src/shared/metadata-contract/index.js";
import { METADATA_PROVIDER_CONTRACT } from "../../src/shared/metadata-contract/index.js";
import { outboundFetchJson } from "../../src/server/modules/metadata/outbound-fetch.js";
export function enrichmentProvider(key: string): MetadataProvider {
  return {
    key,
    contractVersion: METADATA_PROVIDER_CONTRACT,
    plugin: {
      version: "1.0.0",
      upstreamId: key,
      lookupMethods: ["search", "identifier"],
    },
    infrastructure: {
      minIntervalMs: 0,
      maxWaitMs: 500,
      backoffMs: 100,
      concurrency: 2,
    },
    descriptor: {
      id: key,
      name: "Enrichment fixture",
      sourceType: "api",
      mediaModules: ["books", "comics", "audiobooks", "music", "video"],
      fields: ["title", "description", "authors", "publisher"],
    },
    async fetch(context) {
      const data = await outboundFetchJson<{
        title?: string;
        description?: string;
        match?: boolean;
      }>(
        `https://203.0.113.10/enrichment?title=${encodeURIComponent(String(context.hints?.title ?? "fixture"))}`,
        { signal: context.signal },
      );
      return data.match === false
        ? null
        : {
            externalId: "fixture",
            payload: {
              title: data.title ?? String(context.hints?.title),
              ...(data.description ? { description: data.description } : {}),
            },
          };
    },
  };
}

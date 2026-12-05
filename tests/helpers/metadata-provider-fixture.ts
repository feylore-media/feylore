import { z } from "zod";
import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataProvider,
} from "../../src/shared/metadata-contract/index.js";
import { outboundFetchJson } from "../../src/server/modules/metadata/outbound-fetch.js";

export function metadataProviderFixture(key: string): MetadataProvider {
  return {
    key,
    contractVersion: METADATA_PROVIDER_CONTRACT,
    plugin: {
      version: "1.0.0",
      upstreamId: key,
      lookupMethods: ["search", "identifier"],
    },
    configuration: z.object({ apiKey: z.string().optional() }),
    infrastructure: {
      minIntervalMs: 0,
      maxWaitMs: 1000,
      coalesceWaitMs: 5000,
      requestLeaseMs: 1000,
      claimLeaseMs: 1500,
      backoffMs: 100,
    },
    descriptor: {
      id: key,
      name: "Fixture",
      mediaModules: ["books"],
      fields: ["title"],
      sourceType: "api",
    },
    async fetch(context) {
      const response = await outboundFetchJson<{
        title?: string;
        match?: boolean;
      }>(
        `https://203.0.113.10/metadata?q=${encodeURIComponent(String(context.hints?.title ?? "fixture"))}`,
      );
      return response.match === false
        ? null
        : {
            externalId: "fixture-id",
            payload: { title: response.title ?? "Fixture" },
          };
    },
  };
}

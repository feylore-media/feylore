import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { MetadataProviderRegistry } from "../src/server/modules/metadata/registry.js";
import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataProvider,
} from "../src/shared/metadata-contract/index.js";
import { hardcoverProvider } from "../src/providers/hardcover/provider.js";
import { openLibraryProvider } from "../src/providers/open-library/provider.js";
import * as http from "../src/server/modules/metadata/outbound-fetch.js";
import {
  mergeMetadataFields,
  type MergeInput,
} from "../src/server/modules/metadata/merge.js";
import { metadataMatchingRulesSchema } from "../src/shared/metadata-settings.js";

afterEach(() => vi.restoreAllMocks());

function plugin(
  key: string,
  title = "Library",
  upstreamId = key,
): MetadataProvider {
  return {
    key,
    contractVersion: METADATA_PROVIDER_CONTRACT,
    plugin: { version: "2.3.0", upstreamId, lookupMethods: ["search"] },
    configuration: z.object({}),
    descriptor: {
      id: key,
      name: key,
      mediaModules: ["books"],
      fields: ["title"],
      sourceType: "local",
    },
    async fetch() {
      return { externalId: "record-1", payload: { title } };
    },
  };
}
function register(
  registry: MetadataProviderRegistry,
  provider: MetadataProvider,
) {
  registry.register({
    key: provider.key,
    contractVersion: provider.contractVersion,
    provider,
  });
}

describe("bundled metadata plugin execution", () => {
  it("registers optional operations only when a provider implements them", async () => {
    const registry = new MetadataProviderRegistry(),
      provider = plugin("fixture-artwork");
    provider.artwork = async () => ({
      payload: { cover: { url: "https://example.com/cover.jpg" } },
    });
    register(registry, provider);
    expect(
      await registry.lookup([provider.key], { operation: "metadata-artwork" }),
    ).toMatchObject([
      {
        outcome: "completed",
        result: {
          payload: { cover: { url: "https://example.com/cover.jpg" } },
        },
      },
    ]);
    expect(
      await registry.lookup([provider.key], {
        operation: "metadata-local-dataset",
      }),
    ).toMatchObject([{ outcome: "unavailable" }]);
  });
  it("registers an additional provider through the existing capability contract", async () => {
    const registry = new MetadataProviderRegistry();
    register(registry, plugin("fixture-extra"));
    const [result] = await registry.fetchFromEnabled(["fixture-extra"], {
      mediaModule: "books",
    });
    expect(result?.payload.title).toBe("Library");
    expect(result?.payload.$provider).toMatchObject({
      upstreamId: "fixture-extra",
      version: "2.3.0",
      externalId: "record-1",
    });
    expect(registry.capabilities.list()).toMatchObject([
      {
        pluginId: "fixture-extra",
        stage: "metadata",
        implementationVersion: "2.3.0",
      },
    ]);
    expect(() => register(registry, plugin("fixture-extra"))).toThrow(
      "duplicate",
    );
  });

  it("filters unsupported modules and lookup methods before invoking the provider", async () => {
    const registry = new MetadataProviderRegistry(),
      provider = plugin("fixture-extra");
    const fetch = vi.spyOn(provider, "fetch");
    register(registry, provider);
    expect(
      await registry.lookup([provider.key], { mediaModule: "music" }),
    ).toMatchObject([{ outcome: "unavailable" }]);
    expect(
      await registry.lookup([provider.key], { lookupMethod: "identifier" }),
    ).toMatchObject([{ outcome: "unavailable" }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("isolates failed providers and safely rejects malformed normalized output", async () => {
    const registry = new MetadataProviderRegistry(),
      bad = plugin("fixture-bad");
    bad.fetch = async () => ({ payload: { title: { unexpected: true } } });
    register(registry, bad);
    register(registry, plugin("fixture-good"));
    expect(await registry.lookup([bad.key, "fixture-good"], {})).toMatchObject([
      {
        outcome: "failed",
        error: { code: "invalid-response", retryable: false },
      },
      { outcome: "completed" },
    ]);
  });

  it("reports missing credentials without exposing configuration", async () => {
    const registry = new MetadataProviderRegistry();
    register(registry, hardcoverProvider);
    const fetch = vi.spyOn(hardcoverProvider, "fetch");
    expect(await registry.lookup(["hardcover"], {})).toEqual([
      {
        providerKey: "hardcover",
        outcome: "failed",
        error: { code: "configuration", retryable: false },
      },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("cancels between providers and does not accept late results", async () => {
    const registry = new MetadataProviderRegistry(),
      controller = new AbortController();
    const first = plugin("fixture-first"),
      second = plugin("fixture-second");
    first.fetch = async (context) => {
      expect(context.signal).toBe(controller.signal);
      controller.abort();
      return { payload: { title: "Late" } };
    };
    const fetch = vi.spyOn(second, "fetch");
    register(registry, first);
    register(registry, second);
    const outcomes = await registry.lookup([first.key, second.key], {
      signal: controller.signal,
    });
    expect(outcomes.every((o) => o.outcome === "cancelled" && !o.result)).toBe(
      true,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("passes cancellation through the shared HTTP boundary before networking", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      http.metadataRequestScope.run(controller.signal, () =>
        http.outboundFetch("https://example.com"),
      ),
    ).rejects.toThrow();
  });

  it("runs Hardcover independently using mocked HTTP and preserves provider evidence", async () => {
    vi.spyOn(http, "outboundFetch").mockResolvedValue({
      status: 200,
      headers: new Headers(),
      body: JSON.stringify({
        data: {
          editions: [
            {
              isbn_13: "9780140328721",
              book: {
                id: 7,
                title: "Matilda",
                rating: 4.2,
                contributions: [{ author: { name: "Roald Dahl" } }],
              },
            },
          ],
        },
      }),
    });
    const registry = new MetadataProviderRegistry();
    register(registry, hardcoverProvider);
    const result = await registry.fetchFromEnabled(
      ["hardcover"],
      { hints: { isbn13: "9780140328721" }, lookupMethod: "identifier" },
      new Map([["hardcover", { apiKey: "private-token" }]]),
    );
    expect(result).toMatchObject([
      {
        externalId: "7",
        payload: {
          title: "Matilda",
          authors: ["Roald Dahl"],
          "hardcover.rating": 4.2,
        },
      },
    ]);
    expect(JSON.stringify(result)).not.toContain("private-token");
  });

  it("runs Open Library independently using mocked HTTP", async () => {
    vi.spyOn(http, "outboundFetchJson").mockImplementation(async (url) => {
      if (url.includes("/isbn/"))
        return {
          key: "/books/OL1M",
          title: "Matilda",
          isbn_13: ["9780140328721"],
        };
      return {};
    });
    const registry = new MetadataProviderRegistry();
    register(registry, openLibraryProvider);
    expect(
      await registry.fetchFromEnabled(["open-library"], {
        lookupMethod: "identifier",
        hints: { isbn13: "9780140328721" },
      }),
    ).toMatchObject([{ payload: { title: "Matilda" } }]);
  });

  it("rejects malformed Hardcover fields at the provider boundary", async () => {
    vi.spyOn(http, "outboundFetch").mockResolvedValue({
      status: 200,
      headers: new Headers(),
      body: JSON.stringify({ data: { editions: [{ book: { title: 42 } }] } }),
    });
    const registry = new MetadataProviderRegistry();
    register(registry, hardcoverProvider);
    expect(
      await registry.lookup(
        ["hardcover"],
        { hints: { isbn13: "9780140328721" } },
        new Map([["hardcover", { apiKey: "private" }]]),
      ),
    ).toMatchObject([
      { outcome: "failed", error: { code: "invalid-response" } },
    ]);
  });
});

describe("shared metadata reconciliation", () => {
  it("resolves seven of twelve independent votes and a weighted minority", () => {
    const keys = Array.from({ length: 12 }, (_, index) => `provider-${index}`);
    const value: MergeInput = {
      fieldPolicies: new Map([["title", keys]]),
      sourcePayloads: new Map(
        keys.map((key, index) => [
          key,
          { title: index < 7 ? "A" : index < 11 ? "B" : "C" },
        ]),
      ),
      overriddenFields: new Set(),
      matchingRules: metadataMatchingRulesSchema.parse({}),
    };
    expect(mergeMetadataFields(value).evidence.title).toMatchObject({
      score: 7,
    });
    value.matchingRules = {
      ...value.matchingRules,
      strategy: "weighted",
      providerWeights: Object.fromEntries(
        keys.map((key, index) => [key, index >= 7 && index < 11 ? 3 : 1]),
      ),
    };
    expect(mergeMetadataFields(value).values.title).toBe("B");
    expect(mergeMetadataFields(value).evidence.title?.score).toBe(12);
  });

  it("excludes known conflicting editions from edition-specific fields", () => {
    const value: MergeInput = {
      fieldPolicies: new Map([
        ["pageCount", ["wrong-edition", "matching-edition"]],
      ]),
      sourcePayloads: new Map([
        ["wrong-edition", { isbn13: "9780140328721", pageCount: 300 }],
        ["matching-edition", { isbn13: "9780091953638", pageCount: 120 }],
      ]),
      overriddenFields: new Set(),
      matchingRules: metadataMatchingRulesSchema.parse({}),
      subjectIdentifiers: { isbn13: "9780091953638" },
    };
    expect(mergeMetadataFields(value).values.pageCount).toBe(120);
  });
  function input(): MergeInput {
    return {
      fieldPolicies: new Map([
        ["title", ["a", "mirror", "b", "c"]],
        ["genres", ["a", "b"]],
      ]),
      sourcePayloads: new Map([
        [
          "a",
          {
            title: " Other ",
            genres: ["Fantasy"],
            $provider: { upstreamId: "upstream-a" },
          },
        ],
        ["mirror", { title: "Other", $provider: { upstreamId: "upstream-a" } }],
        ["b", { title: "Library", genres: ["Adventure"] }],
        ["c", { title: " library " }],
      ]),
      overriddenFields: new Set(),
      matchingRules: metadataMatchingRulesSchema.parse({}),
    };
  }
  it("normalizes values before counting independent upstream votes", () => {
    const result = mergeMetadataFields(input());
    expect(result.values.title).toBe("Library");
    expect(result.evidence.title).toMatchObject({
      score: 2,
      sources: ["b", "c"],
      alternatives: 1,
    });
  });
  it("uses configured weights and per-field union with priority overrides", () => {
    const value = input();
    value.matchingRules = {
      ...value.matchingRules,
      strategy: "weighted",
      providerWeights: { a: 5 },
      fieldStrategies: { genres: "union" },
    };
    expect(mergeMetadataFields(value).values).toMatchObject({
      title: " Other ",
      genres: ["Fantasy", "Adventure"],
    });
    value.matchingRules.fieldStrategies = { title: "priority" };
    expect(mergeMetadataFields(value).provenance.title).toBe("a");
  });
  it("abstains on missing fields and protects deliberately cleared fields", () => {
    const value = input();
    value.overriddenFields.add("title");
    value.sourcePayloads.set("a", { genres: [] });
    expect(mergeMetadataFields(value).values).toEqual({
      genres: ["Adventure"],
    });
  });
  it("prefers an existing compatible value on a tie, then configured priority", () => {
    const value = input();
    value.sourcePayloads.delete("c");
    value.existingValues = { title: "LIBRARY" };
    expect(mergeMetadataFields(value).values.title).toBe("Library");
    value.existingValues = {};
    expect(mergeMetadataFields(value).provenance.title).toBe("a");
  });
  it("validates weights at the configuration boundary", () => {
    expect(
      metadataMatchingRulesSchema.safeParse({ providerWeights: { a: -1 } })
        .success,
    ).toBe(false);
    expect(
      metadataMatchingRulesSchema.safeParse({
        providerWeights: { a: Number.POSITIVE_INFINITY },
      }).success,
    ).toBe(false);
  });
});

import { afterEach, expect, it, vi } from "vitest";
import { providerConfigPatchSchema } from "../src/shared/metadata-settings.js";
import { hardcoverProvider } from "../src/providers/hardcover/provider.js";
import { openLibraryProvider } from "../src/providers/open-library/provider.js";
import { audibleProvider } from "../src/providers/audible/provider.js";
import { musicbrainzProvider } from "../src/providers/musicbrainz/provider.js";
import { wikidataProvider } from "../src/providers/wikidata/provider.js";
import * as http from "../src/server/modules/metadata/outbound-fetch.js";

afterEach(() => vi.restoreAllMocks());
it("validates only provided policy PATCH fields without injecting defaults or credentials", () => {
  expect(
    providerConfigPatchSchema.parse({ infrastructure: { minIntervalMs: 500 } })
      .infrastructure,
  ).toEqual({ minIntervalMs: 500 });
  expect(
    providerConfigPatchSchema.safeParse({ infrastructure: { concurrency: 0 } })
      .success,
  ).toBe(false);
  expect(
    providerConfigPatchSchema.safeParse({
      infrastructure: { apiKey: "not-a-policy" },
    }).success,
  ).toBe(false);
});
it.each([hardcoverProvider, openLibraryProvider])(
  "uses $key owned search plans for normalized ISBN cache identity",
  (provider) => {
    expect(
      provider.cacheKey!({
        hints: { isbn13: "978-0-140328-72-1", title: "First display title" },
      }),
    ).toEqual(
      provider.cacheKey!({
        hints: { isbn13: "9780140328721", title: "Another display title" },
      }),
    );
  },
);
it.each([
  [audibleProvider, { asin: "B012345678" }],
  [musicbrainzProvider, { musicbrainzReleaseId: "fixture-release" }],
  [wikidataProvider, { qid: "Q42" }],
  [openLibraryProvider, { isbn13: "9780140328721" }],
] as const)(
  "does not turn a failed $0.key request into valid no-match",
  async (provider, hints) => {
    vi.spyOn(http, "outboundFetchJson").mockRejectedValue(
      new http.OutboundFetchError("HTTP 503", "http", 503),
    );
    await expect(provider.fetch({ hints })).rejects.toThrow("HTTP 503");
  },
);
it.each([
  [audibleProvider, { asin: "B012345678" }],
  [musicbrainzProvider, { musicbrainzReleaseId: "fixture-release" }],
  [openLibraryProvider, { isbn13: "9780140328721" }],
] as const)(
  "retains valid missing-record behavior for $0.key",
  async (provider, hints) => {
    vi.spyOn(http, "outboundFetchJson").mockRejectedValue(
      new http.OutboundFetchError("HTTP 404", "http", 404),
    );
    expect(await provider.fetch({ hints })).toBeNull();
  },
);
it("rejects malformed successful Hardcover envelopes rather than negative caching them", async () => {
  vi.spyOn(http, "outboundFetch").mockResolvedValue({
    status: 200,
    body: "{}",
    headers: new Headers(),
  });
  await expect(
    hardcoverProvider.fetch(
      { hints: { isbn13: "9780140328721" } },
      { apiKey: "private" },
    ),
  ).rejects.toThrow("Invalid Hardcover response");
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { openLibraryProvider } from "../../src/providers/open-library/provider.js";
import { parseOpenLibraryRecords } from "../../src/providers/open-library/parser.js";
import * as http from "../../src/server/modules/metadata/outbound-fetch.js";

afterEach(() => vi.restoreAllMocks());
describe("Open Library bundled plugin", () => {
  it("owns title search and normalized candidate mapping without credentials", async () => {
    const request = vi
      .spyOn(http, "outboundFetchJson")
      .mockImplementation(async (url) =>
        url.includes("search.json")
          ? {
              docs: [
                {
                  key: "/works/OL1W",
                  title: "Fixture",
                  author_name: ["Fixture Author"],
                },
              ],
            }
          : {},
      );
    expect(
      await openLibraryProvider.search!({
        hints: { title: "Fixture", isbn13: "9780140328721" },
      }),
    ).toMatchObject([
      { payload: { title: "Fixture", authors: ["Fixture Author"] } },
    ]);
    expect(request.mock.calls[0]?.[0]).toContain("search.json");
  });
  it("does not fall back to title search for explicit identifier lookup", async () => {
    const request = vi.spyOn(http, "outboundFetchJson");
    expect(
      await openLibraryProvider.lookup!({ hints: { title: "Fixture" } }),
    ).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
  it("rejects malformed subjects before canonical mapping", () => {
    expect(() =>
      parseOpenLibraryRecords({
        edition: { title: "Fixture", subjects: 3 },
      } as never),
    ).toThrow();
  });
});

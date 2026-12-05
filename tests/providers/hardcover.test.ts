import { afterEach, describe, expect, it, vi } from "vitest";
import { hardcoverProvider } from "../../src/providers/hardcover/provider.js";
import { parseHardcoverRecords } from "../../src/providers/hardcover/parser.js";
import * as http from "../../src/server/modules/metadata/outbound-fetch.js";

afterEach(() => vi.restoreAllMocks());
describe("Hardcover bundled plugin", () => {
  it("owns search, credential validation and normalized candidate mapping", async () => {
    expect(hardcoverProvider.configuration?.safeParse({}).success).toBe(false);
    const request = vi.spyOn(http, "outboundFetch").mockResolvedValue({
      status: 200,
      headers: new Headers(),
      body: JSON.stringify({
        data: {
          search: {
            results: [{ book: { id: 8, title: "Fixture", editions: [] } }],
          },
        },
      }),
    });
    expect(
      await hardcoverProvider.search!(
        { hints: { title: "Fixture", isbn13: "9780140328721" } },
        { apiKey: "private" },
      ),
    ).toMatchObject([{ externalId: "8", payload: { title: "Fixture" } }]);
    expect(request.mock.calls[0]?.[1]?.body).toContain("Search");
  });
  it("does not fall back to title search for explicit identifier lookup", async () => {
    const request = vi.spyOn(http, "outboundFetch");
    expect(
      await hardcoverProvider.lookup!(
        { hints: { title: "Fixture" } },
        { apiKey: "private" },
      ),
    ).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
  it("rejects malformed arrays before canonical mapping", () => {
    expect(() =>
      parseHardcoverRecords({
        book: { contributions: "unsafe" },
        editions: [],
      } as never),
    ).toThrow();
  });
});

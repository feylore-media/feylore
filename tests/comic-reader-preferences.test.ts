import { describe, expect, it } from "vitest";
import { readerTypographyPreferencesV1Schema, workReaderPreferencesV1Schema } from "../src/shared/fonts.js";

describe("Comic reader preference scopes", () => {
  it("accepts shared global Comic defaults and versioned series/publication overrides", () => {
    const global = readerTypographyPreferencesV1Schema.parse({ v: 1, comicDefaults: { comicLayout: "continuous_vertical", comicDirection: "rtl", comicFit: "width", comicZoom: 125 } });
    const series = workReaderPreferencesV1Schema.parse({ v: 1, comicLayout: "spread", comicDirection: "rtl" });
    const publication = workReaderPreferencesV1Schema.parse({ v: 1, comicZoom: 150 });
    expect(global).toMatchObject({ comicDefaults: { comicLayout: "continuous_vertical", comicZoom: 125 } });
    expect(series).toMatchObject({ comicLayout: "spread", comicDirection: "rtl" });
    expect(publication).toMatchObject({ comicZoom: 150 });
  });

  it("rejects unsupported layouts and zoom values", () => {
    expect(workReaderPreferencesV1Schema.safeParse({ v: 1, comicLayout: "horizontal" }).success).toBe(false);
    expect(readerTypographyPreferencesV1Schema.safeParse({ v: 1, comicDefaults: { comicZoom: 500 } }).success).toBe(false);
  });
});

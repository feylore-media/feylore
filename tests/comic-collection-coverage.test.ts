import { describe, expect, it } from "vitest";
import { deriveComicCollectionCoverage } from "../src/server/modules/comics/collection-coverage.js";

describe("collected-edition reading coverage", () => {
  it("derives full constituent coverage from a finished collection without fabricating constituent completion", () => {
    expect(
      deriveComicCollectionCoverage({
        resolved: true,
        coverageType: "full",
        constituentFinished: false,
        collectionFinished: true,
      }),
    ).toEqual({ readingCoverage: "read", coverageSource: "collected-edition" });
  });

  it("never treats partial, excerpt, or unresolved entries as completed constituent coverage", () => {
    for (const coverageType of ["partial", "excerpt"] as const) {
      expect(
        deriveComicCollectionCoverage({
          resolved: true,
          coverageType,
          constituentFinished: false,
          collectionFinished: true,
        }),
      ).toEqual({
        readingCoverage: "partial",
        coverageSource: "collected-edition",
      });
    }
    expect(
      deriveComicCollectionCoverage({
        resolved: false,
        coverageType: "full",
        constituentFinished: false,
        collectionFinished: false,
      }),
    ).toEqual({ readingCoverage: "unresolved", coverageSource: "none" });
    expect(
      deriveComicCollectionCoverage({
        resolved: false,
        coverageType: "full",
        constituentFinished: false,
        collectionFinished: true,
      }),
    ).toEqual({ readingCoverage: "unresolved", coverageSource: "none" });
  });

  it("uses actual constituent completion when it exists", () => {
    expect(
      deriveComicCollectionCoverage({
        resolved: true,
        coverageType: "excerpt",
        constituentFinished: true,
        collectionFinished: false,
      }),
    ).toEqual({ readingCoverage: "read", coverageSource: "constituent" });
  });
});

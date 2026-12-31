import type { ComicCollectionEntry } from "../../../shared/comics.js";

export function deriveComicCollectionCoverage(input: {
  resolved: boolean;
  coverageType: "full" | "partial" | "excerpt";
  constituentFinished: boolean;
  collectionFinished: boolean;
}): Pick<ComicCollectionEntry, "readingCoverage" | "coverageSource"> {
  if (input.constituentFinished)
    return { readingCoverage: "read", coverageSource: "constituent" };
  if (!input.resolved)
    return { readingCoverage: "unresolved", coverageSource: "none" };
  if (input.collectionFinished) {
    return input.coverageType === "full"
      ? { readingCoverage: "read", coverageSource: "collected-edition" }
      : { readingCoverage: "partial", coverageSource: "collected-edition" };
  }
  return { readingCoverage: "unread", coverageSource: "none" };
}

import { describe, expect, it } from "vitest";
import {
  epubCfiFromFragment,
  normalizeUriFragment,
  readingLocatorFromPosition,
  readingPositionFromLocator,
  serializeEpubCfiFragment,
  uriFragmentIdentifierKind,
} from "../src/shared/reading-position.js";

describe("reading position URI fragments", () => {
  it("round-trips an EPUB CFI using the shared URI fragment parser", () => {
    const cfi = "epubcfi(/6/4!/4/2/1:0)";
    const fragment = serializeEpubCfiFragment(cfi);

    expect(fragment).toBe(cfi);
    expect(uriFragmentIdentifierKind(fragment!)).toBe("epubcfi");
    expect(epubCfiFromFragment(fragment!)).toBe(cfi);
  });

  it("normalizes the leading delimiter without converting other fragments", () => {
    expect(normalizeUriFragment("#crengine(page=12)")).toBe(
      "crengine(page=12)",
    );
    expect(uriFragmentIdentifierKind("crengine(page=12)")).toBe("media");
  });

  it("shares URI fragments between native locators and journal position anchors", () => {
    const position = readingPositionFromLocator({
      type: "epub-cfi",
      href: "chapter.xhtml",
      cfi: "epubcfi(/6/4!/4/2/1:0)",
      totalProgression: 0.25,
    });
    expect(position).toEqual({
      kind: "resource",
      resourceId: "chapter.xhtml",
      fragment: "epubcfi(/6/4!/4/2/1:0)",
      normalizedProgression: 0.25,
    });
    expect(readingLocatorFromPosition(position!)).toMatchObject({
      type: "epub-cfi",
      href: "chapter.xhtml",
      resourceFragment: "epubcfi(/6/4!/4/2/1:0)",
      totalProgression: 0.25,
    });
  });
});

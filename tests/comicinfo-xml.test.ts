import { describe, expect, it } from "vitest";
import { parseComicInfo } from "../src/server/modules/media-extraction/publications.js";
import {
  mergeComicInfoXml,
  serializeComicInfoXml,
} from "../src/server/modules/comics/comicinfo-xml.js";

describe("ComicInfo portability", () => {
  it("exports supported metadata and page hints as escaped ComicInfo XML that parses back", () => {
    const source = `<ComicInfo><Title>A &amp; B</Title><Series>Series</Series><Number>1.1</Number><Writer>A &amp; B</Writer><StoryArc>Arc One, Arc Two</StoryArc><Pages><Page Image="0" Type="FrontCover" Bookmark="Cover &amp; title"/></Pages></ComicInfo>`;
    const metadata = parseComicInfo(source, "comic.cbz");
    const xml = serializeComicInfoXml(
      metadata as unknown as Record<string, unknown>,
    );
    expect(xml).toContain("A &amp; B");
    expect(xml).toContain('Bookmark="Cover &amp; title"');
    const restored = parseComicInfo(xml, "export.xml");
    expect(restored.title).toBe(metadata.title);
    expect(restored.seriesNumber).toBe(metadata.seriesNumber);
    expect(restored.creatorCredits).toEqual(metadata.creatorCredits);
    expect(restored.storyArcs).toEqual(metadata.storyArcs);
    expect(restored.pages).toEqual(metadata.pages);
  });

  it("does not serialize unknown JSON fields or executable XML markup", () => {
    const xml = serializeComicInfoXml({
      title: "<script>alert(1)</script>",
      unknown: "private",
    });
    expect(xml).toContain("&lt;script&gt;");
    expect(xml).not.toContain("<script>");
    expect(xml).not.toContain("private");
  });

  it("preserves unsupported XML extension nodes and page attributes during write-back merging", () => {
    const original = `<ComicInfo><Title>Old</Title><Extension vendor="publisher"><Field code="x">Keep me</Field></Extension><Pages><Page Image="0" Type="FrontCover" VendorFlag="preserve"/></Pages></ComicInfo>`;
    const merged = mergeComicInfoXml(original, {
      title: "New",
      pages: [{ image: 0, type: "FrontCover", bookmark: "Cover" }],
    });
    expect(merged).toContain("<Title>New</Title>");
    expect(merged).toContain(
      '<Extension vendor="publisher"><Field code="x">Keep me</Field></Extension>',
    );
    expect(merged).toContain('VendorFlag="preserve"');
    expect(merged).toContain('Bookmark="Cover"');
    expect(() =>
      mergeComicInfoXml(
        `<!DOCTYPE ComicInfo [<!ENTITY x "bad">]><ComicInfo/>`,
        {},
      ),
    ).toThrow();
  });
});

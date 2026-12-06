import { expect, it } from "vitest";
import {
  MEDIA_FORMATS,
  eligibleFormat,
  formatCandidate,
  formatCapabilities,
  libraryFormatModule,
} from "../src/shared/media-formats.js";

it("uses only the approved media inventory and keeps internal Palm structures private", () => {
  const media = MEDIA_FORMATS.filter((f) => f.role === "media")
    .map((f) => f.id)
    .sort();
  expect(media).toEqual(
    [
      "epub",
      "mobi",
      "azw",
      "azw3",
      "fb2",
      "pdf",
      "cbz",
      "cbr",
      "cb7",
      "m4b",
      "m4a",
      "mp3",
      "opus",
      "flac",
      "aac",
      "ogg",
      "wav",
      "mkv",
      "mp4",
      "avi",
      "mov",
      "webm",
      "m4v",
    ].sort(),
  );
  for (const name of [
    "test.palm",
    "test.pdb",
    "test.prc",
    "test.palmdoc",
    "test.gif",
    "test.aiff",
  ])
    expect(formatCandidate(name)).toBeUndefined();
});
it("requires explicit module eligibility for ambiguous extensions", () => {
  for (const ext of ["mp3", "m4a", "opus"])
    for (const module of ["audiobooks", "music", "podcasts"] as const)
      expect(eligibleFormat(`test.${ext}`, module)).toBeDefined();
  for (const ext of ["wav", "flac", "ogg", "aac"])
    expect(eligibleFormat(`test.${ext}`, "audiobooks")).toBeUndefined();
  expect(eligibleFormat("title.epub", "music")).toBeUndefined();
  expect(
    libraryFormatModule({ contentType: "book", intendedDomain: "ttrpg" }),
  ).toBe("ttrpg");
  expect(eligibleFormat("title.fb2", "ttrpg")).toBeUndefined();
});
it("recognizes associated inputs without admitting independent media", () => {
  for (const [name, role] of [
    ["cover.jpeg", "artwork"],
    ["title.srt", "subtitle"],
    ["ComicInfo.xml", "metadata"],
    ["title.nfo", "metadata"],
    ["title.cue", "grouping"],
    ["title.m3u8", "playlist"],
    ["title.7z", "transport"],
  ]) {
    expect(formatCandidate(name!)?.role).toBe(role);
    expect(eligibleFormat(name!, "books")).toBeUndefined();
  }
});
it("does not infer processing or rendering support from inventory membership", () => {
  expect(formatCapabilities("title.cb7", "comics")).toMatchObject({
    eligible: true,
    managedIngestion: "implemented",
    validation: "bounded-inspection",
    playbackRendering: "separate-capability",
  });
  expect(formatCapabilities("title.mp3", "music")).toMatchObject({
    eligible: true,
    managedIngestion: "implemented",
  });
  expect(formatCapabilities("title.epub", "books")).toMatchObject({
    managedIngestion: "implemented",
    playbackRendering: "separate-capability",
    conversion: "registered-capability",
    enhancement: "unavailable",
  });
  for (const format of ["mobi", "azw", "azw3", "fb2"])
    expect(formatCapabilities(`title.${format}`, "books")).toMatchObject({
      managedIngestion: "implemented",
      conversion: "unavailable",
    });
});

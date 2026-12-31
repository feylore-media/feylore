import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  buildCharRangeFragment,
  buildComicHalfSpatialFragment,
  buildMediaTemporalFragment,
  buildTextDirectiveFragment,
  buildXPointerFragment,
  comicPageLocator,
  compareCanonicalLocators,
  compareEpubCfi,
  epubLocator,
  fromLegacyLocatorJson,
  normalizeCanonicalLocator,
  normalizeUriFragmentSafe,
  parseCharRangeFragment,
  parseComicHalfSpatialFragment,
  parseMediaTemporalFragment,
  parseTextDirectiveFragment,
  parseXPointerFragment,
  pdfPageLocator,
  physicalLocator,
  replaceCanonicalLocator,
  temporalLocator,
  tryParseUriFragment,
  uriFragmentKind,
} from "../src/shared/locator/index.js";
import {
  LocatorService,
  buildEpubPositionIndex,
  parseKoreaderXPointer,
} from "../src/server/modules/locators/index.js";

async function createTestEpub(options?: {
  ch1Body?: string;
  ch2Body?: string;
  withMediaOverlay?: boolean;
}): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  );

  const ch1Body =
    options?.ch1Body ??
    `<h1 id="ch1-title">Chapter One</h1>
<p id="p1">The lantern flickered in the damp corridor of the old archive.</p>
<p id="p2">Every shelf whispered a forgotten chronicle.</p>`;
  const ch2Body =
    options?.ch2Body ??
    `<h1 id="ch2-title">Chapter Two</h1>
<p id="p1">Beyond the brass gate lay the silent observatory.</p>
<p id="p2">Repeated phrase here. Repeated phrase here.</p>`;

  const smilManifest = options?.withMediaOverlay
    ? `<item id="mo1" href="ch1.smil" media-type="application/smil+xml"/>`
    : "";
  const ch1OverlayAttr = options?.withMediaOverlay
    ? ` media-overlay="mo1"`
    : "";

  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:11111111-1111-1111-1111-111111111111</dc:identifier>
    <dc:title>Locator Fixture</dc:title>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"${ch1OverlayAttr}/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    ${smilManifest}
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`,
  );

  zip.file(
    "OEBPS/ch1.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter 1</title></head>
<body>${ch1Body}</body>
</html>`,
  );
  zip.file(
    "OEBPS/ch2.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter 2</title></head>
<body>${ch2Body}</body>
</html>`,
  );

  if (options?.withMediaOverlay) {
    zip.file(
      "OEBPS/ch1.smil",
      `<?xml version="1.0" encoding="UTF-8"?>
<smil xmlns="http://www.w3.org/ns/SMIL" version="3.0">
  <body>
    <par id="par1">
      <text src="ch1.xhtml#p1"/>
      <audio src="audio/ch1.mp3" clipBegin="0:00:12.500" clipEnd="0:00:24.000"/>
    </par>
  </body>
</smil>`,
    );
  }

  return zip.generateAsync({ type: "uint8array" });
}

describe("Shared URI fragments (@storyteller-platform/uri-fragment)", () => {
  it("parses and serializes epubcfi, xpointer, media temporal/spatial, char, and text directives", () => {
    expect(uriFragmentKind("#epubcfi(/6/4!/4/2/1:10)")).toBe("epubcfi");
    expect(normalizeUriFragmentSafe("#epubcfi(/6/4!/4/2/1:10)")).toBe(
      "epubcfi(/6/4!/4/2/1:10)",
    );

    const xptr = buildXPointerFragment(
      "/body/DocFragment[1]/body/p[1]/text().5",
    );
    expect(xptr).not.toBeNull();
    expect(parseXPointerFragment(xptr!)).toBe(
      "/body/DocFragment[1]/body/p[1]/text().5",
    );

    const temp = buildMediaTemporalFragment(42.5, 90.25);
    expect(temp).toBe("t=42.5,90.25");
    expect(parseMediaTemporalFragment(temp)).toEqual({
      startSeconds: 42.5,
      endSeconds: 90.25,
    });

    const leftHalf = buildComicHalfSpatialFragment("left");
    const rightHalf = buildComicHalfSpatialFragment("right");
    expect(parseComicHalfSpatialFragment(leftHalf)).toBe("left");
    expect(parseComicHalfSpatialFragment(rightHalf)).toBe("right");

    const charFrag = buildCharRangeFragment(15, 30);
    expect(parseCharRangeFragment(charFrag)).toEqual({ offset: 15, end: 30 });

    const textFrag = buildTextDirectiveFragment({
      before: "lantern",
      highlight: "flickered in the damp",
      after: "corridor",
    });
    expect(textFrag).not.toBeNull();
    expect(parseTextDirectiveFragment(textFrag!)).toMatchObject({
      highlight: "flickered in the damp",
    });
  });

  it("handles malformed fragments safely without throwing", () => {
    expect(tryParseUriFragment("")).toBeNull();
    expect(tryParseUriFragment(null)).toBeNull();
    expect(normalizeUriFragmentSafe("#epubcfi(not-valid")).toBeNull();
    expect(normalizeUriFragmentSafe("#t=not-a-number")).toBeNull();
  });
});

describe("CanonicalLocator normalization, replacement, legacy conversion & comparison", () => {
  it("strips stale sub-fragments on cross-chapter or cross-page jumps", () => {
    const ch2 = epubLocator({
      href: "ch2.xhtml",
      cfi: "epubcfi(/6/4!/4/2/1:12)",
      title: "Chapter 2",
      progression: 0.4,
      totalProgression: 0.6,
    });
    const backToCh1 = epubLocator({
      href: "ch1.xhtml",
      progression: 0.1,
      totalProgression: 0.1,
    });
    const replaced = replaceCanonicalLocator(ch2, backToCh1);
    expect(replaced.href).toBe("ch1.xhtml");
    expect(replaced.locations.fragments).toBeUndefined();
    expect(replaced.locations.otherLocations?.partialCfi).toBeUndefined();
    expect(replaced.title).toBeUndefined();
  });

  it("converts legacy ReadingLocator, ReadingPositionAnchor, and PlaybackLocator", () => {
    const fromPlayback = fromLegacyLocatorJson({
      kind: "playback",
      positionSeconds: 120,
      durationSeconds: 600,
    });
    expect(fromPlayback?.locations.fragments).toEqual(["t=120"]);
    expect(fromPlayback?.locations.totalProgression).toBeCloseTo(0.2);

    const fromPageAnchor = fromLegacyLocatorJson({
      kind: "page",
      page: 12,
      totalPages: 100,
      pageLabel: "xii",
    });
    expect(fromPageAnchor?.locations.position).toBe(12);
    expect(fromPageAnchor?.locations.otherLocations?.pageLabel).toBe("xii");

    const fromReading = fromLegacyLocatorJson({
      type: "epub-cfi",
      href: "ch1.xhtml",
      cfi: "epubcfi(/6/2!/4/2/1:4)",
      progression: 0.3,
    });
    expect(fromReading?.href).toBe("ch1.xhtml");
    expect(fromReading?.locations.fragments).toContain(
      "epubcfi(/6/2!/4/2/1:4)",
    );
  });

  it("compares EPUB CFI, comic LTR/RTL halves, audio timestamps, and revision mismatches", () => {
    expect(
      compareEpubCfi("epubcfi(/6/2!/4/2/1:4)", "epubcfi(/6/2!/4/2/1:9)"),
    ).toBe("before");
    expect(compareEpubCfi("epubcfi(/6/4!/4/2)", "epubcfi(/6/2!/4/4)")).toBe(
      "after",
    );

    const left = comicPageLocator({
      pageIndex: 3,
      totalPages: 20,
      pageHalf: "left",
    });
    const right = comicPageLocator({
      pageIndex: 3,
      totalPages: 20,
      pageHalf: "right",
    });
    expect(
      compareCanonicalLocators(left, right, { readingDirection: "ltr" }),
    ).toBe("before");
    expect(
      compareCanonicalLocators(left, right, { readingDirection: "rtl" }),
    ).toBe("after");

    const t1 = temporalLocator({ positionSeconds: 60, durationSeconds: 300 });
    const t2 = temporalLocator({ positionSeconds: 180, durationSeconds: 300 });
    expect(compareCanonicalLocators(t1, t2)).toBe("before");

    const revA = pdfPageLocator({ pageIndex: 5, contentRevision: "rev-1" });
    const revB = pdfPageLocator({ pageIndex: 10, contentRevision: "rev-2" });
    expect(compareCanonicalLocators(revA, revB)).toBe("incomparable");
  });

  it("normalizes physical locators cleanly", () => {
    const loc = normalizeCanonicalLocator(
      physicalLocator({ page: 50, totalPages: 200, chapter: "Act I" }),
    );
    expect(loc.href).toBe("urn:feylore:physical");
    expect(loc.locations.totalProgression).toBeCloseTo(0.25);
    expect(loc.locations.fragments).toEqual(["page=50"]);
  });
});

describe("LocatorService & @storyteller/epub conversions", () => {
  const service = new LocatorService();

  it("builds Readium 1024-byte position index for EPUB", async () => {
    const epub = await createTestEpub();
    const index = await buildEpubPositionIndex(epub);
    expect(index.spine).toHaveLength(2);
    expect(index.spine[0]!.startPosition).toBe(1);
    expect(index.totalPositions).toBeGreaterThanOrEqual(2);
  });

  it("converts KOReader XPointer <-> CanonicalLocator round-trip", async () => {
    const epub = await createTestEpub();
    const xptr = "/body/DocFragment[1]/body/p[1]/text().4";
    expect(parseKoreaderXPointer(xptr)).toMatchObject({
      docFragmentIndex: 1,
      textOffset: 4,
    });

    const converted = await service.fromKoreaderXPointer(epub, xptr, {
      representationId: "rep-1",
      contentRevision: "rev-a",
      percentage: 0.12,
    });
    expect(converted.mappingQuality).toBe("exact");
    expect(converted.locator?.href).toBe("ch1.xhtml");
    expect(converted.locator?.locations.otherLocations?.partialCfi).toMatch(
      /^epubcfi\(\/6\/2!/,
    );

    // Strip preserved xpointer to verify true DOM CFI -> XPointer conversion
    const cfiOnly = {
      ...converted.locator!,
      locations: {
        ...converted.locator!.locations,
        fragments: converted.locator!.locations.fragments?.filter(
          (f) => !f.startsWith("xpointer("),
        ),
      },
    };
    const back = await service.toKoreaderXPointer(epub, cfiOnly);
    expect(back.mappingQuality).toBe("exact");
    expect(back.xpointer).toBe("/body/DocFragment[1]/body/p[1]/text().4");

    // Out-of-bounds spine returns unavailable
    const oob = await service.fromKoreaderXPointer(
      epub,
      "/body/DocFragment[99]/body/p[1]",
    );
    expect(oob.mappingQuality).toBe("unavailable");
    expect(oob.locator).toBeNull();
  });

  it("converts EPUB -> EPUB via identical fingerprint (exact) and unique quote (verified), rejects ambiguous quotes", async () => {
    const epubA = await createTestEpub();
    const epubB = await createTestEpub({
      ch1Body: `<section id="wrap"><p>The lantern flickered in the damp corridor of the old archive.</p></section>`,
    });

    const fromA = await service.fromKoreaderXPointer(
      epubA,
      "/body/DocFragment[1]/body/p[1]/text().0",
    );
    expect(fromA.locator).not.toBeNull();

    // Exact fingerprint match against identical EPUB
    const exactMatch = await service.convertEpub(epubA, fromA.locator!);
    expect(exactMatch.mappingQuality).toBe("exact");

    // Verified unique text match against reformatted EPUB
    const quoteLoc = epubLocator({
      href: "ch1.xhtml",
      text: {
        highlight: "lantern flickered in the damp corridor",
      },
    });
    const verifiedMatch = await service.convertEpub(epubB, quoteLoc);
    expect(verifiedMatch.mappingQuality).toBe("verified");
    expect(verifiedMatch.locator?.href).toBe("ch1.xhtml");

    // Ambiguous quote must return unavailable
    const ambiguousLoc = epubLocator({
      href: "ch2.xhtml",
      text: { highlight: "Repeated phrase here." },
    });
    const ambiguousMatch = await service.convertEpub(epubB, ambiguousLoc);
    expect(ambiguousMatch.mappingQuality).toBe("unavailable");
  });

  it("converts EPUB SMIL Media Overlays bidirectionally", async () => {
    const epub = await createTestEpub({ withMediaOverlay: true });

    const toAudio = await service.convertMediaOverlay(
      epub,
      epubLocator({ href: "ch1.xhtml", fragments: ["p1"] }),
      "text_to_audio",
    );
    expect(toAudio.mappingQuality).toBe("verified");
    expect(toAudio.locator?.href).toBe("audio/ch1.mp3");
    expect(toAudio.locator?.locations.fragments).toEqual(["t=12.5"]);

    const toText = await service.convertMediaOverlay(
      epub,
      temporalLocator({ href: "audio/ch1.mp3", positionSeconds: 15 }),
      "audio_to_text",
    );
    expect(toText.mappingQuality).toBe("verified");
    expect(toText.locator?.href).toBe("ch1.xhtml");
    expect(toText.locator?.locations.fragments).toEqual(["p1"]);
  });

  it("handles multi-file audio, comic/M4B lineage, CTC alignment, user-confirmed point anchor, and approximate hints", () => {
    const tracks = [
      { trackIndex: 0, durationSeconds: 600 },
      { trackIndex: 1, durationSeconds: 900 },
    ];
    const cum = service.trackOffsetToCumulative(tracks, 1, 120);
    expect(cum.mappingQuality).toBe("exact");
    expect(cum.locator?.locations.fragments).toEqual(["t=720"]);

    const back = service.cumulativeToTrackOffset(tracks, 720);
    expect(back).toMatchObject({
      trackIndex: 1,
      offsetSeconds: 120,
      mappingQuality: "exact",
    });

    const missingDur = service.trackOffsetToCumulative(
      [{ trackIndex: 0, durationSeconds: null }],
      0,
      10,
    );
    expect(missingDur.mappingQuality).toBe("unavailable");

    const comicRemap = service.convertComicPageByLineage(
      comicPageLocator({ pageIndex: 2, totalPages: 10 }),
      {
        sourceToTarget: new Map([
          [0, 0],
          [1, null],
          [2, 1],
        ]),
        targetTotalPages: 9,
        isReorderedOrSplit: true,
      },
    );
    expect(comicRemap.mappingQuality).toBe("verified");
    expect(comicRemap.locator?.locations.otherLocations?.pageIndex).toBe(1);

    const excluded = service.convertComicPageByLineage(
      comicPageLocator({ pageIndex: 1, totalPages: 10 }),
      {
        sourceToTarget: new Map([[1, null]]),
        targetTotalPages: 9,
        isReorderedOrSplit: false,
      },
    );
    expect(excluded.mappingQuality).toBe("unavailable");

    const m4bExact = service.convertAudiobookByLineage(
      temporalLocator({ positionSeconds: 100 }),
      1000,
      1000.5,
    );
    expect(m4bExact.mappingQuality).toBe("exact");

    const m4bMismatch = service.convertAudiobookByLineage(
      temporalLocator({ positionSeconds: 100 }),
      1000,
      1200,
    );
    expect(m4bMismatch.mappingQuality).toBe("approximate");

    const ctcOk = service.convertByCtcAlignment(
      epubLocator({ href: "ch1.xhtml", fragments: ["char=15"] }),
      {
        epubContentRevision: "e1",
        audioContentRevision: "a1",
        intervals: [
          {
            epubHref: "ch1.xhtml",
            charStart: 0,
            charEnd: 100,
            audioStartSeconds: 5,
            audioEndSeconds: 20,
          },
        ],
      },
      "epub_to_audio",
      "e1",
      "a1",
    );
    expect(ctcOk.mappingQuality).toBe("verified");
    expect(ctcOk.locator?.locations.fragments).toEqual(["t=5"]);

    const ctcStale = service.convertByCtcAlignment(
      epubLocator({ href: "ch1.xhtml", fragments: ["char=15"] }),
      {
        epubContentRevision: "e1",
        audioContentRevision: "a1",
        intervals: [],
      },
      "epub_to_audio",
      "e2",
      "a1",
    );
    expect(ctcStale.mappingQuality).toBe("unavailable");

    // User-confirmed point anchor applies only to that exact locator
    const sourceAnchor = epubLocator({ href: "ch1.xhtml", progression: 0.2 });
    const otherAnchor = epubLocator({ href: "ch1.xhtml", progression: 0.5 });
    const confirmedList = [
      {
        sourceAnchorHash: service.hashLocator(sourceAnchor),
        targetRepresentationId: "rep-audio",
        targetContentRevision: "a1",
        targetLocator: temporalLocator({ positionSeconds: 333 }),
        confirmedByUserId: "u1",
        confirmedAt: new Date().toISOString(),
      },
    ];
    expect(
      service.resolveUserConfirmedMapping(
        sourceAnchor,
        confirmedList,
        "rep-audio",
        "a1",
      ).mappingQuality,
    ).toBe("user_confirmed");
    expect(
      service.resolveUserConfirmedMapping(
        otherAnchor,
        confirmedList,
        "rep-audio",
        "a1",
      ).mappingQuality,
    ).toBe("unavailable");

    // Non-equivalent work (e.g. movie adaptation) must return unavailable
    expect(
      service.suggestApproximateMapping(sourceAnchor, {
        kind: "temporal",
        durationSeconds: 7200,
        isEquivalentWork: false,
      }).mappingQuality,
    ).toBe("unavailable");

    // Equivalent work yields approximate hint only
    const approx = service.suggestApproximateMapping(sourceAnchor, {
      kind: "temporal",
      durationSeconds: 1000,
      isEquivalentWork: true,
    });
    expect(approx.mappingQuality).toBe("approximate");
    expect(approx.locator?.locations.fragments).toEqual(["t=200"]);

    // EPUB page-list <-> PDF pageLabel
    const pl = service.matchPageListPdf(
      [{ label: "42", href: "ch3.xhtml#p42" }],
      [{ pageIndex: 49, pageLabel: "42" }],
      { direction: "epub_to_pdf", epubHref: "ch3.xhtml#p42" },
    );
    expect(pl).toMatchObject({
      mappingQuality: "verified",
      pdfPageIndex: 49,
      matchedLabel: "42",
    });
  });
});

import { describe, expect, it } from "vitest";
import {
  type ChannelScheduleSnapshot,
  detectScheduleConflicts,
  localWallTimeToUtcMs,
  resolveAuthoritativeTimeline,
} from "../src/server/modules/channels/schedule-solver.js";
import { parseM3uDocument } from "../src/server/modules/tv/live-tv/m3u-parser.js";
import {
  buildSafePipeRemuxFfmpegArgs,
  detectRasterImageContentType,
  redactIptvText,
  rewriteHlsManifest,
  signHlsResourceToken,
  verifyHlsResourceToken,
} from "../src/server/modules/tv/live-tv/stream-security.js";
import { parseGuideDocument } from "../src/server/modules/tv/live-tv/xmltv.js";

describe("M3U8, XMLTV & IPTV stream security unit guarantees", () => {
  it("parses M3U header url-tvg, channel numbers, radio classification, and catchup attributes", () => {
    const doc =
      parseM3uDocument(`#EXTM3U url-tvg="https://epg.example.com/guide.xml"
#EXTINF:-1 tvg-id="ch1" tvg-chno="101" tvg-name="Cinema One" tvg-logo="https://cdn.example.com/c1.png" catchup="shift" catchup-days="3" group-title="Movies",Cinema One HD
https://streams.example.com/live/ch1.m3u8
#EXTINF:-1 tvg-id="rad1" tvg-chno="801" radio="true" group-title="Public Radio",Jazz FM
https://streams.example.com/audio/jazz.mp3
#EXTINF:-1 tvg-id="ts1",Raw MPEG-TS Feed
https://streams.example.com/live/raw.ts`);

    expect(doc.headerEpgUrl).toBe("https://epg.example.com/guide.xml");
    expect(doc.entries).toHaveLength(3);
    expect(doc.entries[0]).toMatchObject({
      name: "Cinema One HD",
      channelNumber: 101,
      tvgId: "ch1",
      mediaKind: "video",
      streamFormat: "hls",
      catchupMode: "shift",
      catchupDays: 3,
    });
    expect(doc.entries[1]).toMatchObject({
      name: "Jazz FM",
      channelNumber: 801,
      mediaKind: "audio",
      streamFormat: "audio",
    });
    expect(doc.entries[2]).toMatchObject({
      mediaKind: "video",
      streamFormat: "mpegts",
    });
  });

  it("parses XMLTV metadata across timezone offsets and rejects DTD/entity declarations", () => {
    const parsed = parseGuideDocument(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE tv SYSTEM "xmltv.dtd">
<tv>
  <channel id="ch1">
    <display-name>Cinema One</display-name>
    <icon src="https://cdn.example.com/ch1.png" />
  </channel>
  <programme start="20260308013000 -0500" stop="20260308033000 -0400" channel="ch1">
    <title>Spring Forward Feature</title>
    <desc>Airs across US DST transition.</desc>
    <category>Sci-Fi</category>
    <episode-num system="xmltv_ns">1 . 4 . 0</episode-num>
  </programme>
</tv>`);

    expect(parsed.channels.get("ch1")?.displayNames).toEqual(["Cinema One"]);
    expect(parsed.programs).toHaveLength(1);
    expect(parsed.programs[0]).toMatchObject({
      tvgId: "ch1",
      title: "Spring Forward Feature",
      category: "Sci-Fi",
      episodeNum: "S02E05",
    });
    // 01:30 -05:00 = 06:30Z; 03:30 -04:00 = 07:30Z (1 hour actual elapsed across spring-forward)
    expect(parsed.programs[0]!.startsAt.toISOString()).toBe(
      "2026-03-08T06:30:00.000Z",
    );
    expect(parsed.programs[0]!.endsAt.toISOString()).toBe(
      "2026-03-08T07:30:00.000Z",
    );

    expect(() =>
      parseGuideDocument(
        '<!DOCTYPE tv [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><tv/>',
      ),
    ).toThrow();
  });

  it("redacts IPTV secrets, signs scoped HLS nested-resource tokens, blocks SVG logos, and locks FFmpeg to stdin pipe", () => {
    const dirty =
      "Failed fetching https://alice:s3cr3tPass@iptv.example.com/get.php?username=alice&password=mySuperSecret&token=abc123 with Bearer tok_999";
    const redacted = redactIptvText(dirty);
    expect(redacted).not.toContain("s3cr3tPass");
    expect(redacted).not.toContain("mySuperSecret");
    expect(redacted).not.toContain("abc123");
    expect(redacted).not.toContain("tok_999");

    const rawM3u8 = `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-MAP:URI="init.mp4"
#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example.com/key.bin"
#EXTINF:4.000,
seg_001.ts`;

    const rewritten = rewriteHlsManifest(
      rawM3u8,
      "https://cdn.example.com/live/index.m3u8",
      (u) => `/proxy?u=${encodeURIComponent(u)}`,
    );
    expect(rewritten).toContain(
      `URI="/proxy?u=${encodeURIComponent("https://cdn.example.com/live/init.mp4")}"`,
    );
    expect(rewritten).toContain(
      `URI="/proxy?u=${encodeURIComponent("https://keys.example.com/key.bin")}"`,
    );
    expect(rewritten).toContain(
      `/proxy?u=${encodeURIComponent("https://cdn.example.com/live/seg_001.ts")}`,
    );

    expect(() =>
      rewriteHlsManifest(
        "#EXTM3U\nfile:///etc/passwd",
        "https://cdn.example.com/live/index.m3u8",
        (u) => u,
      ),
    ).toThrow();

    const token = signHlsResourceToken("test-secret", {
      cid: "ch-1",
      pid: "pl-1",
      scope: "user-1",
      u: "https://cdn.example.com/seg1.ts",
    });
    const verified = verifyHlsResourceToken("test-secret", token, {
      channelId: "ch-1",
      playlistId: "pl-1",
      scope: "user-1",
    });
    expect(verified.u).toBe("https://cdn.example.com/seg1.ts");
    expect(() =>
      verifyHlsResourceToken("test-secret", token, {
        channelId: "ch-1",
        playlistId: "pl-1",
        scope: "user-2",
      }),
    ).toThrow();

    // SVG must be rejected even with image headers; PNG magic bytes accepted
    expect(
      detectRasterImageContentType(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
        "image/png",
      ),
    ).toBeNull();
    expect(
      detectRasterImageContentType(
        Buffer.from([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
        ]),
        "image/png",
      ),
    ).toBe("image/png");

    const ffmpegArgs = buildSafePipeRemuxFfmpegArgs("/tmp/out");
    expect(ffmpegArgs).toContain("-protocol_whitelist");
    expect(ffmpegArgs).toContain("pipe,file");
    expect(ffmpegArgs).toContain("pipe:0");
  });
});

describe("Feylore Channels deterministic virtual-clock schedule solver", () => {
  const baseSnapshot: ChannelScheduleSnapshot = {
    intermissionTitle: "Stand By",
    intermissionSubtitle: null,
    blocks: [
      {
        id: "block-rot",
        sortOrder: 0,
        name: "Main Rotation",
        blockKind: "rotation",
        playbackOrder: "seeded_shuffle",
        repeatAvoidanceWindow: 1,
        scheduleRule: {},
        weight: 1,
        isIntermission: false,
        items: [
          {
            workType: "movie",
            workId: "mov-a",
            title: "Solaris",
            subtitle: "1972",
            mediaKind: "video",
            durationSeconds: 3600,
            artworkUrl: null,
            representationId: "rep-a",
            weight: 1,
          },
          {
            workType: "movie",
            workId: "mov-b",
            title: "Stalker",
            subtitle: "1979",
            mediaKind: "video",
            durationSeconds: 5400,
            artworkUrl: null,
            representationId: "rep-b",
            weight: 1,
          },
          {
            workType: "movie",
            workId: "mov-c",
            title: "Arrival",
            subtitle: "2016",
            mediaKind: "video",
            durationSeconds: 4200,
            artworkUrl: null,
            representationId: "rep-c",
            weight: 1,
          },
        ],
      },
    ],
  };

  it("produces identical slots regardless of request order, sub-window slicing, or multi-year unattended jumps", () => {
    const epochMs = Date.parse("2026-01-01T00:00:00.000Z");
    // Jump 3 years ahead (zero iterative simulation)
    const threeYearsLater = Date.parse("2029-06-15T18:00:00.000Z");

    const wide = resolveAuthoritativeTimeline({
      channelId: "ch-scifi",
      epochAtMs: epochMs,
      timezone: "UTC",
      revisions: [
        { revisionNumber: 1, effectiveAtMs: epochMs, snapshot: baseSnapshot },
      ],
      windowStartMs: threeYearsLater - 2 * 3600_000,
      windowEndMs: threeYearsLater + 6 * 3600_000,
    });

    const narrow = resolveAuthoritativeTimeline({
      channelId: "ch-scifi",
      epochAtMs: epochMs,
      timezone: "UTC",
      revisions: [
        { revisionNumber: 1, effectiveAtMs: epochMs, snapshot: baseSnapshot },
      ],
      windowStartMs: threeYearsLater,
      windowEndMs: threeYearsLater + 1000,
    });

    expect(narrow).toHaveLength(1);
    const matchingInWide = wide.find(
      (s) => s.startsAtMs <= threeYearsLater && s.endsAtMs > threeYearsLater,
    );
    expect(matchingInWide).toBeDefined();
    expect(narrow[0]).toEqual(matchingInWide);
  });

  it("preserves active and past committed slots when a new schedule revision takes effect at the slot boundary", () => {
    const epochMs = Date.parse("2026-05-01T12:00:00.000Z");
    const midFirstSlotMs = epochMs + 15 * 60_000;

    const beforeEdit = resolveAuthoritativeTimeline({
      channelId: "ch-boundary",
      epochAtMs: epochMs,
      timezone: "UTC",
      revisions: [
        { revisionNumber: 1, effectiveAtMs: epochMs, snapshot: baseSnapshot },
      ],
      windowStartMs: midFirstSlotMs,
      windowEndMs: midFirstSlotMs + 4 * 3600_000,
    });
    const activeSlotBefore = beforeEdit[0]!;

    const editedSnapshot: ChannelScheduleSnapshot = {
      ...baseSnapshot,
      blocks: [
        {
          ...baseSnapshot.blocks[0]!,
          playbackOrder: "sequential",
          items: [
            {
              workType: "movie",
              workId: "mov-new",
              title: "New Collection Addition",
              subtitle: "2026",
              mediaKind: "video",
              durationSeconds: 3000,
              artworkUrl: null,
              representationId: "rep-new",
              weight: 1,
            },
          ],
        },
      ],
    };

    const afterEdit = resolveAuthoritativeTimeline({
      channelId: "ch-boundary",
      epochAtMs: epochMs,
      timezone: "UTC",
      revisions: [
        { revisionNumber: 1, effectiveAtMs: epochMs, snapshot: baseSnapshot },
        {
          revisionNumber: 2,
          effectiveAtMs: activeSlotBefore.endsAtMs,
          snapshot: editedSnapshot,
        },
      ],
      windowStartMs: midFirstSlotMs,
      windowEndMs: midFirstSlotMs + 4 * 3600_000,
    });

    // Currently playing item and its start/end times MUST NOT change retroactively!
    expect(afterEdit[0]).toEqual(activeSlotBefore);
    // Next slot at the boundary cleanly picks up Revision 2!
    expect(afterEdit[1]?.workId).toBe("mov-new");
    expect(afterEdit[1]?.startsAtMs).toBe(activeSlotBefore.endsAtMs);
  });

  it("handles IANA timezone recurring slots across DST transitions and detects schedule overlaps", () => {
    // 2026-03-07 (EST, UTC-5) vs 2026-03-09 (EDT, UTC-4) at 20:00 America/New_York
    const beforeDst = localWallTimeToUtcMs(
      2026,
      3,
      7,
      20,
      0,
      "America/New_York",
    );
    const afterDst = localWallTimeToUtcMs(
      2026,
      3,
      9,
      20,
      0,
      "America/New_York",
    );
    expect(new Date(beforeDst).toISOString()).toBe("2026-03-08T01:00:00.000Z");
    expect(new Date(afterDst).toISOString()).toBe("2026-03-10T00:00:00.000Z");

    const conflicts = detectScheduleConflicts(
      [
        {
          ...baseSnapshot.blocks[0]!,
          id: "slot-1",
          name: "Evening Feature",
          blockKind: "recurring_slot",
          scheduleRule: {
            startTimeLocal: "20:00",
            durationMinutes: 120,
            daysOfWeek: [5],
          },
        },
        {
          ...baseSnapshot.blocks[0]!,
          id: "slot-2",
          name: "Friday Late Show",
          blockKind: "recurring_slot",
          scheduleRule: {
            startTimeLocal: "21:00",
            durationMinutes: 90,
            daysOfWeek: [5],
          },
        },
      ],
      "America/New_York",
      Date.parse("2026-05-01T00:00:00.000Z"),
      Date.parse("2026-05-08T00:00:00.000Z"),
    );
    expect(conflicts.length).toBeGreaterThan(0);
    expect(conflicts[0]).toContain("Evening Feature");
  });
});

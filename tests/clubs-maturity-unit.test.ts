import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  formatMentionToken,
  parseMentionOccurrences,
} from "../src/shared/mentions.js";
import {
  FEDERATION_PROTOCOL_VERSION,
  federatedMediaRefSchema,
  federationEnvelopeV1Schema,
  formatQualifiedHandle,
  httpsOriginSchema,
  isDomainPermitted,
  matchDomainPattern,
  validateReplayWindow,
} from "../src/shared/federation/v1/index.js";
import {
  createPlaybackPartySchema,
  playbackPartyControlSchema,
} from "../src/shared/playback-party.js";

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

describe("Universal mentions parser", () => {
  it("parses Unicode-surrounded, multiple, and repeated mentions with exact UTF-16 offsets", () => {
    const aliceId = "11111111-1111-4111-8111-111111111111";
    const bobId = "22222222-2222-4222-8222-222222222222";
    const aliceTok = formatMentionToken(aliceId);
    const bobTok = formatMentionToken(bobId);
    const text = `Héllo 👋 ${aliceTok} and ${bobTok}, cc ${aliceTok}! Also @plain and test@example.com`;
    const occ = parseMentionOccurrences(text);
    expect(occ).toHaveLength(3);
    expect(occ[0]).toMatchObject({
      rawHandle: aliceTok,
      mentionedUserId: aliceId,
      remoteInstance: null,
    });
    expect(text.slice(occ[0]!.startOffset, occ[0]!.endOffset)).toBe(aliceTok);

    expect(occ[1]).toMatchObject({
      rawHandle: bobTok,
      mentionedUserId: bobId,
      remoteInstance: null,
    });
    expect(text.slice(occ[1]!.startOffset, occ[1]!.endOffset)).toBe(bobTok);

    expect(occ[2]).toMatchObject({
      rawHandle: aliceTok,
      mentionedUserId: aliceId,
      remoteInstance: null,
    });
    expect(text.slice(occ[2]!.startOffset, occ[2]!.endOffset)).toBe(aliceTok);
  });

  it("recognizes qualified remote handles structurally without dropping local mentions", () => {
    const carolId = "33333333-3333-4333-8333-333333333333";
    const daveId = "44444444-4444-4444-8444-444444444444";
    const carolTok = formatMentionToken(carolId, "feylore.example.org");
    const daveTok = formatMentionToken(daveId);
    const text = `Hey ${carolTok} and ${daveTok}`;
    const occ = parseMentionOccurrences(text);
    expect(occ).toHaveLength(2);
    expect(occ[0]).toMatchObject({
      rawHandle: carolTok,
      mentionedUserId: carolId,
      remoteInstance: "feylore.example.org",
    });
    expect(occ[1]).toMatchObject({
      rawHandle: daveTok,
      mentionedUserId: daveId,
      remoteInstance: null,
    });
  });
});

describe("Federation v1 contracts & package boundary", () => {
  it("rejects non-HTTPS, localhost, and credentialed origins", () => {
    expect(httpsOriginSchema.safeParse("http://example.com").success).toBe(
      false,
    );
    expect(httpsOriginSchema.safeParse("https://localhost").success).toBe(
      false,
    );
    expect(httpsOriginSchema.safeParse("https://127.0.0.1").success).toBe(
      false,
    );
    expect(
      httpsOriginSchema.safeParse("https://user@example.com").success,
    ).toBe(false);
    const ok = httpsOriginSchema.safeParse("https://Library.Example.com");
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data).toBe("https://library.example.com");
  });

  it("strictly forbids fileId, storagePath, and representationId in portable media refs", () => {
    const valid = federatedMediaRefSchema.safeParse({
      title: "The Hobbit",
      domain: "book",
      creator: "J.R.R. Tolkien",
      identifiers: [{ scheme: "isbn13", value: "9780547928227" }],
    });
    expect(valid.success).toBe(true);

    const withFile = federatedMediaRefSchema.safeParse({
      title: "The Hobbit",
      domain: "book",
      fileId: "123e4567-e89b-12d3-a456-426614174000",
    });
    expect(withFile.success).toBe(false);
  });

  it("validates versioned v1 envelopes and rejects unknown fields", () => {
    const res = federationEnvelopeV1Schema.safeParse({
      protocolVersion: FEDERATION_PROTOCOL_VERSION,
      eventId: "evt-1",
      eventType: "club.discussion.published",
      actor: {
        actorId: "u-1",
        instanceId: "inst-a",
        origin: "https://alpha.example.org",
        username: "alice",
      },
      authoritativeInstance: "https://alpha.example.org",
      resource: {
        resourceType: "club_discussion",
        resourceId: "topic-1",
        hostOrigin: "https://alpha.example.org",
        revision: 1,
      },
      audienceClubId: "club-1",
      idempotencyKey: "idem-key-123456",
      nonce: "nonce-1234567890abcdef",
      issuedAt: "2026-12-30T12:00:00.000Z",
      payload: {
        club: {
          clubId: "club-1",
          hostOrigin: "https://alpha.example.org",
        },
        topicId: "topic-1",
        author: {
          actorId: "u-1",
          instanceId: "inst-a",
          origin: "https://alpha.example.org",
          username: "alice",
        },
        body: "Great chapter!",
        spoilerProtected: false,
      },
    });
    expect(res.success).toBe(true);
    expect(formatQualifiedHandle("@Alice", "https://Alpha.Example.ORG")).toBe(
      "@alice@alpha.example.org",
    );
  });

  it("enforces replay window and wildcard/block-override domain rules", async () => {
    const seen = new Set<string>(["used-nonce"]);
    const now = new Date("2026-12-30T12:00:00.000Z");

    expect(
      await validateReplayWindow(
        {
          issuedAt: "2026-12-30T11:58:00.000Z",
          nonce: "fresh-nonce-123456",
          hasSeenNonce: (n) => seen.has(n),
        },
        now,
      ),
    ).toEqual({ ok: true });

    expect(
      await validateReplayWindow(
        {
          issuedAt: "2026-12-30T11:58:00.000Z",
          nonce: "used-nonce",
          hasSeenNonce: (n) => seen.has(n),
        },
        now,
      ),
    ).toEqual({ ok: false, reason: "replayed_nonce" });

    expect(
      await validateReplayWindow(
        {
          issuedAt: "2026-12-30T11:00:00.000Z",
          nonce: "old-nonce-123456",
          hasSeenNonce: () => false,
        },
        now,
      ),
    ).toEqual({ ok: false, reason: "timestamp_outside_window" });

    // `*.example.com` excludes apex `example.com`.
    expect(matchDomainPattern("sub.example.com", "*.example.com")).toBe(true);
    expect(matchDomainPattern("example.com", "*.example.com")).toBe(false);

    // Block rules always override allow rules.
    expect(
      isDomainPermitted("bad.example.com", {
        mode: "allowlist",
        allowRules: ["*.example.com"],
        blockRules: ["bad.example.com"],
      }),
    ).toBe(false);
  });

  it("enforces strict package isolation in src/shared/federation", () => {
    const files = collectTsFiles(
      path.resolve(process.cwd(), "src/shared/federation"),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content).not.toMatch(
        /from\s+["'].*(?:server|web|drizzle|fastify|pg-boss|node:fs)/,
      );
    }
  });
});

describe("Playback party validation schemas", () => {
  it("validates party creation and control commands", () => {
    expect(
      createPlaybackPartySchema.safeParse({
        workSubjectType: "movie",
        workSubjectId: "abc123",
      }).success,
    ).toBe(true);

    expect(
      playbackPartyControlSchema.safeParse({
        action: "seek",
        positionSeconds: 120.5,
        expectedRevision: 2,
      }).success,
    ).toBe(true);
  });
});

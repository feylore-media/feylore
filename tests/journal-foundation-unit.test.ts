import { describe, expect, it } from "vitest";
import {
  isValidIanaTimeZone,
  localDayBoundsUtc,
  localDayKey,
  localMonthKey,
} from "../src/shared/timezone.js";
import { clampClockSkew } from "../src/server/modules/consumption-progress/service.js";
import { computeOverlapSafeDuration } from "../src/server/modules/consumption-sessions/service.js";
import {
  KOSYNC_CHUNK_SIZE,
  KOSYNC_SAMPLE_OFFSETS,
} from "../src/server/modules/reading-progress/sync-identifiers.js";
import { SYNC_ADAPTER_REGISTRY } from "../src/server/modules/progress-sync/engine.js";
import type { Database } from "../src/server/db/client.js";
import { ContentAudiencePolicyService } from "../src/server/modules/audience/policy.js";

describe("Timezone helpers (DST-safe)", () => {
  it("validates IANA timezones and computes local day/month keys", () => {
    expect(isValidIanaTimeZone("America/Los_Angeles")).toBe(true);
    expect(isValidIanaTimeZone("UTC")).toBe(true);
    expect(isValidIanaTimeZone("Not/A_Zone")).toBe(false);

    // 2026-01-01T03:00:00Z is still 2025-12-31 in America/Los_Angeles (UTC-8)
    const lateUtc = new Date("2026-01-01T03:00:00.000Z");
    expect(localDayKey(lateUtc, "UTC")).toBe("2026-01-01");
    expect(localDayKey(lateUtc, "America/Los_Angeles")).toBe("2025-12-31");
    expect(localMonthKey(lateUtc, "America/Los_Angeles")).toBe("2025-12");

    // DST spring-forward day in America/New_York is 23 hours long (2026-03-08)
    const springBounds = localDayBoundsUtc("2026-03-08", "America/New_York");
    const springHours =
      (springBounds.end.getTime() - springBounds.start.getTime() + 1) /
      3_600_000;
    expect(springHours).toBe(23);

    // DST fall-back day in America/New_York is 25 hours long (2026-11-01)
    const fallBounds = localDayBoundsUtc("2026-11-01", "America/New_York");
    const fallHours =
      (fallBounds.end.getTime() - fallBounds.start.getTime() + 1) / 3_600_000;
    expect(fallHours).toBe(25);
  });
});

describe("Progress clock skew & KOSync partialMD5 offsets", () => {
  it("clamps far-future client timestamps to +5 minutes", () => {
    const now = new Date("2026-06-01T12:00:00.000Z");
    const farFuture = new Date("2029-01-01T00:00:00.000Z");
    const clamped = clampClockSkew(farFuture, now);
    expect(clamped?.getTime()).toBe(now.getTime() + 5 * 60 * 1000);

    const past = new Date("2026-06-01T11:50:00.000Z");
    expect(clampClockSkew(past, now)?.getTime()).toBe(past.getTime());
    expect(clampClockSkew(null, now)).toBeNull();
  });

  it("matches upstream KOReader util.partialMD5 offsets", () => {
    expect(KOSYNC_CHUNK_SIZE).toBe(1024);
    expect(KOSYNC_SAMPLE_OFFSETS[0]).toBe(0);
    expect(KOSYNC_SAMPLE_OFFSETS[1]).toBe(1024);
    expect(KOSYNC_SAMPLE_OFFSETS[2]).toBe(4096);
    expect(KOSYNC_SAMPLE_OFFSETS[3]).toBe(16384);
    expect(KOSYNC_SAMPLE_OFFSETS.length).toBe(12);
  });
});

describe("Overlap-safe duration calculation", () => {
  const mkSession = (overrides: Record<string, unknown>) => ({
    id: "s1",
    userId: "u1",
    mediaType: "books",
    workType: "book",
    workId: "b1",
    occurrenceId: null,
    manifestationId: null,
    representationId: null,
    editionId: null,
    status: "ended",
    startedAt: new Date("2026-05-01T10:00:00Z"),
    endedAt: new Date("2026-05-01T11:00:00Z"),
    elapsedSeconds: 3600,
    activeDurationSeconds: 1800,
    contentDurationConsumedSeconds: 1800,
    uniqueContentSeconds: null,
    intervalPrecision: "exact_intervals",
    startingLocatorJson: null,
    endingLocatorJson: null,
    startingProgress: null,
    endingProgress: null,
    progressDelta: null,
    completedDuringSession: false,
    sourceType: "feylore",
    sourceApp: null,
    connectionId: null,
    deviceId: null,
    clientId: null,
    externalRecordId: null,
    scrobbleStateJson: null,
    provenance: "observed",
    originalValuesJson: null,
    domainMetadataJson: null,
    notes: null,
    visibility: "private",
    federateEnabled: false,
    dismissedAt: null,
    dismissedReason: null,
    mergedIntoSessionId: null,
    splitFromSessionId: null,
    lastHeartbeatAt: null,
    lastHeartbeatIdempotencyKey: null,
    workSnapshotJson: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });

  const mkInterval = (sessionId: string, startIso: string, endIso: string) => {
    const startedAt = new Date(startIso);
    const endedAt = new Date(endIso);
    const sec = Math.round((endedAt.getTime() - startedAt.getTime()) / 1000);
    return {
      id: `${sessionId}-${startIso}`,
      sessionId,
      startedAt,
      endedAt,
      activeSeconds: sec,
      contentSeconds: sec,
      playbackSpeed: 1,
      startProgress: null,
      endProgress: null,
      startContentSeconds: null,
      endContentSeconds: null,
      idempotencyKey: null,
      createdAt: new Date(),
    };
  };

  it("computes exact interval union without double-counting overlapping exact sessions", () => {
    const summary = computeOverlapSafeDuration([
      {
        session: mkSession({
          id: "s1",
          activeDurationSeconds: 1800,
          intervalPrecision: "exact_intervals",
        }),
        intervals: [
          mkInterval("s1", "2026-05-01T10:00:00Z", "2026-05-01T10:30:00Z"),
        ],
      },
      {
        session: mkSession({
          id: "s2",
          activeDurationSeconds: 1800,
          intervalPrecision: "exact_intervals",
        }),
        intervals: [
          mkInterval("s2", "2026-05-01T10:15:00Z", "2026-05-01T10:45:00Z"),
        ],
      },
    ]);

    expect(summary.rawActiveSeconds).toBe(3600);
    expect(summary.exactUnionSeconds).toBe(2700); // 45 min, not 60 min
    expect(summary.hasUncertainOverlap).toBe(false);
    expect(summary.uniqueActiveSecondsMin).toBe(2700);
    expect(summary.uniqueActiveSecondsMax).toBe(2700);
  });

  it("exposes honest bounds when aggregate-only sessions overlap", () => {
    const summary = computeOverlapSafeDuration([
      {
        session: mkSession({
          id: "s1",
          activeDurationSeconds: 1200,
          intervalPrecision: "exact_intervals",
        }),
        intervals: [
          mkInterval("s1", "2026-05-01T10:00:00Z", "2026-05-01T10:20:00Z"),
        ],
      },
      {
        session: mkSession({
          id: "s2",
          activeDurationSeconds: 900,
          intervalPrecision: "aggregate_only",
        }),
        intervals: [],
      },
      {
        session: mkSession({
          id: "s3",
          activeDurationSeconds: null,
          intervalPrecision: "unknown",
        }),
        intervals: [],
      },
    ]);

    expect(summary.hasUncertainOverlap).toBe(true);
    expect(summary.unknownDurationSessionCount).toBe(1);
    expect(summary.uniqueActiveSecondsMin).toBe(1200);
    expect(summary.uniqueActiveSecondsMax).toBe(2100);
  });
});

describe("Audience policy & sync adapter honesty invariants", () => {
  it("never permits private records to federate", () => {
    const policy = new ContentAudiencePolicyService({} as Database);
    expect(policy.normalizeVisibility("private", true)).toEqual({
      visibility: "private",
      federateEnabled: false,
    });
    expect(policy.normalizeVisibility("followers", true)).toEqual({
      visibility: "followers",
      federateEnabled: true,
    });
    expect(policy.normalizeVisibility("app", true)).toEqual({
      visibility: "app",
      federateEnabled: true,
    });
  });

  it("classifies Kobo honestly as unimplemented and Hardcover as partial review-only", () => {
    const kobo = SYNC_ADAPTER_REGISTRY.find((a) => a.key === "kobo");
    const hardcover = SYNC_ADAPTER_REGISTRY.find((a) => a.key === "hardcover");
    expect(kobo?.verificationTier).toBe("unimplemented");
    expect(hardcover?.verificationTier).toBe("partial_review_only");
  });
});

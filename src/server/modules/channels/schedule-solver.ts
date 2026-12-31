import { createHash } from "node:crypto";
import type {
  FeyloreBlockKind,
  FeyloreBlockScheduleRule,
  FeyloreChannelWorkType,
  FeylorePlaybackOrder,
} from "../../../shared/live-tv-channels.js";

export interface SnapshotProgramItem {
  workType: FeyloreChannelWorkType;
  workId: string;
  title: string;
  subtitle: string | null;
  mediaKind: "video" | "audio";
  durationSeconds: number;
  artworkUrl: string | null;
  representationId: string | null;
  weight: number;
}

export interface SnapshotBlockDefinition {
  id: string;
  sortOrder: number;
  name: string;
  blockKind: FeyloreBlockKind;
  playbackOrder: FeylorePlaybackOrder;
  repeatAvoidanceWindow: number;
  scheduleRule: FeyloreBlockScheduleRule;
  weight: number;
  isIntermission: boolean;
  items: SnapshotProgramItem[];
}

export interface ChannelScheduleSnapshot {
  blocks: SnapshotBlockDefinition[];
  intermissionTitle: string;
  intermissionSubtitle: string | null;
  defaultFillerDurationSeconds?: number;
}

export interface RevisionTimelineEntry {
  revisionNumber: number;
  effectiveAtMs: number;
  snapshot: ChannelScheduleSnapshot;
}

export interface ManualOverrideSnapshot {
  workType: FeyloreChannelWorkType;
  workId: string;
  title: string;
  subtitle: string | null;
  mediaKind: "video" | "audio";
  artworkUrl: string | null;
  representationId: string | null;
  startedAtMs: number;
  endsAtMs: number;
}

export interface AuthoritativeResolvedSlot {
  slotId: string;
  revisionNumber: number;
  blockId: string;
  blockName: string;
  startsAtMs: number;
  endsAtMs: number;
  durationSeconds: number;
  isIntermission: boolean;
  isOverride: boolean;
  workType: FeyloreChannelWorkType | null;
  workId: string | null;
  title: string;
  subtitle: string | null;
  mediaKind: "video" | "audio" | "intermission";
  artworkUrl: string | null;
  representationId: string | null;
}

const DEFAULT_INTERMISSION_SECONDS = 300;
const MIN_ITEM_DURATION_SECONDS = 15;

// --- Deterministic Hash-Seeded PRNG (Mulberry32) ---

function seedFromKey(key: string): number {
  const digest = createHash("sha256").update(key).digest();
  return digest.readUInt32BE(0) || 0x9e3779b9;
}

function createDeterministicRng(seedKey: string): () => number {
  let state = seedFromKey(seedKey) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampItemDurationSec(item: SnapshotProgramItem): number {
  if (!Number.isFinite(item.durationSeconds) || item.durationSeconds <= 0) {
    return 1800;
  }
  return Math.max(MIN_ITEM_DURATION_SECONDS, Math.round(item.durationSeconds));
}

/**
 * Builds the ordered item sequence for a single deterministic cycle `cycleIdx`,
 * supporting sequential, seeded_shuffle, and weighted orders with repeat avoidance
 * across the boundary from `cycleIdx - 1`.
 * Every cycle has an invariant total duration, enabling O(1) jumps across arbitrary
 * multi-year unattended spans without iterative simulation.
 */
function buildCycleItems(
  seedPrefix: string,
  items: SnapshotProgramItem[],
  order: FeylorePlaybackOrder,
  repeatAvoidanceWindow: number,
  cycleIdx: number,
  allowTailLookup = true,
): SnapshotProgramItem[] {
  if (items.length <= 1) return items.slice();

  let expanded: SnapshotProgramItem[];
  if (order === "weighted") {
    expanded = [];
    for (const item of items) {
      const copies = Math.max(1, Math.min(20, Math.round(item.weight || 1)));
      for (let c = 0; c < copies; c++) {
        expanded.push(item);
      }
    }
  } else {
    expanded = items.slice();
  }

  if (order === "sequential") {
    return expanded;
  }

  const rng = createDeterministicRng(`${seedPrefix}:cycle:${cycleIdx}`);
  const shuffled = expanded.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = shuffled[i]!;
    shuffled[i] = shuffled[j]!;
    shuffled[j] = tmp;
  }

  const avoidCount = Math.min(
    Math.max(0, repeatAvoidanceWindow),
    Math.floor(items.length / 2),
  );
  if (avoidCount > 0 && items.length > 1) {
    // Avoid immediate adjacent duplicates inside the cycle
    for (let i = 1; i < shuffled.length; i++) {
      const recentIds = new Set<string>();
      for (let back = 1; back <= avoidCount && i - back >= 0; back++) {
        recentIds.add(
          `${shuffled[i - back]!.workType}:${shuffled[i - back]!.workId}`,
        );
      }
      const curKey = `${shuffled[i]!.workType}:${shuffled[i]!.workId}`;
      if (recentIds.has(curKey)) {
        for (let swapIdx = i + 1; swapIdx < shuffled.length; swapIdx++) {
          const candKey = `${shuffled[swapIdx]!.workType}:${shuffled[swapIdx]!.workId}`;
          if (!recentIds.has(candKey)) {
            const tmp = shuffled[i]!;
            shuffled[i] = shuffled[swapIdx]!;
            shuffled[swapIdx] = tmp;
            break;
          }
        }
      }
    }

    // Avoid boundary collision with previous cycle's tail (1-level non-recursive lookup)
    if (allowTailLookup && cycleIdx > 0) {
      const prev = buildCycleItems(
        seedPrefix,
        items,
        order,
        repeatAvoidanceWindow,
        cycleIdx - 1,
        false,
      );
      const tailIds = new Set(
        prev.slice(-avoidCount).map((it) => `${it.workType}:${it.workId}`),
      );
      const headKey = `${shuffled[0]!.workType}:${shuffled[0]!.workId}`;
      if (tailIds.has(headKey)) {
        for (let swapIdx = 1; swapIdx < shuffled.length; swapIdx++) {
          const candKey = `${shuffled[swapIdx]!.workType}:${shuffled[swapIdx]!.workId}`;
          if (!tailIds.has(candKey)) {
            const tmp = shuffled[0]!;
            shuffled[0] = shuffled[swapIdx]!;
            shuffled[swapIdx] = tmp;
            break;
          }
        }
      }
    }
  }

  return shuffled;
}

// --- IANA Timezone Local Calendar Helpers (DST-Safe) ---

function normalizeTimeZone(tz: string): string {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayOfWeek: number; // 0 = Sun .. 6 = Sat
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(tz: string): Intl.DateTimeFormat {
  let fmt = dtfCache.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    dtfCache.set(tz, fmt);
  }
  return fmt;
}

function getLocalParts(utcMs: number, tz: string): LocalDateParts {
  const parts = getFormatter(tz).formatToParts(new Date(utcMs));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let dayOfWeek = 0;
  for (const p of parts) {
    if (p.type === "year") year = Number.parseInt(p.value, 10);
    else if (p.type === "month") month = Number.parseInt(p.value, 10);
    else if (p.type === "day") day = Number.parseInt(p.value, 10);
    else if (p.type === "hour") hour = Number.parseInt(p.value, 10) % 24;
    else if (p.type === "minute") minute = Number.parseInt(p.value, 10);
    else if (p.type === "second") second = Number.parseInt(p.value, 10);
    else if (p.type === "weekday") dayOfWeek = WEEKDAY_MAP[p.value] ?? 0;
  }
  return { year, month, day, hour, minute, second, dayOfWeek };
}

/**
 * Resolves a wall-clock `(year, month, day, hour, minute)` in IANA timezone `tz`
 * into an exact UTC timestamp in milliseconds, handling spring-forward / fall-back
 * DST transitions deterministically via two-step offset refinement.
 */
export function localWallTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tz: string,
): number {
  const approxUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let candidate = approxUtc;
  for (let pass = 0; pass < 2; pass++) {
    const actual = getLocalParts(candidate, tz);
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
      0,
    );
    const diff = approxUtc - actualAsUtc;
    candidate += diff;
  }
  return candidate;
}

function parseHhMm(hhmm: string | undefined): { h: number; m: number } | null {
  if (!hhmm) return null;
  const m = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  const h = Number.parseInt(m[1]!, 10);
  const min = Number.parseInt(m[2]!, 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return { h, m: min };
}

interface ConcreteScheduledWindow {
  block: SnapshotBlockDefinition;
  startsAtMs: number;
  endsAtMs: number;
  priority: number; // fixed_event (3) > recurring_slot (2) > time_of_day (1)
}

function collectScheduledWindows(
  blocks: SnapshotBlockDefinition[],
  tz: string,
  rangeStartMs: number,
  rangeEndMs: number,
): ConcreteScheduledWindow[] {
  const windows: ConcreteScheduledWindow[] = [];

  for (const block of blocks) {
    if (block.blockKind === "fixed_event") {
      const s = block.scheduleRule.fixedStartAt
        ? Date.parse(block.scheduleRule.fixedStartAt)
        : Number.NaN;
      let e = block.scheduleRule.fixedEndAt
        ? Date.parse(block.scheduleRule.fixedEndAt)
        : Number.NaN;
      if (!Number.isFinite(s)) continue;
      if (!Number.isFinite(e) || e <= s) {
        const fallbackDurSec =
          (block.scheduleRule.durationMinutes ?? 0) * 60 ||
          block.items.reduce((acc, it) => acc + clampItemDurationSec(it), 0) ||
          3600;
        e = s + fallbackDurSec * 1000;
      }
      if (e > rangeStartMs && s < rangeEndMs) {
        windows.push({ block, startsAtMs: s, endsAtMs: e, priority: 3 });
      }
      continue;
    }

    if (
      block.blockKind === "recurring_slot" ||
      block.blockKind === "time_of_day"
    ) {
      const startHm = parseHhMm(block.scheduleRule.startTimeLocal);
      if (!startHm) continue;
      const daysFilter =
        block.scheduleRule.daysOfWeek &&
        block.scheduleRule.daysOfWeek.length > 0
          ? new Set(block.scheduleRule.daysOfWeek)
          : null;

      // Enumerate local dates from rangeStartMs - 36h through rangeEndMs + 24h
      const startDayUtc =
        Math.floor((rangeStartMs - 36 * 3600_000) / 86_400_000) * 86_400_000;
      const endDayUtc =
        Math.ceil((rangeEndMs + 24 * 3600_000) / 86_400_000) * 86_400_000;

      const seenLocalDates = new Set<string>();
      for (
        let cursor = startDayUtc;
        cursor <= endDayUtc;
        cursor += 12 * 3600_000
      ) {
        const lp = getLocalParts(cursor, tz);
        const dateKey = `${lp.year}-${lp.month}-${lp.day}`;
        if (seenLocalDates.has(dateKey)) continue;
        seenLocalDates.add(dateKey);

        if (daysFilter && !daysFilter.has(lp.dayOfWeek)) continue;

        const wStart = localWallTimeToUtcMs(
          lp.year,
          lp.month,
          lp.day,
          startHm.h,
          startHm.m,
          tz,
        );

        let wEnd: number;
        const endHm = parseHhMm(block.scheduleRule.endTimeLocal);
        if (block.blockKind === "time_of_day" && endHm) {
          let endDayOffset = 0;
          if (
            endHm.h < startHm.h ||
            (endHm.h === startHm.h && endHm.m <= startHm.m)
          ) {
            endDayOffset = 1;
          }
          const targetDate = new Date(
            Date.UTC(lp.year, lp.month - 1, lp.day + endDayOffset, 12, 0, 0),
          );
          wEnd = localWallTimeToUtcMs(
            targetDate.getUTCFullYear(),
            targetDate.getUTCMonth() + 1,
            targetDate.getUTCDate(),
            endHm.h,
            endHm.m,
            tz,
          );
        } else {
          const durSec =
            (block.scheduleRule.durationMinutes ?? 0) * 60 ||
            block.items.reduce(
              (acc, it) => acc + clampItemDurationSec(it),
              0,
            ) ||
            3600;
          wEnd = wStart + durSec * 1000;
        }

        if (wEnd > wStart && wEnd > rangeStartMs && wStart < rangeEndMs) {
          windows.push({
            block,
            startsAtMs: wStart,
            endsAtMs: wEnd,
            priority: block.blockKind === "recurring_slot" ? 2 : 1,
          });
        }
      }
    }
  }

  // Sort chronologically, breaking ties by higher priority then sortOrder
  windows.sort((a, b) => {
    if (a.startsAtMs !== b.startsAtMs) return a.startsAtMs - b.startsAtMs;
    if (a.priority !== b.priority) return b.priority - a.priority;
    return a.block.sortOrder - b.block.sortOrder;
  });

  // Flatten overlapping scheduled windows deterministically by priority
  const resolved: ConcreteScheduledWindow[] = [];
  for (const cand of windows) {
    let segments: ConcreteScheduledWindow[] = [cand];
    for (const existing of resolved) {
      const nextSegments: ConcreteScheduledWindow[] = [];
      for (const seg of segments) {
        if (
          seg.endsAtMs <= existing.startsAtMs ||
          seg.startsAtMs >= existing.endsAtMs
        ) {
          nextSegments.push(seg);
          continue;
        }
        if (seg.priority > existing.priority) {
          // Existing will be split instead; handled via priority-first pass below
          nextSegments.push(seg);
        } else {
          if (seg.startsAtMs < existing.startsAtMs) {
            nextSegments.push({
              ...seg,
              endsAtMs: existing.startsAtMs,
            });
          }
          if (seg.endsAtMs > existing.endsAtMs) {
            nextSegments.push({
              ...seg,
              startsAtMs: existing.endsAtMs,
            });
          }
        }
      }
      segments = nextSegments;
    }
    resolved.push(...segments);
  }

  // Re-run priority-first to ensure higher-priority fixed_event cleanly preempts time_of_day
  const byPriority = [...windows].sort((a, b) => {
    if (a.priority !== b.priority) return b.priority - a.priority;
    if (a.startsAtMs !== b.startsAtMs) return a.startsAtMs - b.startsAtMs;
    return a.block.sortOrder - b.block.sortOrder;
  });
  const occupied: ConcreteScheduledWindow[] = [];
  for (const cand of byPriority) {
    let parts: Array<{ s: number; e: number }> = [
      { s: cand.startsAtMs, e: cand.endsAtMs },
    ];
    for (const occ of occupied) {
      const nextParts: Array<{ s: number; e: number }> = [];
      for (const p of parts) {
        if (p.e <= occ.startsAtMs || p.s >= occ.endsAtMs) {
          nextParts.push(p);
        } else {
          if (p.s < occ.startsAtMs) {
            nextParts.push({ s: p.s, e: occ.startsAtMs });
          }
          if (p.e > occ.endsAtMs) {
            nextParts.push({ s: occ.endsAtMs, e: p.e });
          }
        }
      }
      parts = nextParts;
    }
    for (const p of parts) {
      if (p.e - p.s >= 1000) {
        occupied.push({
          block: cand.block,
          startsAtMs: p.s,
          endsAtMs: p.e,
          priority: cand.priority,
        });
      }
    }
  }

  occupied.sort((a, b) => a.startsAtMs - b.startsAtMs);
  return occupied;
}

export function detectScheduleConflicts(
  blocks: SnapshotBlockDefinition[],
  timezone: string,
  previewStartMs: number,
  previewEndMs: number,
): string[] {
  const tz = normalizeTimeZone(timezone);
  const raw: ConcreteScheduledWindow[] = [];
  for (const block of blocks) {
    if (
      block.blockKind === "fixed_event" ||
      block.blockKind === "recurring_slot" ||
      block.blockKind === "time_of_day"
    ) {
      const wins = collectScheduledWindows(
        [block],
        tz,
        previewStartMs,
        previewEndMs,
      );
      raw.push(...wins);
    }
  }
  raw.sort((a, b) => a.startsAtMs - b.startsAtMs);

  const warnings: string[] = [];
  const seenPairs = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    for (let j = i + 1; j < raw.length; j++) {
      const a = raw[i]!;
      const b = raw[j]!;
      if (b.startsAtMs >= a.endsAtMs) break;
      if (a.block.id === b.block.id) continue;
      const pairKey = [a.block.id, b.block.id].sort().join(":");
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      if (a.priority === b.priority) {
        warnings.push(
          `Scheduled blocks "${a.block.name}" and "${b.block.name}" overlap at ${new Date(b.startsAtMs).toISOString()}.`,
        );
      } else {
        const higher = a.priority > b.priority ? a.block : b.block;
        const lower = a.priority > b.priority ? b.block : a.block;
        warnings.push(
          `"${higher.name}" preempts overlapping portions of "${lower.name}".`,
        );
      }
    }
  }
  return warnings;
}

function makeIntermissionSlot(input: {
  channelId: string;
  revisionNumber: number;
  blockId: string;
  blockName: string;
  startsAtMs: number;
  endsAtMs: number;
  title: string;
  subtitle: string | null;
}): AuthoritativeResolvedSlot {
  return {
    slotId: `${input.channelId}:rev${input.revisionNumber}:${input.blockId}:${input.startsAtMs}`,
    revisionNumber: input.revisionNumber,
    blockId: input.blockId,
    blockName: input.blockName,
    startsAtMs: input.startsAtMs,
    endsAtMs: input.endsAtMs,
    durationSeconds: Math.max(
      1,
      Math.round((input.endsAtMs - input.startsAtMs) / 1000),
    ),
    isIntermission: true,
    isOverride: false,
    workType: null,
    workId: null,
    title: input.title,
    subtitle: input.subtitle,
    mediaKind: "intermission",
    artworkUrl: null,
    representationId: null,
  };
}

function fillBoundedWindowFromBlock(input: {
  channelId: string;
  revisionNumber: number;
  block: SnapshotBlockDefinition;
  fillerBlocks: SnapshotBlockDefinition[];
  windowStartMs: number;
  windowEndMs: number;
  queryStartMs: number;
  queryEndMs: number;
  intermissionTitle: string;
  intermissionSubtitle: string | null;
}): AuthoritativeResolvedSlot[] {
  const out: AuthoritativeResolvedSlot[] = [];
  const { block } = input;

  if (block.isIntermission || block.items.length === 0) {
    if (
      input.windowEndMs > input.queryStartMs &&
      input.windowStartMs < input.queryEndMs
    ) {
      out.push(
        makeIntermissionSlot({
          channelId: input.channelId,
          revisionNumber: input.revisionNumber,
          blockId: block.id,
          blockName: block.name,
          startsAtMs: input.windowStartMs,
          endsAtMs: input.windowEndMs,
          title: input.intermissionTitle,
          subtitle: input.intermissionSubtitle,
        }),
      );
    }
    return out;
  }

  const baseCycle = buildCycleItems(
    `${input.channelId}:r${input.revisionNumber}:b:${block.id}:w:${input.windowStartMs}`,
    block.items,
    block.playbackOrder,
    block.repeatAvoidanceWindow,
    0,
    false,
  );
  const cycleDurationMs = baseCycle.reduce(
    (sum, it) => sum + clampItemDurationSec(it) * 1000,
    0,
  );
  if (cycleDurationMs <= 0) return out;

  // O(1) jump to first cycle overlapping queryStartMs
  const startOffsetMs = Math.max(0, input.queryStartMs - input.windowStartMs);
  let cycleIdx = Math.floor(startOffsetMs / cycleDurationMs);
  let cursorMs = input.windowStartMs + cycleIdx * cycleDurationMs;

  while (cursorMs < input.windowEndMs && cursorMs < input.queryEndMs) {
    const cycleItems = buildCycleItems(
      `${input.channelId}:r${input.revisionNumber}:b:${block.id}:w:${input.windowStartMs}`,
      block.items,
      block.playbackOrder,
      block.repeatAvoidanceWindow,
      cycleIdx,
    );
    for (const item of cycleItems) {
      if (cursorMs >= input.windowEndMs || cursorMs >= input.queryEndMs) break;
      const itemDurMs = clampItemDurationSec(item) * 1000;
      const remainingMs = input.windowEndMs - cursorMs;

      // If remaining time in a scheduled slot is smaller than the next item, try a shorter filler item or intermission card
      if (remainingMs < itemDurMs && block.blockKind !== "rotation") {
        const fillerCandidate = input.fillerBlocks
          .flatMap((fb) => fb.items)
          .find((fi) => clampItemDurationSec(fi) * 1000 <= remainingMs);
        if (fillerCandidate) {
          const fEnd = cursorMs + clampItemDurationSec(fillerCandidate) * 1000;
          if (fEnd > input.queryStartMs && cursorMs < input.queryEndMs) {
            out.push({
              slotId: `${input.channelId}:rev${input.revisionNumber}:${block.id}:${cursorMs}`,
              revisionNumber: input.revisionNumber,
              blockId: block.id,
              blockName: `${block.name} (Filler)`,
              startsAtMs: cursorMs,
              endsAtMs: fEnd,
              durationSeconds: Math.round((fEnd - cursorMs) / 1000),
              isIntermission: false,
              isOverride: false,
              workType: fillerCandidate.workType,
              workId: fillerCandidate.workId,
              title: fillerCandidate.title,
              subtitle: fillerCandidate.subtitle,
              mediaKind: fillerCandidate.mediaKind,
              artworkUrl: fillerCandidate.artworkUrl,
              representationId: fillerCandidate.representationId,
            });
          }
          cursorMs = fEnd;
          continue;
        }
        // Cap or intermission to exact scheduled boundary so next program starts on time
        if (
          input.windowEndMs > input.queryStartMs &&
          cursorMs < input.queryEndMs
        ) {
          out.push(
            makeIntermissionSlot({
              channelId: input.channelId,
              revisionNumber: input.revisionNumber,
              blockId: block.id,
              blockName: block.name,
              startsAtMs: cursorMs,
              endsAtMs: input.windowEndMs,
              title: input.intermissionTitle,
              subtitle: input.intermissionSubtitle,
            }),
          );
        }
        cursorMs = input.windowEndMs;
        break;
      }

      const slotEndMs = Math.min(cursorMs + itemDurMs, input.windowEndMs);
      if (slotEndMs > input.queryStartMs && cursorMs < input.queryEndMs) {
        out.push({
          slotId: `${input.channelId}:rev${input.revisionNumber}:${block.id}:${cursorMs}`,
          revisionNumber: input.revisionNumber,
          blockId: block.id,
          blockName: block.name,
          startsAtMs: cursorMs,
          endsAtMs: slotEndMs,
          durationSeconds: Math.max(
            1,
            Math.round((slotEndMs - cursorMs) / 1000),
          ),
          isIntermission: false,
          isOverride: false,
          workType: item.workType,
          workId: item.workId,
          title: item.title,
          subtitle: item.subtitle,
          mediaKind: item.mediaKind,
          artworkUrl: item.artworkUrl,
          representationId: item.representationId,
        });
      }
      cursorMs = slotEndMs;
    }
    cycleIdx++;
  }

  return out;
}

function solveContinuousRotationSpan(input: {
  channelId: string;
  revisionNumber: number;
  anchorMs: number;
  spanStartMs: number;
  spanEndMs: number;
  queryStartMs: number;
  queryEndMs: number;
  rotationBlocks: SnapshotBlockDefinition[];
  intermissionTitle: string;
  intermissionSubtitle: string | null;
  defaultFillerDurationSeconds: number;
}): AuthoritativeResolvedSlot[] {
  const effectiveStart = Math.max(input.spanStartMs, input.queryStartMs);
  const effectiveEnd = Math.min(input.spanEndMs, input.queryEndMs);
  if (effectiveEnd <= effectiveStart) return [];

  // Combine rotation blocks into a single macro-playlist respecting block weights & orders
  const activeRotation = input.rotationBlocks.filter(
    (b) => !b.isIntermission && b.items.length > 0,
  );

  if (activeRotation.length === 0) {
    const stepMs = Math.max(60, input.defaultFillerDurationSeconds) * 1000;
    const firstIdx = Math.floor((effectiveStart - input.anchorMs) / stepMs);
    let cursor = input.anchorMs + firstIdx * stepMs;
    const slots: AuthoritativeResolvedSlot[] = [];
    while (cursor < effectiveEnd) {
      const s = Math.max(cursor, input.spanStartMs);
      const e = Math.min(cursor + stepMs, input.spanEndMs);
      if (e > effectiveStart && s < effectiveEnd && e > s) {
        slots.push(
          makeIntermissionSlot({
            channelId: input.channelId,
            revisionNumber: input.revisionNumber,
            blockId: "intermission",
            blockName: "Intermission",
            startsAtMs: s,
            endsAtMs: e,
            title: input.intermissionTitle,
            subtitle: input.intermissionSubtitle,
          }),
        );
      }
      cursor += stepMs;
    }
    return slots;
  }

  // If single rotation block (common case), use its exact playbackOrder & repeatAvoidanceWindow directly
  if (activeRotation.length === 1) {
    const block = activeRotation[0]!;
    const refCycle = buildCycleItems(
      `${input.channelId}:r${input.revisionNumber}:rot:${block.id}:${input.anchorMs}`,
      block.items,
      block.playbackOrder,
      block.repeatAvoidanceWindow,
      0,
      false,
    );
    const cycleDurationMs = refCycle.reduce(
      (sum, it) => sum + clampItemDurationSec(it) * 1000,
      0,
    );
    const relStartMs = Math.max(0, effectiveStart - input.anchorMs);
    let cycleIdx = Math.floor(relStartMs / cycleDurationMs);
    let cursorMs = input.anchorMs + cycleIdx * cycleDurationMs;
    const out: AuthoritativeResolvedSlot[] = [];

    while (cursorMs < effectiveEnd) {
      const cycleItems = buildCycleItems(
        `${input.channelId}:r${input.revisionNumber}:rot:${block.id}:${input.anchorMs}`,
        block.items,
        block.playbackOrder,
        block.repeatAvoidanceWindow,
        cycleIdx,
      );
      for (const item of cycleItems) {
        if (cursorMs >= effectiveEnd) break;
        const durMs = clampItemDurationSec(item) * 1000;
        const s = Math.max(cursorMs, input.spanStartMs);
        const e = Math.min(cursorMs + durMs, input.spanEndMs);
        if (e > effectiveStart && s < effectiveEnd && e > s) {
          out.push({
            slotId: `${input.channelId}:rev${input.revisionNumber}:${block.id}:${s}`,
            revisionNumber: input.revisionNumber,
            blockId: block.id,
            blockName: block.name,
            startsAtMs: s,
            endsAtMs: e,
            durationSeconds: Math.max(1, Math.round((e - s) / 1000)),
            isIntermission: false,
            isOverride: false,
            workType: item.workType,
            workId: item.workId,
            title: item.title,
            subtitle: item.subtitle,
            mediaKind: item.mediaKind,
            artworkUrl: item.artworkUrl,
            representationId: item.representationId,
          });
        }
        cursorMs += durMs;
      }
      cycleIdx++;
    }
    return out;
  }

  // Multiple rotation blocks: interleave blocks by block.weight into an invariant macro-cycle
  const flattened: Array<{
    block: SnapshotBlockDefinition;
    item: SnapshotProgramItem;
  }> = [];
  for (const block of activeRotation) {
    const copies = Math.max(1, Math.min(10, Math.round(block.weight || 1)));
    for (let c = 0; c < copies; c++) {
      const subItems = buildCycleItems(
        `${input.channelId}:r${input.revisionNumber}:sub:${block.id}:${c}`,
        block.items,
        block.playbackOrder,
        block.repeatAvoidanceWindow,
        0,
        false,
      );
      for (const item of subItems) {
        flattened.push({ block, item });
      }
    }
  }

  const macroDurationMs = flattened.reduce(
    (sum, entry) => sum + clampItemDurationSec(entry.item) * 1000,
    0,
  );
  const relStartMs = Math.max(0, effectiveStart - input.anchorMs);
  let macroIdx = Math.floor(relStartMs / macroDurationMs);
  let cursorMs = input.anchorMs + macroIdx * macroDurationMs;
  const out: AuthoritativeResolvedSlot[] = [];

  while (cursorMs < effectiveEnd) {
    for (const { block, item } of flattened) {
      if (cursorMs >= effectiveEnd) break;
      const durMs = clampItemDurationSec(item) * 1000;
      const s = Math.max(cursorMs, input.spanStartMs);
      const e = Math.min(cursorMs + durMs, input.spanEndMs);
      if (e > effectiveStart && s < effectiveEnd && e > s) {
        out.push({
          slotId: `${input.channelId}:rev${input.revisionNumber}:${block.id}:${s}`,
          revisionNumber: input.revisionNumber,
          blockId: block.id,
          blockName: block.name,
          startsAtMs: s,
          endsAtMs: e,
          durationSeconds: Math.max(1, Math.round((e - s) / 1000)),
          isIntermission: false,
          isOverride: false,
          workType: item.workType,
          workId: item.workId,
          title: item.title,
          subtitle: item.subtitle,
          mediaKind: item.mediaKind,
          artworkUrl: item.artworkUrl,
          representationId: item.representationId,
        });
      }
      cursorMs += durMs;
    }
    macroIdx++;
  }

  return out;
}

/**
 * Pure, stateless, viewer-arrival-independent schedule solver.
 * Given the channel's epoch, timezone, ordered immutable schedule revisions, and
 * optional active manual override, resolves the single authoritative slot timeline
 * overlapping `[windowStartMs, windowEndMs)`.
 */
export function resolveAuthoritativeTimeline(input: {
  channelId: string;
  epochAtMs: number;
  timezone: string;
  revisions: RevisionTimelineEntry[];
  manualOverride?: ManualOverrideSnapshot | null;
  windowStartMs: number;
  windowEndMs: number;
}): AuthoritativeResolvedSlot[] {
  if (input.windowEndMs <= input.windowStartMs) return [];
  const tz = normalizeTimeZone(input.timezone);

  const sortedRevs = [...input.revisions].sort(
    (a, b) =>
      a.effectiveAtMs - b.effectiveAtMs || a.revisionNumber - b.revisionNumber,
  );
  if (sortedRevs.length === 0) {
    return [
      makeIntermissionSlot({
        channelId: input.channelId,
        revisionNumber: 1,
        blockId: "intermission",
        blockName: "Off Air",
        startsAtMs: input.windowStartMs,
        endsAtMs: input.windowEndMs,
        title: "Stand By",
        subtitle: "No programming scheduled yet",
      }),
    ];
  }

  const allSlots: AuthoritativeResolvedSlot[] = [];

  for (let rIdx = 0; rIdx < sortedRevs.length; rIdx++) {
    const rev = sortedRevs[rIdx]!;
    const revStartMs =
      rIdx === 0
        ? Math.min(input.epochAtMs, rev.effectiveAtMs)
        : rev.effectiveAtMs;
    const revEndMs =
      rIdx + 1 < sortedRevs.length
        ? sortedRevs[rIdx + 1]!.effectiveAtMs
        : Number.POSITIVE_INFINITY;

    if (revEndMs <= input.windowStartMs || revStartMs >= input.windowEndMs) {
      continue;
    }

    const qStart = Math.max(input.windowStartMs, revStartMs);
    const qEnd = Math.min(input.windowEndMs, revEndMs);
    if (qEnd <= qStart) continue;

    const blocks = [...rev.snapshot.blocks].sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );
    const rotationBlocks = blocks.filter((b) => b.blockKind === "rotation");
    const fillerBlocks = blocks.filter((b) => b.blockKind === "filler");
    const hasScheduledBlocks = blocks.some(
      (b) =>
        b.blockKind === "fixed_event" ||
        b.blockKind === "recurring_slot" ||
        b.blockKind === "time_of_day",
    );

    const intermissionTitle =
      rev.snapshot.intermissionTitle || "Programming Intermission";
    const intermissionSubtitle = rev.snapshot.intermissionSubtitle ?? null;
    const fillerDur =
      rev.snapshot.defaultFillerDurationSeconds ?? DEFAULT_INTERMISSION_SECONDS;

    if (!hasScheduledBlocks) {
      allSlots.push(
        ...solveContinuousRotationSpan({
          channelId: input.channelId,
          revisionNumber: rev.revisionNumber,
          anchorMs: revStartMs,
          spanStartMs: revStartMs,
          spanEndMs: revEndMs,
          queryStartMs: qStart,
          queryEndMs: qEnd,
          rotationBlocks:
            rotationBlocks.length > 0 ? rotationBlocks : fillerBlocks,
          intermissionTitle,
          intermissionSubtitle,
          defaultFillerDurationSeconds: fillerDur,
        }),
      );
      continue;
    }

    // When scheduled blocks exist, solve over aligned 7-day frames from revStartMs so
    // gaps between scheduled slots are O(1) anchored without multi-year scanning!
    const FRAME_MS = 7 * 24 * 3600_000;
    const firstFrameIdx = Math.max(
      0,
      Math.floor((qStart - revStartMs) / FRAME_MS),
    );
    const lastFrameIdx = Math.max(
      firstFrameIdx,
      Math.floor((qEnd - 1 - revStartMs) / FRAME_MS),
    );

    for (let fIdx = firstFrameIdx; fIdx <= lastFrameIdx; fIdx++) {
      const frameStart = revStartMs + fIdx * FRAME_MS;
      const frameEnd = Math.min(revEndMs, frameStart + FRAME_MS);
      const scheduled = collectScheduledWindows(
        blocks,
        tz,
        frameStart,
        frameEnd,
      );

      let gapCursor = frameStart;
      for (const win of scheduled) {
        const clampedStart = Math.max(frameStart, win.startsAtMs);
        const clampedEnd = Math.min(frameEnd, win.endsAtMs);
        if (clampedStart > gapCursor) {
          allSlots.push(
            ...solveContinuousRotationSpan({
              channelId: input.channelId,
              revisionNumber: rev.revisionNumber,
              anchorMs: gapCursor,
              spanStartMs: gapCursor,
              spanEndMs: clampedStart,
              queryStartMs: qStart,
              queryEndMs: qEnd,
              rotationBlocks:
                rotationBlocks.length > 0 ? rotationBlocks : fillerBlocks,
              intermissionTitle,
              intermissionSubtitle,
              defaultFillerDurationSeconds: fillerDur,
            }),
          );
        }
        if (clampedEnd > clampedStart) {
          allSlots.push(
            ...fillBoundedWindowFromBlock({
              channelId: input.channelId,
              revisionNumber: rev.revisionNumber,
              block: win.block,
              fillerBlocks,
              windowStartMs: win.startsAtMs,
              windowEndMs: win.endsAtMs,
              queryStartMs: Math.max(qStart, clampedStart),
              queryEndMs: Math.min(qEnd, clampedEnd),
              intermissionTitle,
              intermissionSubtitle,
            }),
          );
        }
        gapCursor = Math.max(gapCursor, clampedEnd);
      }

      if (gapCursor < frameEnd) {
        allSlots.push(
          ...solveContinuousRotationSpan({
            channelId: input.channelId,
            revisionNumber: rev.revisionNumber,
            anchorMs: gapCursor,
            spanStartMs: gapCursor,
            spanEndMs: frameEnd,
            queryStartMs: qStart,
            queryEndMs: qEnd,
            rotationBlocks:
              rotationBlocks.length > 0 ? rotationBlocks : fillerBlocks,
            intermissionTitle,
            intermissionSubtitle,
            defaultFillerDurationSeconds: fillerDur,
          }),
        );
      }
    }
  }

  // Apply authorized manual override window if active and overlapping
  const ov = input.manualOverride;
  if (
    ov &&
    Number.isFinite(ov.startedAtMs) &&
    Number.isFinite(ov.endsAtMs) &&
    ov.endsAtMs > ov.startedAtMs &&
    ov.endsAtMs > input.windowStartMs &&
    ov.startedAtMs < input.windowEndMs
  ) {
    const overlaid: AuthoritativeResolvedSlot[] = [];
    for (const slot of allSlots) {
      if (slot.endsAtMs <= ov.startedAtMs || slot.startsAtMs >= ov.endsAtMs) {
        overlaid.push(slot);
        continue;
      }
      if (slot.startsAtMs < ov.startedAtMs) {
        overlaid.push({
          ...slot,
          endsAtMs: ov.startedAtMs,
          durationSeconds: Math.max(
            1,
            Math.round((ov.startedAtMs - slot.startsAtMs) / 1000),
          ),
        });
      }
      if (slot.endsAtMs > ov.endsAtMs) {
        overlaid.push({
          ...slot,
          slotId: `${slot.slotId}:postov`,
          startsAtMs: ov.endsAtMs,
          durationSeconds: Math.max(
            1,
            Math.round((slot.endsAtMs - ov.endsAtMs) / 1000),
          ),
        });
      }
    }
    const latestRev = sortedRevs[sortedRevs.length - 1]!.revisionNumber;
    overlaid.push({
      slotId: `${input.channelId}:override:${ov.startedAtMs}`,
      revisionNumber: latestRev,
      blockId: "manual-override",
      blockName: "Live Override",
      startsAtMs: ov.startedAtMs,
      endsAtMs: ov.endsAtMs,
      durationSeconds: Math.max(
        1,
        Math.round((ov.endsAtMs - ov.startedAtMs) / 1000),
      ),
      isIntermission: false,
      isOverride: true,
      workType: ov.workType,
      workId: ov.workId,
      title: ov.title,
      subtitle: ov.subtitle,
      mediaKind: ov.mediaKind,
      artworkUrl: ov.artworkUrl,
      representationId: ov.representationId,
    });
    overlaid.sort((a, b) => a.startsAtMs - b.startsAtMs);
    return overlaid;
  }

  allSlots.sort((a, b) => a.startsAtMs - b.startsAtMs);
  return allSlots;
}

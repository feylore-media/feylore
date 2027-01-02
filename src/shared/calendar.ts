import { z } from "zod";
import type { CalendarDomain, DatePrecision } from "./upcoming.js";

export const RECURRENCE_FREQS = [
  "daily",
  "weekly",
  "monthly",
  "yearly",
] as const;
export type RecurrenceFreq = (typeof RECURRENCE_FREQS)[number];

export const recurrenceRuleSchema = z.object({
  freq: z.enum(RECURRENCE_FREQS),
  interval: z.number().int().min(1).max(99).default(1),
  byWeekday: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  byMonthDay: z
    .number()
    .int()
    .min(-1)
    .max(31)
    .refine((n) => n !== 0)
    .optional(),
  until: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  count: z.number().int().min(1).max(400).nullable().optional(),
});

export type RecurrenceRule = z.infer<typeof recurrenceRuleSchema>;

export const CALENDAR_COLOR_TOKENS = [
  "personal",
  "accent",
  "book",
  "audiobook",
  "music",
  "movie",
  "tv",
  "comic",
  "club",
] as const;
export type CalendarColorToken = (typeof CALENDAR_COLOR_TOKENS)[number];

export const personalEventCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  allDay: z.boolean().default(false),
  startsAt: z.string().datetime({ offset: true }).optional(),
  endsAt: z.string().datetime({ offset: true }).nullable().optional(),
  allDayStart: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  allDayEnd: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  timezone: z.string().min(1).max(100).default("UTC"),
  recurrenceRule: recurrenceRuleSchema.nullable().optional(),
  linkedSubjectType: z.string().min(1).max(40).nullable().optional(),
  linkedSubjectId: z.string().min(1).max(128).nullable().optional(),
  colorToken: z.enum(CALENDAR_COLOR_TOKENS).nullable().optional(),
});

export const personalEventUpdateSchema = personalEventCreateSchema.partial();

export const personalEventExceptionSchema = z.object({
  kind: z.enum(["cancelled", "modified"]),
  title: z.string().trim().min(1).max(200).nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  allDay: z.boolean().nullable().optional(),
  startsAt: z.string().datetime({ offset: true }).nullable().optional(),
  endsAt: z.string().datetime({ offset: true }).nullable().optional(),
  allDayStart: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  allDayEnd: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  colorToken: z.enum(CALENDAR_COLOR_TOKENS).nullable().optional(),
});

export const eventOverrideSchema = z.object({
  hidden: z.boolean().optional(),
  mutedNotifications: z.boolean().optional(),
});

export interface PersonalEventPublic {
  id: string;
  title: string;
  description: string | null;
  allDay: boolean;
  startsAt: string;
  endsAt: string | null;
  allDayStart: string | null;
  allDayEnd: string | null;
  timezone: string;
  recurrenceRule: RecurrenceRule | null;
  linkedSubjectType: string | null;
  linkedSubjectId: string | null;
  colorToken: CalendarColorToken | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export type CalendarSourceId =
  "library" | "following" | "wishlist" | "club" | "programming" | "personal";
export type CalendarView = "agenda" | "month" | "week" | "day";

export const CALENDAR_DOMAINS: readonly CalendarDomain[] = [
  "book",
  "audiobook",
  "music",
  "movie",
  "tv",
  "podcast",
  "comic",
  "club",
  "ttrpg",
  "goal",
  "challenge",
  "personal",
];

export const CALENDAR_SOURCES: readonly CalendarSourceId[] = [
  "library",
  "following",
  "wishlist",
  "club",
  "programming",
  "personal",
];

/** Default selection includes media, clubs, goals, challenges, and personal events; TTRPG starts off. */
export const CALENDAR_DEFAULT_DOMAINS: readonly CalendarDomain[] = [
  "book",
  "audiobook",
  "music",
  "movie",
  "tv",
  "podcast",
  "comic",
  "club",
  "goal",
  "challenge",
  "personal",
];

/** Default sources exclude continuous `programming` EPG clutter unless explicitly enabled (D3). */
export const CALENDAR_DEFAULT_SOURCES: readonly CalendarSourceId[] = [
  "library",
  "following",
  "wishlist",
  "club",
  "personal",
];

/** How far into the past the default agenda window reaches. */
export const CALENDAR_DEFAULT_FROM_DAYS = 21;
/** How far into the future the default agenda window reaches. */
export const CALENDAR_DEFAULT_TO_DAYS = 120;
/** Hard clamp so one page request cannot sweep a huge window. */
export const CALENDAR_MAX_WINDOW_DAYS = 400;

export interface CalendarFilters {
  /** `null` means all domains. */
  domains: CalendarDomain[] | null;
  /** `null` means all sources. */
  sources: CalendarSourceId[] | null;
  /** Inclusive `YYYY-MM-DD` lower bound. */
  from: string;
  /** Inclusive `YYYY-MM-DD` upper bound. */
  to: string;
  limit: number | null;
}

export interface CalendarPreferences {
  view: CalendarView;
  domains: CalendarDomain[];
  sources: CalendarSourceId[];
}

/** Storage key inside `user_preferences.settings_json`. */
export const CALENDAR_PREFERENCES_KEY = "calendar";

export function calendarQueryString(f: {
  from: string;
  to: string;
  media?: CalendarDomain[] | null;
  sources?: CalendarSourceId[] | null;
  limit?: number | null;
}): string {
  const params = new URLSearchParams();
  params.set("from", f.from);
  params.set("to", f.to);
  if (f.media?.length) params.set("media", f.media.join(","));
  else params.set("media", "");
  if (f.sources?.length) params.set("sources", f.sources.join(","));
  else params.set("sources", "");
  if (f.limit) params.set("limit", String(f.limit));
  return params.toString();
}

const SEASON_MONTH: Record<string, number> = {
  winter: 1,
  spring: 4,
  summer: 7,
  fall: 10,
  autumn: 10,
};

const MONTH_NAMES: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

export interface ParsedReleaseDate {
  precision: Exclude<DatePrecision, "timestamp" | "unknown"> | "unknown";
  day: string | null;
  bucket: string | null;
  label: string | null;
}

const pad = (value: number) => String(value).padStart(2, "0");

function isValidDay(value: string): boolean {
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

/**
 * Parse a release date value without ever fabricating a calendar day.
 * "2026-09" stays month precision; "2026" stays year precision.
 * Returns `precision: "unknown"` for empty, "TBA", or unparseable values.
 */
export function parseReleaseDate(value: unknown): ParsedReleaseDate {
  if (typeof value !== "string")
    return { precision: "unknown", day: null, bucket: null, label: null };
  const trimmed = value.trim();
  if (!trimmed)
    return { precision: "unknown", day: null, bucket: null, label: null };

  const tba = /^(tba|tbd|unknown|to be announced|n\/a|null)$/i;
  if (tba.test(trimmed))
    return { precision: "unknown", day: null, bucket: null, label: null };

  const dayMatch = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(trimmed);
  if (dayMatch) {
    const day = `${dayMatch[1]}-${dayMatch[2]}-${dayMatch[3]}`;
    if (isValidDay(day)) {
      return { precision: "day", day, bucket: day, label: null };
    }
  }

  const monthMatch = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (monthMatch) {
    const m = Number(monthMatch[2]);
    if (m >= 1 && m <= 12) {
      const bucket = `${monthMatch[1]}-${pad(m)}`;
      return { precision: "month", day: null, bucket, label: null };
    }
  }

  const seasonMatch = /^(spring|summer|fall|autumn|winter)\s+(\d{4})$/i.exec(
    trimmed,
  );
  if (seasonMatch) {
    const season = seasonMatch[1].toLowerCase();
    const year = seasonMatch[2];
    const month = SEASON_MONTH[season];
    const label =
      season === "autumn"
        ? `Fall ${year}`
        : `${season[0]!.toUpperCase()}${season.slice(1)} ${year}`;
    return {
      precision: "season",
      day: null,
      bucket: `${year}-${pad(month)}`,
      label,
    };
  }

  const quarterMatch = /^q([1-4])\s+(\d{4})$/i.exec(trimmed);
  if (quarterMatch) {
    const q = Number(quarterMatch[1]);
    const year = quarterMatch[2];
    const anchorMonth = (q - 1) * 3 + 1;
    return {
      precision: "season",
      day: null,
      bucket: `${year}-${pad(anchorMonth)}`,
      label: `Q${q} ${year}`,
    };
  }

  const yearMatch = /^(\d{4})$/.exec(trimmed);
  if (yearMatch) {
    return { precision: "year", day: null, bucket: trimmed, label: null };
  }

  const namedMatch = /^([a-zA-Z]+)\s+(\d{4})$/.exec(trimmed);
  if (namedMatch) {
    const month = MONTH_NAMES[namedMatch[1].toLowerCase()];
    if (month) {
      return {
        precision: "month",
        day: null,
        bucket: `${namedMatch[2]}-${pad(month)}`,
        label: null,
      };
    }
  }

  return { precision: "unknown", day: null, bucket: null, label: "TBA" };
}

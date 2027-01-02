import { and, asc, eq, gte, inArray, isNotNull, lte, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { AuthUser } from "../authorization/service.js";
import { ClubUpcomingService } from "../clubs/upcoming.js";
import type { GoalService } from "../goals/service.js";
import type { ChallengeService } from "../challenges/service.js";
import type { SystemSettingsService } from "../settings/system-service.js";
import type { PersonalCalendarService } from "./personal.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import {
  CALENDAR_DEFAULT_SOURCES,
  CALENDAR_DOMAINS,
  CALENDAR_PREFERENCES_KEY,
  CALENDAR_SOURCES,
  parseReleaseDate,
  type CalendarFilters,
  type CalendarPreferences,
  type CalendarSourceId,
  type ParsedReleaseDate,
} from "../../../shared/calendar.js";
import type { ClubEvent } from "../../../shared/club-experience.js";
import {
  eventSortKey,
  type CalendarDomain,
  type CalendarPerson,
  type CalendarSeriesRef,
  type DatePrecision,
  type EventStatus,
  type UpcomingEvent,
} from "../../../shared/upcoming.js";
import {
  localDayBoundsUtc,
  localDayKey,
  DEFAULT_TIMEZONE,
} from "../../../shared/timezone.js";
import {
  resolveGoalPeriodWindow,
  type GoalRecurrenceKind,
} from "../../../shared/goal-periods.js";
import {
  readUserPreferenceJsonKey,
  setUserPreferenceJsonKey,
} from "../settings/user-preference-json.js";

const dayStr = (date: Date, tz = DEFAULT_TIMEZONE) => localDayKey(date, tz);

function providerPriority(subjectType: string, providerKey: string): number {
  const order =
    subjectType === "audiobook"
      ? ["audible", "embedded.audio.tags"]
      : ["hardcover", "open-library", "embedded.epub.opf"];
  const priority = order.indexOf(providerKey);
  return priority < 0 ? -1 : priority;
}

function releaseInWindow(
  release: ParsedReleaseDate,
  from: string,
  to: string,
): boolean {
  if (release.precision === "day" && release.day) {
    return release.day >= from && release.day <= to;
  }
  if (release.precision === "month" || release.precision === "season") {
    const bucket = release.bucket ?? "";
    return bucket >= from.slice(0, 7) && bucket <= to.slice(0, 7);
  }
  if (release.precision === "year" && release.bucket) {
    return (
      release.bucket >= from.slice(0, 4) && release.bucket <= to.slice(0, 4)
    );
  }
  return false;
}

interface ReleaseEventInput {
  id?: string;
  domain: CalendarDomain;
  kind: string;
  release: ParsedReleaseDate;
  label: string;
  title: string | null;
  href: string;
  description: string | null;
  artworkFileId: string | null;
  workId: string;
  expressionId: string | null;
  discoveredAt: string;
  updatedAt: string;
  people?: CalendarPerson[];
  series?: CalendarSeriesRef[];
  reasons: string[];
  source: string;
  status?: EventStatus;
  previousReleaseDate?: string | null;
  previousReleaseBucket?: string | null;
  releaseType?: string | null;
  region?: string | null;
}

function releaseEvent(input: ReleaseEventInput): UpcomingEvent {
  const {
    id,
    domain,
    kind,
    release,
    label,
    title,
    href,
    description,
    artworkFileId,
    workId,
    expressionId,
    discoveredAt,
    updatedAt,
    people = [],
    series = [],
    reasons,
    source,
    status: explicitStatus,
    previousReleaseDate = null,
    previousReleaseBucket = null,
    releaseType = null,
    region = null,
  } = input;
  const day = release.precision === "day" ? release.day : null;
  const precision: DatePrecision =
    release.precision === "day" ? "day" : release.precision;
  const status: EventStatus =
    explicitStatus ?? (release.precision === "day" ? "confirmed" : "tentative");
  const seed =
    id ??
    [
      source,
      kind,
      workId,
      releaseType ?? "primary",
      region ?? "",
      release.bucket ?? release.day ?? "u",
    ]
      .filter((part, idx) => idx < 4 || part !== "")
      .join(":")
      .replace(/\s+/g, "-");
  return {
    id: seed,
    domain,
    kind,
    startsAt: null,
    endsAt: null,
    datePrecision: precision,
    releaseDate: day,
    releaseEndDate: null,
    releaseBucket: release.bucket ?? day,
    releaseWindowLabel: release.label,
    timezone: null,
    label,
    title,
    href,
    description,
    artworkFileId,
    workId,
    expressionId,
    manifestationId: null,
    people,
    series,
    reasons,
    userIntent: null,
    status,
    source,
    discoveredAt,
    updatedAt,
    previousReleaseDate,
    previousReleaseBucket,
    releaseType,
    region,
  };
}

function clubEventToUpcoming(
  event: ClubEvent,
  viewerTz: string,
): UpcomingEvent {
  const dayBound =
    event.kind === "club_read_start" || event.kind === "club_read_end";
  const localDay = dayBound
    ? event.startsAt.slice(0, 10)
    : localDayKey(new Date(event.startsAt), viewerTz);
  return {
    id: event.id,
    domain: "club",
    kind: event.kind,
    startsAt: event.startsAt,
    endsAt: null,
    datePrecision: dayBound ? "day" : "timestamp",
    releaseDate: dayBound ? localDay : null,
    releaseEndDate: null,
    releaseBucket: localDay,
    releaseWindowLabel: null,
    timezone: viewerTz,
    label: event.label,
    title: null,
    href: event.href,
    description: null,
    artworkFileId: null,
    workId: event.clubReadId ?? null,
    expressionId: null,
    manifestationId: null,
    people: [],
    series: [],
    reasons: ["club"],
    userIntent: null,
    status: "confirmed",
    source: "club",
    discoveredAt: event.startsAt,
    updatedAt: event.startsAt,
  };
}

/**
 * Composes every authorized calendar event source for the current user:
 * club schedule projections, personal events, goals, challenges, followed
 * subjects, programming, and media release dates derived from the user's own
 * library memberships and subscriptions.
 */
export class CalendarService {
  constructor(
    private readonly db: Database,
    private readonly clubUpcoming: ClubUpcomingService,
    private readonly goals?: GoalService,
    private readonly challenges?: ChallengeService,
    private readonly systemSettings?: SystemSettingsService,
    private readonly personalCalendar?: PersonalCalendarService,
  ) {}

  private async getUserTimezone(userId: string): Promise<string> {
    const row = await this.db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, userId),
      columns: { timezone: true },
    });
    return row?.timezone || DEFAULT_TIMEZONE;
  }

  private async getEnabledModules(): Promise<{
    media: Set<string>;
    features: Set<string>;
  }> {
    if (!this.systemSettings) {
      return {
        media: new Set([
          "books",
          "comics",
          "audiobooks",
          "music",
          "video",
          "people",
        ]),
        features: new Set(["achievements", "challenges"]),
      };
    }
    const [mediaList, featureList] = await Promise.all([
      this.systemSettings.getEnabledModules(),
      this.systemSettings.getEnabledFeatureModules(),
    ]);
    return { media: new Set(mediaList), features: new Set(featureList) };
  }

  async list(
    user: AuthUser,
    filters: CalendarFilters,
  ): Promise<UpcomingEvent[]> {
    const { domains, sources, from, to, limit } = filters;
    const [viewerTz, enabled] = await Promise.all([
      this.getUserTimezone(user.id),
      this.getEnabledModules(),
    ]);
    const fromUtc = localDayBoundsUtc(from, viewerTz).start;
    const toUtc = localDayBoundsUtc(to, viewerTz).end;

    const effectiveSources: readonly CalendarSourceId[] =
      sources && sources.length > 0 ? sources : CALENDAR_DEFAULT_SOURCES;
    const hasSource = (id: CalendarSourceId) => effectiveSources.includes(id);
    const hasDomain = (id: CalendarDomain) =>
      domains === null || domains.length === 0 || domains.includes(id);

    const takeLibrary = hasSource("library");
    const takeClub = hasSource("club") && hasDomain("club");
    const takeFollowing = hasSource("following") && enabled.media.has("people");
    const takeProgramming = hasSource("programming");
    const takePersonal = hasSource("personal") && hasDomain("personal");

    const tasks: Array<{ name: string; run: () => Promise<UpcomingEvent[]> }> =
      [];

    if (takePersonal && this.personalCalendar) {
      tasks.push({
        name: "personal",
        run: () =>
          this.personalCalendar!.projectEvents(user.id, from, to, viewerTz),
      });
    }

    if (takeClub) {
      tasks.push({
        name: "club",
        run: async () => {
          const clubEvents = await this.clubUpcoming.globalRange(
            user,
            fromUtc,
            toUtc,
          );
          return clubEvents.map((e) => clubEventToUpcoming(e, viewerTz));
        },
      });
    }

    if (takeFollowing) {
      tasks.push({
        name: "following",
        run: () => this.peopleUpcoming(user, from, to, domains, enabled.media),
      });
    }

    if (takeLibrary) {
      if (
        (hasDomain("book") &&
          enabled.media.has("books") &&
          user.permissions.has(PERMISSIONS.BOOKS_READ)) ||
        (hasDomain("audiobook") &&
          enabled.media.has("audiobooks") &&
          user.permissions.has(PERMISSIONS.AUDIOBOOKS_READ))
      ) {
        const allowedBookDomains: CalendarDomain[] = [];
        if (
          hasDomain("book") &&
          enabled.media.has("books") &&
          user.permissions.has(PERMISSIONS.BOOKS_READ)
        ) {
          allowedBookDomains.push("book");
        }
        if (
          hasDomain("audiobook") &&
          enabled.media.has("audiobooks") &&
          user.permissions.has(PERMISSIONS.AUDIOBOOKS_READ)
        ) {
          allowedBookDomains.push("audiobook");
        }
        tasks.push({
          name: "booksAndAudiobooks",
          run: () =>
            this.booksAndAudiobooks(user, from, to, allowedBookDomains),
        });
      }
      if (
        hasDomain("music") &&
        enabled.media.has("music") &&
        user.permissions.has(PERMISSIONS.MUSIC_READ)
      ) {
        tasks.push({ name: "music", run: () => this.albums(user, from, to) });
      }
      if (
        hasDomain("movie") &&
        enabled.media.has("video") &&
        user.permissions.has(PERMISSIONS.MOVIES_READ)
      ) {
        tasks.push({ name: "movie", run: () => this.movies(user, from, to) });
      }
      if (
        hasDomain("tv") &&
        enabled.media.has("video") &&
        user.permissions.has(PERMISSIONS.TV_READ)
      ) {
        tasks.push({
          name: "tv",
          run: () => this.tv(user, from, to, viewerTz),
        });
      }
      if (
        hasDomain("podcast") &&
        user.permissions.has(PERMISSIONS.PODCASTS_READ)
      ) {
        tasks.push({
          name: "podcast",
          run: () => this.podcasts(user, from, to, fromUtc, toUtc, viewerTz),
        });
      }
      if (
        hasDomain("comic") &&
        enabled.media.has("comics") &&
        user.permissions.has(PERMISSIONS.COMICS_READ)
      ) {
        tasks.push({
          name: "comic",
          run: () => this.comics(user, from, to, fromUtc, toUtc, viewerTz),
        });
      }
      if (
        this.goals &&
        hasDomain("goal") &&
        user.permissions.has(PERMISSIONS.GOALS_READ)
      ) {
        tasks.push({
          name: "goal",
          run: () => this.goalDeadlines(user, from, to, viewerTz),
        });
      }
    }

    if (
      this.challenges &&
      enabled.features.has("challenges") &&
      hasDomain("challenge") &&
      user.permissions.has(PERMISSIONS.CHALLENGES_READ) &&
      (takeLibrary || takeClub)
    ) {
      tasks.push({
        name: "challenge",
        run: () =>
          this.challengeMilestones(
            user,
            from,
            to,
            fromUtc,
            toUtc,
            viewerTz,
            takeLibrary,
            takeClub,
          ),
      });
    }

    if (
      hasDomain("tv") &&
      enabled.media.has("video") &&
      user.permissions.has(PERMISSIONS.TV_READ) &&
      (takeProgramming || takeLibrary)
    ) {
      tasks.push({
        name: "channels",
        run: () =>
          this.feyloreChannelEvents(user, from, to, fromUtc, toUtc, viewerTz),
      });
      if (takeProgramming) {
        tasks.push({
          name: "liveTvEpg",
          run: () => this.liveTvEvents(user, fromUtc, toUtc, viewerTz),
        });
      }
    }

    const settled = await Promise.allSettled(tasks.map((t) => t.run()));
    const rawEvents: UpcomingEvent[] = [];
    for (let i = 0; i < settled.length; i++) {
      const res = settled[i]!;
      if (res.status === "fulfilled") {
        rawEvents.push(...res.value);
      } else {
        console.warn(
          `[calendar] Provider "${tasks[i]!.name}" failed:`,
          res.reason,
        );
      }
    }

    // Load per-event user overrides (hide / mute)
    const overrides = await this.db
      .select()
      .from(schema.userCalendarEventOverrides)
      .where(eq(schema.userCalendarEventOverrides.userId, user.id));
    const overrideMap = new Map(overrides.map((o) => [o.eventKey, o]));

    // Deduplicate library + following events targeting the same canonical workId + bucket
    const deduped = this.deduplicateEvents(rawEvents, overrideMap);

    deduped.sort(
      (a, b) =>
        eventSortKey(a).localeCompare(eventSortKey(b)) ||
        a.id.localeCompare(b.id),
    );
    if (limit && deduped.length > limit) return deduped.slice(0, limit);
    return deduped;
  }

  private deduplicateEvents(
    events: UpcomingEvent[],
    overrides: Map<
      string,
      typeof schema.userCalendarEventOverrides.$inferSelect
    >,
  ): UpcomingEvent[] {
    const out: UpcomingEvent[] = [];
    const byWorkBucket = new Map<string, UpcomingEvent>();

    for (const ev of events) {
      const ov = overrides.get(ev.id);
      if (ov?.hidden) continue;
      const withMute = ov?.mutedNotifications
        ? { ...ev, mutedNotifications: true }
        : ev;

      if (
        withMute.workId &&
        (withMute.source.startsWith("library.") || withMute.source === "people")
      ) {
        const key = `${withMute.domain}:${withMute.workId}:${withMute.releaseBucket ?? "u"}`;
        const existing = byWorkBucket.get(key);
        if (existing) {
          for (const r of withMute.reasons) {
            if (!existing.reasons.includes(r)) existing.reasons.push(r);
          }
          if (
            existing.source === "people" &&
            withMute.source.startsWith("library.")
          ) {
            // Prefer canonical library identity/artwork while keeping merged reasons
            const mergedReasons = [...existing.reasons];
            Object.assign(existing, withMute, { reasons: mergedReasons });
          }
          continue;
        }
        byWorkBucket.set(key, withMute);
      }
      out.push(withMute);
    }
    return out;
  }

  private async goalDeadlines(
    user: AuthUser,
    from: string,
    to: string,
    viewerTz: string,
  ): Promise<UpcomingEvent[]> {
    if (!this.goals) return [];
    const ownGoals = await this.goals.listUserCalendarGoals(user.id);
    const events: UpcomingEvent[] = [];
    const seen = new Set<string>();

    for (const goal of ownGoals) {
      const tz = goal.timezone || viewerTz;
      if (goal.recurrenceKind === "none") {
        if (!goal.endsAt) continue;
        const day = localDayKey(new Date(goal.endsAt), tz);
        if (day < from || day > to) continue;
        const id = `goal:deadline:${goal.id}:${day}`;
        if (seen.has(id)) continue;
        seen.add(id);
        events.push({
          id,
          domain: "goal",
          kind: "goal.deadline",
          startsAt: goal.endsAt,
          endsAt: goal.endsAt,
          datePrecision: "day",
          releaseDate: day,
          releaseEndDate: null,
          releaseBucket: day,
          releaseWindowLabel: null,
          timezone: tz,
          label: `Goal deadline: ${goal.title}`,
          title: goal.title,
          href: `/goals/${goal.id}`,
          description: goal.description,
          artworkFileId: null,
          workId: null,
          expressionId: null,
          manifestationId: null,
          people: [],
          series: [],
          reasons: ["goal"],
          userIntent: null,
          status: "confirmed",
          source: "library",
          discoveredAt: goal.createdAt,
          updatedAt: goal.updatedAt,
        });
        continue;
      }

      // Project recurring goal period end dates inside [from, to]
      const [fy, fm, fd] = from.split("-").map(Number);
      const [ty, tm, td] = to.split("-").map(Number);
      const startMs = Date.UTC(fy, fm - 1, fd);
      const endMs = Date.UTC(ty, tm - 1, td);
      const stepDays =
        goal.recurrenceKind === "daily"
          ? 1
          : goal.recurrenceKind === "weekly"
            ? 7
            : goal.recurrenceKind === "monthly"
              ? 28
              : goal.recurrenceKind === "yearly"
                ? 365
                : Math.max(1, goal.recurrenceInterval || 7);

      let cursorMs = startMs;
      let guard = 0;
      while (cursorMs <= endMs && guard++ < 420) {
        const ref = new Date(cursorMs + 12 * 3600_000);
        const win = resolveGoalPeriodWindow(
          {
            startsAt: goal.startsAt,
            endsAt: goal.endsAt,
            recurrenceKind: goal.recurrenceKind as GoalRecurrenceKind,
            recurrenceInterval: goal.recurrenceInterval,
            timezone: tz,
          },
          ref,
        );
        if (win.endsAt) {
          const deadlineInstant = new Date(
            new Date(win.endsAt).getTime() - 1000,
          );
          const day = localDayKey(deadlineInstant, tz);
          if (day >= from && day <= to) {
            const id = `goal:deadline:${goal.id}:${win.periodKey}`;
            if (!seen.has(id)) {
              seen.add(id);
              events.push({
                id,
                domain: "goal",
                kind: "goal.deadline",
                startsAt: deadlineInstant.toISOString(),
                endsAt: deadlineInstant.toISOString(),
                datePrecision: "day",
                releaseDate: day,
                releaseEndDate: null,
                releaseBucket: day,
                releaseWindowLabel: null,
                timezone: tz,
                label: `Goal deadline: ${goal.title}`,
                title: goal.title,
                href: `/goals/${goal.id}`,
                description: goal.description,
                artworkFileId: null,
                workId: null,
                expressionId: null,
                manifestationId: null,
                people: [],
                series: [],
                reasons: ["goal"],
                userIntent: null,
                status: "confirmed",
                source: "library",
                discoveredAt: goal.createdAt,
                updatedAt: goal.updatedAt,
              });
            }
          }
        }
        cursorMs += stepDays * 86400_000;
      }
    }
    return events;
  }

  private async challengeMilestones(
    user: AuthUser,
    from: string,
    to: string,
    fromUtc: Date,
    toUtc: Date,
    viewerTz: string,
    takeLibrary: boolean,
    takeClub: boolean,
  ): Promise<UpcomingEvent[]> {
    if (!this.challenges) return [];
    const accessible = await this.challenges.listUserCalendarChallenges(
      user.id,
      fromUtc,
      toUtc,
    );
    const events: UpcomingEvent[] = [];
    for (const ch of accessible) {
      if (ch.clubId && !takeClub) continue;
      if (!ch.clubId && !takeLibrary) continue;
      const startDay = localDayKey(new Date(ch.startsAt), viewerTz);
      if (startDay >= from && startDay <= to) {
        events.push({
          id: `challenge:start:${ch.id}:${startDay}`,
          domain: "challenge",
          kind: "challenge.start",
          startsAt: ch.startsAt,
          endsAt: ch.startsAt,
          datePrecision: "day",
          releaseDate: startDay,
          releaseEndDate: null,
          releaseBucket: startDay,
          releaseWindowLabel: null,
          timezone: viewerTz,
          label: `Challenge starts: ${ch.title}`,
          title: ch.title,
          href: `/challenges/${ch.id}`,
          description: ch.description,
          artworkFileId: null,
          workId: null,
          expressionId: null,
          manifestationId: null,
          people: [],
          series: [],
          reasons: [ch.clubId ? "club" : "challenge"],
          userIntent: null,
          status: "confirmed",
          source: ch.clubId ? "club" : "library",
          discoveredAt: ch.createdAt,
          updatedAt: ch.updatedAt,
        });
      }
      const endDay = localDayKey(new Date(ch.endsAt), viewerTz);
      if (endDay >= from && endDay <= to) {
        events.push({
          id: `challenge:deadline:${ch.id}:${endDay}`,
          domain: "challenge",
          kind: "challenge.deadline",
          startsAt: ch.endsAt,
          endsAt: ch.endsAt,
          datePrecision: "day",
          releaseDate: endDay,
          releaseEndDate: null,
          releaseBucket: endDay,
          releaseWindowLabel: null,
          timezone: viewerTz,
          label: `Challenge ends: ${ch.title}`,
          title: ch.title,
          href: `/challenges/${ch.id}`,
          description: ch.description,
          artworkFileId: null,
          workId: null,
          expressionId: null,
          manifestationId: null,
          people: [],
          series: [],
          reasons: [ch.clubId ? "club" : "challenge"],
          userIntent: null,
          status: "confirmed",
          source: ch.clubId ? "club" : "library",
          discoveredAt: ch.createdAt,
          updatedAt: ch.updatedAt,
        });
      }
    }
    return events;
  }

  /** Home "/upcoming" keeps the historical club-only projection. */
  async home(
    user: AuthUser,
    now = new Date(),
    limit = 30,
  ): Promise<UpcomingEvent[]> {
    if (!user.permissions.has(PERMISSIONS.CLUBS_READ)) return [];
    const viewerTz = await this.getUserTimezone(user.id);
    const clubEvents = await this.clubUpcoming.global(user, now, limit);
    return clubEvents
      .map((e) => clubEventToUpcoming(e, viewerTz))
      .sort((a, b) => eventSortKey(a).localeCompare(eventSortKey(b)));
  }

  // --- Per-user calendar preferences -------------------------------------------

  async getPreferences(userId: string): Promise<CalendarPreferences> {
    const stored = (await readUserPreferenceJsonKey(
      this.db,
      userId,
      CALENDAR_PREFERENCES_KEY,
    )) as Partial<CalendarPreferences> | undefined;
    return {
      view:
        stored?.view === "month" ||
        stored?.view === "week" ||
        stored?.view === "day"
          ? stored.view
          : "agenda",
      domains: Array.isArray(stored?.domains)
        ? this.sanitizeDomains(stored.domains)
        : [],
      sources: Array.isArray(stored?.sources)
        ? this.sanitizeSources(stored.sources)
        : [],
    };
  }

  async savePreferences(
    userId: string,
    prefs: CalendarPreferences,
  ): Promise<void> {
    await setUserPreferenceJsonKey(this.db, userId, CALENDAR_PREFERENCES_KEY, {
      view:
        prefs.view === "month" || prefs.view === "week" || prefs.view === "day"
          ? prefs.view
          : "agenda",
      domains: this.sanitizeDomains(prefs.domains),
      sources: this.sanitizeSources(prefs.sources),
    });
  }

  private sanitizeDomains(values: unknown): CalendarDomain[] {
    if (!Array.isArray(values)) return [];
    return values.filter(
      (value): value is CalendarDomain =>
        typeof value === "string" &&
        (CALENDAR_DOMAINS as readonly string[]).includes(value),
    );
  }

  private sanitizeSources(values: unknown): CalendarSourceId[] {
    if (!Array.isArray(values)) return [];
    return values
      .map((v) => (v === "people" ? "following" : v))
      .filter(
        (value): value is CalendarSourceId =>
          typeof value === "string" &&
          (CALENDAR_SOURCES as readonly string[]).includes(value),
      );
  }

  // --- Media release providers -------------------------------------------------

  private async comics(
    user: AuthUser,
    from: string,
    to: string,
    fromUtc: Date,
    toUtc: Date,
    viewerTz: string,
  ): Promise<UpcomingEvent[]> {
    const memberships = await this.db
      .select({
        comic: schema.comics,
        series: schema.comicSeries,
        addedAt: schema.libraryMemberships.addedAt,
      })
      .from(schema.libraryMemberships)
      .innerJoin(
        schema.comics,
        eq(schema.libraryMemberships.targetId, schema.comics.id),
      )
      .leftJoin(
        schema.comicSeries,
        eq(schema.comics.seriesId, schema.comicSeries.id),
      )
      .where(
        and(
          eq(schema.libraryMemberships.userId, user.id),
          eq(schema.libraryMemberships.targetType, "comic"),
          isNotNull(schema.comics.releaseDate),
        ),
      );
    const events: UpcomingEvent[] = [];
    for (const { comic, series, addedAt } of memberships) {
      const release = parseReleaseDate(comic.releaseDate);
      if (!releaseInWindow(release, from, to)) continue;
      events.push(
        releaseEvent({
          domain: "comic",
          kind: comic.publicationKind,
          release,
          label: comic.issueNumberText
            ? `${series?.title ?? comic.title} #${comic.issueNumberText}`
            : comic.title,
          title: comic.title,
          href: `/comics/${comic.slug}`,
          description: comic.description,
          artworkFileId: comic.coverFileId ?? series?.coverFileId ?? null,
          workId: comic.id,
          expressionId: null,
          discoveredAt: addedAt.toISOString(),
          updatedAt: comic.updatedAt.toISOString(),
          series: series ? [{ name: series.title, position: null }] : [],
          reasons: ["library"],
          source: "library.comic",
        }),
      );
    }

    const releases = await this.db
      .select({
        release: schema.publicationReleases,
        kind: schema.publicationSources.publicationKind,
        series: schema.comicSeries,
        sourceId: schema.publicationSources.id,
      })
      .from(schema.publicationFollows)
      .innerJoin(
        schema.publicationSources,
        eq(schema.publicationFollows.feedId, schema.publicationSources.id),
      )
      .innerJoin(
        schema.publicationReleases,
        eq(schema.publicationReleases.feedId, schema.publicationSources.id),
      )
      .innerJoin(
        schema.comicSeries,
        eq(schema.comicSeries.id, schema.publicationSources.comicSeriesId),
      )
      .where(
        and(
          eq(schema.publicationFollows.userId, user.id),
          isNotNull(schema.publicationSources.publicationKind),
          isNotNull(schema.publicationReleases.publishedAt),
          gte(schema.publicationReleases.publishedAt, fromUtc),
          lte(schema.publicationReleases.publishedAt, toUtc),
        ),
      )
      .orderBy(asc(schema.publicationReleases.publishedAt))
      .limit(400);
    const seen = new Set<string>();
    for (const { release: item, kind, series, sourceId } of releases) {
      if (!item.publishedAt || !kind) continue;
      const details = item.chapterDetails;
      const identity = [
        series.id,
        kind,
        item.releaseKey,
        details?.language ?? "",
      ].join(":");
      if (seen.has(identity)) continue;
      seen.add(identity);
      const day = dayStr(item.publishedAt, viewerTz);
      events.push({
        id: `comic-feed:${item.id}`,
        domain: "comic",
        kind,
        startsAt: null,
        endsAt: null,
        datePrecision: "day",
        releaseDate: day,
        releaseEndDate: null,
        releaseBucket: day,
        releaseWindowLabel: null,
        timezone: null,
        label: item.title,
        title: item.title,
        href: `/comics/series/${series.slug}`,
        description:
          [
            details?.issueNumber ? `#${details.issueNumber}` : null,
            details?.language ? `Language: ${details.language}` : null,
            details?.translationGroup
              ? `Translation group: ${details.translationGroup}`
              : null,
          ]
            .filter(Boolean)
            .join(" · ") || null,
        artworkFileId: series.coverFileId,
        workId: series.id,
        expressionId: null,
        manifestationId: null,
        people: [],
        series: [{ name: series.title, position: null }],
        reasons: ["follow"],
        userIntent: null,
        status: "confirmed",
        source: `publication-feed:${sourceId}`,
        discoveredAt: item.discoveredAt.toISOString(),
        updatedAt: item.discoveredAt.toISOString(),
      });
    }
    return events;
  }

  private async booksAndAudiobooks(
    user: AuthUser,
    from: string,
    to: string,
    allowed: CalendarDomain[],
  ): Promise<UpcomingEvent[]> {
    if (!allowed.length) return [];

    // Fast indexed path: query work_release_dates joined with library_memberships
    const bucketFromMonth = from.slice(0, 7);
    const bucketToMonth = to.slice(0, 7);
    const bucketFromYear = from.slice(0, 4);
    const bucketToYear = to.slice(0, 4);

    const projectedRows = await this.db
      .select({
        proj: schema.workReleaseDates,
        addedAt: schema.libraryMemberships.addedAt,
      })
      .from(schema.workReleaseDates)
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.userId, user.id),
          eq(
            schema.libraryMemberships.targetType,
            schema.workReleaseDates.workType,
          ),
          eq(
            schema.libraryMemberships.targetId,
            schema.workReleaseDates.workId,
          ),
        ),
      )
      .where(
        and(
          inArray(schema.workReleaseDates.workType, allowed),
          isNotNull(schema.workReleaseDates.releaseBucket),
          or(
            and(
              eq(schema.workReleaseDates.datePrecision, "day"),
              gte(schema.workReleaseDates.releaseBucket, from),
              lte(schema.workReleaseDates.releaseBucket, to),
            ),
            and(
              inArray(schema.workReleaseDates.datePrecision, [
                "month",
                "season",
              ]),
              gte(schema.workReleaseDates.releaseBucket, bucketFromMonth),
              lte(schema.workReleaseDates.releaseBucket, bucketToMonth),
            ),
            and(
              eq(schema.workReleaseDates.datePrecision, "year"),
              gte(schema.workReleaseDates.releaseBucket, bucketFromYear),
              lte(schema.workReleaseDates.releaseBucket, bucketToYear),
            ),
          ),
        ),
      );

    // Fallback for unprojected rows (e.g., direct test inserts bypassing MetadataService)
    const memberships = await this.db
      .select()
      .from(schema.libraryMemberships)
      .where(
        and(
          eq(schema.libraryMemberships.userId, user.id),
          inArray(schema.libraryMemberships.targetType, allowed),
        ),
      );
    if (!memberships.length) return [];

    const projectedIds = new Set(projectedRows.map((r) => r.proj.workId));
    const unprojected = memberships.filter(
      (m) => !projectedIds.has(m.targetId),
    );

    const releases = new Map<string, ParsedReleaseDate>();
    for (const { proj } of projectedRows) {
      releases.set(proj.workId, {
        precision: proj.datePrecision as ParsedReleaseDate["precision"],
        day: proj.releaseDate,
        bucket: proj.releaseBucket,
        label: proj.releaseWindowLabel,
      });
    }
    if (unprojected.length > 0) {
      const fallback = await this.resolveWorkReleaseDates(
        unprojected.map((m) => ({
          targetType: m.targetType,
          targetId: m.targetId,
        })),
      );
      for (const [k, v] of fallback) {
        if (releaseInWindow(v, from, to)) releases.set(k, v);
      }
    }

    const matchedIds = [...releases.keys()];
    if (!matchedIds.length) return [];

    const bookIds = memberships
      .filter((m) => m.targetType === "book" && releases.has(m.targetId))
      .map((m) => m.targetId);
    const audiobookIds = memberships
      .filter((m) => m.targetType === "audiobook" && releases.has(m.targetId))
      .map((m) => m.targetId);

    const [bookRows, audiobookRows, authors, narrators, series, expressions] =
      await Promise.all([
        bookIds.length
          ? this.db
              .select()
              .from(schema.books)
              .where(inArray(schema.books.id, bookIds))
          : Promise.resolve([] as (typeof schema.books.$inferSelect)[]),
        audiobookIds.length
          ? this.db
              .select()
              .from(schema.audiobooks)
              .where(inArray(schema.audiobooks.id, audiobookIds))
          : Promise.resolve([] as (typeof schema.audiobooks.$inferSelect)[]),
        this.bookPeople(bookIds, "author"),
        this.bookPeople(audiobookIds, "narrator"),
        this.seriesFor(bookIds, audiobookIds),
        this.expressionMap(["book", "audiobook"], matchedIds),
      ]);

    const addedAt = new Map(memberships.map((m) => [m.targetId, m.addedAt]));
    const events: UpcomingEvent[] = [];
    const now = new Date();
    for (const row of bookRows) {
      const release = releases.get(row.id);
      if (!release || !releaseInWindow(release, from, to)) continue;
      events.push(
        releaseEvent({
          domain: "book",
          kind: "release",
          release,
          label: row.title,
          title: row.title,
          href: `/books/${row.slug}`,
          description: row.description,
          artworkFileId: row.coverFileId,
          workId: row.id,
          expressionId: expressions.get(row.id)?.expressionId ?? null,
          discoveredAt: addedAt.get(row.id)?.toISOString() ?? now.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          people: authors.get(row.id) ?? [],
          series: series.get(row.id) ?? [],
          reasons: ["library"],
          source: "library.book",
        }),
      );
    }
    for (const row of audiobookRows) {
      const release = releases.get(row.id);
      if (!release || !releaseInWindow(release, from, to)) continue;
      events.push(
        releaseEvent({
          domain: "audiobook",
          kind: "release",
          release,
          label: row.title,
          title: row.title,
          href: `/audiobooks/${row.slug}`,
          description: row.description,
          artworkFileId: row.coverFileId,
          workId: row.id,
          expressionId: expressions.get(row.id)?.expressionId ?? null,
          discoveredAt: addedAt.get(row.id)?.toISOString() ?? now.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          people: narrators.get(row.id) ?? [],
          series: series.get(row.id) ?? [],
          reasons: ["library"],
          source: "library.audiobook",
        }),
      );
    }
    return events;
  }

  private async resolveWorkReleaseDates(
    targets: { targetType: string; targetId: string }[],
  ): Promise<Map<string, ParsedReleaseDate>> {
    if (!targets.length) return new Map();
    const ids = [...new Set(targets.map((t) => t.targetId))];

    const rows = await this.db
      .select({
        subjectId: schema.metadataRecords.subjectId,
        subjectType: schema.metadataRecords.subjectType,
        providerKey: schema.metadataRecords.providerKey,
        payload: schema.metadataRecords.payload,
      })
      .from(schema.metadataRecords)
      .where(
        and(
          inArray(schema.metadataRecords.subjectType, ["book", "audiobook"]),
          inArray(schema.metadataRecords.subjectId, ids),
        ),
      );

    const bestPriority = new Map<string, number>();
    for (const row of rows) {
      const priority = providerPriority(row.subjectType ?? "", row.providerKey);
      if (priority < 0) continue;
      const prev = bestPriority.get(row.subjectId ?? "");
      if (prev === undefined || priority < prev) {
        bestPriority.set(row.subjectId ?? "", priority);
      }
    }
    const chosenPayload = new Map<string, Record<string, unknown>>();
    for (const row of rows) {
      if (
        providerPriority(row.subjectType ?? "", row.providerKey) !==
        bestPriority.get(row.subjectId ?? "")
      ) {
        continue;
      }
      if (!chosenPayload.has(row.subjectId ?? "")) {
        chosenPayload.set(row.subjectId ?? "", row.payload);
      }
    }

    const overrides = await this.db
      .select()
      .from(schema.fieldOverrides)
      .where(
        and(
          inArray(schema.fieldOverrides.subjectType, ["book", "audiobook"]),
          inArray(schema.fieldOverrides.subjectId, ids),
          inArray(schema.fieldOverrides.field, [
            "publicationDate",
            "releaseDate",
          ]),
        ),
      );
    const overrideValue = new Map<string, unknown>();
    for (const o of overrides) overrideValue.set(o.subjectId, o.value);

    const typeById = new Map(targets.map((t) => [t.targetId, t.targetType]));
    const result = new Map<string, ParsedReleaseDate>();
    for (const id of ids) {
      const override = overrideValue.get(id);
      const raw =
        override !== undefined
          ? typeof override === "string"
            ? override
            : undefined
          : chosenPayload.get(id)?.[
              typeById.get(id) === "audiobook"
                ? "releaseDate"
                : "publicationDate"
            ];
      const parsed = parseReleaseDate(raw);
      if (parsed.precision === "unknown") continue;
      result.set(id, parsed);
    }
    return result;
  }

  private async bookPeople(
    ids: string[],
    which: "author" | "narrator",
  ): Promise<Map<string, CalendarPerson[]>> {
    if (!ids.length) return new Map();
    if (which === "author") {
      const rows = await this.db
        .select({
          targetId: schema.bookAuthors.bookId,
          name: schema.bookAuthors.name,
          sortOrder: schema.bookAuthors.sortOrder,
        })
        .from(schema.bookAuthors)
        .where(inArray(schema.bookAuthors.bookId, ids))
        .orderBy(asc(schema.bookAuthors.sortOrder));
      const out = new Map<string, CalendarPerson[]>();
      for (const row of rows) {
        const list = out.get(row.targetId) ?? [];
        list.push({ name: row.name, role: "author" });
        out.set(row.targetId, list);
      }
      return out;
    }
    const rows = await this.db
      .select({
        targetId: schema.audiobookNarrators.audiobookId,
        name: schema.audiobookNarrators.name,
        sortOrder: schema.audiobookNarrators.sortOrder,
      })
      .from(schema.audiobookNarrators)
      .where(inArray(schema.audiobookNarrators.audiobookId, ids))
      .orderBy(asc(schema.audiobookNarrators.sortOrder));
    const out = new Map<string, CalendarPerson[]>();
    for (const row of rows) {
      const list = out.get(row.targetId) ?? [];
      list.push({ name: row.name, role: "narrator" });
      out.set(row.targetId, list);
    }
    return out;
  }

  private async seriesFor(
    bookIds: string[],
    audiobookIds: string[],
  ): Promise<Map<string, CalendarSeriesRef[]>> {
    const out = new Map<string, CalendarSeriesRef[]>();
    if (bookIds.length) {
      const rows = await this.db
        .select({
          targetId: schema.bookSeriesMembers.bookId,
          name: schema.bookSeries.name,
          position: schema.bookSeriesMembers.position,
        })
        .from(schema.bookSeries)
        .innerJoin(
          schema.bookSeriesMembers,
          eq(schema.bookSeriesMembers.seriesId, schema.bookSeries.id),
        )
        .where(inArray(schema.bookSeriesMembers.bookId, bookIds));
      for (const row of rows) {
        const list = out.get(row.targetId) ?? [];
        list.push({ name: row.name, position: row.position });
        out.set(row.targetId, list);
      }
    }
    if (audiobookIds.length) {
      const rows = await this.db
        .select({
          targetId: schema.audiobookSeriesMembers.audiobookId,
          name: schema.audiobookSeries.name,
          position: schema.audiobookSeriesMembers.position,
        })
        .from(schema.audiobookSeries)
        .innerJoin(
          schema.audiobookSeriesMembers,
          eq(schema.audiobookSeriesMembers.seriesId, schema.audiobookSeries.id),
        )
        .where(
          inArray(schema.audiobookSeriesMembers.audiobookId, audiobookIds),
        );
      for (const row of rows) {
        const list = out.get(row.targetId) ?? [];
        list.push({ name: row.name, position: row.position });
        out.set(row.targetId, list);
      }
    }
    return out;
  }

  private async expressionMap(
    workTypes: string[],
    workIds: string[],
  ): Promise<Map<string, { expressionId: string }>> {
    if (!workIds.length) return new Map();
    const rows = await this.db
      .select({
        id: schema.creativeWorkExpressions.id,
        workType: schema.creativeWorkExpressions.workType,
        workId: schema.creativeWorkExpressions.workId,
      })
      .from(schema.creativeWorkExpressions)
      .where(
        and(
          inArray(schema.creativeWorkExpressions.workType, workTypes),
          inArray(schema.creativeWorkExpressions.workId, workIds),
        ),
      );
    const out = new Map<string, { expressionId: string }>();
    for (const row of rows) {
      if (!out.has(row.workId)) out.set(row.workId, { expressionId: row.id });
    }
    return out;
  }

  private async albums(
    user: AuthUser,
    from: string,
    to: string,
  ): Promise<UpcomingEvent[]> {
    const memberships = await this.db
      .select({
        album: schema.albums,
        addedAt: schema.libraryMemberships.addedAt,
      })
      .from(schema.libraryMemberships)
      .innerJoin(
        schema.albums,
        eq(schema.libraryMemberships.targetId, schema.albums.id),
      )
      .where(
        and(
          eq(schema.libraryMemberships.userId, user.id),
          eq(schema.libraryMemberships.targetType, "album"),
          isNotNull(schema.albums.releaseDate),
        ),
      );
    const inWin = memberships.filter(({ album }) => {
      const release = parseReleaseDate(album.releaseDate);
      return (
        release.precision !== "unknown" && releaseInWindow(release, from, to)
      );
    });
    if (!inWin.length) return [];
    const ids = inWin.map(({ album }) => album.id);
    const [artistRows, expressions] = await Promise.all([
      this.albumArtistNames(ids),
      this.expressionMap(["album"], ids),
    ]);
    return inWin.map(({ album, addedAt }) => {
      const release = parseReleaseDate(album.releaseDate);
      return releaseEvent({
        domain: "music",
        kind: "release",
        release,
        label: album.title,
        title: album.title,
        href: `/music/albums/${album.slug}`,
        description: album.description,
        artworkFileId: album.coverFileId,
        workId: album.id,
        expressionId: expressions.get(album.id)?.expressionId ?? null,
        discoveredAt: addedAt.toISOString(),
        updatedAt: album.updatedAt.toISOString(),
        people: artistRows.get(album.id) ?? [],
        reasons: ["library"],
        source: "library.album",
      });
    });
  }

  private async albumArtistNames(
    ids: string[],
  ): Promise<Map<string, CalendarPerson[]>> {
    if (!ids.length) return new Map();
    const rows = await this.db
      .select({
        albumId: schema.albumArtists.albumId,
        sortOrder: schema.albumArtists.sortOrder,
        name: schema.musicArtists.name,
      })
      .from(schema.albumArtists)
      .innerJoin(
        schema.musicArtists,
        eq(schema.albumArtists.artistId, schema.musicArtists.id),
      )
      .where(inArray(schema.albumArtists.albumId, ids))
      .orderBy(asc(schema.albumArtists.sortOrder));
    const out = new Map<string, CalendarPerson[]>();
    for (const row of rows) {
      const list = out.get(row.albumId) ?? [];
      list.push({ name: row.name, role: "artist" });
      out.set(row.albumId, list);
    }
    return out;
  }

  private async movies(
    user: AuthUser,
    from: string,
    to: string,
  ): Promise<UpcomingEvent[]> {
    const memberships = await this.db
      .select({
        movie: schema.movies,
        addedAt: schema.libraryMemberships.addedAt,
      })
      .from(schema.libraryMemberships)
      .innerJoin(
        schema.movies,
        eq(schema.libraryMemberships.targetId, schema.movies.id),
      )
      .where(
        and(
          eq(schema.libraryMemberships.userId, user.id),
          eq(schema.libraryMemberships.targetType, "movie"),
          isNotNull(schema.movies.releaseDate),
        ),
      );
    const inWin = memberships.filter(({ movie }) => {
      const release = parseReleaseDate(movie.releaseDate);
      return (
        release.precision !== "unknown" && releaseInWindow(release, from, to)
      );
    });
    if (!inWin.length) return [];
    const ids = inWin.map(({ movie }) => movie.id);
    const [people, expressions] = await Promise.all([
      this.moviePeople(ids),
      this.expressionMap(["movie"], ids),
    ]);
    return inWin.map(({ movie, addedAt }) => {
      const release = parseReleaseDate(movie.releaseDate);
      return releaseEvent({
        domain: "movie",
        kind: "release",
        release,
        label: movie.title,
        title: movie.title,
        href: `/movies/${movie.slug}`,
        description: movie.description,
        artworkFileId: movie.coverFileId,
        workId: movie.id,
        expressionId: expressions.get(movie.id)?.expressionId ?? null,
        discoveredAt: addedAt.toISOString(),
        updatedAt: movie.updatedAt.toISOString(),
        people: people.get(movie.id) ?? [],
        reasons: ["library"],
        source: "library.movie",
      });
    });
  }

  private async peopleUpcoming(
    user: AuthUser,
    from: string,
    to: string,
    domains: CalendarDomain[] | null,
    enabledMedia: Set<string>,
  ): Promise<UpcomingEvent[]> {
    const out: UpcomingEvent[] = [];
    const bucketFromMonth = from.slice(0, 7);
    const bucketToMonth = to.slice(0, 7);
    const bucketFromYear = from.slice(0, 4);
    const bucketToYear = to.slice(0, 4);

    // 1. Followed People's upcoming external releases (SQL-filtered by bucket + deduplicated)
    const releaseRows = await this.db
      .select({
        release: schema.externalReleases,
        personName: schema.people.name,
        personSlug: schema.people.slug,
        role: schema.externalReleaseCredits.role,
        mediaDomainsFilter: schema.userReleaseTracks.mediaDomains,
      })
      .from(schema.userReleaseTracks)
      .innerJoin(
        schema.people,
        eq(schema.userReleaseTracks.subjectId, schema.people.id),
      )
      .innerJoin(
        schema.externalReleaseCredits,
        eq(schema.externalReleaseCredits.peopleId, schema.people.id),
      )
      .innerJoin(
        schema.externalReleases,
        eq(
          schema.externalReleaseCredits.externalReleaseId,
          schema.externalReleases.id,
        ),
      )
      .where(
        and(
          eq(schema.userReleaseTracks.userId, user.id),
          eq(schema.userReleaseTracks.subjectType, "person"),
          eq(schema.userReleaseTracks.showInCalendar, true),
          isNotNull(schema.externalReleases.releaseBucket),
          or(
            and(
              eq(schema.externalReleases.datePrecision, "day"),
              gte(schema.externalReleases.releaseBucket, from),
              lte(schema.externalReleases.releaseBucket, to),
            ),
            and(
              inArray(schema.externalReleases.datePrecision, [
                "month",
                "season",
              ]),
              gte(schema.externalReleases.releaseBucket, bucketFromMonth),
              lte(schema.externalReleases.releaseBucket, bucketToMonth),
            ),
            and(
              eq(schema.externalReleases.datePrecision, "year"),
              gte(schema.externalReleases.releaseBucket, bucketFromYear),
              lte(schema.externalReleases.releaseBucket, bucketToYear),
            ),
          ),
        ),
      )
      .limit(400);

    const byReleaseId = new Map<
      string,
      {
        release: typeof schema.externalReleases.$inferSelect;
        people: CalendarPerson[];
      }
    >();

    for (const row of releaseRows) {
      const domain = (
        row.release.mediaDomain === "tvShow" ? "tv" : row.release.mediaDomain
      ) as CalendarDomain;
      if (domains && domains.length > 0 && !domains.includes(domain)) continue;
      if (!this.isDomainPermitted(user, domain, enabledMedia)) continue;
      if (
        row.mediaDomainsFilter &&
        row.mediaDomainsFilter.length > 0 &&
        !row.mediaDomainsFilter.includes(row.release.mediaDomain)
      ) {
        continue;
      }
      const parsed = parseReleaseDate(
        row.release.releaseDate ??
          row.release.releaseWindowLabel ??
          row.release.releaseBucket,
      );
      if (
        parsed.precision === "unknown" ||
        !releaseInWindow(parsed, from, to)
      ) {
        continue;
      }
      let entry = byReleaseId.get(row.release.id);
      if (!entry) {
        entry = { release: row.release, people: [] };
        byReleaseId.set(row.release.id, entry);
      }
      if (!entry.people.some((p) => p.href === `/people/${row.personSlug}`)) {
        entry.people.push({
          name: row.personName,
          href: `/people/${row.personSlug}`,
          role: row.role,
        });
      }
    }

    for (const { release, people } of byReleaseId.values()) {
      const domain = (
        release.mediaDomain === "tvShow" ? "tv" : release.mediaDomain
      ) as CalendarDomain;
      const precision = release.datePrecision as DatePrecision;
      out.push({
        id: `people:release:${release.id}`,
        domain,
        kind: "upcoming_release",
        startsAt: null,
        endsAt: null,
        datePrecision: precision,
        releaseDate: release.releaseDate,
        releaseEndDate: null,
        releaseBucket: release.releaseBucket ?? release.releaseDate,
        releaseWindowLabel: release.releaseWindowLabel,
        timezone: null,
        label: release.title,
        title: release.title,
        href: release.url ?? people[0]?.href ?? "/people",
        description: release.summary,
        artworkFileId: null,
        workId: release.linkedWorkId,
        expressionId: null,
        manifestationId: null,
        people,
        series: [],
        reasons: ["following"],
        userIntent: null,
        status: release.status as EventStatus,
        source: "people",
        discoveredAt: release.createdAt.toISOString(),
        updatedAt: release.updatedAt.toISOString(),
        previousReleaseDate: release.previousReleaseDate,
        previousReleaseBucket: release.previousReleaseBucket,
        releaseType: release.releaseType,
        region: release.region,
      });
    }

    // 2. Explicitly pinned public events (`user_person_activity_state.added_to_calendar`)
    const pinnedRows = await this.db
      .select({
        item: schema.personActivityItems,
        personName: schema.people.name,
        personSlug: schema.people.slug,
      })
      .from(schema.userPersonActivityState)
      .innerJoin(
        schema.personActivityItems,
        eq(
          schema.userPersonActivityState.activityItemId,
          schema.personActivityItems.id,
        ),
      )
      .innerJoin(
        schema.people,
        eq(schema.personActivityItems.peopleId, schema.people.id),
      )
      .where(
        and(
          eq(schema.userPersonActivityState.userId, user.id),
          eq(schema.userPersonActivityState.addedToCalendar, true),
          eq(schema.userPersonActivityState.dismissed, false),
        ),
      )
      .limit(200);

    for (const { item, personName, personSlug } of pinnedRows) {
      const domain = (
        item.mediaDomain === "tvShow" ? "tv" : (item.mediaDomain ?? "book")
      ) as CalendarDomain;
      if (domains && domains.length > 0 && !domains.includes(domain)) continue;
      if (!this.isDomainPermitted(user, domain, enabledMedia)) continue;
      const parsed = parseReleaseDate(
        item.releaseDate ?? item.releaseWindowLabel ?? item.releaseBucket,
      );
      if (
        parsed.precision === "unknown" ||
        !releaseInWindow(parsed, from, to)
      ) {
        continue;
      }
      out.push({
        id: `people:event:${item.id}`,
        domain,
        kind: item.activityType,
        startsAt: item.startsAt?.toISOString() ?? null,
        endsAt: item.endsAt?.toISOString() ?? null,
        datePrecision: item.datePrecision as DatePrecision,
        releaseDate: item.releaseDate,
        releaseEndDate: null,
        releaseBucket: item.releaseBucket ?? item.releaseDate,
        releaseWindowLabel: item.releaseWindowLabel,
        timezone: item.timezone,
        label: item.title,
        title: item.title,
        href: item.url ?? `/people/${personSlug}`,
        description: item.summary,
        artworkFileId: null,
        workId: null,
        expressionId: null,
        manifestationId: null,
        people: [{ name: personName, href: `/people/${personSlug}` }],
        series: [],
        reasons: ["following", "pinned"],
        userIntent: null,
        status: item.status as EventStatus,
        source: "people",
        discoveredAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      });
    }

    return out;
  }

  private isDomainPermitted(
    user: AuthUser,
    domain: CalendarDomain,
    enabledMedia: Set<string>,
  ): boolean {
    switch (domain) {
      case "book":
        return (
          enabledMedia.has("books") &&
          user.permissions.has(PERMISSIONS.BOOKS_READ)
        );
      case "audiobook":
        return (
          enabledMedia.has("audiobooks") &&
          user.permissions.has(PERMISSIONS.AUDIOBOOKS_READ)
        );
      case "comic":
        return (
          enabledMedia.has("comics") &&
          user.permissions.has(PERMISSIONS.COMICS_READ)
        );
      case "music":
        return (
          enabledMedia.has("music") &&
          user.permissions.has(PERMISSIONS.MUSIC_READ)
        );
      case "movie":
        return (
          enabledMedia.has("video") &&
          user.permissions.has(PERMISSIONS.MOVIES_READ)
        );
      case "tv":
        return (
          enabledMedia.has("video") && user.permissions.has(PERMISSIONS.TV_READ)
        );
      case "podcast":
        return user.permissions.has(PERMISSIONS.PODCASTS_READ);
      default:
        return true;
    }
  }

  private async moviePeople(
    ids: string[],
  ): Promise<Map<string, CalendarPerson[]>> {
    if (!ids.length) return new Map();
    const rows = await this.db
      .select({
        movieId: schema.personCredits.targetId,
        sortOrder: schema.personCredits.sortOrder,
        role: schema.personCredits.role,
        name: schema.people.name,
        slug: schema.people.slug,
      })
      .from(schema.personCredits)
      .innerJoin(
        schema.people,
        eq(schema.personCredits.peopleId, schema.people.id),
      )
      .where(
        and(
          eq(schema.personCredits.targetType, "movie"),
          inArray(schema.personCredits.targetId, ids),
        ),
      )
      .orderBy(asc(schema.personCredits.sortOrder));
    const out = new Map<string, CalendarPerson[]>();
    for (const row of rows) {
      const list = out.get(row.movieId) ?? [];
      if (list.length < 4) {
        list.push({
          name: row.name,
          role: row.role,
          href: `/people/${row.slug}`,
        });
      }
      out.set(row.movieId, list);
    }
    return out;
  }

  private async tv(
    user: AuthUser,
    from: string,
    to: string,
    _viewerTz: string,
  ): Promise<UpcomingEvent[]> {
    const memberships = await this.db
      .select()
      .from(schema.libraryMemberships)
      .where(
        and(
          eq(schema.libraryMemberships.userId, user.id),
          eq(schema.libraryMemberships.targetType, "show"),
        ),
      );
    if (!memberships.length) return [];
    const ids = memberships.map((m) => m.targetId);
    const addedAt = new Map(memberships.map((m) => [m.targetId, m.addedAt]));
    const [shows, expressions] = await Promise.all([
      this.db
        .select()
        .from(schema.tvShows)
        .where(inArray(schema.tvShows.id, ids)),
      this.expressionMap(["tv"], ids),
    ]);
    const showByMap = new Map(shows.map((s) => [s.id, s]));
    const events: UpcomingEvent[] = [];
    const now = new Date();

    for (const show of shows) {
      const release = parseReleaseDate(show.premiereDate);
      if (
        release.precision === "unknown" ||
        !releaseInWindow(release, from, to)
      ) {
        continue;
      }
      events.push(
        releaseEvent({
          domain: "tv",
          kind: "premiere",
          release,
          label: show.title,
          title: show.title,
          href: `/tv/shows/${show.slug}`,
          description: show.description,
          artworkFileId: show.coverFileId,
          workId: show.id,
          expressionId: expressions.get(show.id)?.expressionId ?? null,
          discoveredAt:
            addedAt.get(show.id)?.toISOString() ?? now.toISOString(),
          updatedAt: show.updatedAt.toISOString(),
          reasons: ["library"],
          source: "library.show",
        }),
      );
    }

    const episodes = await this.db
      .select()
      .from(schema.tvEpisodes)
      .where(
        and(
          inArray(schema.tvEpisodes.showId, ids),
          gte(schema.tvEpisodes.airDate, from),
          lte(schema.tvEpisodes.airDate, to),
        ),
      )
      .orderBy(asc(schema.tvEpisodes.airDate))
      .limit(400);

    const seasonIds = [...new Set(episodes.map((e) => e.seasonId))];
    const seasonRows = seasonIds.length
      ? await this.db
          .select({
            id: schema.tvSeasons.id,
            seasonNumber: schema.tvSeasons.seasonNumber,
          })
          .from(schema.tvSeasons)
          .where(inArray(schema.tvSeasons.id, seasonIds))
      : [];
    const seasonNumber = new Map(seasonRows.map((s) => [s.id, s.seasonNumber]));
    for (const episode of episodes) {
      const show = showByMap.get(episode.showId);
      if (!show) continue;
      const release = parseReleaseDate(episode.airDate);
      if (
        release.precision === "unknown" ||
        !releaseInWindow(release, from, to)
      ) {
        continue;
      }
      const season = seasonNumber.get(episode.seasonId) ?? "";
      events.push(
        releaseEvent({
          id: `library.episode:${episode.id}:${release.day ?? release.bucket ?? "u"}`,
          domain: "tv",
          kind: "episode",
          release,
          label: `${show.title}: ${episode.title}`,
          title: episode.title,
          href: `/tv/shows/${show.slug}/s/${season}/e/${episode.episodeNumber}`,
          description: episode.description,
          artworkFileId: show.coverFileId,
          workId: show.id,
          expressionId: expressions.get(show.id)?.expressionId ?? null,
          discoveredAt:
            addedAt.get(show.id)?.toISOString() ?? now.toISOString(),
          updatedAt: episode.updatedAt.toISOString(),
          reasons: ["library"],
          source: "library.episode",
        }),
      );
    }
    return events;
  }

  private async feyloreChannelEvents(
    user: AuthUser,
    from: string,
    to: string,
    fromUtc: Date,
    toUtc: Date,
    viewerTz: string,
  ): Promise<UpcomingEvent[]> {
    const [followed, memberChannels, joinedClubs] = await Promise.all([
      this.db
        .select({ channelId: schema.feyloreChannelFollowers.channelId })
        .from(schema.feyloreChannelFollowers)
        .where(eq(schema.feyloreChannelFollowers.userId, user.id)),
      this.db
        .select({ channelId: schema.feyloreChannelMembers.channelId })
        .from(schema.feyloreChannelMembers)
        .where(eq(schema.feyloreChannelMembers.userId, user.id)),
      this.db
        .select({ clubId: schema.clubMembers.clubId })
        .from(schema.clubMembers)
        .where(eq(schema.clubMembers.userId, user.id)),
    ]);

    const followedIds = followed.map((f) => f.channelId);
    const memberIds = memberChannels.map((m) => m.channelId);
    const clubIds = joinedClubs.map((c) => c.clubId);

    const visibleClauses = [eq(schema.feyloreChannels.ownerUserId, user.id)];
    if (followedIds.length > 0) {
      visibleClauses.push(
        and(
          inArray(schema.feyloreChannels.id, followedIds),
          eq(schema.feyloreChannels.visibility, "instance"),
        )!,
      );
    }
    if (memberIds.length > 0) {
      visibleClauses.push(
        and(
          inArray(schema.feyloreChannels.id, memberIds),
          eq(schema.feyloreChannels.visibility, "shared"),
        )!,
      );
    }
    if (clubIds.length > 0) {
      visibleClauses.push(
        and(
          inArray(schema.feyloreChannels.clubId, clubIds),
          eq(schema.feyloreChannels.visibility, "club"),
        )!,
      );
    }

    const blockRows = await this.db
      .select({
        block: schema.feyloreChannelBlocks,
        channel: schema.feyloreChannels,
      })
      .from(schema.feyloreChannelBlocks)
      .innerJoin(
        schema.feyloreChannels,
        eq(schema.feyloreChannels.id, schema.feyloreChannelBlocks.channelId),
      )
      .where(
        and(
          eq(schema.feyloreChannels.enabled, true),
          eq(schema.feyloreChannelBlocks.blockKind, "fixed_event"),
          or(...visibleClauses),
        ),
      )
      .limit(200);

    const events: UpcomingEvent[] = [];
    const now = new Date();
    for (const { block, channel } of blockRows) {
      const rule = (block.scheduleRuleJson ?? {}) as {
        fixedStartAt?: string;
        fixedEndAt?: string;
      };
      if (!rule.fixedStartAt) continue;
      const startInstant = new Date(rule.fixedStartAt);
      if (
        Number.isNaN(startInstant.getTime()) ||
        startInstant < fromUtc ||
        startInstant > toUtc
      ) {
        continue;
      }
      const localDay = localDayKey(startInstant, viewerTz);
      if (localDay < from || localDay > to) continue;

      events.push({
        id: `channels:fixed:${block.id}:${localDay}`,
        domain: "tv",
        kind: "channel_event",
        startsAt: rule.fixedStartAt,
        endsAt: rule.fixedEndAt ?? null,
        datePrecision: "timestamp",
        releaseDate: null,
        releaseEndDate: null,
        releaseBucket: localDay,
        releaseWindowLabel: null,
        timezone: viewerTz,
        label: `${channel.name}: ${block.name}`,
        title: block.name,
        href: `/channels/${channel.slug}`,
        description: channel.description,
        artworkFileId: null,
        workId: channel.id,
        expressionId: null,
        manifestationId: null,
        people: [],
        series: [],
        reasons: ["following"],
        userIntent: null,
        status: "confirmed",
        source: "programming",
        discoveredAt: now.toISOString(),
        updatedAt: channel.updatedAt.toISOString(),
      });
    }
    return events;
  }

  private async liveTvEvents(
    user: AuthUser,
    fromUtc: Date,
    toUtc: Date,
    viewerTz: string,
  ): Promise<UpcomingEvent[]> {
    // Cap EPG window to 14 days to prevent massive EPG sweeps on broad calendar views
    const maxEnd = new Date(fromUtc.getTime() + 14 * 86_400_000);
    const boundedToUtc = toUtc > maxEnd ? maxEnd : toUtc;

    const favChannels = await this.db
      .select({ targetId: schema.userFavorites.subjectId })
      .from(schema.userFavorites)
      .where(
        and(
          eq(schema.userFavorites.userId, user.id),
          eq(schema.userFavorites.subjectType, "live_tv_channel"),
        ),
      );
    const channelIds = favChannels.map((f) => f.targetId);
    if (channelIds.length === 0) return [];

    const rows = await this.db
      .select({
        program: schema.liveTvPrograms,
        channel: schema.liveTvChannels,
        playlist: schema.liveTvPlaylists,
      })
      .from(schema.liveTvPrograms)
      .innerJoin(
        schema.liveTvChannels,
        eq(schema.liveTvPrograms.channelId, schema.liveTvChannels.id),
      )
      .innerJoin(
        schema.liveTvPlaylists,
        eq(schema.liveTvChannels.playlistId, schema.liveTvPlaylists.id),
      )
      .where(
        and(
          inArray(schema.liveTvPrograms.channelId, channelIds),
          eq(schema.liveTvChannels.enabled, true),
          or(
            eq(schema.liveTvPlaylists.visibility, "instance"),
            eq(schema.liveTvPlaylists.ownerUserId, user.id),
          ),
          gte(schema.liveTvPrograms.endsAt, fromUtc),
          lte(schema.liveTvPrograms.startsAt, boundedToUtc),
        ),
      )
      .orderBy(asc(schema.liveTvPrograms.startsAt))
      .limit(300);

    const now = new Date().toISOString();
    return rows.map(({ program, channel }) => {
      const localDay = localDayKey(program.startsAt, viewerTz);
      const key =
        program.programKey ?? `${channel.id}:${program.startsAt.toISOString()}`;
      return {
        id: `livetv:program:${key}`,
        domain: "tv",
        kind: "channel_event",
        startsAt: program.startsAt.toISOString(),
        endsAt: program.endsAt.toISOString(),
        datePrecision: "timestamp",
        releaseDate: null,
        releaseEndDate: null,
        releaseBucket: localDay,
        releaseWindowLabel: null,
        timezone: viewerTz,
        label: `${channel.name}: ${program.title}`,
        title: program.title,
        href: `/tv/live?channel=${encodeURIComponent(channel.id)}`,
        description: program.description,
        artworkFileId: null,
        workId: channel.id,
        expressionId: null,
        manifestationId: null,
        people: [],
        series: [],
        reasons: ["following"],
        userIntent: null,
        status: "confirmed",
        source: "programming",
        discoveredAt: now,
        updatedAt: now,
      };
    });
  }

  private async podcasts(
    user: AuthUser,
    from: string,
    to: string,
    fromUtc: Date,
    toUtc: Date,
    viewerTz: string,
  ): Promise<UpcomingEvent[]> {
    const subscriptions = await this.db
      .select()
      .from(schema.podcastSubscriptions)
      .where(eq(schema.podcastSubscriptions.userId, user.id));
    if (!subscriptions.length) return [];
    const showIds = subscriptions.map((s) => s.showId);
    const subscribedAt = new Map(
      subscriptions.map((s) => [s.showId, s.subscribedAt]),
    );
    const [shows, episodes] = await Promise.all([
      this.db
        .select()
        .from(schema.podcastShows)
        .where(inArray(schema.podcastShows.id, showIds)),
      this.db
        .select()
        .from(schema.podcastEpisodes)
        .where(
          and(
            inArray(schema.podcastEpisodes.showId, showIds),
            gte(schema.podcastEpisodes.publishedAt, fromUtc),
            lte(schema.podcastEpisodes.publishedAt, toUtc),
          ),
        )
        .orderBy(asc(schema.podcastEpisodes.publishedAt))
        .limit(400),
    ]);
    const showByMap = new Map(shows.map((s) => [s.id, s]));
    const events: UpcomingEvent[] = [];
    const now = new Date();
    for (const episode of episodes) {
      const show = showByMap.get(episode.showId);
      if (!show || !episode.publishedAt) continue;
      const day = dayStr(episode.publishedAt, viewerTz);
      const release: ParsedReleaseDate = {
        precision: "day",
        day,
        bucket: day,
        label: null,
      };
      if (!releaseInWindow(release, from, to)) continue;
      events.push(
        releaseEvent({
          id: `podcast:episode:${episode.id}`,
          domain: "podcast",
          kind: "episode",
          release,
          label: episode.title,
          title: episode.title,
          href: `/podcasts/${show.slug}/${episode.slug}`,
          description: episode.description,
          artworkFileId: show.coverFileId,
          workId: show.id,
          expressionId: null,
          discoveredAt:
            subscribedAt.get(show.id)?.toISOString() ?? now.toISOString(),
          updatedAt: episode.updatedAt.toISOString(),
          people: show.author ? [{ name: show.author }] : [],
          reasons: ["library"],
          source: "library.episode",
        }),
      );
    }
    return events;
  }
}

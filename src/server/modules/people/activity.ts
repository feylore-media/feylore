import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { NotFoundError } from "../../../shared/errors.js";
import { parseReleaseDate } from "../../../shared/calendar.js";
import { classifyCredit } from "../../../shared/people-roles.js";
import type {
  PersonActivityItemDto,
  PersonActivitySourceDto,
} from "../../../shared/people.js";
import type { DatePrecision, EventStatus } from "../../../shared/upcoming.js";
import {
  discoverFeed,
  parseReleases,
  sourceUrl,
} from "../subscriptions/feed.js";
import { computeNextFetchAt, redactFeedError } from "../subscriptions/sync.js";

export interface UpsertExternalReleaseInput {
  identityNamespace: string;
  identityKey: string;
  mediaDomain: string;
  title: string;
  summary?: string | null;
  url?: string | null;
  sourceKey: string;
  rawDate?: string | null;
  status?: EventStatus;
  provenance?: Record<string, unknown>;
  credits: Array<{
    peopleId: string;
    role: string;
    character?: string | null;
    department?: string | null;
    sortOrder?: number;
  }>;
}

export class PersonActivityService {
  constructor(private readonly db: Database) {}

  /**
   * Upsert a canonical external release keyed by `(identityNamespace, identityKey)`
   * and attach all contributor credits without duplicating the release.
   */
  async upsertExternalRelease(
    input: UpsertExternalReleaseInput,
  ): Promise<{ releaseId: string; isNew: boolean }> {
    const parsed = parseReleaseDate(input.rawDate ?? null);
    const status: EventStatus =
      input.status ?? (parsed.precision === "day" ? "confirmed" : "tentative");
    const safeUrl = input.url ? this.trySafeHttpsUrl(input.url) : null;

    const existing = await this.db.query.externalReleases.findFirst({
      where: and(
        eq(schema.externalReleases.identityNamespace, input.identityNamespace),
        eq(schema.externalReleases.identityKey, input.identityKey),
      ),
    });

    let releaseId: string;
    let isNew = false;

    if (existing) {
      releaseId = existing.id;
      await this.db
        .update(schema.externalReleases)
        .set({
          title: input.title,
          summary: input.summary ?? existing.summary,
          url: safeUrl ?? existing.url,
          datePrecision:
            parsed.precision !== "unknown"
              ? parsed.precision
              : existing.datePrecision,
          releaseDate: parsed.day ?? existing.releaseDate,
          releaseBucket: parsed.bucket ?? existing.releaseBucket,
          releaseWindowLabel: parsed.label ?? existing.releaseWindowLabel,
          status: input.status ?? existing.status,
          verifiedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(schema.externalReleases.id, releaseId));
    } else {
      releaseId = randomUUID();
      isNew = true;
      await this.db.insert(schema.externalReleases).values({
        id: releaseId,
        identityNamespace: input.identityNamespace,
        identityKey: input.identityKey,
        mediaDomain: input.mediaDomain,
        title: input.title,
        summary: input.summary ?? null,
        url: safeUrl,
        sourceKey: input.sourceKey,
        datePrecision: parsed.precision,
        releaseDate: parsed.day,
        releaseBucket: parsed.bucket,
        releaseWindowLabel: parsed.label,
        status,
        provenance: input.provenance ?? { sourceKey: input.sourceKey },
      });
    }

    if (input.credits.length > 0) {
      await this.db
        .insert(schema.externalReleaseCredits)
        .values(
          input.credits.map((c, idx) => {
            const cls = classifyCredit({
              role: c.role,
              targetType: input.mediaDomain,
              department: c.department,
              sortOrder: c.sortOrder ?? idx,
            });
            return {
              id: randomUUID(),
              externalReleaseId: releaseId,
              peopleId: c.peopleId,
              role: c.role,
              roleCategory: cls.roleCategory,
              creditGroup: cls.creditGroup,
              character: c.character ?? null,
              sortOrder: c.sortOrder ?? idx,
            };
          }),
        )
        .onConflictDoNothing();
    }

    return { releaseId, isNew };
  }

  /**
   * Reconcile an external release when a matching Work enters the library
   * with authoritative external identifiers, migrating any user wishlist items
   * without creating duplicates.
   */
  async reconcileLibraryWork(
    workType: string,
    workId: string,
    identifiers: Array<{ namespace: string; key: string }>,
  ): Promise<number> {
    if (identifiers.length === 0) return 0;
    let linkedCount = 0;

    for (const ident of identifiers) {
      const release = await this.db.query.externalReleases.findFirst({
        where: and(
          eq(schema.externalReleases.identityNamespace, ident.namespace),
          eq(schema.externalReleases.identityKey, ident.key),
        ),
      });
      if (!release) continue;

      await this.db
        .update(schema.externalReleases)
        .set({
          linkedWorkType: workType,
          linkedWorkId: workId,
          updatedAt: new Date(),
        })
        .where(eq(schema.externalReleases.id, release.id));

      // Transfer external_release wishlist items in user_planned_items to the library work
      await this.db.execute(sql`
        INSERT INTO user_planned_items (id, user_id, subject_type, subject_id, intent, priority, notes, added_at)
        SELECT gen_random_uuid(), user_id, ${workType}, ${workId}, intent, priority, notes, added_at
        FROM user_planned_items
        WHERE subject_type = 'external_release' AND subject_id = ${release.id}
        ON CONFLICT (user_id, subject_type, subject_id, intent) DO NOTHING
      `);
      await this.db
        .delete(schema.userPlannedItems)
        .where(
          and(
            eq(schema.userPlannedItems.subjectType, "external_release"),
            eq(schema.userPlannedItems.subjectId, release.id),
          ),
        );

      linkedCount++;
    }
    return linkedCount;
  }

  async listPersonActivity(
    personId: string,
    userId: string,
    allowedDomains: Set<string> | null = null,
  ): Promise<{
    upcoming: PersonActivityItemDto[];
    recentActivity: PersonActivityItemDto[];
    sources: PersonActivitySourceDto[];
  }> {
    const todayBucket = new Date().toISOString().slice(0, 7);

    const [
      releaseRows,
      activityRows,
      sourceRows,
      activityStates,
      wishlistedRows,
    ] = await Promise.all([
      this.db
        .select({
          release: schema.externalReleases,
        })
        .from(schema.externalReleaseCredits)
        .innerJoin(
          schema.externalReleases,
          eq(
            schema.externalReleaseCredits.externalReleaseId,
            schema.externalReleases.id,
          ),
        )
        .where(eq(schema.externalReleaseCredits.peopleId, personId))
        .orderBy(asc(schema.externalReleases.releaseBucket)),
      this.db
        .select()
        .from(schema.personActivityItems)
        .where(eq(schema.personActivityItems.peopleId, personId))
        .orderBy(
          desc(schema.personActivityItems.publishedAt),
          asc(schema.personActivityItems.releaseBucket),
        )
        .limit(100),
      this.db
        .select()
        .from(schema.personActivitySources)
        .where(eq(schema.personActivitySources.peopleId, personId))
        .orderBy(asc(schema.personActivitySources.createdAt)),
      this.db
        .select()
        .from(schema.userPersonActivityState)
        .where(eq(schema.userPersonActivityState.userId, userId)),
      this.db
        .select({ subjectId: schema.userPlannedItems.subjectId })
        .from(schema.userPlannedItems)
        .where(
          and(
            eq(schema.userPlannedItems.userId, userId),
            eq(schema.userPlannedItems.subjectType, "external_release"),
            eq(schema.userPlannedItems.intent, "acquisition_wishlist"),
          ),
        ),
    ]);

    const stateByItemId = new Map(
      activityStates.map((s) => [s.activityItemId, s]),
    );
    const wishlistedReleaseIds = new Set(
      wishlistedRows.map((w) => w.subjectId),
    );

    const upcoming: PersonActivityItemDto[] = [];
    const recentActivity: PersonActivityItemDto[] = [];

    const seenReleases = new Set<string>();
    for (const { release } of releaseRows) {
      if (seenReleases.has(release.id)) continue;
      seenReleases.add(release.id);
      if (allowedDomains && !allowedDomains.has(release.mediaDomain)) continue;

      const isUpcoming =
        release.status !== "cancelled" &&
        release.status !== "completed" &&
        (!release.releaseBucket || release.releaseBucket >= todayBucket);

      const dto: PersonActivityItemDto = {
        id: release.id,
        kind: "external_release",
        activityType:
          release.mediaDomain === "movie" || release.mediaDomain === "tvShow"
            ? "screen_release"
            : release.mediaDomain === "music" || release.mediaDomain === "album"
              ? "music_release"
              : "publication",
        mediaDomain: release.mediaDomain,
        title: release.title,
        summary: release.summary,
        url: release.url,
        location: null,
        sourceKey: release.sourceKey,
        sourceLabel: release.sourceKey,
        datePrecision: release.datePrecision as DatePrecision,
        releaseDate: release.releaseDate,
        releaseBucket: release.releaseBucket,
        releaseWindowLabel: release.releaseWindowLabel,
        startsAt: null,
        endsAt: null,
        status: release.status as PersonActivityItemDto["status"],
        publishedAt: null,
        verifiedAt: release.verifiedAt.toISOString(),
        linkedWorkType: release.linkedWorkType,
        linkedWorkId: release.linkedWorkId,
        linkedWorkSlug: null,
        wishlisted: wishlistedReleaseIds.has(release.id),
      };

      if (isUpcoming) upcoming.push(dto);
      else recentActivity.push(dto);
    }

    for (const item of activityRows) {
      if (
        item.mediaDomain &&
        allowedDomains &&
        !allowedDomains.has(item.mediaDomain)
      ) {
        continue;
      }
      const userState = stateByItemId.get(item.id);
      if (userState?.dismissed) continue;

      const dto: PersonActivityItemDto = {
        id: item.id,
        kind: "activity",
        activityType: item.activityType,
        mediaDomain: item.mediaDomain,
        title: item.title,
        summary: item.summary,
        url: item.url,
        location: item.location,
        sourceKey: item.sourceKey,
        sourceLabel: item.sourceKey,
        datePrecision: item.datePrecision as DatePrecision,
        releaseDate: item.releaseDate,
        releaseBucket: item.releaseBucket,
        releaseWindowLabel: item.releaseWindowLabel,
        startsAt: item.startsAt?.toISOString() ?? null,
        endsAt: item.endsAt?.toISOString() ?? null,
        status: item.status as PersonActivityItemDto["status"],
        publishedAt: item.publishedAt?.toISOString() ?? null,
        verifiedAt: item.verifiedAt.toISOString(),
        linkedWorkType: null,
        linkedWorkId: null,
        linkedWorkSlug: null,
        addedToCalendar: userState?.addedToCalendar ?? false,
        dismissed: userState?.dismissed ?? false,
      };

      const isEventOrFuture =
        item.activityType === "public_appearance" ||
        item.activityType === "performance" ||
        item.activityType === "publication" ||
        item.activityType === "screen_release" ||
        item.activityType === "music_release" ||
        item.activityType === "podcast_appearance";

      if (
        isEventOrFuture &&
        item.status !== "completed" &&
        item.status !== "cancelled" &&
        (!item.releaseBucket || item.releaseBucket >= todayBucket)
      ) {
        upcoming.push(dto);
      } else {
        recentActivity.push(dto);
      }
    }

    upcoming.sort((a, b) =>
      (a.releaseBucket ?? "9999").localeCompare(b.releaseBucket ?? "9999"),
    );
    recentActivity.sort((a, b) =>
      (b.publishedAt ?? b.verifiedAt ?? "").localeCompare(
        a.publishedAt ?? a.verifiedAt ?? "",
      ),
    );

    const sources: PersonActivitySourceDto[] = sourceRows.map((s) => ({
      id: s.id,
      sourceKind: s.sourceKind,
      label: s.label,
      url: s.url,
      feedUrl: s.feedUrl,
      enabled: s.enabled,
      lastCheckedAt: s.lastCheckedAt?.toISOString() ?? null,
      lastSucceededAt: s.lastSucceededAt?.toISOString() ?? null,
      lastError: s.lastError,
    }));

    return { upcoming, recentActivity, sources };
  }

  async addActivitySource(
    personId: string,
    userId: string,
    input: {
      sourceKind: string;
      label?: string | null;
      url: string;
      feedUrl?: string | null;
      refreshIntervalMinutes?: number;
    },
  ): Promise<PersonActivitySourceDto> {
    const cleanUrl = sourceUrl(input.url);
    const cleanFeedUrl = input.feedUrl ? sourceUrl(input.feedUrl) : null;
    const id = randomUUID();
    await this.db
      .insert(schema.personActivitySources)
      .values({
        id,
        peopleId: personId,
        sourceKind: input.sourceKind,
        label: input.label ?? null,
        url: cleanUrl,
        feedUrl: cleanFeedUrl,
        refreshIntervalMinutes: input.refreshIntervalMinutes ?? 360,
        createdByUserId: userId,
        provenance: { sourceKey: "feylore", origin: "edit", userId },
      })
      .onConflictDoNothing();

    const row = await this.db.query.personActivitySources.findFirst({
      where: and(
        eq(schema.personActivitySources.peopleId, personId),
        eq(schema.personActivitySources.url, cleanUrl),
      ),
    });
    if (!row) throw new NotFoundError("Activity source not found");

    return {
      id: row.id,
      sourceKind: row.sourceKind,
      label: row.label,
      url: row.url,
      feedUrl: row.feedUrl,
      enabled: row.enabled,
      lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
      lastSucceededAt: row.lastSucceededAt?.toISOString() ?? null,
      lastError: row.lastError,
    };
  }

  async deleteActivitySource(
    personId: string,
    sourceId: string,
  ): Promise<void> {
    await this.db
      .delete(schema.personActivitySources)
      .where(
        and(
          eq(schema.personActivitySources.id, sourceId),
          eq(schema.personActivitySources.peopleId, personId),
        ),
      );
  }

  /**
   * Poll an RSS/Atom or official website source using Feylore's SSRF-safe
   * `discoverFeed` + `parseReleases` pipeline. Preserves cached items on error.
   */
  async syncActivitySource(sourceId: string): Promise<{ added: number }> {
    const source = await this.db.query.personActivitySources.findFirst({
      where: eq(schema.personActivitySources.id, sourceId),
    });
    if (!source || !source.enabled) return { added: 0 };

    const feedKinds = new Set([
      "rss",
      "atom",
      "website",
      "substack",
      "youtube_rss",
      "bluesky_rss",
      "mastodon_rss",
    ]);
    if (!feedKinds.has(source.sourceKind)) return { added: 0 };

    const targetUrl = source.feedUrl ?? source.url;
    const headers: Record<string, string> = {};
    if (source.etag) headers["If-None-Match"] = source.etag;
    if (source.lastModified) headers["If-Modified-Since"] = source.lastModified;

    try {
      const response = await discoverFeed(targetUrl, headers);
      if (response.status === 304) {
        const nextEligibleAt = computeNextFetchAt({
          refreshIntervalMinutes: source.refreshIntervalMinutes,
          consecutiveFailures: 0,
        });
        await this.db
          .update(schema.personActivitySources)
          .set({
            lastCheckedAt: new Date(),
            lastSucceededAt: new Date(),
            nextEligibleAt,
            consecutiveFailures: 0,
            lastError: null,
            updatedAt: new Date(),
          })
          .where(eq(schema.personActivitySources.id, source.id));
        return { added: 0 };
      }

      const parsed = await parseReleases(response.body, response.feedUrl);
      let added = 0;

      for (const entry of parsed.releases.slice(0, 50)) {
        const itemId = randomUUID();
        const dedupeKey = createHash("sha256")
          .update(`${source.id}:${entry.releaseKey}`)
          .digest("hex");
        const day = entry.publishedAt
          ? entry.publishedAt.toISOString().slice(0, 10)
          : null;
        const inserted = await this.db
          .insert(schema.personActivityItems)
          .values({
            id: itemId,
            peopleId: source.peopleId,
            sourceId: source.id,
            activityType: "official_news",
            sourceKey: source.sourceKind,
            externalId: entry.releaseKey,
            dedupeKey,
            title: entry.title,
            url: entry.destination,
            datePrecision: day ? "day" : "unknown",
            releaseDate: day,
            releaseBucket: day,
            status: "completed",
            publishedAt: entry.publishedAt ?? new Date(),
            verifiedAt: new Date(),
          })
          .onConflictDoNothing()
          .returning({ id: schema.personActivityItems.id });
        if (inserted.length > 0) added++;
      }

      const nextEligibleAt = computeNextFetchAt({
        refreshIntervalMinutes: source.refreshIntervalMinutes,
        consecutiveFailures: 0,
      });

      await this.db
        .update(schema.personActivitySources)
        .set({
          feedUrl: response.feedUrl,
          etag: response.headers.get("etag") ?? source.etag,
          lastModified:
            response.headers.get("last-modified") ?? source.lastModified,
          lastCheckedAt: new Date(),
          lastSucceededAt: new Date(),
          nextEligibleAt,
          consecutiveFailures: 0,
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(schema.personActivitySources.id, source.id));

      return { added };
    } catch (err) {
      const failures = source.consecutiveFailures + 1;
      const nextEligibleAt = computeNextFetchAt({
        refreshIntervalMinutes: source.refreshIntervalMinutes,
        consecutiveFailures: failures,
      });
      await this.db
        .update(schema.personActivitySources)
        .set({
          lastCheckedAt: new Date(),
          nextEligibleAt,
          consecutiveFailures: failures,
          lastError: redactFeedError(
            err instanceof Error ? err.message : "Feed refresh failed",
          ),
          updatedAt: new Date(),
        })
        .where(eq(schema.personActivitySources.id, source.id));
      return { added: 0 };
    }
  }

  async createManualActivityItem(
    personId: string,
    input: {
      activityType: string;
      mediaDomain?: string | null;
      title: string;
      summary?: string | null;
      url?: string | null;
      location?: string | null;
      rawDate?: string | null;
      startsAt?: string | null;
      status?: EventStatus;
    },
  ): Promise<string> {
    const parsed = parseReleaseDate(input.rawDate ?? null);
    const startsAtDate = input.startsAt ? new Date(input.startsAt) : null;
    const validStartsAt =
      startsAtDate && !Number.isNaN(startsAtDate.getTime())
        ? startsAtDate
        : null;
    const safeUrl = input.url ? this.trySafeHttpsUrl(input.url) : null;
    const id = randomUUID();
    const dedupeKey = createHash("sha256")
      .update(`manual:${personId}:${input.activityType}:${input.title}:${id}`)
      .digest("hex");

    await this.db.insert(schema.personActivityItems).values({
      id,
      peopleId: personId,
      activityType: input.activityType,
      mediaDomain: input.mediaDomain ?? null,
      sourceKey: "manual",
      dedupeKey,
      title: input.title,
      summary: input.summary ?? null,
      url: safeUrl,
      location: input.location ?? null,
      startsAt: validStartsAt,
      datePrecision: validStartsAt ? "timestamp" : parsed.precision,
      releaseDate: validStartsAt
        ? validStartsAt.toISOString().slice(0, 10)
        : parsed.day,
      releaseBucket: validStartsAt
        ? validStartsAt.toISOString().slice(0, 10)
        : parsed.bucket,
      releaseWindowLabel: parsed.label,
      status: input.status ?? "confirmed",
      verifiedAt: new Date(),
    });
    return id;
  }

  async updateActivityItemState(
    userId: string,
    activityItemId: string,
    patch: { addedToCalendar?: boolean; dismissed?: boolean },
  ): Promise<{ addedToCalendar: boolean; dismissed: boolean }> {
    const item = await this.db.query.personActivityItems.findFirst({
      where: eq(schema.personActivityItems.id, activityItemId),
      columns: { id: true },
    });
    if (!item) throw new NotFoundError("Activity item not found");

    const existing = await this.db.query.userPersonActivityState.findFirst({
      where: and(
        eq(schema.userPersonActivityState.userId, userId),
        eq(schema.userPersonActivityState.activityItemId, activityItemId),
      ),
    });

    const addedToCalendar =
      patch.addedToCalendar ?? existing?.addedToCalendar ?? false;
    const dismissed = patch.dismissed ?? existing?.dismissed ?? false;

    if (existing) {
      await this.db
        .update(schema.userPersonActivityState)
        .set({ addedToCalendar, dismissed, updatedAt: new Date() })
        .where(eq(schema.userPersonActivityState.id, existing.id));
    } else {
      await this.db.insert(schema.userPersonActivityState).values({
        id: randomUUID(),
        userId,
        activityItemId,
        addedToCalendar,
        dismissed,
      });
    }
    return { addedToCalendar, dismissed };
  }

  async setExternalReleaseWishlist(
    userId: string,
    externalReleaseId: string,
    wishlisted: boolean,
  ): Promise<boolean> {
    const release = await this.db.query.externalReleases.findFirst({
      where: eq(schema.externalReleases.id, externalReleaseId),
    });
    if (!release) throw new NotFoundError("External release not found");

    const subjectType = release.linkedWorkType ?? "external_release";
    const subjectId = release.linkedWorkId ?? release.id;

    if (wishlisted) {
      await this.db
        .insert(schema.userPlannedItems)
        .values({
          id: randomUUID(),
          userId,
          subjectType,
          subjectId,
          intent: "acquisition_wishlist",
        })
        .onConflictDoNothing();
      return true;
    }

    await this.db
      .delete(schema.userPlannedItems)
      .where(
        and(
          eq(schema.userPlannedItems.userId, userId),
          eq(schema.userPlannedItems.subjectType, subjectType),
          eq(schema.userPlannedItems.subjectId, subjectId),
          eq(schema.userPlannedItems.intent, "acquisition_wishlist"),
        ),
      );
    return false;
  }

  private trySafeHttpsUrl(raw: string): string | null {
    try {
      const u = new URL(raw);
      if (u.protocol !== "https:" && u.protocol !== "http:") return null;
      return u.href;
    } catch {
      return null;
    }
  }
}

import { randomUUID } from "node:crypto";
import { and, eq, lte, or, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { outboundFetchJson } from "../metadata/outbound-fetch.js";
import { MetadataProviderInfrastructure } from "../metadata/provider-infrastructure.js";
import type { MetadataProviderRegistry } from "../metadata/registry.js";
import type { MetadataProvider } from "../../../shared/metadata-contract/index.js";
import { PersonActivityService } from "./activity.js";
import { PeopleService } from "./service.js";
import { JOB_TYPES } from "../jobs/types.js";
import type { JobService } from "../jobs/service.js";
import type { DomainEventBus } from "../notifications/events.js";
import type { PersonEnrichmentSummaryDto } from "../../../shared/people.js";
import { redactFeedError } from "../subscriptions/sync.js";

export const PEOPLE_ENRICHMENT_SETTINGS_KEY = "people.enrichment";

export interface PeopleEnrichmentIntervals {
  bioPortraitHours: number;
  linksHours: number;
  externalWorksHours: number;
  upcomingReleasesHours: number;
  upcomingEventsHours: number;
  rssFeedsHours: number;
  manualCooldownSeconds: number;
}

export const DEFAULT_PEOPLE_ENRICHMENT_INTERVALS: PeopleEnrichmentIntervals = {
  bioPortraitHours: 24 * 30,
  linksHours: 24 * 30,
  externalWorksHours: 24 * 7,
  upcomingReleasesHours: 24,
  upcomingEventsHours: 24,
  rssFeedsHours: 6,
  manualCooldownSeconds: 300,
};

export type EnrichmentCategory =
  | "bio_portrait"
  | "links"
  | "external_works"
  | "upcoming_releases"
  | "upcoming_events"
  | "rss_feeds";

export interface PeopleEnrichmentDeps {
  tmdbApiKey?: string;
  hardcoverApiKey?: string;
  events?: DomainEventBus;
  metadataRegistry?: MetadataProviderRegistry;
}

export class PersonEnrichmentService {
  private readonly activity: PersonActivityService;
  private readonly people: PeopleService;
  private readonly infra: MetadataProviderInfrastructure;

  constructor(
    private readonly db: Database,
    private readonly deps: PeopleEnrichmentDeps = {},
  ) {
    this.activity = new PersonActivityService(db);
    this.people = new PeopleService(db);
    this.infra =
      deps.metadataRegistry?.infrastructure ??
      new MetadataProviderInfrastructure(db, "");
  }

  private async fetchProviderJson<T>(
    providerKey: "tmdb" | "open-library" | "musicbrainz" | "tvmaze",
    url: string,
    init?: Parameters<typeof outboundFetchJson>[1],
  ): Promise<T> {
    const registered = this.deps.metadataRegistry?.get(providerKey);
    const provider: MetadataProvider =
      registered ??
      ({
        key: providerKey,
        name: providerKey,
        plugin: {
          upstreamId: providerKey,
          mediaModules: ["people"],
          lookupMethods: [],
          sourceCategory: "external",
          implemented: true,
          requires: { fields: [] },
          infrastructure: {
            minIntervalMs: providerKey === "musicbrainz" ? 1100 : 500,
          },
        },
        fetch: async () => null,
      } as unknown as MetadataProvider);
    return this.infra.executeRequests(
      provider,
      {
        operation: "metadata-lookup",
        mediaModule: "people",
        subjectType: "person",
      },
      () => outboundFetchJson<T>(url, init),
    );
  }

  async getIntervals(): Promise<PeopleEnrichmentIntervals> {
    const row = await this.db.query.systemSettings.findFirst({
      where: eq(schema.systemSettings.key, PEOPLE_ENRICHMENT_SETTINGS_KEY),
    });
    const val = (row?.value ?? {}) as Partial<PeopleEnrichmentIntervals>;
    return {
      ...DEFAULT_PEOPLE_ENRICHMENT_INTERVALS,
      ...val,
    };
  }

  async getSummary(personId: string): Promise<PersonEnrichmentSummaryDto> {
    const rows = await this.db
      .select()
      .from(schema.personEnrichmentState)
      .where(eq(schema.personEnrichmentState.peopleId, personId));

    if (rows.length === 0) {
      return { status: "stale", lastCheckedAt: null, lastError: null };
    }

    const now = Date.now();
    let latestChecked: Date | null = null;
    let lastError: string | null = null;
    let anyStale = false;
    let anyError = false;

    for (const row of rows) {
      if (
        row.lastCheckedAt &&
        (!latestChecked || row.lastCheckedAt > latestChecked)
      ) {
        latestChecked = row.lastCheckedAt;
      }
      if (row.lastStatus === "error") {
        anyError = true;
        if (row.lastError) lastError = row.lastError;
      }
      if (!row.staleAfterAt || row.staleAfterAt.getTime() <= now) {
        anyStale = true;
      }
    }

    return {
      status: anyError && !anyStale ? "error" : anyStale ? "stale" : "fresh",
      lastCheckedAt: latestChecked?.toISOString() ?? null,
      lastError,
    };
  }

  /**
   * Cache-first check on profile open: never blocks the HTTP response.
   * Enqueues at most one deduplicated background job if any category is stale.
   */
  async checkAndEnqueueStaleRefresh(
    personId: string,
    jobs?: JobService,
  ): Promise<{ enqueued: boolean; jobId: string | null }> {
    if (!jobs) return { enqueued: false, jobId: null };
    const summary = await this.getSummary(personId);
    if (summary.status === "fresh") {
      return { enqueued: false, jobId: null };
    }
    const jobId = await jobs.enqueue(
      JOB_TYPES.PERSON_ACTIVITY_REFRESH,
      { personId },
      { singletonKey: `person-activity-refresh:${personId}` },
    );
    return { enqueued: true, jobId };
  }

  async requestManualRefresh(
    personId: string,
    jobs: JobService,
    bypassCooldown = false,
  ): Promise<{ jobId: string; throttled: boolean }> {
    const intervals = await this.getIntervals();
    if (!bypassCooldown) {
      const rows = await this.db
        .select({
          lastManual: schema.personEnrichmentState.lastManualRefreshAt,
        })
        .from(schema.personEnrichmentState)
        .where(eq(schema.personEnrichmentState.peopleId, personId));
      const latestManual = rows
        .map((r) => r.lastManual?.getTime() ?? 0)
        .reduce((a, b) => Math.max(a, b), 0);
      if (
        latestManual > 0 &&
        Date.now() - latestManual < intervals.manualCooldownSeconds * 1000
      ) {
        return { jobId: "", throttled: true };
      }
    }

    await this.db
      .update(schema.personEnrichmentState)
      .set({ lastManualRefreshAt: new Date() })
      .where(eq(schema.personEnrichmentState.peopleId, personId));

    const jobId = await jobs.enqueue(
      JOB_TYPES.PERSON_ACTIVITY_REFRESH,
      { personId, force: true },
      { singletonKey: `person-activity-refresh:${personId}` },
    );
    return { jobId, throttled: false };
  }

  /**
   * Executes bounded external enrichment for a single person:
   * - RSS/Atom sources via SSRF-safe feed sync
   * - Upcoming releases via configured provider identifiers (TMDB, Open Library, MusicBrainz, TVmaze)
   * Retains existing cached data on provider failures.
   */
  async refreshPersonActivity(
    personId: string,
    options: { force?: boolean } = {},
  ): Promise<{ newReleases: number; rssAdded: number; errors: string[] }> {
    const person = await this.people.getPersonRow(personId);
    if (!person) return { newReleases: 0, rssAdded: 0, errors: [] };

    const intervals = await this.getIntervals();
    const now = new Date();
    let newReleases = 0;
    let rssAdded = 0;
    const errors: string[] = [];

    // 1. Refresh due RSS/Atom sources
    const sources = await this.db
      .select()
      .from(schema.personActivitySources)
      .where(
        and(
          eq(schema.personActivitySources.peopleId, personId),
          eq(schema.personActivitySources.enabled, true),
        ),
      );
    for (const source of sources) {
      if (
        !options.force &&
        source.nextEligibleAt &&
        source.nextEligibleAt.getTime() > now.getTime()
      ) {
        continue;
      }
      const res = await this.activity.syncActivitySource(source.id);
      rssAdded += res.added;
    }
    await this.recordCategoryState(
      personId,
      "rss_feeds",
      intervals.rssFeedsHours,
      "fresh",
      null,
    );

    // 2. Refresh provider upcoming releases based on known provider identifiers
    const identifiers =
      await this.people.listPersonProviderIdentifiers(personId);
    const idByProvider = new Map(
      identifiers.map((i) => [i.provider, i.identifier]),
    );

    try {
      const tmdbId = idByProvider.get("tmdb");
      if (tmdbId && this.deps.tmdbApiKey) {
        newReleases += await this.fetchTmdbPersonUpcoming(
          personId,
          tmdbId,
          this.deps.tmdbApiKey,
        );
      }
    } catch (err) {
      errors.push(
        `tmdb:${redactFeedError(err instanceof Error ? err.message : "failed")}`,
      );
    }

    try {
      const olId =
        idByProvider.get("openlibrary") ?? idByProvider.get("open-library");
      if (olId) {
        newReleases += await this.fetchOpenLibraryAuthorWorks(personId, olId);
      }
    } catch (err) {
      errors.push(
        `openlibrary:${redactFeedError(err instanceof Error ? err.message : "failed")}`,
      );
    }

    try {
      const mbId = idByProvider.get("musicbrainz");
      if (mbId) {
        newReleases += await this.fetchMusicBrainzArtistUpcoming(
          personId,
          mbId,
        );
      }
    } catch (err) {
      errors.push(
        `musicbrainz:${redactFeedError(err instanceof Error ? err.message : "failed")}`,
      );
    }

    try {
      const tvMazeId = idByProvider.get("tvmaze");
      if (tvMazeId) {
        newReleases += await this.fetchTvMazePersonCredits(personId, tvMazeId);
      }
    } catch (err) {
      errors.push(
        `tvmaze:${redactFeedError(err instanceof Error ? err.message : "failed")}`,
      );
    }

    await this.recordCategoryState(
      personId,
      "upcoming_releases",
      intervals.upcomingReleasesHours,
      errors.length > 0 ? "error" : "fresh",
      errors.length > 0 ? errors.join("; ").slice(0, 500) : null,
    );

    if (newReleases > 0 && this.deps.events) {
      await this.deps.events.publish("person.upcoming_release", {
        personId,
        personSlug: person.slug,
        personName: person.name,
        newReleases,
      });
    }

    return { newReleases, rssAdded, errors };
  }

  /**
   * Sweep ONLY People who are actively followed (`user_release_tracks`),
   * leaving unfollowed People with zero idle background workload.
   */
  async sweepFollowedPeople(
    jobs: JobService,
    limit = 25,
  ): Promise<{ enqueued: number }> {
    const now = new Date();
    const rows = await this.db
      .selectDistinct({ peopleId: schema.userReleaseTracks.subjectId })
      .from(schema.userReleaseTracks)
      .leftJoin(
        schema.personEnrichmentState,
        and(
          eq(
            schema.personEnrichmentState.peopleId,
            schema.userReleaseTracks.subjectId,
          ),
          eq(schema.personEnrichmentState.category, "upcoming_releases"),
        ),
      )
      .where(
        and(
          eq(schema.userReleaseTracks.subjectType, "person"),
          or(
            isNull(schema.personEnrichmentState.id),
            lte(schema.personEnrichmentState.staleAfterAt, now),
          ),
        ),
      )
      .limit(limit);

    let enqueued = 0;
    for (const row of rows) {
      await jobs.enqueue(
        JOB_TYPES.PERSON_ACTIVITY_REFRESH,
        { personId: row.peopleId },
        { singletonKey: `person-activity-refresh:${row.peopleId}` },
      );
      enqueued++;
    }
    return { enqueued };
  }

  private async recordCategoryState(
    personId: string,
    category: EnrichmentCategory,
    ttlHours: number,
    status: "fresh" | "error",
    error: string | null,
  ): Promise<void> {
    const now = new Date();
    const staleAfterAt = new Date(now.getTime() + ttlHours * 3600_000);
    await this.db
      .insert(schema.personEnrichmentState)
      .values({
        id: randomUUID(),
        peopleId: personId,
        category,
        lastCheckedAt: now,
        lastSucceededAt: status === "fresh" ? now : null,
        staleAfterAt,
        lastStatus: status,
        lastError: error,
      })
      .onConflictDoUpdate({
        target: [
          schema.personEnrichmentState.peopleId,
          schema.personEnrichmentState.category,
        ],
        set: {
          lastCheckedAt: now,
          ...(status === "fresh" ? { lastSucceededAt: now } : {}),
          staleAfterAt,
          lastStatus: status,
          lastError: error,
        },
      });
  }

  private async fetchTmdbPersonUpcoming(
    personId: string,
    tmdbId: string,
    apiKey: string,
  ): Promise<number> {
    const qs = new URLSearchParams({ append_to_response: "combined_credits" });
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "Feylore/1.0",
    };
    if (apiKey.includes(".") || apiKey.length > 40) {
      headers.Authorization = `Bearer ${apiKey}`;
    } else {
      qs.set("api_key", apiKey);
    }
    const data = await this.fetchProviderJson<{
      combined_credits?: {
        cast?: Array<{
          id: number;
          media_type: "movie" | "tv";
          title?: string;
          name?: string;
          release_date?: string;
          first_air_date?: string;
          character?: string;
        }>;
        crew?: Array<{
          id: number;
          media_type: "movie" | "tv";
          title?: string;
          name?: string;
          release_date?: string;
          first_air_date?: string;
          job?: string;
          department?: string;
        }>;
      };
    }>(
      "tmdb",
      `https://api.themoviedb.org/3/person/${encodeURIComponent(tmdbId)}?${qs.toString()}`,
      {
        headers,
      },
    );

    const today = new Date().toISOString().slice(0, 10);
    let created = 0;

    for (const c of data.combined_credits?.cast ?? []) {
      const dateStr = c.release_date ?? c.first_air_date ?? "";
      const title = c.title ?? c.name;
      if (!title || (dateStr && dateStr < today)) continue;
      if (!dateStr) continue;
      const domain = c.media_type === "tv" ? "tvShow" : "movie";
      const res = await this.activity.upsertExternalRelease({
        identityNamespace: "tmdb",
        identityKey: `${c.media_type}:${c.id}`,
        mediaDomain: domain,
        title,
        sourceKey: "tmdb",
        rawDate: dateStr,
        url: `https://www.themoviedb.org/${c.media_type}/${c.id}`,
        credits: [
          { peopleId: personId, role: "actor", character: c.character },
        ],
      });
      if (res.isNew) created++;
    }

    for (const c of data.combined_credits?.crew ?? []) {
      const dateStr = c.release_date ?? c.first_air_date ?? "";
      const title = c.title ?? c.name;
      if (!title || !dateStr || dateStr < today) continue;
      const domain = c.media_type === "tv" ? "tvShow" : "movie";
      const res = await this.activity.upsertExternalRelease({
        identityNamespace: "tmdb",
        identityKey: `${c.media_type}:${c.id}`,
        mediaDomain: domain,
        title,
        sourceKey: "tmdb",
        rawDate: dateStr,
        url: `https://www.themoviedb.org/${c.media_type}/${c.id}`,
        credits: [
          {
            peopleId: personId,
            role: c.job ?? "crew",
            department: c.department,
          },
        ],
      });
      if (res.isNew) created++;
    }

    return created;
  }

  private async fetchOpenLibraryAuthorWorks(
    personId: string,
    olid: string,
  ): Promise<number> {
    const cleanId = olid.replace(/^\/authors\//, "");
    const data = await this.fetchProviderJson<{
      entries?: Array<{
        key: string;
        title?: string;
        first_publish_date?: string;
      }>;
    }>(
      "open-library",
      `https://openlibrary.org/authors/${encodeURIComponent(cleanId)}/works.json?limit=25`,
      { headers: { Accept: "application/json", "User-Agent": "Feylore/1.0" } },
    );

    const currentYear = String(new Date().getUTCFullYear());
    let created = 0;
    for (const entry of data.entries ?? []) {
      if (!entry.title || !entry.first_publish_date) continue;
      if (entry.first_publish_date.slice(0, 4) < currentYear) continue;
      const res = await this.activity.upsertExternalRelease({
        identityNamespace: "openlibrary",
        identityKey: entry.key,
        mediaDomain: "book",
        title: entry.title,
        sourceKey: "open-library",
        rawDate: entry.first_publish_date,
        url: `https://openlibrary.org${entry.key}`,
        credits: [{ peopleId: personId, role: "author" }],
      });
      if (res.isNew) created++;
    }
    return created;
  }

  private async fetchMusicBrainzArtistUpcoming(
    personId: string,
    mbid: string,
  ): Promise<number> {
    const data = await this.fetchProviderJson<{
      "release-groups"?: Array<{
        id: string;
        title?: string;
        "first-release-date"?: string;
      }>;
    }>(
      "musicbrainz",
      `https://musicbrainz.org/ws/2/release-group?artist=${encodeURIComponent(mbid)}&fmt=json&limit=25`,
      {
        headers: {
          Accept: "application/json",
          "User-Agent": "Feylore/1.0 (https://feylore.app)",
        },
      },
    );
    const today = new Date().toISOString().slice(0, 10);
    let created = 0;
    for (const rg of data["release-groups"] ?? []) {
      const dateStr = rg["first-release-date"] ?? "";
      if (!rg.title || !dateStr || dateStr < today.slice(0, 4)) continue;
      const res = await this.activity.upsertExternalRelease({
        identityNamespace: "musicbrainz",
        identityKey: `rg:${rg.id}`,
        mediaDomain: "music",
        title: rg.title,
        sourceKey: "musicbrainz",
        rawDate: dateStr,
        url: `https://musicbrainz.org/release-group/${rg.id}`,
        credits: [{ peopleId: personId, role: "primary_artist" }],
      });
      if (res.isNew) created++;
    }
    return created;
  }

  private async fetchTvMazePersonCredits(
    personId: string,
    tvMazePersonId: string,
  ): Promise<number> {
    const data = await this.fetchProviderJson<
      Array<{
        _embedded?: {
          show?: {
            id: number;
            name?: string;
            premiered?: string;
            url?: string;
          };
        };
      }>
    >(
      "tvmaze",
      `https://api.tvmaze.com/people/${encodeURIComponent(tvMazePersonId)}/castcredits?embed=show`,
      { headers: { Accept: "application/json", "User-Agent": "Feylore/1.0" } },
    );
    const today = new Date().toISOString().slice(0, 10);
    let created = 0;
    for (const credit of data ?? []) {
      const show = credit._embedded?.show;
      if (!show?.name || !show.premiered || show.premiered < today) continue;
      const res = await this.activity.upsertExternalRelease({
        identityNamespace: "tvmaze",
        identityKey: `show:${show.id}`,
        mediaDomain: "tvShow",
        title: show.name,
        sourceKey: "tvmaze",
        rawDate: show.premiered,
        url: show.url ?? null,
        credits: [{ peopleId: personId, role: "actor" }],
      });
      if (res.isNew) created++;
    }
    return created;
  }
}

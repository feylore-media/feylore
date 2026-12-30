import {
  eq,
  and,
  or,
  ne,
  inArray,
  asc,
  count,
  countDistinct,
  sql,
  ilike,
  isNull,
  type SQL,
} from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import {
  generateUniquePeopleId,
  allocatePeopleCanonicalSlug,
} from "./identity.js";
import type {
  PeopleListQuery,
  PeopleEntityCard,
  PeopleEntityProfile,
  PeoplePaginatedResponse,
  PeopleCreditItem,
  PeopleRelationshipItem,
  PeopleEntityType,
  PersonLink,
  PersonLinkKind,
} from "../../../shared/people.js";
import type { PersonLinkEditorRow } from "../../../shared/person-metadata-editor.js";
import type { CanonicalFieldId } from "../../../shared/metadata-fields.js";
import type { MetadataProvenanceOrigin } from "../../../shared/metadata-provenance.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";
import { PERSON_COLUMN_BY_FIELD } from "./person-canonical.js";
import type { AuthUser } from "../authorization/service.js";
import type { MediaModuleId } from "../../../shared/media-modules.js";
import {
  classifyCredit,
  mediaFilterToTargetTypes,
  roleCategoryLabel,
} from "../../../shared/people-roles.js";
import {
  accessibleCreditTargetSql,
  getViewerAllowedTargetTypes,
} from "./visibility.js";
import type { DatePrecision } from "../../../shared/upcoming.js";

const BOOK_PEOPLE_ROLES = ["author", "illustrator", "contributor"];
const AUDIOBOOK_PEOPLE_ROLES = ["author", "narrator"];
const MOVIE_PEOPLE_ROLES = ["actor", "director", "writer", "producer", "cast"];
const TV_PEOPLE_ROLES = ["actor", "director", "writer", "producer", "cast"];
const PODCAST_PEOPLE_ROLES = ["host", "cast", "guest"];
const MUSIC_PEOPLE_ROLES = ["artist", "performer", "producer", "composer"];
const COMIC_PEOPLE_ROLES = [
  "writer",
  "penciller",
  "inker",
  "colorist",
  "letterer",
  "coverartist",
  "editor",
  "translator",
  "artist",
  "creator",
];

const TARGET_TYPE_ROLES: Record<string, string[]> = {
  book: BOOK_PEOPLE_ROLES,
  comic: COMIC_PEOPLE_ROLES,
  audiobook: AUDIOBOOK_PEOPLE_ROLES,
  movie: MOVIE_PEOPLE_ROLES,
  tvShow: TV_PEOPLE_ROLES,
  podcast: PODCAST_PEOPLE_ROLES,
  album: MUSIC_PEOPLE_ROLES,
  track: MUSIC_PEOPLE_ROLES,
};

function deriveRoleLabels(
  creditCounts: Map<string, Map<string, number>>,
  peopleId: string,
): string[] {
  const byType = creditCounts.get(peopleId);
  if (!byType) return [];

  const labels: string[] = [];
  if ((byType.get("book") ?? 0) > 0) labels.push("Author");
  if ((byType.get("audiobook") ?? 0) > 0) labels.push("Narrator");
  if ((byType.get("movie") ?? 0) + (byType.get("tvShow") ?? 0) > 0)
    labels.push("Actor");
  if ((byType.get("album") ?? 0) > 0) labels.push("Artist");
  if ((byType.get("podcast") ?? 0) > 0) labels.push("Podcast");
  if ((byType.get("comic") ?? 0) > 0) labels.push("Comics");

  return labels.length > 0 ? labels : ["Contributor"];
}

export class PeopleService {
  constructor(private readonly db: Database) {}

  async listPeople(
    query: PeopleListQuery,
    viewer?: { user: AuthUser; enabledModules: readonly MediaModuleId[] },
  ): Promise<PeoplePaginatedResponse> {
    const {
      page,
      size,
      scope,
      sort,
      letter,
      q,
      entityType,
      media,
      roles,
      includeGroups,
      excludeGroups,
      relationship,
      activity,
      metadata,
    } = query;

    const allowedTargetTypes = viewer
      ? getViewerAllowedTargetTypes(viewer.user, viewer.enabledModules)
      : null;

    if (allowedTargetTypes && allowedTargetTypes.length === 0) {
      return {
        items: [],
        pagination: { page, size, total: 0, totalPages: 0 },
        availableLetters: [],
      };
    }

    const viewerId = viewer?.user.id ?? null;

    // Build credit-level predicates shared across directory filters
    const creditFilters: SQL[] = [];
    if (allowedTargetTypes) {
      creditFilters.push(
        inArray(schema.personCredits.targetType, allowedTargetTypes),
      );
    }
    if (viewerId) {
      creditFilters.push(
        accessibleCreditTargetSql(
          viewerId,
          schema.personCredits.targetType,
          schema.personCredits.targetId,
        ),
      );
    }
    if (media && media.length > 0) {
      const targetTypes = media.flatMap(mediaFilterToTargetTypes);
      const effectiveTypes = allowedTargetTypes
        ? targetTypes.filter((t) => allowedTargetTypes.includes(t))
        : targetTypes;
      if (effectiveTypes.length === 0) {
        return {
          items: [],
          pagination: { page, size, total: 0, totalPages: 0 },
          availableLetters: [],
        };
      }
      creditFilters.push(
        inArray(schema.personCredits.targetType, effectiveTypes),
      );
    }
    if (roles && roles.length > 0) {
      creditFilters.push(inArray(schema.personCredits.roleCategory, roles));
    }
    if (includeGroups && includeGroups.length > 0) {
      creditFilters.push(
        inArray(schema.personCredits.creditGroup, includeGroups),
      );
    }
    if (excludeGroups && excludeGroups.length > 0) {
      creditFilters.push(
        sql`(${schema.personCredits.creditGroup} IS NULL OR ${schema.personCredits.creditGroup} NOT IN (${sql.join(
          excludeGroups.map((g) => sql`${g}`),
          sql`, `,
        )}))`,
      );
    }

    const conditions: SQL[] = [];

    if (entityType) {
      conditions.push(eq(schema.people.entityType, entityType));
    }
    if (letter) {
      conditions.push(ilike(schema.people.sortName, `${letter}%`));
    }
    if (q) {
      const pattern = `%${q}%`;
      conditions.push(
        sql`(${schema.people.name} ILIKE ${pattern} OR ${schema.people.sortName} ILIKE ${pattern} OR EXISTS (SELECT 1 FROM unnest(${schema.people.alternateNames}) a WHERE a ILIKE ${pattern}))`,
      );
    }

    if (scope === "favorites" && viewerId) {
      conditions.push(
        sql`EXISTS (SELECT 1 FROM user_favorites uf WHERE uf.user_id = ${viewerId} AND uf.subject_type = 'person' AND uf.subject_id = ${schema.people.id})`,
      );
    } else if (scope === "following" && viewerId) {
      conditions.push(
        sql`EXISTS (SELECT 1 FROM user_release_tracks urt WHERE urt.user_id = ${viewerId} AND urt.subject_type = 'person' AND urt.subject_id = ${schema.people.id})`,
      );
    } else if (scope === "upcoming") {
      const today = new Date().toISOString().slice(0, 10);
      conditions.push(
        sql`(
          EXISTS (
            SELECT 1 FROM external_release_credits erc
            JOIN external_releases er ON er.id = erc.external_release_id
            WHERE erc.people_id = ${schema.people.id}
              AND er.status <> 'cancelled'
              AND (er.release_bucket IS NULL OR er.release_bucket >= ${today.slice(0, 7)})
          )
          OR EXISTS (
            SELECT 1 FROM person_activity_items pai
            WHERE pai.people_id = ${schema.people.id}
              AND pai.activity_type IN ('public_appearance', 'performance', 'publication', 'screen_release', 'music_release', 'podcast_appearance')
              AND pai.status <> 'cancelled'
              AND pai.status <> 'completed'
              AND (pai.release_bucket IS NULL OR pai.release_bucket >= ${today.slice(0, 7)})
          )
        )`,
      );
    }

    // For non-favorites/following scopes or when media/role/group filters are active,
    // require matching accessible credits so incidental/unauthorized people don't leak.
    const hasCreditSpecificFilter = Boolean(
      (media && media.length > 0) ||
      (roles && roles.length > 0) ||
      (includeGroups && includeGroups.length > 0) ||
      (excludeGroups && excludeGroups.length > 0),
    );
    if (hasCreditSpecificFilter || (viewerId && scope === "all")) {
      const creditCond =
        creditFilters.length > 0 ? and(...creditFilters) : sql`true`;
      conditions.push(
        sql`EXISTS (SELECT 1 FROM person_credits WHERE person_credits.people_id = ${schema.people.id} AND ${creditCond})`,
      );
    }

    if (relationship && viewerId) {
      if (relationship === "owned") {
        conditions.push(
          sql`EXISTS (
            SELECT 1 FROM person_credits pc
            JOIN physical_holdings ph ON ph.user_id = ${viewerId} AND ph.work_type = pc.target_type AND ph.work_id = pc.target_id
            WHERE pc.people_id = ${schema.people.id}
          )`,
        );
      } else if (relationship === "consumed") {
        conditions.push(
          sql`EXISTS (
            SELECT 1 FROM person_credits pc
            JOIN reading_progress rp ON rp.user_id = ${viewerId} AND rp.work_type = pc.target_type AND rp.work_id = pc.target_id AND rp.status = 'finished'
            WHERE pc.people_id = ${schema.people.id}
          )`,
        );
      } else if (relationship === "wishlisted") {
        conditions.push(
          sql`EXISTS (
            SELECT 1 FROM person_credits pc
            JOIN user_planned_items upi ON upi.user_id = ${viewerId} AND upi.subject_type = pc.target_type AND upi.subject_id = pc.target_id AND upi.intent = 'acquisition_wishlist'
            WHERE pc.people_id = ${schema.people.id}
          )`,
        );
      } else if (relationship === "credited") {
        conditions.push(
          sql`EXISTS (SELECT 1 FROM person_credits pc WHERE pc.people_id = ${schema.people.id})`,
        );
      }
    }

    if (activity) {
      const todayBucket = new Date().toISOString().slice(0, 7);
      if (activity === "upcoming_releases") {
        conditions.push(
          sql`EXISTS (
            SELECT 1 FROM external_release_credits erc
            JOIN external_releases er ON er.id = erc.external_release_id
            WHERE erc.people_id = ${schema.people.id}
              AND er.status <> 'cancelled'
              AND (er.release_bucket IS NULL OR er.release_bucket >= ${todayBucket})
          )`,
        );
      } else if (activity === "upcoming_events") {
        conditions.push(
          sql`EXISTS (
            SELECT 1 FROM person_activity_items pai
            WHERE pai.people_id = ${schema.people.id}
              AND pai.activity_type IN ('public_appearance', 'performance')
              AND pai.status NOT IN ('cancelled', 'completed')
              AND (pai.release_bucket IS NULL OR pai.release_bucket >= ${todayBucket})
          )`,
        );
      } else if (activity === "recent_releases") {
        const thirtyDaysAgo = new Date(Date.now() - 30 * 86400_000);
        conditions.push(
          sql`EXISTS (
            SELECT 1 FROM person_activity_items pai
            WHERE pai.people_id = ${schema.people.id}
              AND pai.verified_at >= ${thirtyDaysAgo}
          )`,
        );
      }
    }

    if (metadata === "missing_photo") {
      conditions.push(isNull(schema.people.photoFileId));
    } else if (metadata === "missing_bio") {
      conditions.push(
        sql`(${schema.people.bio} IS NULL OR length(trim(${schema.people.bio})) = 0)`,
      );
    } else if (metadata === "unresolved_identity") {
      conditions.push(
        sql`NOT EXISTS (SELECT 1 FROM person_provider_identifiers ppi WHERE ppi.people_id = ${schema.people.id})`,
      );
    }

    const where = conditions.length > 0 ? and(...conditions) : undefined;

    const [{ total }] = await this.db
      .select({ total: count() })
      .from(schema.people)
      .where(where);

    const accessibleCountExpr = viewerId
      ? sql<number>`(SELECT count(DISTINCT (pc.target_type, pc.target_id)) FROM person_credits pc WHERE pc.people_id = ${schema.people.id} AND ${accessibleCreditTargetSql(viewerId, sql`pc.target_type`, sql`pc.target_id`)})`
      : sql<number>`(SELECT count(DISTINCT (pc.target_type, pc.target_id)) FROM person_credits pc WHERE pc.people_id = ${schema.people.id})`;

    const orderByExpr = (() => {
      switch (sort) {
        case "za":
          return [sql`${schema.people.sortName} DESC`, asc(schema.people.id)];
        case "most_works":
          return [
            sql`${accessibleCountExpr} DESC`,
            asc(schema.people.sortName),
            asc(schema.people.id),
          ];
        case "most_consumed":
          return viewerId
            ? [
                sql`(SELECT count(DISTINCT (rp.work_type, rp.work_id)) FROM person_credits pc JOIN reading_progress rp ON rp.user_id = ${viewerId} AND rp.work_type = pc.target_type AND rp.work_id = pc.target_id AND rp.status = 'finished' WHERE pc.people_id = ${schema.people.id}) DESC`,
                asc(schema.people.sortName),
              ]
            : [asc(schema.people.sortName), asc(schema.people.id)];
        case "recently_added":
          return [sql`${schema.people.createdAt} DESC`, asc(schema.people.id)];
        case "upcoming_release":
          return [
            sql`(SELECT min(er.release_bucket) FROM external_release_credits erc JOIN external_releases er ON er.id = erc.external_release_id WHERE erc.people_id = ${schema.people.id} AND er.release_bucket IS NOT NULL AND er.status <> 'cancelled') ASC NULLS LAST`,
            asc(schema.people.sortName),
          ];
        case "upcoming_event":
          return [
            sql`(SELECT min(pai.release_bucket) FROM person_activity_items pai WHERE pai.people_id = ${schema.people.id} AND pai.activity_type IN ('public_appearance', 'performance') AND pai.release_bucket IS NOT NULL AND pai.status NOT IN ('cancelled', 'completed')) ASC NULLS LAST`,
            asc(schema.people.sortName),
          ];
        case "recent_activity":
          return [
            sql`(SELECT max(coalesce(pai.published_at, pai.verified_at)) FROM person_activity_items pai WHERE pai.people_id = ${schema.people.id}) DESC NULLS LAST`,
            asc(schema.people.sortName),
          ];
        case "recently_favorited":
          return viewerId
            ? [
                sql`(SELECT uf.created_at FROM user_favorites uf WHERE uf.user_id = ${viewerId} AND uf.subject_type = 'person' AND uf.subject_id = ${schema.people.id}) DESC NULLS LAST`,
                asc(schema.people.sortName),
              ]
            : [asc(schema.people.sortName), asc(schema.people.id)];
        case "az":
        default:
          return [asc(schema.people.sortName), asc(schema.people.id)];
      }
    })();

    const peopleRows = await this.db
      .select({
        id: schema.people.id,
        slug: schema.people.slug,
        name: schema.people.name,
        sortName: schema.people.sortName,
        entityType: schema.people.entityType,
        photoFileId: schema.people.photoFileId,
      })
      .from(schema.people)
      .where(where)
      .orderBy(...orderByExpr)
      .limit(size)
      .offset((page - 1) * size);

    const peopleIds = peopleRows.map((p) => p.id);

    const creditCounts = new Map<string, Map<string, number>>();
    const roleCategoryCounts = new Map<string, Map<string, number>>();
    const upcomingMap = new Map<string, PeopleEntityCard["nextWork"]>();
    const favoriteIds = new Set<string>();
    const trackedIds = new Set<string>();

    if (peopleIds.length > 0) {
      const batchCreditWhere = and(
        inArray(schema.personCredits.peopleId, peopleIds),
        allowedTargetTypes
          ? inArray(schema.personCredits.targetType, allowedTargetTypes)
          : undefined,
        viewerId
          ? accessibleCreditTargetSql(
              viewerId,
              schema.personCredits.targetType,
              schema.personCredits.targetId,
            )
          : undefined,
      );

      const [creditRows, roleRows, extUpcomingRows, favRows, trackRows] =
        await Promise.all([
          this.db
            .select({
              peopleId: schema.personCredits.peopleId,
              targetType: schema.personCredits.targetType,
              cnt: countDistinct(schema.personCredits.targetId),
            })
            .from(schema.personCredits)
            .where(batchCreditWhere)
            .groupBy(
              schema.personCredits.peopleId,
              schema.personCredits.targetType,
            ),
          this.db
            .select({
              peopleId: schema.personCredits.peopleId,
              roleCategory: schema.personCredits.roleCategory,
              cnt: count(),
            })
            .from(schema.personCredits)
            .where(batchCreditWhere)
            .groupBy(
              schema.personCredits.peopleId,
              schema.personCredits.roleCategory,
            ),
          this.db
            .select({
              peopleId: schema.externalReleaseCredits.peopleId,
              title: schema.externalReleases.title,
              releaseDate: schema.externalReleases.releaseDate,
              releaseBucket: schema.externalReleases.releaseBucket,
              releaseWindowLabel: schema.externalReleases.releaseWindowLabel,
              datePrecision: schema.externalReleases.datePrecision,
              mediaDomain: schema.externalReleases.mediaDomain,
            })
            .from(schema.externalReleaseCredits)
            .innerJoin(
              schema.externalReleases,
              eq(
                schema.externalReleaseCredits.externalReleaseId,
                schema.externalReleases.id,
              ),
            )
            .where(
              and(
                inArray(schema.externalReleaseCredits.peopleId, peopleIds),
                ne(schema.externalReleases.status, "cancelled"),
                sql`(${schema.externalReleases.releaseBucket} IS NULL OR ${schema.externalReleases.releaseBucket} >= ${new Date().toISOString().slice(0, 7)})`,
              ),
            )
            .orderBy(asc(schema.externalReleases.releaseBucket)),
          viewerId
            ? this.db
                .select({ subjectId: schema.userFavorites.subjectId })
                .from(schema.userFavorites)
                .where(
                  and(
                    eq(schema.userFavorites.userId, viewerId),
                    eq(schema.userFavorites.subjectType, "person"),
                    inArray(schema.userFavorites.subjectId, peopleIds),
                  ),
                )
            : Promise.resolve([]),
          viewerId
            ? this.db
                .select({ subjectId: schema.userReleaseTracks.subjectId })
                .from(schema.userReleaseTracks)
                .where(
                  and(
                    eq(schema.userReleaseTracks.userId, viewerId),
                    eq(schema.userReleaseTracks.subjectType, "person"),
                    inArray(schema.userReleaseTracks.subjectId, peopleIds),
                  ),
                )
            : Promise.resolve([]),
        ]);

      for (const row of creditRows) {
        let byType = creditCounts.get(row.peopleId);
        if (!byType) {
          byType = new Map();
          creditCounts.set(row.peopleId, byType);
        }
        byType.set(row.targetType, row.cnt);
      }

      for (const row of roleRows) {
        let byCat = roleCategoryCounts.get(row.peopleId);
        if (!byCat) {
          byCat = new Map();
          roleCategoryCounts.set(row.peopleId, byCat);
        }
        byCat.set(row.roleCategory, row.cnt);
      }

      for (const row of extUpcomingRows) {
        if (!upcomingMap.has(row.peopleId)) {
          upcomingMap.set(row.peopleId, {
            title: row.title,
            date:
              row.releaseWindowLabel ??
              row.releaseDate ??
              row.releaseBucket ??
              "",
            targetType: row.mediaDomain,
            slug: null,
            isExternal: true,
            datePrecision: row.datePrecision as DatePrecision,
          });
        }
      }

      for (const r of favRows) favoriteIds.add(r.subjectId);
      for (const r of trackRows) trackedIds.add(r.subjectId);
    }

    // Compute available letters ignoring the active `letter` filter; skip full 100k scan on huge unfiltered directories
    let availableLetters: string[];
    if (scope === "all" && total > 5000 && !q) {
      availableLetters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
    } else {
      const letterConditions = conditions.filter((_, idx) => {
        if (!letter) return true;
        const expectedOffset = entityType ? 1 : 0;
        return idx !== expectedOffset;
      });
      const availableLettersRows = await this.db
        .select({
          letter: sql<string>`upper(left(${schema.people.sortName}, 1))`,
        })
        .from(schema.people)
        .where(
          letterConditions.length > 0 ? and(...letterConditions) : undefined,
        )
        .groupBy(sql`upper(left(${schema.people.sortName}, 1))`)
        .orderBy(sql`upper(left(${schema.people.sortName}, 1))`);
      availableLetters = availableLettersRows.map((r) => r.letter);
    }

    const items: PeopleEntityCard[] = peopleRows.map((p) => {
      const countsMap = creditCounts.get(p.id);
      const accessibleWorksCount = countsMap
        ? [...countsMap.values()].reduce((acc, n) => acc + n, 0)
        : 0;
      return {
        id: p.id,
        slug: p.slug,
        name: p.name,
        entityType: p.entityType as PeopleEntityType,
        photoFileId: p.photoFileId,
        roleLabels: deriveRoleLabelsFromCategories(
          roleCategoryCounts.get(p.id),
          countsMap,
        ),
        creditCounts: countsMap ? Object.fromEntries(countsMap) : undefined,
        accessibleWorksCount,
        favorite: viewerId ? favoriteIds.has(p.id) : undefined,
        tracked: viewerId ? trackedIds.has(p.id) : undefined,
        nextWork: upcomingMap.get(p.id) ?? null,
      };
    });

    return {
      items,
      pagination: {
        page,
        size,
        total,
        totalPages: Math.ceil(total / size),
      },
      availableLetters,
    };
  }

  async getProfile(
    slug: string,
    viewerOrUserId?: string | AuthUser,
    enabledModules?: readonly MediaModuleId[],
  ): Promise<PeopleEntityProfile> {
    const person = await this.db.query.people.findFirst({
      where: eq(schema.people.slug, slug),
    });
    if (!person) return null as unknown as PeopleEntityProfile;

    const userId =
      typeof viewerOrUserId === "string" ? viewerOrUserId : viewerOrUserId?.id;
    const allowedTargetTypes =
      typeof viewerOrUserId === "object" && viewerOrUserId && enabledModules
        ? getViewerAllowedTargetTypes(viewerOrUserId, enabledModules)
        : null;

    const [relationshipRows, linkRows] = await Promise.all([
      this.db
        .select({
          relatedPeopleId: schema.personRelationships.relatedPeopleId,
          relatedName: schema.people.name,
          relatedSlug: schema.people.slug,
          relatedEntityType: schema.people.entityType,
          relatedPhotoFileId: schema.people.photoFileId,
          relationshipType: schema.personRelationships.relationshipType,
          sortOrder: schema.personRelationships.sortOrder,
        })
        .from(schema.personRelationships)
        .innerJoin(
          schema.people,
          eq(schema.personRelationships.relatedPeopleId, schema.people.id),
        )
        .where(eq(schema.personRelationships.peopleId, person.id))
        .orderBy(asc(schema.personRelationships.sortOrder)),

      this.db
        .select()
        .from(schema.personLinks)
        .where(eq(schema.personLinks.peopleId, person.id))
        .orderBy(asc(schema.personLinks.sortOrder)),
    ]);

    const credits = await this.buildCreditItems(
      person.id,
      userId,
      allowedTargetTypes,
    );

    const creditCounts: Record<string, number> = {};
    for (const credit of credits) {
      creditCounts[credit.targetType] =
        (creditCounts[credit.targetType] ?? 0) + 1;
    }

    const relationships: PeopleRelationshipItem[] = relationshipRows.map(
      (r) => ({
        relatedPeopleId: r.relatedPeopleId,
        relatedName: r.relatedName,
        relatedSlug: r.relatedSlug,
        relatedEntityType: r.relatedEntityType as PeopleEntityType,
        relatedPhotoFileId: r.relatedPhotoFileId,
        relationshipType: r.relationshipType,
        sortOrder: r.sortOrder ?? 0,
      }),
    );

    const links: PersonLink[] = linkRows.map((r) => ({
      id: r.id,
      kind: (r.kind ?? "other") as PersonLinkKind,
      label: r.label,
      url: r.url,
      sortOrder: r.sortOrder ?? 0,
      sourceLabel: provenanceSourceLabel(r.provenance),
    }));

    return {
      id: person.id,
      slug: person.slug,
      entityType: person.entityType as PeopleEntityType,
      name: person.name,
      sortName: person.sortName,
      alternateNames: person.alternateNames ?? [],
      bio: person.bio,
      pronouns: person.pronouns,
      personalUrl: person.personalUrl,
      birthDate: person.birthDate,
      deathDate: person.deathDate,
      birthPlace: person.birthPlace,
      deathPlace: person.deathPlace,
      photoFileId: person.photoFileId,
      creditCounts,
      links,
      credits,
      relationships,
    };
  }

  private async buildCreditItems(
    personId: string,
    userId?: string,
    allowedTargetTypes: string[] | null = null,
  ): Promise<PeopleCreditItem[]> {
    if (allowedTargetTypes && allowedTargetTypes.length === 0) return [];

    const creditRows = await this.db
      .select({
        id: schema.personCredits.id,
        targetType: schema.personCredits.targetType,
        targetId: schema.personCredits.targetId,
        role: schema.personCredits.role,
        roleCategory: schema.personCredits.roleCategory,
        creditGroup: schema.personCredits.creditGroup,
        department: schema.personCredits.department,
        isPrincipal: schema.personCredits.isPrincipal,
        character: schema.personCredits.character,
        sortOrder: schema.personCredits.sortOrder,
        bookTitle: schema.books.title,
        bookSlug: schema.books.slug,
        bookCoverFileId: schema.books.coverFileId,
        audiobookTitle: schema.audiobooks.title,
        audiobookSlug: schema.audiobooks.slug,
        audiobookCoverFileId: schema.audiobooks.coverFileId,
        movieTitle: schema.movies.title,
        movieSlug: schema.movies.slug,
        movieCoverFileId: schema.movies.coverFileId,
        movieReleaseDate: schema.movies.releaseDate,
        tvTitle: schema.tvShows.title,
        tvSlug: schema.tvShows.slug,
        tvCoverFileId: schema.tvShows.coverFileId,
        tvPremiereDate: schema.tvShows.premiereDate,
        albumTitle: schema.albums.title,
        albumSlug: schema.albums.slug,
        albumCoverFileId: schema.albums.coverFileId,
        albumReleaseDate: schema.albums.releaseDate,
        trackTitle: schema.musicTracks.title,
        trackAlbumId: schema.musicTracks.albumId,
        comicTitle: schema.comics.title,
        comicSlug: schema.comics.slug,
        comicCoverFileId: schema.comics.coverFileId,
        comicReleaseDate: schema.comics.releaseDate,
        podcastTitle: schema.podcastShows.title,
        podcastSlug: schema.podcastShows.slug,
        podcastCoverFileId: schema.podcastShows.coverFileId,
      })
      .from(schema.personCredits)
      .leftJoin(
        schema.books,
        and(
          eq(schema.personCredits.targetType, "book"),
          eq(schema.personCredits.targetId, schema.books.id),
        ),
      )
      .leftJoin(
        schema.audiobooks,
        and(
          eq(schema.personCredits.targetType, "audiobook"),
          eq(schema.personCredits.targetId, schema.audiobooks.id),
        ),
      )
      .leftJoin(
        schema.movies,
        and(
          eq(schema.personCredits.targetType, "movie"),
          eq(schema.personCredits.targetId, schema.movies.id),
        ),
      )
      .leftJoin(
        schema.tvShows,
        and(
          eq(schema.personCredits.targetType, "tvShow"),
          eq(schema.personCredits.targetId, schema.tvShows.id),
        ),
      )
      .leftJoin(
        schema.albums,
        and(
          eq(schema.personCredits.targetType, "album"),
          eq(schema.personCredits.targetId, schema.albums.id),
        ),
      )
      .leftJoin(
        schema.musicTracks,
        and(
          eq(schema.personCredits.targetType, "track"),
          eq(
            sql`${schema.personCredits.targetId}`,
            sql`${schema.musicTracks.id}::text`,
          ),
        ),
      )
      .leftJoin(
        schema.comics,
        and(
          eq(schema.personCredits.targetType, "comic"),
          eq(schema.personCredits.targetId, schema.comics.id),
        ),
      )
      .leftJoin(
        schema.podcastShows,
        and(
          eq(schema.personCredits.targetType, "podcast"),
          eq(schema.personCredits.targetId, schema.podcastShows.id),
        ),
      )
      .where(
        and(
          eq(schema.personCredits.peopleId, personId),
          allowedTargetTypes
            ? inArray(schema.personCredits.targetType, allowedTargetTypes)
            : undefined,
          userId
            ? accessibleCreditTargetSql(
                userId,
                schema.personCredits.targetType,
                schema.personCredits.targetId,
              )
            : undefined,
        ),
      )
      .orderBy(asc(schema.personCredits.sortOrder));

    const bookTargetIds = creditRows
      .filter((r) => r.targetType === "book")
      .map((r) => r.targetId);
    const audiobookTargetIds = creditRows
      .filter((r) => r.targetType === "audiobook")
      .map((r) => r.targetId);
    const comicTargetIds = creditRows
      .filter((r) => r.targetType === "comic")
      .map((r) => r.targetId);

    const [seriesMap, releaseDates] = await Promise.all([
      this.resolveSeriesForTargets(
        bookTargetIds,
        audiobookTargetIds,
        comicTargetIds,
      ),
      this.resolveWorkReleaseDates(bookTargetIds, audiobookTargetIds),
    ]);

    return creditRows.flatMap((row) => {
      const libraryTitle =
        row.bookTitle ??
        row.audiobookTitle ??
        row.movieTitle ??
        row.tvTitle ??
        row.albumTitle ??
        row.trackTitle ??
        row.comicTitle ??
        row.podcastTitle ??
        null;
      if (!libraryTitle) return [];

      const librarySlug =
        row.bookSlug ??
        row.audiobookSlug ??
        row.movieSlug ??
        row.tvSlug ??
        row.albumSlug ??
        row.comicSlug ??
        row.podcastSlug ??
        null;
      const libraryCover =
        row.bookCoverFileId ??
        row.audiobookCoverFileId ??
        row.movieCoverFileId ??
        row.tvCoverFileId ??
        row.albumCoverFileId ??
        row.comicCoverFileId ??
        row.podcastCoverFileId ??
        null;

      let releaseDate: string | null = null;
      if (row.targetType === "book" || row.targetType === "audiobook") {
        releaseDate = releaseDates.get(row.targetId) ?? null;
      } else if (row.targetType === "movie") {
        releaseDate = normalizeReleaseDate(row.movieReleaseDate);
      } else if (row.targetType === "tvShow") {
        releaseDate = normalizeReleaseDate(row.tvPremiereDate);
      } else if (row.targetType === "album") {
        releaseDate = normalizeReleaseDate(row.albumReleaseDate);
      } else if (row.targetType === "comic") {
        releaseDate = normalizeReleaseDate(row.comicReleaseDate);
      }

      const series = seriesMap.get(row.targetId);

      return [
        {
          id: row.id,
          targetType: row.targetType,
          targetId: row.targetId,
          targetSlug: librarySlug,
          targetTitle: libraryTitle,
          targetCoverFileId: libraryCover,
          role: row.role,
          roleCategory: row.roleCategory,
          creditGroup: row.creditGroup,
          department: row.department,
          isPrincipal: row.isPrincipal,
          character: row.character,
          sortOrder: row.sortOrder ?? 0,
          releaseDate,
          seriesName: series?.name ?? null,
          seriesPosition: series?.position ?? null,
        },
      ];
    });
  }

  private async resolveSeriesForTargets(
    bookTargetIds: string[],
    audiobookTargetIds: string[],
    comicTargetIds: string[],
  ): Promise<Map<string, { name: string; position: number | null }>> {
    const [bookSeries, audiobookSeries, comicSeries] = await Promise.all([
      bookTargetIds.length > 0
        ? this.db
            .select({
              targetId: schema.bookSeriesMembers.bookId,
              seriesName: schema.bookSeries.name,
              position: schema.bookSeriesMembers.position,
            })
            .from(schema.bookSeriesMembers)
            .innerJoin(
              schema.bookSeries,
              eq(schema.bookSeriesMembers.seriesId, schema.bookSeries.id),
            )
            .where(inArray(schema.bookSeriesMembers.bookId, bookTargetIds))
        : Promise.resolve([]),
      audiobookTargetIds.length > 0
        ? this.db
            .select({
              targetId: schema.audiobookSeriesMembers.audiobookId,
              seriesName: schema.audiobookSeries.name,
              position: schema.audiobookSeriesMembers.position,
            })
            .from(schema.audiobookSeriesMembers)
            .innerJoin(
              schema.audiobookSeries,
              eq(
                schema.audiobookSeriesMembers.seriesId,
                schema.audiobookSeries.id,
              ),
            )
            .where(
              inArray(
                schema.audiobookSeriesMembers.audiobookId,
                audiobookTargetIds,
              ),
            )
        : Promise.resolve([]),
      comicTargetIds.length > 0
        ? this.db
            .select({
              targetId: schema.comics.id,
              seriesName: schema.comicSeries.title,
              position: schema.comics.issueNumberText,
            })
            .from(schema.comics)
            .innerJoin(
              schema.comicSeries,
              eq(schema.comics.seriesId, schema.comicSeries.id),
            )
            .where(inArray(schema.comics.id, comicTargetIds))
        : Promise.resolve([]),
    ]);

    const seriesByTarget = new Map<
      string,
      { name: string; position: number | null }
    >();
    for (const s of [...bookSeries, ...audiobookSeries, ...comicSeries]) {
      seriesByTarget.set(s.targetId, {
        name: s.seriesName,
        position:
          typeof s.position === "number"
            ? s.position
            : typeof s.position === "string" &&
                /^\d+(?:\.\d+)?$/.test(s.position)
              ? Number(s.position)
              : null,
      });
    }
    return seriesByTarget;
  }

  /** Resolve a release date for book/audiobook credits from provider metadata payloads. */
  private async resolveWorkReleaseDates(
    bookTargetIds: string[],
    audiobookTargetIds: string[],
  ): Promise<Map<string, string>> {
    const targets: Array<{ targetType: string; targetId: string }> = [
      ...bookTargetIds.map((targetId) => ({ targetType: "book", targetId })),
      ...audiobookTargetIds.map((targetId) => ({
        targetType: "audiobook",
        targetId,
      })),
    ];
    if (targets.length === 0) return new Map();

    const ids = [...new Set(targets.map((t) => t.targetId))];
    const typeById = new Map(targets.map((t) => [t.targetId, t.targetType]));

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
      const priority = releaseDatePriority(
        row.subjectType ?? "",
        row.providerKey,
      );
      if (priority < 0) continue;
      const id = row.subjectId ?? "";
      const prev = bestPriority.get(id);
      if (prev === undefined || priority < prev) bestPriority.set(id, priority);
    }

    const chosenPayload = new Map<string, Record<string, unknown>>();
    for (const row of rows) {
      if (
        releaseDatePriority(row.subjectType ?? "", row.providerKey) !==
        bestPriority.get(row.subjectId ?? "")
      ) {
        continue;
      }
      if (!chosenPayload.has(row.subjectId ?? "")) {
        chosenPayload.set(row.subjectId ?? "", row.payload);
      }
    }

    const result = new Map<string, string>();
    for (const [id, payload] of chosenPayload) {
      const targetType = typeById.get(id) ?? "";
      const raw =
        targetType === "audiobook"
          ? payload["releaseDate"]
          : payload["publicationDate"];
      const normalized = normalizeReleaseDate(raw);
      if (normalized) result.set(id, normalized);
    }
    return result;
  }

  async listPeopleByMediaType(
    mediaType: string,
    query: PeopleListQuery,
    role?: string,
    userId?: string,
  ): Promise<PeoplePaginatedResponse> {
    const roles = role ? [role] : (TARGET_TYPE_ROLES[mediaType] ?? []);

    const baseCreditPred =
      roles.length > 0
        ? and(
            eq(schema.personCredits.targetType, mediaType),
            inArray(schema.personCredits.role, roles),
          )
        : eq(schema.personCredits.targetType, mediaType);

    const creditedPeopleIds =
      userId && (mediaType === "book" || mediaType === "comic")
        ? this.db
            .selectDistinct({ peopleId: schema.personCredits.peopleId })
            .from(schema.personCredits)
            .where(
              and(
                baseCreditPred,
                mediaType === "comic"
                  ? sql`(
                    EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'comic' AND lm.target_id = ${schema.personCredits.targetId})
                    OR EXISTS (SELECT 1 FROM physical_holdings ph WHERE ph.user_id = ${userId} AND ph.work_type = 'comic' AND ph.work_id = ${schema.personCredits.targetId})
                  )`
                  : sql`(
                    EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'book' AND lm.target_id = ${schema.personCredits.targetId})
                    OR EXISTS (SELECT 1 FROM physical_holdings ph WHERE ph.user_id = ${userId} AND ph.work_type = 'book' AND ph.work_id = ${schema.personCredits.targetId})
                  )`,
              ),
            )
        : this.db
            .selectDistinct({ peopleId: schema.personCredits.peopleId })
            .from(schema.personCredits)
            .where(baseCreditPred);

    const { page, size, sort, letter, entityType } = query;
    const where = and(
      inArray(schema.people.id, creditedPeopleIds),
      query.q ? ilike(schema.people.name, `%${query.q}%`) : undefined,
      entityType ? eq(schema.people.entityType, entityType) : undefined,
      letter ? ilike(schema.people.sortName, `${letter}%`) : undefined,
    );

    const [{ total }] = await this.db
      .select({ total: count() })
      .from(schema.people)
      .where(where);

    const peopleRows = await this.db
      .select({
        id: schema.people.id,
        slug: schema.people.slug,
        name: schema.people.name,
        sortName: schema.people.sortName,
        entityType: schema.people.entityType,
        photoFileId: schema.people.photoFileId,
      })
      .from(schema.people)
      .where(where)
      .orderBy(
        sort === "az"
          ? asc(schema.people.sortName)
          : sql`${schema.people.sortName} DESC`,
        asc(schema.people.id),
      )
      .limit(size)
      .offset((page - 1) * size);

    const peopleIds = peopleRows.map((p) => p.id);

    let creditCounts = new Map<string, Map<string, number>>();
    if (peopleIds.length > 0) {
      const creditRows = await this.db
        .select({
          peopleId: schema.personCredits.peopleId,
          targetType: schema.personCredits.targetType,
          cnt: countDistinct(schema.personCredits.targetId),
        })
        .from(schema.personCredits)
        .where(inArray(schema.personCredits.peopleId, peopleIds))
        .groupBy(
          schema.personCredits.peopleId,
          schema.personCredits.targetType,
        );

      creditCounts = new Map();
      for (const row of creditRows) {
        let byType = creditCounts.get(row.peopleId);
        if (!byType) {
          byType = new Map();
          creditCounts.set(row.peopleId, byType);
        }
        byType.set(row.targetType, row.cnt);
      }
    }

    const availableLettersRows = await this.db
      .select({
        letter: sql<string>`upper(left(${schema.people.sortName}, 1))`,
      })
      .from(schema.people)
      .where(inArray(schema.people.id, creditedPeopleIds))
      .groupBy(sql`upper(left(${schema.people.sortName}, 1))`)
      .orderBy(sql`upper(left(${schema.people.sortName}, 1))`);

    const items: PeopleEntityCard[] = peopleRows.map((p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      entityType: p.entityType as PeopleEntityType,
      photoFileId: p.photoFileId,
      roleLabels: deriveRoleLabels(creditCounts, p.id),
      creditCounts: Object.fromEntries(creditCounts.get(p.id) ?? []),
      nextWork: null,
    }));

    return {
      items,
      pagination: {
        page,
        size,
        total,
        totalPages: Math.ceil(total / size),
      },
      availableLetters: availableLettersRows.map((r) => r.letter),
    };
  }

  async createPeopleEntity(input: {
    name: string;
    entityType?: PeopleEntityType;
  }): Promise<{ id: string; slug: string }> {
    const id = await generateUniquePeopleId(this.db);
    const slug = await allocatePeopleCanonicalSlug(this.db, input.name);
    if (!slug) throw new Error("Could not generate slug for people entity");

    const sortName = this.deriveSortName(input.name);

    await this.db.insert(schema.people).values({
      id,
      slug,
      entityType: input.entityType ?? "person",
      name: input.name,
      sortName,
    });

    await this.indexPeopleInSearch([
      { id, name: input.name, sortName, alternateNames: [] },
    ]);
    return { id, slug };
  }

  async findOrCreateByName(
    name: string,
    entityType: PeopleEntityType = "person",
  ): Promise<string> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("people_name_required");

    const existing = await this.db
      .select({ id: schema.people.id })
      .from(schema.people)
      .where(
        and(
          sql`lower(${schema.people.name}) = lower(${trimmed})`,
          eq(schema.people.entityType, entityType),
        ),
      )
      .limit(1);
    if (existing[0]) return existing[0].id;

    const { id } = await this.createPeopleEntity({ name: trimmed, entityType });
    return id;
  }

  async ensurePeopleEntity(
    name: string,
    entityType: PeopleEntityType = "person",
  ): Promise<{ id: string; slug: string }> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("people_name_required");

    const existing = await this.db
      .select({ id: schema.people.id, slug: schema.people.slug })
      .from(schema.people)
      .where(
        and(
          sql`lower(${schema.people.name}) = lower(${trimmed})`,
          eq(schema.people.entityType, entityType),
        ),
      )
      .limit(1);
    if (existing[0]) return existing[0];

    return this.createPeopleEntity({ name: trimmed, entityType });
  }

  /** Resolve names to canonical entities and replace a target's credits for the given roles. */
  async syncTargetCredits(
    targetType: string,
    targetId: string,
    entries: Array<{
      name: string;
      role: string;
      character?: string;
      department?: string;
      sortOrder: number;
    }>,
  ): Promise<Map<string, string>> {
    if (entries.length === 0) return new Map();

    const resolved = await this.resolvePeopleBatch(
      entries.map((e) => ({ name: e.name })),
    );

    const roles = [...new Set(entries.map((e) => e.role))];
    await this.db
      .delete(schema.personCredits)
      .where(
        and(
          eq(schema.personCredits.targetType, targetType),
          eq(schema.personCredits.targetId, targetId),
          inArray(schema.personCredits.role, roles),
        ),
      );

    await this.db
      .insert(schema.personCredits)
      .values(
        entries.map((e) => {
          const classification = classifyCredit({
            role: e.role,
            targetType,
            department: e.department,
            sortOrder: e.sortOrder,
          });
          return {
            id: crypto.randomUUID(),
            peopleId: resolved.get(e.name) as string,
            targetType,
            targetId,
            role: e.role,
            roleCategory: classification.roleCategory,
            creditGroup: classification.creditGroup,
            department: e.department ?? null,
            isPrincipal: classification.isPrincipal,
            character: e.character ?? null,
            sortOrder: e.sortOrder,
          };
        }),
      )
      .onConflictDoNothing();

    return resolved;
  }

  async backfillBookAuthors(): Promise<{ processed: number }> {
    const rows = await this.db
      .select({
        id: schema.bookAuthors.id,
        bookId: schema.bookAuthors.bookId,
        name: schema.bookAuthors.name,
        sortOrder: schema.bookAuthors.sortOrder,
      })
      .from(schema.bookAuthors)
      .where(isNull(schema.bookAuthors.peopleId));

    if (rows.length === 0) return { processed: 0 };

    const names = [...new Set(rows.map((r) => r.name))];
    const resolved = await this.resolvePeopleBatch(
      names.map((name) => ({ name })),
    );

    await this.db
      .insert(schema.personCredits)
      .values(
        rows.map((r) => ({
          id: crypto.randomUUID(),
          peopleId: resolved.get(r.name) as string,
          targetType: "book",
          targetId: r.bookId,
          role: "author",
          sortOrder: r.sortOrder,
        })),
      )
      .onConflictDoNothing();

    for (const row of rows) {
      await this.db
        .update(schema.bookAuthors)
        .set({ peopleId: resolved.get(row.name) })
        .where(eq(schema.bookAuthors.id, row.id));
    }

    return { processed: rows.length };
  }

  async backfillAudiobookCredits(): Promise<{ processed: number }> {
    const authorRows = await this.db
      .select({
        id: schema.audiobookAuthors.id,
        audiobookId: schema.audiobookAuthors.audiobookId,
        name: schema.audiobookAuthors.name,
        sortOrder: schema.audiobookAuthors.sortOrder,
      })
      .from(schema.audiobookAuthors)
      .where(isNull(schema.audiobookAuthors.peopleId));

    const narratorRows = await this.db
      .select({
        id: schema.audiobookNarrators.id,
        audiobookId: schema.audiobookNarrators.audiobookId,
        name: schema.audiobookNarrators.name,
        sortOrder: schema.audiobookNarrators.sortOrder,
      })
      .from(schema.audiobookNarrators)
      .where(isNull(schema.audiobookNarrators.peopleId));

    const authorNames = [...new Set(authorRows.map((r) => r.name))];
    const narratorNames = [...new Set(narratorRows.map((r) => r.name))];
    const resolved = await this.resolvePeopleBatch(
      [...authorNames, ...narratorNames].map((name) => ({ name })),
    );

    await this.db
      .insert(schema.personCredits)
      .values([
        ...authorRows.map((r) => ({
          id: crypto.randomUUID(),
          peopleId: resolved.get(r.name) as string,
          targetType: "audiobook",
          targetId: r.audiobookId,
          role: "author",
          sortOrder: r.sortOrder,
        })),
        ...narratorRows.map((r) => ({
          id: crypto.randomUUID(),
          peopleId: resolved.get(r.name) as string,
          targetType: "audiobook",
          targetId: r.audiobookId,
          role: "narrator",
          sortOrder: r.sortOrder,
        })),
      ])
      .onConflictDoNothing();

    for (const row of authorRows) {
      await this.db
        .update(schema.audiobookAuthors)
        .set({ peopleId: resolved.get(row.name) })
        .where(eq(schema.audiobookAuthors.id, row.id));
    }
    for (const row of narratorRows) {
      await this.db
        .update(schema.audiobookNarrators)
        .set({ peopleId: resolved.get(row.name) })
        .where(eq(schema.audiobookNarrators.id, row.id));
    }

    return { processed: authorRows.length + narratorRows.length };
  }

  async backfillMusicCredits(): Promise<{ processed: number }> {
    const unlinkedArtists = await this.db
      .select({
        id: schema.musicArtists.id,
        name: schema.musicArtists.name,
      })
      .from(schema.musicArtists)
      .where(isNull(schema.musicArtists.peopleId));

    const artistNames = [...new Set(unlinkedArtists.map((r) => r.name))];
    const resolved = await this.resolvePeopleBatch(
      artistNames.map((name) => ({ name })),
    );
    for (const row of unlinkedArtists) {
      await this.db
        .update(schema.musicArtists)
        .set({ peopleId: resolved.get(row.name) })
        .where(eq(schema.musicArtists.id, row.id));
    }

    const albumRows = await this.db
      .select({
        albumId: schema.albumArtists.albumId,
        artistId: schema.albumArtists.artistId,
        sortOrder: schema.albumArtists.sortOrder,
        name: schema.musicArtists.name,
      })
      .from(schema.albumArtists)
      .innerJoin(
        schema.musicArtists,
        eq(schema.albumArtists.artistId, schema.musicArtists.id),
      );

    const albumCredits = [];
    for (const row of albumRows) {
      let peopleId = (
        await this.db.query.musicArtists.findFirst({
          where: eq(schema.musicArtists.id, row.artistId),
          columns: { peopleId: true },
        })
      )?.peopleId;
      if (!peopleId) {
        peopleId = await this.findOrCreateByName(row.name);
        await this.db
          .update(schema.musicArtists)
          .set({ peopleId })
          .where(eq(schema.musicArtists.id, row.artistId));
      }
      albumCredits.push({
        id: crypto.randomUUID(),
        peopleId,
        targetType: "album",
        targetId: row.albumId,
        role: "artist",
        sortOrder: row.sortOrder,
      });
    }

    if (albumCredits.length > 0) {
      await this.db
        .insert(schema.personCredits)
        .values(albumCredits)
        .onConflictDoNothing();
    }

    return { processed: unlinkedArtists.length + albumCredits.length };
  }

  async createCredit(input: {
    peopleId: string;
    targetType: string;
    targetId: string;
    role: string;
    character?: string;
    sortOrder?: number;
  }): Promise<void> {
    await this.db.insert(schema.personCredits).values({
      id: crypto.randomUUID(),
      peopleId: input.peopleId,
      targetType: input.targetType,
      targetId: input.targetId,
      role: input.role,
      character: input.character ?? null,
      sortOrder: input.sortOrder ?? 0,
    });
  }

  async createCreditsBatch(
    credits: Array<{
      peopleId: string;
      targetType: string;
      targetId: string;
      role: string;
      character?: string;
      department?: string;
      sortOrder?: number;
      provenance?: { sourceKey: string; origin: "adopt" };
    }>,
  ): Promise<void> {
    if (credits.length === 0) return;
    await this.db
      .insert(schema.personCredits)
      .values(
        credits.map((c) => {
          const classification = classifyCredit({
            role: c.role,
            targetType: c.targetType,
            department: c.department,
            sortOrder: c.sortOrder ?? 0,
          });
          return {
            id: crypto.randomUUID(),
            peopleId: c.peopleId,
            targetType: c.targetType,
            targetId: c.targetId,
            role: c.role,
            roleCategory: classification.roleCategory,
            creditGroup: classification.creditGroup,
            department: c.department ?? null,
            isPrincipal: classification.isPrincipal,
            character: c.character ?? null,
            sortOrder: c.sortOrder ?? 0,
          };
        }),
      )
      .onConflictDoNothing();
  }

  async resolvePeopleBatch(
    references: Array<{
      name: string;
      entityType?: PeopleEntityType;
      provider?: string;
      providerIdentifier?: string;
    }>,
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (references.length === 0) return result;

    const normalizedRefs = references.map((r) => ({
      name: r.name,
      entityType: (r.entityType ?? "person") as PeopleEntityType,
      normalized: r.name.toLowerCase().trim(),
      provider: r.provider,
      providerIdentifier: r.providerIdentifier,
    }));

    // 1. Resolve by stable provider identifier when supplied
    const providerPairs = normalizedRefs.filter(
      (r) => r.provider && r.providerIdentifier,
    );
    if (providerPairs.length > 0) {
      const idRows = await this.db
        .select({
          peopleId: schema.personProviderIdentifiers.peopleId,
          provider: schema.personProviderIdentifiers.provider,
          identifier: schema.personProviderIdentifiers.identifier,
        })
        .from(schema.personProviderIdentifiers)
        .where(
          or(
            ...providerPairs.map((p) =>
              and(
                eq(schema.personProviderIdentifiers.provider, p.provider!),
                eq(
                  schema.personProviderIdentifiers.identifier,
                  p.providerIdentifier!,
                ),
              ),
            ),
          ),
        );
      const idMap = new Map(
        idRows.map((r) => [`${r.provider}:${r.identifier}`, r.peopleId]),
      );
      for (const ref of normalizedRefs) {
        if (ref.provider && ref.providerIdentifier) {
          const hit = idMap.get(`${ref.provider}:${ref.providerIdentifier}`);
          if (hit) result.set(ref.name, hit);
        }
      }
    }

    // 2. Resolve remaining by exact normalized name + entityType
    const stillUnresolved = normalizedRefs.filter((r) => !result.has(r.name));
    if (stillUnresolved.length > 0) {
      const uniqueLowerNames = [
        ...new Set(stillUnresolved.map((r) => r.normalized)),
      ];
      const existingByName = await this.db
        .select({
          id: schema.people.id,
          name: schema.people.name,
          entityType: schema.people.entityType,
        })
        .from(schema.people)
        .where(inArray(sql`lower(${schema.people.name})`, uniqueLowerNames));

      const nameToId = new Map<string, string>();
      for (const row of existingByName) {
        const key = `${row.entityType}:${row.name.toLowerCase().trim()}`;
        if (!nameToId.has(key)) nameToId.set(key, row.id);
      }

      for (const ref of stillUnresolved) {
        const hit = nameToId.get(`${ref.entityType}:${ref.normalized}`);
        if (hit) result.set(ref.name, hit);
      }
    }

    // 3. Conservative exact alias match (only when unambiguous: exactly 1 match)
    const afterName = normalizedRefs.filter((r) => !result.has(r.name));
    if (afterName.length > 0) {
      const uniqueAliasNames = [...new Set(afterName.map((r) => r.normalized))];
      const aliasMatches = await this.db
        .select({
          id: schema.people.id,
          entityType: schema.people.entityType,
          alternateNames: schema.people.alternateNames,
        })
        .from(schema.people)
        .where(
          sql`EXISTS (SELECT 1 FROM unnest(${schema.people.alternateNames}) a WHERE lower(a) IN (${sql.join(
            uniqueAliasNames.map((n) => sql`${n}`),
            sql`, `,
          )}))`,
        );

      const aliasCandidates = new Map<string, Set<string>>();
      for (const row of aliasMatches) {
        for (const alias of row.alternateNames) {
          const key = `${row.entityType}:${alias.toLowerCase().trim()}`;
          let set = aliasCandidates.get(key);
          if (!set) {
            set = new Set();
            aliasCandidates.set(key, set);
          }
          set.add(row.id);
        }
      }

      for (const ref of afterName) {
        const set = aliasCandidates.get(`${ref.entityType}:${ref.normalized}`);
        if (set && set.size === 1) {
          result.set(ref.name, [...set][0]!);
        }
      }
    }

    // 4. Batch-create unique remaining unresolved People
    const toCreateMap = new Map<
      string,
      { name: string; entityType: PeopleEntityType }
    >();
    for (const ref of normalizedRefs) {
      if (!result.has(ref.name)) {
        const key = `${ref.entityType}:${ref.normalized}`;
        if (!toCreateMap.has(key)) {
          toCreateMap.set(key, { name: ref.name, entityType: ref.entityType });
        }
      }
    }

    if (toCreateMap.size > 0) {
      const createdValues: Array<{
        id: string;
        slug: string;
        entityType: PeopleEntityType;
        name: string;
        sortName: string;
      }> = [];
      const createdKeyToId = new Map<string, string>();
      for (const [key, item] of toCreateMap) {
        const id = await generateUniquePeopleId(this.db);
        const slug = await allocatePeopleCanonicalSlug(this.db, item.name);
        if (!slug) throw new Error("Could not generate slug for people entity");
        createdValues.push({
          id,
          slug,
          entityType: item.entityType,
          name: item.name.trim(),
          sortName: this.deriveSortName(item.name),
        });
        createdKeyToId.set(key, id);
      }

      await this.db.insert(schema.people).values(createdValues);
      await this.indexPeopleInSearch(
        createdValues.map((v) => ({
          id: v.id,
          name: v.name,
          sortName: v.sortName,
          alternateNames: [],
        })),
      );

      for (const ref of normalizedRefs) {
        if (!result.has(ref.name)) {
          const id = createdKeyToId.get(`${ref.entityType}:${ref.normalized}`);
          if (id) result.set(ref.name, id);
        }
      }
    }

    return result;
  }

  private deriveSortName(name: string): string {
    const trimmed = name.trim();
    const lower = trimmed.toLowerCase();
    if (lower.startsWith("the ")) {
      return trimmed.slice(4) + ", the";
    }
    return trimmed;
  }

  async getPersonRow(personId: string) {
    return this.db.query.people.findFirst({
      where: eq(schema.people.id, personId),
    });
  }

  async readPersonCanonicalColumn(
    person: Awaited<ReturnType<PeopleService["getPersonRow"]>>,
    fieldId: CanonicalFieldId,
  ): Promise<unknown> {
    if (!person) return undefined;
    const column = PERSON_COLUMN_BY_FIELD[fieldId];
    if (!column) return undefined;
    return (person as unknown as Record<string, unknown>)[column] ?? undefined;
  }

  async updatePersonFields(
    personId: string,
    patch: Partial<{
      name: string;
      sortName: string;
      alternateNames: string[];
      bio: string | null;
      pronouns: string | null;
      personalUrl: string | null;
      birthDate: string | null;
      deathDate: string | null;
      birthPlace: string | null;
      deathPlace: string | null;
      photoFileId: string | null;
    }>,
  ): Promise<void> {
    await this.db
      .update(schema.people)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(schema.people.id, personId));
    if (
      patch.name !== undefined ||
      patch.sortName !== undefined ||
      patch.alternateNames !== undefined
    ) {
      const updated = await this.getPersonRow(personId);
      if (updated) {
        await this.indexPeopleInSearch([
          {
            id: updated.id,
            name: updated.name,
            sortName: updated.sortName,
            alternateNames: updated.alternateNames,
          },
        ]);
      }
    }
  }

  private async indexPeopleInSearch(
    entries: Array<{
      id: string;
      name: string;
      sortName: string;
      alternateNames: string[];
    }>,
  ): Promise<void> {
    if (entries.length === 0) return;
    const ids = entries.map((e) => e.id);
    await this.db
      .delete(schema.searchDocuments)
      .where(
        and(
          eq(schema.searchDocuments.entityType, "person"),
          inArray(schema.searchDocuments.entityId, ids),
        ),
      );
    await this.db.insert(schema.searchDocuments).values(
      entries.map((e) => ({
        id: crypto.randomUUID(),
        entityType: "person",
        entityId: e.id,
        title: e.name,
        body: [e.sortName, ...e.alternateNames].filter(Boolean).join(" "),
      })),
    );
  }

  async getPersonLink(linkId: string): Promise<PersonLinkEditorRow> {
    const row = await this.db.query.personLinks.findFirst({
      where: eq(schema.personLinks.id, linkId),
    });
    if (!row) throw new NotFoundError("Person link not found");
    return {
      id: row.id,
      kind: (row.kind ?? "other") as PersonLinkKind,
      label: row.label,
      url: row.url,
      sourceLabel: provenanceSourceLabel(row.provenance),
    };
  }

  async createPersonLink(
    personId: string,
    input: {
      kind: PersonLinkKind;
      label: string | null;
      url: string;
      sortOrder?: number;
      provenance?: { sourceKey: string; origin: MetadataProvenanceOrigin };
    },
  ): Promise<PersonLinkEditorRow> {
    const max = await this.db
      .select({
        max: sql<number | null>`max(${schema.personLinks.sortOrder})`,
      })
      .from(schema.personLinks)
      .where(eq(schema.personLinks.peopleId, personId));
    const sortOrder = input.sortOrder ?? (max[0]?.max ?? -1) + 1;
    const id = crypto.randomUUID();
    await this.db.insert(schema.personLinks).values({
      id,
      peopleId: personId,
      kind: input.kind,
      label: input.label,
      url: input.url,
      sortOrder,
      provenance: input.provenance ?? { sourceKey: "feylore", origin: "edit" },
    });
    return this.getPersonLink(id);
  }

  async updatePersonLink(
    linkId: string,
    personId: string,
    patch: Partial<{
      kind: PersonLinkKind;
      label: string | null;
      url: string;
      sortOrder: number;
    }>,
  ): Promise<PersonLinkEditorRow> {
    const existing = await this.db.query.personLinks.findFirst({
      where: and(
        eq(schema.personLinks.id, linkId),
        eq(schema.personLinks.peopleId, personId),
      ),
    });
    if (!existing) throw new NotFoundError("Person link not found");
    await this.db
      .update(schema.personLinks)
      .set(patch)
      .where(eq(schema.personLinks.id, linkId));
    return this.getPersonLink(linkId);
  }

  async deletePersonLink(linkId: string, personId: string): Promise<void> {
    await this.db
      .delete(schema.personLinks)
      .where(
        and(
          eq(schema.personLinks.id, linkId),
          eq(schema.personLinks.peopleId, personId),
        ),
      );
  }

  async setPersonProviderIdentifier(
    personId: string,
    input: {
      provider: string;
      identifier: string;
      provenance?: { sourceKey: string; origin: MetadataProvenanceOrigin };
    },
  ): Promise<void> {
    const existing = await this.db.query.personProviderIdentifiers.findFirst({
      where: and(
        eq(schema.personProviderIdentifiers.peopleId, personId),
        eq(schema.personProviderIdentifiers.provider, input.provider),
      ),
    });
    const provenance = input.provenance ?? {
      sourceKey: "feylore",
      origin: "edit",
    };
    if (existing) {
      await this.db
        .update(schema.personProviderIdentifiers)
        .set({ identifier: input.identifier, provenance })
        .where(eq(schema.personProviderIdentifiers.id, existing.id));
      return;
    }
    await this.db.insert(schema.personProviderIdentifiers).values({
      id: crypto.randomUUID(),
      peopleId: personId,
      provider: input.provider,
      identifier: input.identifier,
      provenance,
    });
  }

  async deletePersonProviderIdentifier(
    personId: string,
    provider: string,
  ): Promise<void> {
    await this.db
      .delete(schema.personProviderIdentifiers)
      .where(
        and(
          eq(schema.personProviderIdentifiers.peopleId, personId),
          eq(schema.personProviderIdentifiers.provider, provider),
        ),
      );
  }

  async removeCredit(
    personId: string,
    targetType: string,
    targetId: string,
    role?: string,
  ): Promise<void> {
    await this.db
      .delete(schema.personCredits)
      .where(
        and(
          eq(schema.personCredits.peopleId, personId),
          eq(schema.personCredits.targetType, targetType),
          eq(schema.personCredits.targetId, targetId),
          role ? eq(schema.personCredits.role, role) : undefined,
        ),
      );
  }

  async listDuplicateCandidates(personId: string) {
    const person = await this.getPersonRow(personId);
    if (!person) return [];

    const matches = await this.db
      .select()
      .from(schema.people)
      .where(
        and(
          ne(schema.people.id, personId),
          or(
            ilike(schema.people.name, `%${person.name}%`),
            ilike(schema.people.sortName, `%${person.sortName}%`),
          ),
        ),
      );

    const candidates: Array<{
      id: string;
      name: string;
      entityType: PeopleEntityType;
      creditCounts: Record<string, number>;
      score: number;
    }> = [];
    for (const match of matches) {
      let score = 0;
      if (match.name.toLowerCase() === person.name.toLowerCase()) score += 3;
      else if (
        match.name.toLowerCase().includes(person.name.toLowerCase()) ||
        person.name.toLowerCase().includes(match.name.toLowerCase())
      ) {
        score += 2;
      }
      if (match.sortName.toLowerCase() === person.sortName.toLowerCase()) {
        score += 1;
      }
      if (score === 0) continue;
      const counts = await this.creditCountsForPerson(match.id);
      const creditCounts: Record<string, number> = {};
      for (const [targetType, n] of counts) creditCounts[targetType] = n;
      candidates.push({
        id: match.id,
        name: match.name,
        entityType: match.entityType,
        creditCounts,
        score,
      });
    }
    return candidates.sort((a, b) => b.score - a.score);
  }

  async mergePersonInto(
    targetPersonId: string,
    sourcePersonId: string,
  ): Promise<{ movedCredits: number }> {
    if (targetPersonId === sourcePersonId) {
      throw new ValidationError("Cannot merge a person into itself");
    }
    const target = await this.getPersonRow(targetPersonId);
    const source = await this.getPersonRow(sourcePersonId);
    if (!target || !source) throw new NotFoundError("People entity not found");

    let movedCredits = 0;
    const credits = await this.db
      .select()
      .from(schema.personCredits)
      .where(eq(schema.personCredits.peopleId, sourcePersonId));
    for (const credit of credits) {
      const existing = await this.db.query.personCredits.findFirst({
        where: and(
          eq(schema.personCredits.peopleId, targetPersonId),
          eq(schema.personCredits.targetType, credit.targetType),
          eq(schema.personCredits.targetId, credit.targetId),
          eq(schema.personCredits.role, credit.role),
        ),
      });
      if (existing) continue;
      await this.db.insert(schema.personCredits).values({
        id: crypto.randomUUID(),
        peopleId: targetPersonId,
        targetType: credit.targetType,
        targetId: credit.targetId,
        role: credit.role,
        character: credit.character,
        sortOrder: credit.sortOrder,
        creditProvenance: credit.creditProvenance,
      });
      movedCredits++;
    }

    const links = await this.db
      .select()
      .from(schema.personLinks)
      .where(eq(schema.personLinks.peopleId, sourcePersonId));
    for (const link of links) {
      await this.db.insert(schema.personLinks).values({
        id: crypto.randomUUID(),
        peopleId: targetPersonId,
        kind: link.kind,
        label: link.label,
        url: link.url,
        sortOrder: link.sortOrder,
        provenance: link.provenance,
      });
    }

    const identifiers = await this.db
      .select()
      .from(schema.personProviderIdentifiers)
      .where(eq(schema.personProviderIdentifiers.peopleId, sourcePersonId));
    for (const identifier of identifiers) {
      const existing = await this.db.query.personProviderIdentifiers.findFirst({
        where: and(
          eq(schema.personProviderIdentifiers.provider, identifier.provider),
          eq(
            schema.personProviderIdentifiers.identifier,
            identifier.identifier,
          ),
        ),
      });
      if (existing) continue;
      await this.db.insert(schema.personProviderIdentifiers).values({
        id: crypto.randomUUID(),
        peopleId: targetPersonId,
        provider: identifier.provider,
        identifier: identifier.identifier,
        provenance: identifier.provenance,
      });
    }

    const records = await this.db
      .select()
      .from(schema.metadataRecords)
      .where(
        and(
          eq(schema.metadataRecords.subjectType, "person"),
          eq(schema.metadataRecords.subjectId, sourcePersonId),
        ),
      );
    for (const record of records) {
      const existing = await this.db.query.metadataRecords.findFirst({
        where: and(
          eq(schema.metadataRecords.providerKey, record.providerKey),
          eq(schema.metadataRecords.subjectType, "person"),
          eq(schema.metadataRecords.subjectId, targetPersonId),
        ),
      });
      if (existing) continue;
      await this.db.insert(schema.metadataRecords).values({
        id: crypto.randomUUID(),
        providerKey: record.providerKey,
        externalId: record.externalId,
        subjectType: "person",
        subjectId: targetPersonId,
        payload: record.payload,
        fetchedAt: record.fetchedAt,
      });
    }

    const provenanceRows = await this.db
      .select()
      .from(schema.metadataFieldProvenance)
      .where(
        and(
          eq(schema.metadataFieldProvenance.subjectType, "person"),
          eq(schema.metadataFieldProvenance.subjectId, sourcePersonId),
        ),
      );
    for (const row of provenanceRows) {
      const targetField = await this.db.query.metadataFieldProvenance.findFirst(
        {
          where: and(
            eq(schema.metadataFieldProvenance.subjectType, "person"),
            eq(schema.metadataFieldProvenance.subjectId, targetPersonId),
            eq(schema.metadataFieldProvenance.field, row.field),
          ),
        },
      );
      if (targetField) continue;
      await this.db
        .update(schema.metadataFieldProvenance)
        .set({ subjectId: targetPersonId })
        .where(
          and(
            eq(schema.metadataFieldProvenance.subjectType, "person"),
            eq(schema.metadataFieldProvenance.subjectId, sourcePersonId),
            eq(schema.metadataFieldProvenance.field, row.field),
          ),
        );
    }

    const overrides = await this.db
      .select()
      .from(schema.fieldOverrides)
      .where(
        and(
          eq(schema.fieldOverrides.subjectType, "person"),
          eq(schema.fieldOverrides.subjectId, sourcePersonId),
        ),
      );
    for (const override of overrides) {
      const existing = await this.db.query.fieldOverrides.findFirst({
        where: and(
          eq(schema.fieldOverrides.subjectType, "person"),
          eq(schema.fieldOverrides.subjectId, targetPersonId),
          eq(schema.fieldOverrides.field, override.field),
        ),
      });
      if (existing) continue;
      await this.db.insert(schema.fieldOverrides).values({
        id: crypto.randomUUID(),
        subjectType: "person",
        subjectId: targetPersonId,
        field: override.field,
        value: override.value,
        setByUserId: override.setByUserId,
      });
    }

    await this.db
      .delete(schema.metadataRecords)
      .where(
        and(
          eq(schema.metadataRecords.subjectType, "person"),
          eq(schema.metadataRecords.subjectId, sourcePersonId),
        ),
      );
    await this.db
      .delete(schema.metadataFieldProvenance)
      .where(
        and(
          eq(schema.metadataFieldProvenance.subjectType, "person"),
          eq(schema.metadataFieldProvenance.subjectId, sourcePersonId),
        ),
      );
    await this.db
      .delete(schema.fieldOverrides)
      .where(
        and(
          eq(schema.fieldOverrides.subjectType, "person"),
          eq(schema.fieldOverrides.subjectId, sourcePersonId),
        ),
      );
    // Preserve user favorites and follows (release tracks) across merge
    await this.db.execute(sql`
      INSERT INTO user_favorites (user_id, subject_type, subject_id, created_at)
      SELECT user_id, 'person', ${targetPersonId}, created_at
      FROM user_favorites
      WHERE subject_type = 'person' AND subject_id = ${sourcePersonId}
      ON CONFLICT (user_id, subject_type, subject_id) DO NOTHING
    `);
    await this.db
      .delete(schema.userFavorites)
      .where(
        and(
          eq(schema.userFavorites.subjectType, "person"),
          eq(schema.userFavorites.subjectId, sourcePersonId),
        ),
      );

    await this.db.execute(sql`
      INSERT INTO user_release_tracks (
        id, user_id, subject_type, subject_id, media_domains, role_categories, show_in_calendar, notify_releases, notify_events, created_at
      )
      SELECT
        gen_random_uuid(), user_id, 'person', ${targetPersonId}, media_domains, role_categories, show_in_calendar, notify_releases, notify_events, created_at
      FROM user_release_tracks
      WHERE subject_type = 'person' AND subject_id = ${sourcePersonId}
      ON CONFLICT (user_id, subject_type, subject_id) DO NOTHING
    `);
    await this.db
      .delete(schema.userReleaseTracks)
      .where(
        and(
          eq(schema.userReleaseTracks.subjectType, "person"),
          eq(schema.userReleaseTracks.subjectId, sourcePersonId),
        ),
      );

    // Preserve external release credits, activity sources, and activity items
    await this.db.execute(sql`
      INSERT INTO external_release_credits (
        id, external_release_id, people_id, role, role_category, credit_group, character, sort_order, created_at
      )
      SELECT
        gen_random_uuid(), external_release_id, ${targetPersonId}, role, role_category, credit_group, character, sort_order, created_at
      FROM external_release_credits
      WHERE people_id = ${sourcePersonId}
      ON CONFLICT (external_release_id, people_id, role) DO NOTHING
    `);

    await this.db.execute(sql`
      INSERT INTO person_activity_sources (
        id, people_id, source_kind, label, url, feed_url, etag, last_modified, refresh_interval_minutes,
        last_checked_at, last_succeeded_at, next_eligible_at, consecutive_failures, last_error, enabled, provenance, created_by_user_id, created_at, updated_at
      )
      SELECT
        gen_random_uuid(), ${targetPersonId}, source_kind, label, url, feed_url, etag, last_modified, refresh_interval_minutes,
        last_checked_at, last_succeeded_at, next_eligible_at, consecutive_failures, last_error, enabled, provenance, created_by_user_id, created_at, updated_at
      FROM person_activity_sources
      WHERE people_id = ${sourcePersonId}
      ON CONFLICT (people_id, url) DO NOTHING
    `);

    await this.db.execute(sql`
      INSERT INTO person_activity_items (
        id, people_id, source_id, activity_type, media_domain, source_key, external_id, dedupe_key, title, summary, url, location,
        starts_at, ends_at, date_precision, release_date, release_bucket, release_window_label, timezone, status, published_at, verified_at, created_at, updated_at
      )
      SELECT
        gen_random_uuid(), ${targetPersonId}, NULL, activity_type, media_domain, source_key, external_id, dedupe_key, title, summary, url, location,
        starts_at, ends_at, date_precision, release_date, release_bucket, release_window_label, timezone, status, published_at, verified_at, created_at, updated_at
      FROM person_activity_items
      WHERE people_id = ${sourcePersonId}
      ON CONFLICT (people_id, source_key, dedupe_key) DO NOTHING
    `);

    await this.db
      .delete(schema.searchDocuments)
      .where(
        and(
          eq(schema.searchDocuments.entityType, "person"),
          eq(schema.searchDocuments.entityId, sourcePersonId),
        ),
      );

    await this.db
      .delete(schema.people)
      .where(eq(schema.people.id, sourcePersonId));

    return { movedCredits };
  }

  async listPersonLinks(personId: string): Promise<PersonLinkEditorRow[]> {
    const rows = await this.db
      .select()
      .from(schema.personLinks)
      .where(eq(schema.personLinks.peopleId, personId))
      .orderBy(asc(schema.personLinks.sortOrder));
    return rows.map((r) => ({
      id: r.id,
      kind: (r.kind ?? "other") as PersonLinkKind,
      label: r.label,
      url: r.url,
      sourceLabel: provenanceSourceLabel(r.provenance),
    }));
  }

  async listPersonProviderIdentifiers(
    personId: string,
  ): Promise<
    Array<{ provider: string; identifier: string; sourceLabel: string | null }>
  > {
    const rows = await this.db
      .select()
      .from(schema.personProviderIdentifiers)
      .where(eq(schema.personProviderIdentifiers.peopleId, personId))
      .orderBy(asc(schema.personProviderIdentifiers.createdAt));
    return rows.map((r) => ({
      provider: r.provider,
      identifier: r.identifier,
      sourceLabel: provenanceSourceLabel(r.provenance),
    }));
  }

  async creditCountsForPerson(personId: string): Promise<Map<string, number>> {
    const rows = await this.db
      .select({
        targetType: schema.personCredits.targetType,
        cnt: count(),
      })
      .from(schema.personCredits)
      .where(eq(schema.personCredits.peopleId, personId))
      .groupBy(schema.personCredits.targetType);
    return new Map(rows.map((r) => [r.targetType, r.cnt]));
  }

  async roleLabelsForPerson(personId: string): Promise<string[]> {
    const counts = await this.creditCountsForPerson(personId);
    return deriveRoleLabelsForPerson(counts);
  }
}

function provenanceSourceLabel(provenance: unknown): string | null {
  if (!provenance || typeof provenance !== "object") return null;
  const sourceKey = (provenance as { sourceKey?: unknown }).sourceKey;
  return typeof sourceKey === "string" && sourceKey ? sourceKey : null;
}

function normalizeReleaseDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}$/.test(trimmed)) return `${trimmed}-01`;
  if (/^\d{4}$/.test(trimmed)) return `${trimmed}-01-01`;
  return null;
}

function releaseDatePriority(subjectType: string, providerKey: string): number {
  const order =
    subjectType === "audiobook"
      ? ["audible", "embedded.audio.tags"]
      : ["hardcover", "open-library", "embedded.epub.opf"];
  const priority = order.indexOf(providerKey);
  return priority < 0 ? -1 : priority;
}

function deriveRoleLabelsFromCategories(
  roleCategoryCounts: Map<string, number> | undefined,
  creditCounts: Map<string, number> | undefined,
): string[] {
  if (roleCategoryCounts && roleCategoryCounts.size > 0) {
    const sorted = [...roleCategoryCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([cat]) => roleCategoryLabel(cat));
    const unique = [...new Set(sorted)].slice(0, 3);
    if (unique.length > 0) return unique;
  }
  if (creditCounts) return deriveRoleLabelsForPerson(creditCounts);
  return ["Contributor"];
}

function deriveRoleLabelsForPerson(counts: Map<string, number>): string[] {
  const labels: string[] = [];
  if ((counts.get("book") ?? 0) > 0) labels.push("Author");
  if ((counts.get("audiobook") ?? 0) > 0) labels.push("Narrator");
  if ((counts.get("movie") ?? 0) + (counts.get("tvShow") ?? 0) > 0) {
    labels.push("Actor");
  }
  if ((counts.get("album") ?? 0) + (counts.get("track") ?? 0) > 0) {
    labels.push("Musician");
  }
  if ((counts.get("podcast") ?? 0) > 0) labels.push("Host");
  if ((counts.get("comic") ?? 0) > 0) labels.push("Comic Artist");
  return labels.length > 0 ? labels : ["Contributor"];
}

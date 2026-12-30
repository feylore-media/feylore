import type { CampaignResourceChange } from "../../../shared/ttrpg.js";
import {
  sql,
  desc,
  lt,
  gt,
  and,
  asc,
  eq,
  inArray,
  or,
} from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import type { AuthorizationService } from "../authorization/service.js";
import {
  inverseRelationshipType,
  libraryTargetTypeForRelationshipEntity,
  relationshipEntityTypeSchema,
  relationshipTypeSchema,
  validateRelationshipEndpoints,
  type RelatedGroup,
  type RelatedSemanticItem,
  type RelatedWorkRef,
  type RelationshipEntityType,
  type RelationshipType,
} from "../../../shared/relationships.js";

type EntityRef = { type: RelationshipEntityType; id: string };

const DERIVATIVE_TO_SOURCE_TYPES = new Set<RelationshipType>([
  "adapted_from",
  "based_on",
  "audio_narration_of",
  "abridgment_of",
  "novelization_of",
  "related_edition",
]);

const SOURCE_TO_DERIVATIVE_TYPES: RelationshipType[] = [
  "adapted_as",
  "basis_for",
  "has_audio_narration",
  "abridged_as",
  "novelized_as",
  "related_edition",
];

const DERIVATIVE_TO_SOURCE_ARRAY: RelationshipType[] = [
  "adapted_from",
  "based_on",
  "audio_narration_of",
  "abridgment_of",
  "novelization_of",
  "related_edition",
];

const READ_PERMISSION_BY_ENTITY: Record<
  RelationshipEntityType,
  (typeof PERMISSIONS)[keyof typeof PERMISSIONS]
> = {
  book: PERMISSIONS.BOOKS_READ,
  audiobook: PERMISSIONS.AUDIOBOOKS_READ,
  comic: PERMISSIONS.COMICS_READ,
  movie: PERMISSIONS.MOVIES_READ,
  tv: PERMISSIONS.TV_READ,
};

export class RelationshipService {
  constructor(
    private readonly db: Database,
    private readonly authz?: AuthorizationService,
  ) {}

  // A Club owns the order and section. The viewer must still own the Book.
  async campaignResources(
    userId: string,
    clubId: string,
    offset: number,
    query = "",
  ) {
    const r = schema.campaignResources,
      m = schema.libraryMemberships;
    const rows = await this.db
      .select({
        bookId: r.bookId,
        section: r.section,
        title: schema.books.title,
        slug: schema.books.slug,
      })
      .from(r)
      .innerJoin(
        m,
        and(
          eq(m.userId, userId),
          eq(m.targetType, "book"),
          eq(m.targetId, r.bookId),
        ),
      )
      .innerJoin(schema.books, eq(schema.books.id, r.bookId))
      .where(
        and(
          eq(r.clubId, clubId),
          query
            ? or(
                sql`strpos(lower(${schema.books.title}), lower(${query})) > 0`,
                sql`strpos(lower(${r.section}), lower(${query})) > 0`,
              )
            : undefined,
        ),
      )
      .orderBy(asc(r.section), asc(r.sortOrder), asc(r.bookId))
      .limit(51)
      .offset(offset);
    return {
      items: rows.slice(0, 50),
      next: rows.length > 50 ? offset + 50 : null,
    };
  }

  async changeCampaignResource(
    userId: string,
    clubId: string,
    bookId: string,
    change: CampaignResourceChange,
  ) {
    const r = schema.campaignResources,
      m = schema.libraryMemberships;
    await this.db.transaction(async (tx) => {
      const [club] = await tx
        .select({ id: schema.clubs.id })
        .from(schema.clubs)
        .where(
          and(eq(schema.clubs.id, clubId), eq(schema.clubs.context, "ttrpg")),
        )
        .for("update");
      if (!club) throw new NotFoundError("Campaign not found");
      const [member] = await tx
        .select({ id: m.targetId })
        .from(m)
        .where(
          and(
            eq(m.userId, userId),
            eq(m.targetType, "book"),
            eq(m.targetId, bookId),
          ),
        )
        .for("share");
      if (!member) throw new NotFoundError("Publication not found");
      const key = and(eq(r.clubId, clubId), eq(r.bookId, bookId));
      if (change.action === "assign") {
        const [last] = await tx
          .select({ position: r.sortOrder })
          .from(r)
          .where(eq(r.clubId, clubId))
          .orderBy(desc(r.sortOrder))
          .limit(1);
        await tx
          .insert(r)
          .values({
            bookId,
            clubId,
            section: change.section,
            sortOrder: (last?.position ?? -1) + 1,
          })
          .onConflictDoUpdate({
            target: [r.clubId, r.bookId],
            set: { section: change.section },
          });
        return;
      }
      if (change.action === "remove") {
        await tx.delete(r).where(key);
        return;
      }
      const [resource] = await tx.select().from(r).where(key);
      if (!resource) throw new NotFoundError("Campaign resource not found");
      const up = change.direction === "up";
      const [neighbor] = await tx
        .select({ bookId: r.bookId, position: r.sortOrder })
        .from(r)
        .innerJoin(
          m,
          and(
            eq(m.userId, userId),
            eq(m.targetType, "book"),
            eq(m.targetId, r.bookId),
          ),
        )
        .where(
          and(
            eq(r.clubId, clubId),
            eq(r.section, resource.section),
            up
              ? lt(r.sortOrder, resource.sortOrder)
              : gt(r.sortOrder, resource.sortOrder),
          ),
        )
        .orderBy(up ? desc(r.sortOrder) : asc(r.sortOrder))
        .limit(1);
      if (!neighbor) return;
      await tx.update(r).set({ sortOrder: neighbor.position }).where(key);
      await tx
        .update(r)
        .set({ sortOrder: resource.sortOrder })
        .where(and(eq(r.clubId, clubId), eq(r.bookId, neighbor.bookId)));
    });
  }

  async listForSource(sourceType: string, sourceId: string) {
    return this.db
      .select()
      .from(schema.creativeWorkRelationships)
      .where(
        and(
          eq(schema.creativeWorkRelationships.sourceType, sourceType),
          eq(schema.creativeWorkRelationships.sourceId, sourceId),
        ),
      );
  }

  async create(input: {
    sourceType: string;
    sourceId: string;
    targetType: string;
    targetId: string;
    relationshipType: string;
  }) {
    const sourceType = relationshipEntityTypeSchema.parse(input.sourceType);
    const targetType = relationshipEntityTypeSchema.parse(input.targetType);
    const relationshipType = relationshipTypeSchema.parse(
      input.relationshipType,
    );
    if (sourceType === targetType && input.sourceId === input.targetId) {
      throw new ValidationError("A work cannot be related to itself");
    }
    const compatibility = validateRelationshipEndpoints(
      sourceType,
      targetType,
      relationshipType,
    );
    if (!compatibility.ok) {
      throw new ValidationError(compatibility.reason);
    }

    await this.assertEntityExists({ type: sourceType, id: input.sourceId });
    await this.assertEntityExists({ type: targetType, id: input.targetId });

    const inverseType = inverseRelationshipType(relationshipType);
    const existing = await this.db
      .select({ id: schema.creativeWorkRelationships.id })
      .from(schema.creativeWorkRelationships)
      .where(
        or(
          and(
            eq(schema.creativeWorkRelationships.sourceType, sourceType),
            eq(schema.creativeWorkRelationships.sourceId, input.sourceId),
            eq(schema.creativeWorkRelationships.targetType, targetType),
            eq(schema.creativeWorkRelationships.targetId, input.targetId),
            eq(
              schema.creativeWorkRelationships.relationshipType,
              relationshipType,
            ),
          ),
          and(
            eq(schema.creativeWorkRelationships.sourceType, targetType),
            eq(schema.creativeWorkRelationships.sourceId, input.targetId),
            eq(schema.creativeWorkRelationships.targetType, sourceType),
            eq(schema.creativeWorkRelationships.targetId, input.sourceId),
            eq(schema.creativeWorkRelationships.relationshipType, inverseType),
          ),
        ),
      )
      .limit(1);

    if (existing[0]) {
      return existing[0].id;
    }

    const id = generateId();
    await this.db
      .insert(schema.creativeWorkRelationships)
      .values({
        id,
        sourceType,
        sourceId: input.sourceId,
        targetType,
        targetId: input.targetId,
        relationshipType,
      })
      .onConflictDoNothing();
    return id;
  }

  async update(
    id: string,
    newRelationshipType: string,
    viewerEntity?: EntityRef,
  ) {
    const parsedType = relationshipTypeSchema.parse(newRelationshipType);
    const existing = await this.db.query.creativeWorkRelationships.findFirst({
      where: viewerEntity
        ? and(
            eq(schema.creativeWorkRelationships.id, id),
            or(
              and(
                eq(
                  schema.creativeWorkRelationships.sourceType,
                  viewerEntity.type,
                ),
                eq(
                  schema.creativeWorkRelationships.sourceId,
                  viewerEntity.id,
                ),
              ),
              and(
                eq(
                  schema.creativeWorkRelationships.targetType,
                  viewerEntity.type,
                ),
                eq(
                  schema.creativeWorkRelationships.targetId,
                  viewerEntity.id,
                ),
              ),
            ),
          )
        : eq(schema.creativeWorkRelationships.id, id),
    });
    if (!existing) throw new NotFoundError("Relationship not found");

    const sourceType = relationshipEntityTypeSchema.parse(existing.sourceType);
    const targetType = relationshipEntityTypeSchema.parse(existing.targetType);
    const isTargetPerspective =
      viewerEntity &&
      existing.targetType === viewerEntity.type &&
      existing.targetId === viewerEntity.id;
    const storedType = isTargetPerspective
      ? inverseRelationshipType(parsedType)
      : parsedType;

    const compatibility = validateRelationshipEndpoints(
      sourceType,
      targetType,
      storedType,
    );
    if (!compatibility.ok) {
      throw new ValidationError(compatibility.reason);
    }

    await this.db
      .update(schema.creativeWorkRelationships)
      .set({ relationshipType: storedType })
      .where(eq(schema.creativeWorkRelationships.id, id));
  }

  async remove(id: string, entity?: EntityRef) {
    const predicate = entity
      ? and(
          eq(schema.creativeWorkRelationships.id, id),
          or(
            and(
              eq(schema.creativeWorkRelationships.sourceType, entity.type),
              eq(schema.creativeWorkRelationships.sourceId, entity.id),
            ),
            and(
              eq(schema.creativeWorkRelationships.targetType, entity.type),
              eq(schema.creativeWorkRelationships.targetId, entity.id),
            ),
          ),
        )
      : eq(schema.creativeWorkRelationships.id, id);
    const result = await this.db
      .delete(schema.creativeWorkRelationships)
      .where(predicate)
      .returning({ id: schema.creativeWorkRelationships.id });
    if (!result.length) throw new NotFoundError("Relationship not found");
  }

  async getRelated(
    userId: string,
    entity: EntityRef,
    groups: RelatedGroup[],
    pagination: { limit: number; cursor: number },
  ) {
    const type = relationshipEntityTypeSchema.parse(entity.type);
    const subject = { ...entity, type };
    const readable = await this.readableTypesForUser(userId);
    await this.assertAccessible(userId, subject, readable);
    const selected = new Set(groups);
    const result: Record<string, unknown> = {};
    if (selected.has("semantic"))
      result.semantic = await this.semanticGroup(
        userId,
        subject,
        pagination,
        readable,
      );
    if (selected.has("people")) result.people = await this.peopleGroup(subject);
    if (selected.has("series")) result.series = await this.seriesGroup(subject);
    if (selected.has("representations"))
      result.representations = await this.representationsGroup(subject);
    return result;
  }

  async searchAccessibleTargets(
    userId: string,
    query: string,
    types: RelationshipEntityType[],
    limit: number,
  ): Promise<RelatedWorkRef[]> {
    const readable = await this.readableTypesForUser(userId);
    const allowedTypes = types.filter((t) => readable.has(t));
    if (!allowedTypes.length) return [];

    const q = query.trim().toLowerCase();
    if (!q) return [];

    const perTypeLimit = Math.max(limit, 8);
    const results: RelatedWorkRef[] = [];

    for (const type of allowedTypes) {
      if (type === "book") {
        const rows = await this.db
          .select({
            id: schema.books.id,
            title: schema.books.title,
            slug: schema.books.slug,
            coverFileId: schema.books.coverFileId,
          })
          .from(schema.books)
          .where(
            and(
              sql`strpos(lower(${schema.books.title}), ${q}) > 0`,
              or(
                sql`EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'book' AND lm.target_id = ${schema.books.id})`,
                sql`EXISTS (SELECT 1 FROM physical_holdings ph WHERE ph.user_id = ${userId} AND ph.work_type = 'book' AND ph.work_id = ${schema.books.id})`,
              ),
            ),
          )
          .orderBy(asc(schema.books.title))
          .limit(perTypeLimit);
        for (const r of rows) {
          results.push({ ...r, type: "book", href: `/books/${r.slug}` });
        }
      } else if (type === "audiobook") {
        const rows = await this.db
          .select({
            id: schema.audiobooks.id,
            title: schema.audiobooks.title,
            slug: schema.audiobooks.slug,
            coverFileId: schema.audiobooks.coverFileId,
          })
          .from(schema.audiobooks)
          .innerJoin(
            schema.libraryMemberships,
            and(
              eq(schema.libraryMemberships.userId, userId),
              eq(schema.libraryMemberships.targetType, "audiobook"),
              eq(schema.libraryMemberships.targetId, schema.audiobooks.id),
            ),
          )
          .where(sql`strpos(lower(${schema.audiobooks.title}), ${q}) > 0`)
          .orderBy(asc(schema.audiobooks.title))
          .limit(perTypeLimit);
        for (const r of rows) {
          results.push({
            ...r,
            type: "audiobook",
            href: `/audiobooks/${r.slug}`,
          });
        }
      } else if (type === "comic") {
        const rows = await this.db
          .select({
            id: schema.comics.id,
            title: schema.comics.title,
            slug: schema.comics.slug,
            coverFileId: schema.comics.coverFileId,
          })
          .from(schema.comics)
          .where(
            and(
              sql`strpos(lower(${schema.comics.title}), ${q}) > 0`,
              or(
                sql`EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id = ${userId} AND lm.target_type = 'comic' AND lm.target_id = ${schema.comics.id})`,
                sql`EXISTS (SELECT 1 FROM physical_holdings ph WHERE ph.user_id = ${userId} AND ph.work_type = 'comic' AND ph.work_id = ${schema.comics.id})`,
              ),
            ),
          )
          .orderBy(asc(schema.comics.title))
          .limit(perTypeLimit);
        for (const r of rows) {
          results.push({ ...r, type: "comic", href: `/comics/${r.slug}` });
        }
      } else if (type === "movie") {
        const rows = await this.db
          .select({
            id: schema.movies.id,
            title: schema.movies.title,
            slug: schema.movies.slug,
            coverFileId: schema.movies.coverFileId,
          })
          .from(schema.movies)
          .innerJoin(
            schema.libraryMemberships,
            and(
              eq(schema.libraryMemberships.userId, userId),
              eq(schema.libraryMemberships.targetType, "movie"),
              eq(schema.libraryMemberships.targetId, schema.movies.id),
            ),
          )
          .where(sql`strpos(lower(${schema.movies.title}), ${q}) > 0`)
          .orderBy(asc(schema.movies.title))
          .limit(perTypeLimit);
        for (const r of rows) {
          results.push({ ...r, type: "movie", href: `/movies/${r.slug}` });
        }
      } else if (type === "tv") {
        const rows = await this.db
          .select({
            id: schema.tvShows.id,
            title: schema.tvShows.title,
            slug: schema.tvShows.slug,
            coverFileId: schema.tvShows.coverFileId,
          })
          .from(schema.tvShows)
          .innerJoin(
            schema.libraryMemberships,
            and(
              eq(schema.libraryMemberships.userId, userId),
              eq(schema.libraryMemberships.targetType, "show"),
              eq(schema.libraryMemberships.targetId, schema.tvShows.id),
            ),
          )
          .where(sql`strpos(lower(${schema.tvShows.title}), ${q}) > 0`)
          .orderBy(asc(schema.tvShows.title))
          .limit(perTypeLimit);
        for (const r of rows) {
          results.push({ ...r, type: "tv", href: `/tv/shows/${r.slug}` });
        }
      }
    }

    return results.slice(0, limit);
  }

  private async semanticGroup(
    userId: string,
    entity: EntityRef,
    pagination: { limit: number; cursor: number },
    readableTypes?: Set<RelationshipEntityType>,
  ) {
    const readable = readableTypes ?? (await this.readableTypesForUser(userId));
    const subjectPredicate = or(
      and(
        eq(schema.creativeWorkRelationships.sourceType, entity.type),
        eq(schema.creativeWorkRelationships.sourceId, entity.id),
      ),
      and(
        eq(schema.creativeWorkRelationships.targetType, entity.type),
        eq(schema.creativeWorkRelationships.targetId, entity.id),
      ),
    );

    const directRows = await this.db
      .select()
      .from(schema.creativeWorkRelationships)
      .where(subjectPredicate)
      .orderBy(asc(schema.creativeWorkRelationships.createdAt));

    const directEdges = directRows.map((row) => {
      const outgoing =
        row.sourceType === entity.type && row.sourceId === entity.id;
      const target: EntityRef = outgoing
        ? {
            type: relationshipEntityTypeSchema.parse(row.targetType),
            id: row.targetId,
          }
        : {
            type: relationshipEntityTypeSchema.parse(row.sourceType),
            id: row.sourceId,
          };
      const stored = relationshipTypeSchema.parse(row.relationshipType);
      return {
        id: row.id,
        target,
        relationshipType: outgoing ? stored : inverseRelationshipType(stored),
      };
    });

    const directAccessible = await this.accessibleEntities(
      userId,
      directEdges.map((e) => e.target),
      readable,
    );
    const visibleDirectEdges = directEdges.filter((e) =>
      directAccessible.has(`${e.target.type}:${e.target.id}`),
    );

    // Deduplicate canonical/inverse pairs by target + relationshipType
    const seenDirectKeys = new Set<string>();
    const dedupedDirect = visibleDirectEdges.filter((e) => {
      const key = `${e.target.type}:${e.target.id}:${e.relationshipType}`;
      if (seenDirectKeys.has(key)) return false;
      seenDirectKeys.add(key);
      return true;
    });

    const directTargetSet = new Set(
      dedupedDirect.map((e) => `${e.target.type}:${e.target.id}`),
    );

    // Bounded 1-hop common-source discovery: only when this work is linked to a visible source work S
    const sourceRefs = dedupedDirect
      .filter((e) => DERIVATIVE_TO_SOURCE_TYPES.has(e.relationshipType))
      .slice(0, 20)
      .map((e) => e.target);

    type DerivedCandidate = {
      id: string;
      target: EntityRef;
      relationshipType: RelationshipType;
      via: EntityRef;
    };
    const derivedCandidates: DerivedCandidate[] = [];

    if (sourceRefs.length > 0) {
      const siblingConditions = sourceRefs.flatMap((src) => [
        and(
          eq(schema.creativeWorkRelationships.sourceType, src.type),
          eq(schema.creativeWorkRelationships.sourceId, src.id),
          inArray(
            schema.creativeWorkRelationships.relationshipType,
            SOURCE_TO_DERIVATIVE_TYPES,
          ),
        ),
        and(
          eq(schema.creativeWorkRelationships.targetType, src.type),
          eq(schema.creativeWorkRelationships.targetId, src.id),
          inArray(
            schema.creativeWorkRelationships.relationshipType,
            DERIVATIVE_TO_SOURCE_ARRAY,
          ),
        ),
      ]);

      const siblingRows = await this.db
        .select()
        .from(schema.creativeWorkRelationships)
        .where(or(...siblingConditions))
        .orderBy(asc(schema.creativeWorkRelationships.createdAt))
        .limit(100);

      const sourceKeySet = new Set(
        sourceRefs.map((s) => `${s.type}:${s.id}`),
      );
      const seenDerived = new Set<string>();

      for (const row of siblingRows) {
        const srcIsSource = sourceKeySet.has(
          `${row.sourceType}:${row.sourceId}`,
        );
        const via: EntityRef = srcIsSource
          ? {
              type: relationshipEntityTypeSchema.parse(row.sourceType),
              id: row.sourceId,
            }
          : {
              type: relationshipEntityTypeSchema.parse(row.targetType),
              id: row.targetId,
            };
        const sibling: EntityRef = srcIsSource
          ? {
              type: relationshipEntityTypeSchema.parse(row.targetType),
              id: row.targetId,
            }
          : {
              type: relationshipEntityTypeSchema.parse(row.sourceType),
              id: row.sourceId,
            };
        const siblingKey = `${sibling.type}:${sibling.id}`;
        if (
          (sibling.type === entity.type && sibling.id === entity.id) ||
          directTargetSet.has(siblingKey) ||
          seenDerived.has(siblingKey)
        ) {
          continue;
        }
        seenDerived.add(siblingKey);
        const stored = relationshipTypeSchema.parse(row.relationshipType);
        const relFromSource = srcIsSource
          ? stored
          : inverseRelationshipType(stored);
        derivedCandidates.push({
          id: row.id,
          target: sibling,
          relationshipType: relFromSource,
          via,
        });
      }
    }

    const derivedAccessible = derivedCandidates.length
      ? await this.accessibleEntities(
          userId,
          derivedCandidates.map((c) => c.target),
          readable,
        )
      : new Set<string>();

    const visibleDerived = derivedCandidates.filter((c) =>
      derivedAccessible.has(`${c.target.type}:${c.target.id}`),
    );

    const total = dedupedDirect.length + visibleDerived.length;
    const combined = [
      ...dedupedDirect.map((d) => ({ kind: "direct" as const, ...d })),
      ...visibleDerived.map((d) => ({
        kind: "derived_via_source" as const,
        ...d,
      })),
    ];

    const pageEntries = combined.slice(
      pagination.cursor,
      pagination.cursor + pagination.limit,
    );

    const toResolve: EntityRef[] = [];
    for (const entry of pageEntries) {
      toResolve.push(entry.target);
      if (entry.kind === "derived_via_source") {
        toResolve.push(entry.via);
      }
    }
    const resolvedMap = await this.resolveWorks(toResolve);

    const items: RelatedSemanticItem[] = [];
    for (const entry of pageEntries) {
      const target = resolvedMap.get(`${entry.target.type}:${entry.target.id}`);
      if (!target) continue;
      if (entry.kind === "direct") {
        items.push({
          ...target,
          relationshipId: entry.id,
          relationshipType: entry.relationshipType,
          connectionKind: "direct",
          provenance: "user",
        });
      } else {
        const viaWork = resolvedMap.get(`${entry.via.type}:${entry.via.id}`);
        items.push({
          ...target,
          relationshipId: entry.id,
          relationshipType: entry.relationshipType,
          connectionKind: "derived_via_source",
          viaWork,
          sourceRelationshipType: entry.relationshipType,
          provenance: "user",
        });
      }
    }

    return {
      count: total,
      items,
      nextCursor:
        pagination.cursor + pagination.limit < total
          ? pagination.cursor + pagination.limit
          : null,
    };
  }

  private async peopleGroup(entity: EntityRef) {
    const targetType = entity.type === "tv" ? "show" : entity.type;
    const rows = await this.db
      .select({
        id: schema.people.id,
        name: schema.people.name,
        slug: schema.people.slug,
        role: schema.personCredits.role,
        character: schema.personCredits.character,
        sortOrder: schema.personCredits.sortOrder,
      })
      .from(schema.personCredits)
      .innerJoin(
        schema.people,
        eq(schema.personCredits.peopleId, schema.people.id),
      )
      .where(
        and(
          eq(schema.personCredits.targetType, targetType),
          eq(schema.personCredits.targetId, entity.id),
        ),
      )
      .orderBy(asc(schema.personCredits.sortOrder));
    return {
      count: rows.length,
      items: rows.map((row) => ({ ...row, href: `/people/${row.slug}` })),
    };
  }

  private async seriesGroup(entity: EntityRef) {
    if (entity.type === "book") {
      const items = await this.db
        .select({
          id: schema.bookSeries.id,
          name: schema.bookSeries.name,
          position: schema.bookSeriesMembers.position,
        })
        .from(schema.bookSeriesMembers)
        .innerJoin(
          schema.bookSeries,
          eq(schema.bookSeriesMembers.seriesId, schema.bookSeries.id),
        )
        .where(eq(schema.bookSeriesMembers.bookId, entity.id));
      return { count: items.length, items };
    }
    if (entity.type === "audiobook") {
      const items = await this.db
        .select({
          id: schema.audiobookSeries.id,
          name: schema.audiobookSeries.name,
          position: schema.audiobookSeriesMembers.position,
        })
        .from(schema.audiobookSeriesMembers)
        .innerJoin(
          schema.audiobookSeries,
          eq(schema.audiobookSeriesMembers.seriesId, schema.audiobookSeries.id),
        )
        .where(eq(schema.audiobookSeriesMembers.audiobookId, entity.id));
      return { count: items.length, items };
    }
    if (entity.type === "comic") {
      const items = await this.db
        .select({
          id: schema.comicSeries.id,
          name: schema.comicSeries.title,
          position: schema.comics.issueNumberText,
        })
        .from(schema.comics)
        .innerJoin(
          schema.comicSeries,
          eq(schema.comics.seriesId, schema.comicSeries.id),
        )
        .where(eq(schema.comics.id, entity.id));
      return { count: items.length, items };
    }
    return { count: 0, items: [] };
  }

  private async representationsGroup(entity: EntityRef) {
    const workType = entity.type === "tv" ? "show" : entity.type;
    const expressions = await this.db
      .select({ id: schema.creativeWorkExpressions.id })
      .from(schema.creativeWorkExpressions)
      .where(
        and(
          eq(schema.creativeWorkExpressions.workType, workType),
          eq(schema.creativeWorkExpressions.workId, entity.id),
        ),
      );
    if (!expressions.length) return { count: 0, items: [] };
    const manifestations = await this.db
      .select({ id: schema.creativeWorkManifestations.id })
      .from(schema.creativeWorkManifestations)
      .where(
        inArray(
          schema.creativeWorkManifestations.expressionId,
          expressions.map((row) => row.id),
        ),
      );
    if (!manifestations.length) return { count: 0, items: [] };
    const rows = await this.db
      .select({
        id: schema.representations.id,
        format: schema.representations.format,
        domainModule: schema.representations.domainModule,
        unavailableAt: schema.representations.unavailableAt,
      })
      .from(schema.representations)
      .where(
        inArray(
          schema.representations.manifestationId,
          manifestations.map((row) => row.id),
        ),
      );
    return {
      count: rows.length,
      items: rows.map((row) => ({
        ...row,
        unavailableAt: row.unavailableAt?.toISOString() ?? null,
      })),
    };
  }

  private async readableTypesForUser(
    userId: string,
  ): Promise<Set<RelationshipEntityType>> {
    if (!this.authz) {
      return new Set(["book", "audiobook", "comic", "movie", "tv"]);
    }
    const perms = await this.authz.loadUserPermissions(userId);
    const readable = new Set<RelationshipEntityType>();
    for (const type of ["book", "audiobook", "comic", "movie", "tv"] as const) {
      if (perms.has(READ_PERMISSION_BY_ENTITY[type])) {
        readable.add(type);
      }
    }
    return readable;
  }

  private async accessibleEntities(
    userId: string,
    entities: EntityRef[],
    readableTypes?: Set<RelationshipEntityType>,
  ) {
    const result = new Set<string>();
    if (!entities.length) return result;
    const readable = readableTypes ?? (await this.readableTypesForUser(userId));

    const conditions = [];
    for (const type of ["book", "audiobook", "comic", "movie", "tv"] as const) {
      if (!readable.has(type)) continue;
      const ids = [
        ...new Set(
          entities
            .filter((entity) => entity.type === type)
            .map((entity) => entity.id),
        ),
      ];
      if (!ids.length) continue;
      conditions.push(
        and(
          eq(
            schema.libraryMemberships.targetType,
            libraryTargetTypeForRelationshipEntity(type),
          ),
          inArray(schema.libraryMemberships.targetId, ids),
        ),
      );
    }

    if (conditions.length > 0) {
      const rows = await this.db
        .select({
          targetType: schema.libraryMemberships.targetType,
          targetId: schema.libraryMemberships.targetId,
        })
        .from(schema.libraryMemberships)
        .where(
          and(
            eq(schema.libraryMemberships.userId, userId),
            or(...conditions),
          ),
        );
      for (const row of rows) {
        const entityType: RelationshipEntityType =
          row.targetType === "show"
            ? "tv"
            : (row.targetType as RelationshipEntityType);
        result.add(`${entityType}:${row.targetId}`);
      }
    }

    // Physical holdings also grant visibility for books and comics
    const physicalConditions = [];
    for (const type of ["book", "comic"] as const) {
      if (!readable.has(type)) continue;
      const ids = [
        ...new Set(
          entities
            .filter(
              (e) =>
                e.type === type && !result.has(`${e.type}:${e.id}`),
            )
            .map((e) => e.id),
        ),
      ];
      if (!ids.length) continue;
      physicalConditions.push(
        and(
          eq(schema.physicalHoldings.workType, type),
          inArray(schema.physicalHoldings.workId, ids),
        ),
      );
    }
    if (physicalConditions.length > 0) {
      const holdings = await this.db
        .select({
          workType: schema.physicalHoldings.workType,
          workId: schema.physicalHoldings.workId,
        })
        .from(schema.physicalHoldings)
        .where(
          and(
            eq(schema.physicalHoldings.userId, userId),
            or(...physicalConditions),
          ),
        );
      for (const h of holdings) {
        result.add(`${h.workType}:${h.workId}`);
      }
    }

    return result;
  }

  private async assertAccessible(
    userId: string,
    entity: EntityRef,
    readableTypes?: Set<RelationshipEntityType>,
  ) {
    const accessible = await this.accessibleEntities(
      userId,
      [entity],
      readableTypes,
    );
    if (accessible.has(`${entity.type}:${entity.id}`)) return;
    throw new ForbiddenError("Work not in your library");
  }

  private async assertEntityExists(entity: EntityRef) {
    let exists = false;
    if (entity.type === "book") {
      exists = Boolean(
        await this.db.query.books.findFirst({
          where: eq(schema.books.id, entity.id),
        }),
      );
    } else if (entity.type === "audiobook") {
      exists = Boolean(
        await this.db.query.audiobooks.findFirst({
          where: eq(schema.audiobooks.id, entity.id),
        }),
      );
    } else if (entity.type === "comic") {
      exists = Boolean(
        await this.db.query.comics.findFirst({
          where: eq(schema.comics.id, entity.id),
        }),
      );
    } else if (entity.type === "movie") {
      exists = Boolean(
        await this.db.query.movies.findFirst({
          where: eq(schema.movies.id, entity.id),
        }),
      );
    } else if (entity.type === "tv") {
      exists = Boolean(
        await this.db.query.tvShows.findFirst({
          where: eq(schema.tvShows.id, entity.id),
        }),
      );
    }
    if (!exists) throw new NotFoundError("Relationship target not found");
  }

  private async resolveWorks(entities: EntityRef[]) {
    const result = new Map<string, RelatedWorkRef>();
    if (!entities.length) return result;

    const byType = (type: RelationshipEntityType) => [
      ...new Set(
        entities.filter((item) => item.type === type).map((item) => item.id),
      ),
    ];

    const bookIds = byType("book");
    const audiobookIds = byType("audiobook");
    const comicIds = byType("comic");
    const movieIds = byType("movie");
    const tvIds = byType("tv");

    if (bookIds.length) {
      for (const row of await this.db
        .select({
          id: schema.books.id,
          title: schema.books.title,
          slug: schema.books.slug,
          coverFileId: schema.books.coverFileId,
        })
        .from(schema.books)
        .where(inArray(schema.books.id, bookIds))) {
        result.set(`book:${row.id}`, {
          ...row,
          type: "book",
          href: `/books/${row.slug}`,
        });
      }
    }
    if (audiobookIds.length) {
      for (const row of await this.db
        .select({
          id: schema.audiobooks.id,
          title: schema.audiobooks.title,
          slug: schema.audiobooks.slug,
          coverFileId: schema.audiobooks.coverFileId,
        })
        .from(schema.audiobooks)
        .where(inArray(schema.audiobooks.id, audiobookIds))) {
        result.set(`audiobook:${row.id}`, {
          ...row,
          type: "audiobook",
          href: `/audiobooks/${row.slug}`,
        });
      }
    }
    if (comicIds.length) {
      for (const row of await this.db
        .select({
          id: schema.comics.id,
          title: schema.comics.title,
          slug: schema.comics.slug,
          coverFileId: schema.comics.coverFileId,
        })
        .from(schema.comics)
        .where(inArray(schema.comics.id, comicIds))) {
        result.set(`comic:${row.id}`, {
          ...row,
          type: "comic",
          href: `/comics/${row.slug}`,
        });
      }
    }
    if (movieIds.length) {
      for (const row of await this.db
        .select({
          id: schema.movies.id,
          title: schema.movies.title,
          slug: schema.movies.slug,
          coverFileId: schema.movies.coverFileId,
        })
        .from(schema.movies)
        .where(inArray(schema.movies.id, movieIds))) {
        result.set(`movie:${row.id}`, {
          ...row,
          type: "movie",
          href: `/movies/${row.slug}`,
        });
      }
    }
    if (tvIds.length) {
      for (const row of await this.db
        .select({
          id: schema.tvShows.id,
          title: schema.tvShows.title,
          slug: schema.tvShows.slug,
          coverFileId: schema.tvShows.coverFileId,
        })
        .from(schema.tvShows)
        .where(inArray(schema.tvShows.id, tvIds))) {
        result.set(`tv:${row.id}`, {
          ...row,
          type: "tv",
          href: `/tv/shows/${row.slug}`,
        });
      }
    }
    return result;
  }

  toPublic(row: typeof schema.creativeWorkRelationships.$inferSelect) {
    return {
      id: row.id,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      targetType: row.targetType,
      targetId: row.targetId,
      relationshipType: row.relationshipType,
      provenance: "user" as const,
      createdAt: row.createdAt.toISOString(),
    };
  }
}

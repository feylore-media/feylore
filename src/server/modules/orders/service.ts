import { comicReadingStates } from "../comics/reading-relationships.js";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { AuthUser } from "../authorization/service.js";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { LibraryMembershipService } from "../library-membership/service.js";
import type { SearchIndex } from "../search/types.js";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import {
  createOrderSchema,
  orderEntrySchema,
  portableMediaReferenceSchema,
  resolveOrderEntrySchema,
  type OrderAssociation,
  type OrderDetail,
  type OrderEditor,
  type OrderEntry,
  type OrderEntryDraft,
  type OrderEntryResolutionPreview,
  type OrderEntryInput,
  type OrderMatchCandidate,
  type OrderPublic,
  type OrderResolutionPreview,
  type OrderRevision,
  type OrderSource,
  type OrderType,
  type PortableOrderEntry,
  type UpdateOrderInput,
  updateOrderSchema,
} from "../../../shared/orders.js";
import { WORK_SUBJECT_TYPES } from "../../../shared/subject.js";
import { ClubService } from "../clubs/service.js";
import { ShelfService } from "../shelves/service.js";
import { generateId } from "../../security/crypto.js";

type OrderRow = typeof schema.mediaOrders.$inferSelect;
type RevisionRow = typeof schema.mediaOrderRevisions.$inferSelect;
type OrderTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type AssociationInput = { shelfId?: string; clubId?: string };

const MAX_CLONED_ORDERS = 50;
const MAX_CLONED_ORDER_ENTRIES = 10_000;

function parseEntryDraft(entry: OrderEntryInput | OrderEntry): OrderEntryDraft {
  return orderEntrySchema.parse({
    id: entry.id,
    title: entry.title,
    domain: entry.domain,
    creator: entry.creator,
    releaseYear: entry.releaseYear,
    seasonNumber: entry.seasonNumber,
    episodeNumber: entry.episodeNumber,
    identifiers: entry.identifiers,
    source: entry.source,
    note: entry.note,
    optional: entry.optional,
    alternatives: entry.alternatives,
    group: entry.group,
  });
}

function referenceKey(entry: OrderEntryInput | OrderEntry): string {
  const parsed = portableMediaReferenceSchema.parse({
    title: entry.title,
    domain: entry.domain,
    creator: entry.creator,
    releaseYear: entry.releaseYear,
    seasonNumber: entry.seasonNumber,
    episodeNumber: entry.episodeNumber,
    identifiers: entry.identifiers,
  });
  return JSON.stringify({
    title: parsed.title.toLocaleLowerCase(),
    domain: parsed.domain ?? null,
    creator: parsed.creator?.toLocaleLowerCase() ?? null,
    releaseYear: parsed.releaseYear ?? null,
    seasonNumber: parsed.seasonNumber ?? null,
    episodeNumber: parsed.episodeNumber ?? null,
    identifiers: [...parsed.identifiers].sort((a, b) =>
      `${a.provider}:${a.value}`.localeCompare(`${b.provider}:${b.value}`),
    ),
  });
}

function normalizedTitle(title: string): string {
  return title.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function makePortableId(name: string): string {
  const slug =
    name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "order";
  return `${slug}-${generateId().slice(-8)}`;
}

function toPublic(
  row: OrderRow,
  revision: RevisionRow,
  canEdit: boolean,
): OrderPublic {
  return {
    id: row.id,
    portableId: row.portableId,
    ownerUserId: row.ownerUserId,
    name: revision.name,
    description: revision.description,
    type: revision.type as OrderType,
    source: revision.source as OrderSource | null,
    continuity: revision.continuity,
    currentRevision: row.currentRevisionNumber,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    canEdit,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toRevision(row: RevisionRow): OrderRevision {
  return {
    id: row.id,
    orderId: row.orderId,
    number: row.revisionNumber,
    name: row.name,
    description: row.description,
    type: row.type as OrderType,
    source: row.source as OrderSource | null,
    continuity: row.continuity,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt.toISOString(),
  };
}

export class OrderService {
  constructor(
    private readonly db: Database,
    private readonly shelves: ShelfService,
    private readonly clubs: ClubService,
    private readonly search: SearchIndex,
    private readonly libraryMembership: LibraryMembershipService,
  ) {}

  async listContextualSubjectEntries(
    subjectType: string,
    subjectId: string,
    accessibleShelfIds: string[],
  ) {
    if (!accessibleShelfIds.length) return [];
    const result = await this.db.$client.query<{
      order_id: string;
      order_name: string;
      shelf_id: string;
      shelf_name: string;
      shelf_kind: string;
      position: number;
      entry_id: string;
      entry_title: string | null;
    }>(
      `SELECT order_row.id AS order_id, revision.name AS order_name,
         shelf.id AS shelf_id, shelf.name AS shelf_name, shelf.kind AS shelf_kind,
         entry.position, stable_entry.stable_id AS entry_id,
         entry.content->>'title' AS entry_title
       FROM shelf_orders association
       JOIN shelves shelf ON shelf.id=association.shelf_id
       JOIN media_orders order_row ON order_row.id=association.order_id AND order_row.archived_at IS NULL
       JOIN media_order_revisions revision
         ON revision.order_id=order_row.id AND revision.revision_number=order_row.current_revision_number
       JOIN media_order_revision_entries entry
         ON entry.revision_id=revision.id AND entry.resolution='resolved'
         AND entry.resolved_subject_type=$2::text AND entry.resolved_subject_id=$3::text
       JOIN media_order_entries stable_entry ON stable_entry.id=entry.order_entry_id
       WHERE association.shelf_id=ANY($1::uuid[])
       ORDER BY lower(revision.name), order_row.id, entry.position, shelf.id
       LIMIT 101`,
      [accessibleShelfIds, subjectType, subjectId],
    );
    if (result.rows.length > 100) {
      throw new ValidationError(
        "This work has more associated Order entries than contextual discovery supports",
      );
    }
    return result.rows;
  }

  async getOrder(orderId: string): Promise<OrderRow> {
    const order = await this.db.query.mediaOrders.findFirst({
      where: eq(schema.mediaOrders.id, orderId),
    });
    if (!order) throw new NotFoundError("Order not found");
    return order;
  }

  async canEdit(user: AuthUser, order: OrderRow): Promise<boolean> {
    if (order.archivedAt) return false;
    if (order.ownerUserId === user.id) return true;
    const grant = await this.db.query.mediaOrderGrants.findFirst({
      where: and(
        eq(schema.mediaOrderGrants.orderId, order.id),
        eq(schema.mediaOrderGrants.userId, user.id),
        eq(schema.mediaOrderGrants.canEdit, true),
      ),
    });
    return !!grant;
  }

  async canView(user: AuthUser, order: OrderRow): Promise<boolean> {
    if (order.ownerUserId === user.id) return true;
    const grant = await this.db.query.mediaOrderGrants.findFirst({
      where: and(
        eq(schema.mediaOrderGrants.orderId, order.id),
        eq(schema.mediaOrderGrants.userId, user.id),
      ),
    });
    if (grant) return true;

    const [shelfAssociations, clubAssociations] = await Promise.all([
      this.db
        .select({ shelfId: schema.shelfOrders.shelfId })
        .from(schema.shelfOrders)
        .where(eq(schema.shelfOrders.orderId, order.id)),
      this.db
        .select({ clubId: schema.clubOrders.clubId })
        .from(schema.clubOrders)
        .where(eq(schema.clubOrders.orderId, order.id)),
    ]);

    for (const association of shelfAssociations) {
      const shelf = await this.shelves.getShelf(association.shelfId);
      if (await this.shelves.canView(user, shelf)) return true;
    }
    for (const association of clubAssociations) {
      const club = await this.clubs.getClub(association.clubId);
      if (await this.clubs.canView(user, club)) return true;
    }
    return false;
  }

  private async requireView(
    user: AuthUser,
    orderId: string,
  ): Promise<OrderRow> {
    const order = await this.getOrder(orderId);
    if (!(await this.canView(user, order))) throw new ForbiddenError();
    return order;
  }

  private async requireEdit(
    user: AuthUser,
    orderId: string,
  ): Promise<OrderRow> {
    const order = await this.getOrder(orderId);
    if (!(await this.canEdit(user, order))) throw new ForbiddenError();
    return order;
  }

  private async assertAssociationManager(
    user: AuthUser,
    association: AssociationInput,
  ): Promise<void> {
    if (association.shelfId) {
      const shelf = await this.shelves.getShelf(association.shelfId);
      if (!(await this.shelves.canEdit(user, shelf)))
        throw new ForbiddenError();
    }
    if (association.clubId) {
      const club = await this.clubs.getClub(association.clubId);
      if (!(await this.clubs.canModerate(user, club))) {
        throw new ForbiddenError();
      }
    }
    if (!association.shelfId && !association.clubId) {
      throw new ValidationError("A shelf or Club association is required");
    }
  }

  private async listVisibleAssociations(
    user: AuthUser,
    orderId: string,
  ): Promise<OrderAssociation[]> {
    const shelfRows = await this.db
      .select({ shelf: schema.shelves })
      .from(schema.shelfOrders)
      .innerJoin(
        schema.shelves,
        eq(schema.shelfOrders.shelfId, schema.shelves.id),
      )
      .where(eq(schema.shelfOrders.orderId, orderId));
    const clubRows = await this.db
      .select({ club: schema.clubs })
      .from(schema.clubOrders)
      .innerJoin(schema.clubs, eq(schema.clubOrders.clubId, schema.clubs.id))
      .where(eq(schema.clubOrders.orderId, orderId));

    const visible: OrderAssociation[] = [];
    for (const { shelf } of shelfRows) {
      if (await this.shelves.canView(user, shelf)) {
        visible.push({ kind: "shelf", id: shelf.id, name: shelf.name });
      }
    }
    for (const { club } of clubRows) {
      if (await this.clubs.canView(user, club)) {
        visible.push({ kind: "club", id: club.id, name: club.name });
      }
    }
    return visible;
  }

  async listAccessible(
    user: AuthUser,
    filter: { shelfId?: string; clubId?: string; includeArchived?: boolean },
  ) {
    if (filter.shelfId && filter.clubId) {
      throw new ValidationError("Filter by a shelf or Club, not both");
    }

    const orderIds = new Set<string>();
    if (filter.shelfId) {
      await this.shelves.requireView(user, filter.shelfId);
      const rows = await this.db
        .select({ orderId: schema.shelfOrders.orderId })
        .from(schema.shelfOrders)
        .where(eq(schema.shelfOrders.shelfId, filter.shelfId));
      for (const row of rows) orderIds.add(row.orderId);
    } else if (filter.clubId) {
      await this.clubs.requireView(user, filter.clubId);
      const rows = await this.db
        .select({ orderId: schema.clubOrders.orderId })
        .from(schema.clubOrders)
        .where(eq(schema.clubOrders.clubId, filter.clubId));
      for (const row of rows) orderIds.add(row.orderId);
    } else {
      const [owned, grants, accessibleShelves, accessibleClubs] =
        await Promise.all([
          this.db
            .select({ id: schema.mediaOrders.id })
            .from(schema.mediaOrders)
            .where(eq(schema.mediaOrders.ownerUserId, user.id)),
          this.db
            .select({ orderId: schema.mediaOrderGrants.orderId })
            .from(schema.mediaOrderGrants)
            .where(eq(schema.mediaOrderGrants.userId, user.id)),
          this.shelves.listAccessible(user),
          this.clubs.listAccessible(user),
        ]);
      for (const row of owned) orderIds.add(row.id);
      for (const row of grants) orderIds.add(row.orderId);
      const [shelfOrders, clubOrders] = await Promise.all([
        accessibleShelves.length
          ? this.db
              .select({ orderId: schema.shelfOrders.orderId })
              .from(schema.shelfOrders)
              .where(
                inArray(
                  schema.shelfOrders.shelfId,
                  accessibleShelves.map((shelf) => shelf.id),
                ),
              )
          : [],
        accessibleClubs.length
          ? this.db
              .select({ orderId: schema.clubOrders.orderId })
              .from(schema.clubOrders)
              .where(
                inArray(
                  schema.clubOrders.clubId,
                  accessibleClubs.map((club) => club.id),
                ),
              )
          : [],
      ]);
      for (const row of shelfOrders) orderIds.add(row.orderId);
      for (const row of clubOrders) orderIds.add(row.orderId);
    }

    if (!orderIds.size) return [];
    const rows = await this.db
      .select()
      .from(schema.mediaOrders)
      .where(inArray(schema.mediaOrders.id, [...orderIds]));

    const result = [];
    for (const order of rows) {
      if (!filter.includeArchived && order.archivedAt) continue;
      if (!(await this.canView(user, order))) continue;
      const revision = await this.getRevision(
        order.id,
        order.currentRevisionNumber,
      );
      if (!revision) continue;
      result.push({
        order: toPublic(order, revision, await this.canEdit(user, order)),
        associations: await this.listVisibleAssociations(user, order.id),
      });
    }
    return result;
  }

  async getDetail(
    user: AuthUser,
    orderId: string,
    revisionNumber?: number,
    pageQuery?: { offset?: number; limit?: number },
  ): Promise<OrderDetail> {
    const order = await this.requireView(user, orderId);
    const revision = await this.getRevision(
      order.id,
      revisionNumber ?? order.currentRevisionNumber,
    );
    if (!revision) throw new NotFoundError("Order revision not found");
    const offset = pageQuery?.offset ?? 0;
    const limit = pageQuery?.limit;
    const [storedEntries, countRow] = await Promise.all([
      this.getStoredRevisionEntries(revision.id, offset, limit),
      limit !== undefined
        ? this.db
            .select({ count: sql<number>`count(*)::int` })
            .from(schema.mediaOrderRevisionEntries)
            .where(eq(schema.mediaOrderRevisionEntries.revisionId, revision.id))
            .then((rows) => rows[0])
        : Promise.resolve(undefined),
    ]);
    const entries = await this.forViewer(user.id, storedEntries);
    const currentRevision = await this.getRevision(
      order.id,
      order.currentRevisionNumber,
    );
    if (!currentRevision)
      throw new NotFoundError("Current Order revision not found");
    return {
      order: toPublic(order, currentRevision, await this.canEdit(user, order)),
      revision: toRevision(revision),
      entries,
      associations: await this.listVisibleAssociations(user, order.id),
      editors: await this.listEditors(order.id),
      ...(limit !== undefined
        ? {
            page: {
              totalEntries: countRow?.count ?? entries.length,
              offset,
              limit,
            },
          }
        : {}),
    };
  }

  async listRevisions(
    user: AuthUser,
    orderId: string,
  ): Promise<OrderRevision[]> {
    await this.requireView(user, orderId);
    const rows = await this.db
      .select()
      .from(schema.mediaOrderRevisions)
      .where(eq(schema.mediaOrderRevisions.orderId, orderId))
      .orderBy(asc(schema.mediaOrderRevisions.revisionNumber));
    return rows.map(toRevision);
  }

  async previewResolution(
    user: AuthUser,
    orderId: string,
    offset: number,
    limit: number,
  ): Promise<OrderResolutionPreview> {
    const order = await this.requireView(user, orderId);
    const revision = await this.getRevision(
      orderId,
      order.currentRevisionNumber,
    );
    if (!revision) throw new NotFoundError("Current Order revision not found");
    const [countRow, entries] = await Promise.all([
      this.db
        .select({
          count: sql<number>`count(*)::int`,
        })
        .from(schema.mediaOrderRevisionEntries)
        .where(eq(schema.mediaOrderRevisionEntries.revisionId, revision.id))
        .then((rows) => rows[0]),
      this.getStoredRevisionEntries(revision.id, offset, limit),
    ]);

    return {
      totalEntries: countRow?.count ?? 0,
      offset,
      limit,
      entries: await this.previewEntries(
        user,
        entries.map((entry) => ({
          id: entry.id,
          position: entry.position,
          title: entry.title,
          domain: entry.domain,
        })),
      ),
    };
  }

  async previewPortableOrder(
    user: AuthUser,
    entries: PortableOrderEntry[],
  ): Promise<OrderEntryResolutionPreview[]> {
    return this.previewEntries(
      user,
      entries.map((entry, position) => ({
        id: entry.id,
        position,
        title: entry.title,
        domain: entry.domain,
      })),
    );
  }

  private async previewEntries(
    user: AuthUser,
    entries: {
      id: string;
      position: number;
      title: string;
      domain?: (typeof WORK_SUBJECT_TYPES)[number];
    }[],
  ): Promise<OrderEntryResolutionPreview[]> {
    const previewEntries: OrderEntryResolutionPreview[] = [];
    for (const entry of entries) {
      const query = await this.search.query({
        userId: user.id,
        q: entry.title,
        types: entry.domain ? [entry.domain] : [...WORK_SUBJECT_TYPES],
        limit: 50,
      });
      const exactResults = query.results.filter(
        (result) =>
          normalizedTitle(result.title) === normalizedTitle(entry.title),
      );
      const idsByType = new Map<string, Set<string>>();
      for (const result of exactResults) {
        const ids = idsByType.get(result.type) ?? new Set<string>();
        ids.add(result.id);
        idsByType.set(result.type, ids);
      }

      const accessibleByType = new Map<string, Set<string>>();
      for (const [type, ids] of idsByType) {
        accessibleByType.set(
          type,
          await this.shelves.accessibleSubjectIdsForUser(user.id, type, [
            ...ids,
          ]),
        );
      }
      const candidates: OrderMatchCandidate[] = exactResults
        .filter((result) => accessibleByType.get(result.type)?.has(result.id))
        .map((result) => ({
          type: result.type,
          id: result.id,
          title: result.title,
        }))
        .filter(
          (candidate, index, list) =>
            list.findIndex(
              (other) =>
                other.type === candidate.type && other.id === candidate.id,
            ) === index,
        );
      previewEntries.push({
        entryId: entry.id,
        position: entry.position,
        state:
          candidates.length === 0
            ? "unresolved"
            : candidates.length === 1
              ? "resolved"
              : "ambiguous",
        candidates,
      });
    }
    return previewEntries;
  }

  async resolveEntry(
    user: AuthUser,
    orderId: string,
    entryId: string,
    rawInput: unknown,
  ): Promise<number> {
    const input = resolveOrderEntrySchema.parse(rawInput);
    const order = await this.requireEdit(user, orderId);
    if (order.currentRevisionNumber !== input.expectedRevision) {
      throw new ConflictError("Order has changed; reload before saving");
    }
    const current = await this.getRevision(
      orderId,
      order.currentRevisionNumber,
    );
    if (!current) throw new NotFoundError("Current Order revision not found");
    const entries = await this.getStoredRevisionEntries(current.id);
    const selected = entries.find((entry) => entry.id === entryId);
    if (!selected) throw new NotFoundError("Order entry not found");
    if (selected.domain && selected.domain !== input.subjectType) {
      throw new ValidationError(
        "Selected media domain does not match the entry",
      );
    }
    const accessibleIds = await this.shelves.accessibleSubjectIdsForUser(
      user.id,
      input.subjectType,
      [input.subjectId],
    );
    if (!accessibleIds.has(input.subjectId)) {
      throw new ForbiddenError("Selected media is not accessible");
    }
    if (
      selected.resolution.state === "resolved" &&
      selected.resolution.subjectType === input.subjectType &&
      selected.resolution.subjectId === input.subjectId
    ) {
      return order.currentRevisionNumber;
    }

    const resolvedEntries = entries.map((entry) =>
      entry.id === entryId
        ? {
            ...entry,
            resolution: {
              state: "resolved" as const,
              subjectType: input.subjectType,
              subjectId: input.subjectId,
            },
          }
        : entry,
    );
    const nextRevisionNumber = order.currentRevisionNumber + 1;
    const revisionId = generateId();
    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(schema.mediaOrders)
        .set({
          currentRevisionNumber: nextRevisionNumber,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(schema.mediaOrders.id, orderId),
            eq(
              schema.mediaOrders.currentRevisionNumber,
              input.expectedRevision,
            ),
            isNull(schema.mediaOrders.archivedAt),
          ),
        )
        .returning({ id: schema.mediaOrders.id });
      if (!updated.length) {
        throw new ConflictError("Order has changed; reload before saving");
      }

      await tx.insert(schema.mediaOrderRevisions).values({
        id: revisionId,
        orderId,
        revisionNumber: nextRevisionNumber,
        name: current.name,
        description: current.description,
        type: current.type,
        source: current.source,
        continuity: current.continuity,
        createdByUserId: user.id,
      });
      await this.insertRevisionEntries(
        tx,
        orderId,
        revisionId,
        resolvedEntries,
        resolvedEntries,
      );
    });
    return nextRevisionNumber;
  }

  async create(user: AuthUser, rawInput: unknown): Promise<string> {
    const input = createOrderSchema.parse(rawInput);
    await this.assertAssociationManager(user, input);
    this.assertUniqueEntryIds(input.entries);
    const orderId = generateId();
    const revisionId = generateId();
    const portableId = input.portableId ?? makePortableId(input.name);
    const now = new Date();

    await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(schema.mediaOrders)
        .values({
          id: orderId,
          portableId,
          ownerUserId: user.id,
          currentRevisionNumber: 1,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({
          target: schema.mediaOrders.portableId,
        })
        .returning({ id: schema.mediaOrders.id });
      if (!inserted.length) {
        throw new ConflictError("Portable Order ID already exists");
      }
      await tx.insert(schema.mediaOrderRevisions).values({
        id: revisionId,
        orderId,
        revisionNumber: 1,
        name: input.name,
        description: input.description ?? null,
        type: input.type,
        source: input.source ?? null,
        continuity: input.continuity ?? null,
        createdByUserId: user.id,
        createdAt: now,
      });
      await this.insertRevisionEntries(
        tx,
        orderId,
        revisionId,
        input.entries,
        [],
      );
      if (input.shelfId) {
        await tx.insert(schema.shelfOrders).values({
          shelfId: input.shelfId,
          orderId,
          createdByUserId: user.id,
        });
      }
      if (input.clubId) {
        await tx.insert(schema.clubOrders).values({
          clubId: input.clubId,
          orderId,
          createdByUserId: user.id,
        });
      }
    });
    return orderId;
  }

  /** Copies only Order associations attached to Shelves in the clone map. */
  async cloneShelfOrdersInTransaction(
    tx: OrderTransaction,
    user: AuthUser,
    sourceToTargetShelfIds: ReadonlyMap<string, string>,
  ): Promise<number> {
    const sourceShelfIds = [...sourceToTargetShelfIds.keys()];
    if (sourceShelfIds.length === 0) return 0;
    const associations = await tx
      .select({
        shelfId: schema.shelfOrders.shelfId,
        orderId: schema.shelfOrders.orderId,
        order: schema.mediaOrders,
      })
      .from(schema.shelfOrders)
      .innerJoin(
        schema.mediaOrders,
        eq(schema.mediaOrders.id, schema.shelfOrders.orderId),
      )
      .where(inArray(schema.shelfOrders.shelfId, sourceShelfIds));
    const orders = new Map<string, OrderRow>();
    for (const { order } of associations) orders.set(order.id, order);
    if (orders.size > MAX_CLONED_ORDERS) {
      throw new ValidationError(
        "This Shelf hierarchy has more associated Orders than one clone can copy",
      );
    }

    const orderIds = [...orders.keys()];
    const revisions = await tx
      .select()
      .from(schema.mediaOrderRevisions)
      .where(inArray(schema.mediaOrderRevisions.orderId, orderIds));
    const currentRevisionByOrderId = new Map(
      revisions
        .filter(
          (revision) =>
            orders.get(revision.orderId)?.currentRevisionNumber ===
            revision.revisionNumber,
        )
        .map((revision) => [revision.orderId, revision]),
    );
    if (currentRevisionByOrderId.size !== orders.size) {
      throw new NotFoundError("Current Order revision not found");
    }
    const revisionIdToOrderId = new Map(
      [...currentRevisionByOrderId].map(([orderId, revision]) => [
        revision.id,
        orderId,
      ]),
    );
    const storedEntriesByOrderId = new Map(
      orderIds.map((orderId) => [orderId, [] as OrderEntry[]]),
    );
    const revisionIds = [...revisionIdToOrderId.keys()];
    const entryRows = revisionIds.length
      ? await tx
          .select({
            revisionId: schema.mediaOrderRevisionEntries.revisionId,
            stableId: schema.mediaOrderEntries.stableId,
            entry: schema.mediaOrderRevisionEntries,
          })
          .from(schema.mediaOrderRevisionEntries)
          .innerJoin(
            schema.mediaOrderEntries,
            eq(
              schema.mediaOrderRevisionEntries.orderEntryId,
              schema.mediaOrderEntries.id,
            ),
          )
          .where(
            inArray(schema.mediaOrderRevisionEntries.revisionId, revisionIds),
          )
          .orderBy(asc(schema.mediaOrderRevisionEntries.position))
      : [];
    if (entryRows.length > MAX_CLONED_ORDER_ENTRIES) {
      throw new ValidationError(
        "Associated Orders exceed the entry limit for one clone",
      );
    }
    for (const { revisionId, stableId, entry } of entryRows) {
      const orderId = revisionIdToOrderId.get(revisionId);
      if (!orderId) continue;
      storedEntriesByOrderId.get(orderId)!.push({
        ...orderEntrySchema.parse(entry.content),
        id: stableId,
        position: entry.position,
        resolution: {
          state: entry.resolution,
          subjectType: entry.resolvedSubjectType,
          subjectId: entry.resolvedSubjectId,
        },
      });
    }
    const flatEntries = [...storedEntriesByOrderId.values()].flat();
    const viewerEntries = await this.forViewer(user.id, flatEntries);
    let viewerEntryOffset = 0;
    const copiedOrderIds = new Map<string, string>();
    for (const sourceOrder of orders.values()) {
      const revision = currentRevisionByOrderId.get(sourceOrder.id)!;
      const storedEntries = storedEntriesByOrderId.get(sourceOrder.id)!;
      // Redact local identity fields for media the cloning user cannot access;
      // portable descriptions and advanced entry fields remain available.
      const entries = viewerEntries.slice(
        viewerEntryOffset,
        viewerEntryOffset + storedEntries.length,
      );
      viewerEntryOffset += storedEntries.length;
      const orderId = generateId();
      const revisionId = generateId();
      const now = new Date();
      const name = `${revision.name} (copy)`.slice(0, 200);
      await tx.insert(schema.mediaOrders).values({
        id: orderId,
        portableId: makePortableId(name),
        ownerUserId: user.id,
        currentRevisionNumber: 1,
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(schema.mediaOrderRevisions).values({
        id: revisionId,
        orderId,
        revisionNumber: 1,
        name,
        description: revision.description,
        type: revision.type,
        source: revision.source,
        continuity: revision.continuity,
        createdByUserId: user.id,
        createdAt: now,
      });
      await this.insertRevisionEntries(
        tx,
        orderId,
        revisionId,
        entries,
        entries,
      );
      copiedOrderIds.set(sourceOrder.id, orderId);
    }

    const copiedAssociations = associations.flatMap(({ shelfId, orderId }) => {
      const targetShelfId = sourceToTargetShelfIds.get(shelfId);
      const targetOrderId = copiedOrderIds.get(orderId);
      return targetShelfId && targetOrderId
        ? [{ shelfId: targetShelfId, orderId: targetOrderId }]
        : [];
    });
    if (copiedAssociations.length) {
      await tx.insert(schema.shelfOrders).values(
        copiedAssociations.map((association) => ({
          ...association,
          createdByUserId: user.id,
        })),
      );
    }
    return orders.size;
  }

  async update(
    user: AuthUser,
    orderId: string,
    rawInput: unknown,
  ): Promise<number> {
    const input: UpdateOrderInput = updateOrderSchema.parse(rawInput);
    const order = await this.requireEdit(user, orderId);
    if (order.currentRevisionNumber !== input.expectedRevision) {
      throw new ConflictError("Order has changed; reload before saving");
    }
    const current = await this.getRevision(
      orderId,
      order.currentRevisionNumber,
    );
    if (!current) throw new NotFoundError("Current Order revision not found");
    const currentEntries = await this.getStoredRevisionEntries(current.id);
    const entries = input.entries
      ? this.assignStableIds(input.entries, currentEntries)
      : currentEntries;
    this.assertUniqueEntryIds(entries);

    const nextRevisionNumber = order.currentRevisionNumber + 1;
    const revisionId = generateId();
    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(schema.mediaOrders)
        .set({
          currentRevisionNumber: nextRevisionNumber,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(schema.mediaOrders.id, orderId),
            eq(
              schema.mediaOrders.currentRevisionNumber,
              input.expectedRevision,
            ),
            isNull(schema.mediaOrders.archivedAt),
          ),
        )
        .returning({ id: schema.mediaOrders.id });
      if (!updated.length) {
        throw new ConflictError("Order has changed; reload before saving");
      }

      await tx.insert(schema.mediaOrderRevisions).values({
        id: revisionId,
        orderId,
        revisionNumber: nextRevisionNumber,
        name: input.name ?? current.name,
        description:
          input.description === undefined
            ? current.description
            : input.description,
        type: input.type ?? current.type,
        source: input.source === undefined ? current.source : input.source,
        continuity:
          input.continuity === undefined
            ? current.continuity
            : input.continuity,
        createdByUserId: user.id,
      });
      await this.insertRevisionEntries(
        tx,
        orderId,
        revisionId,
        entries,
        currentEntries,
      );
    });
    return nextRevisionNumber;
  }

  async associate(
    user: AuthUser,
    orderId: string,
    association: AssociationInput,
  ): Promise<void> {
    const order = await this.requireView(user, orderId);
    if (order.archivedAt)
      throw new ValidationError("Archived Orders cannot be associated");
    await this.assertAssociationManager(user, association);
    await this.db.transaction(async (tx) => {
      if (association.shelfId) {
        await tx
          .insert(schema.shelfOrders)
          .values({
            shelfId: association.shelfId,
            orderId,
            createdByUserId: user.id,
          })
          .onConflictDoNothing();
      }
      if (association.clubId) {
        await tx
          .insert(schema.clubOrders)
          .values({
            clubId: association.clubId,
            orderId,
            createdByUserId: user.id,
          })
          .onConflictDoNothing();
      }
    });
  }

  async disassociate(
    user: AuthUser,
    orderId: string,
    association: AssociationInput,
  ): Promise<void> {
    await this.getOrder(orderId);
    await this.assertAssociationManager(user, association);
    if (association.shelfId) {
      await this.db
        .delete(schema.shelfOrders)
        .where(
          and(
            eq(schema.shelfOrders.shelfId, association.shelfId),
            eq(schema.shelfOrders.orderId, orderId),
          ),
        );
    }
    if (association.clubId) {
      await this.db
        .delete(schema.clubOrders)
        .where(
          and(
            eq(schema.clubOrders.clubId, association.clubId),
            eq(schema.clubOrders.orderId, orderId),
          ),
        );
    }
  }

  async listEditors(orderId: string): Promise<OrderEditor[]> {
    const rows = await this.db
      .select({
        userId: schema.mediaOrderGrants.userId,
        username: schema.users.username,
        displayName: schema.users.displayName,
      })
      .from(schema.mediaOrderGrants)
      .innerJoin(
        schema.users,
        eq(schema.mediaOrderGrants.userId, schema.users.id),
      )
      .where(
        and(
          eq(schema.mediaOrderGrants.orderId, orderId),
          eq(schema.mediaOrderGrants.canEdit, true),
        ),
      );
    return rows;
  }

  async setEditors(
    user: AuthUser,
    orderId: string,
    userIds: string[],
  ): Promise<void> {
    const order = await this.getOrder(orderId);
    if (order.ownerUserId !== user.id) throw new ForbiddenError();
    if (order.archivedAt)
      throw new ValidationError("Archived Orders cannot be edited");
    if (new Set(userIds).size !== userIds.length) {
      throw new ValidationError("Duplicate Order editor");
    }
    if (userIds.includes(user.id)) {
      throw new ValidationError("Owner cannot be added as an editor");
    }
    if (userIds.length) {
      const existing = await this.db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(inArray(schema.users.id, userIds));
      if (existing.length !== userIds.length) {
        throw new ValidationError("An Order editor was not found");
      }
    }
    await this.db.transaction(async (tx) => {
      await tx
        .delete(schema.mediaOrderGrants)
        .where(eq(schema.mediaOrderGrants.orderId, orderId));
      if (userIds.length) {
        await tx.insert(schema.mediaOrderGrants).values(
          userIds.map((userId) => ({
            orderId,
            userId,
            canEdit: true,
          })),
        );
      }
    });
  }

  async archive(user: AuthUser, orderId: string): Promise<void> {
    await this.requireEdit(user, orderId);
    await this.db
      .update(schema.mediaOrders)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(schema.mediaOrders.id, orderId),
          isNull(schema.mediaOrders.archivedAt),
        ),
      );
  }

  private async getRevision(
    orderId: string,
    revisionNumber: number,
  ): Promise<RevisionRow | undefined> {
    return this.db.query.mediaOrderRevisions.findFirst({
      where: and(
        eq(schema.mediaOrderRevisions.orderId, orderId),
        eq(schema.mediaOrderRevisions.revisionNumber, revisionNumber),
      ),
    });
  }

  private async getStoredRevisionEntries(
    revisionId: string,
    offset = 0,
    limit?: number,
  ): Promise<OrderEntry[]> {
    const query = this.db
      .select({
        stableId: schema.mediaOrderEntries.stableId,
        entry: schema.mediaOrderRevisionEntries,
      })
      .from(schema.mediaOrderRevisionEntries)
      .innerJoin(
        schema.mediaOrderEntries,
        eq(
          schema.mediaOrderRevisionEntries.orderEntryId,
          schema.mediaOrderEntries.id,
        ),
      )
      .where(eq(schema.mediaOrderRevisionEntries.revisionId, revisionId))
      .orderBy(asc(schema.mediaOrderRevisionEntries.position));
    const rows =
      limit === undefined
        ? await query
        : await query.limit(limit).offset(offset);

    return rows.map(({ stableId, entry }) => ({
      ...orderEntrySchema.parse(entry.content),
      id: stableId,
      position: entry.position,
      resolution: {
        state: entry.resolution,
        subjectType: entry.resolvedSubjectType,
        subjectId: entry.resolvedSubjectId,
      },
    }));
  }

  private async forViewer(
    userId: string,
    entries: OrderEntry[],
  ): Promise<OrderEntry[]> {
    const idsByType = new Map<string, Set<string>>();
    for (const entry of entries) {
      const { state, subjectType, subjectId } = entry.resolution;
      if (state !== "resolved" || !subjectType || !subjectId) continue;
      const ids = idsByType.get(subjectType) ?? new Set<string>();
      ids.add(subjectId);
      idsByType.set(subjectType, ids);
    }

    const accessibleByType = new Map<string, Set<string>>();
    for (const [type, ids] of idsByType) {
      accessibleByType.set(
        type,
        await this.shelves.accessibleSubjectIdsForUser(userId, type, [...ids]),
      );
    }

    const comicStates = await comicReadingStates(this.db, userId, [
      ...(accessibleByType.get("comic") ?? []),
    ]);
    return entries.map((entry) => {
      const { state, subjectType, subjectId } = entry.resolution;
      if (
        state === "resolved" &&
        subjectType &&
        subjectId &&
        !accessibleByType.get(subjectType)?.has(subjectId)
      ) {
        return {
          ...entry,
          resolution: {
            state: "unavailable",
            subjectType: null,
            subjectId: null,
          },
        };
      }
      return subjectType === "comic" && subjectId
        ? { ...entry, readingState: comicStates.get(subjectId) }
        : entry;
    });
  }

  private assignStableIds(
    input: OrderEntryInput[],
    currentEntries: OrderEntry[],
  ): (OrderEntryDraft & { id: string })[] {
    const usedIds = new Set<string>();
    const queues = new Map<string, string[]>();
    for (const entry of currentEntries) {
      const key = referenceKey(entry);
      const ids = queues.get(key) ?? [];
      ids.push(entry.id);
      queues.set(key, ids);
    }
    const normalized = input.map(parseEntryDraft);
    const assigned = normalized.map((entry) => {
      let id = entry.id;
      if (id) {
        usedIds.add(id);
      } else {
        const ids = queues.get(referenceKey(entry));
        id = ids?.find((candidate) => !usedIds.has(candidate));
        if (id) usedIds.add(id);
      }
      return { ...entry, id: id ?? generateId() };
    });
    return assigned;
  }

  private assertUniqueEntryIds(
    entries: OrderEntryInput[] | OrderEntry[],
  ): void {
    const ids = entries.flatMap((entry) => (entry.id ? [entry.id] : []));
    if (new Set(ids).size !== ids.length) {
      throw new ValidationError("Order entry IDs must be unique");
    }
  }

  private async insertRevisionEntries(
    tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
    orderId: string,
    revisionId: string,
    entries: OrderEntryInput[] | OrderEntry[],
    previousEntries: OrderEntry[],
  ): Promise<void> {
    const allOrderEntries = await tx
      .select()
      .from(schema.mediaOrderEntries)
      .where(eq(schema.mediaOrderEntries.orderId, orderId));
    const byStableId = new Map(
      allOrderEntries.map((entry) => [entry.stableId, entry]),
    );
    const previousById = new Map(
      previousEntries.map((entry) => [entry.id, entry]),
    );
    const revisionEntryRows = [];

    for (const [position, rawEntry] of entries.entries()) {
      const parsed = parseEntryDraft(rawEntry);
      const stableId = parsed.id ?? generateId();
      let orderEntry = byStableId.get(stableId);
      if (!orderEntry) {
        const [created] = await tx
          .insert(schema.mediaOrderEntries)
          .values({ id: generateId(), orderId, stableId })
          .returning();
        if (!created) throw new Error("Failed to create Order entry identity");
        orderEntry = created;
        byStableId.set(stableId, created);
      }

      const content = { ...parsed };
      delete content.id;
      const previous = previousById.get(stableId);
      const sameReference =
        previous && referenceKey(previous) === referenceKey(parsed);
      revisionEntryRows.push({
        id: generateId(),
        revisionId,
        orderEntryId: orderEntry.id,
        position,
        content,
        resolution: sameReference ? previous.resolution.state : "unresolved",
        resolvedSubjectType: sameReference
          ? previous.resolution.subjectType
          : null,
        resolvedSubjectId: sameReference ? previous.resolution.subjectId : null,
      });
    }

    if (revisionEntryRows.length) {
      await tx
        .insert(schema.mediaOrderRevisionEntries)
        .values(revisionEntryRows);
    }
  }
}

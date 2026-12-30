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
  bulkOrderEntryUserStateSchema,
  createOrderSchema,
  generateOrderPreviewSchema,
  orderEntrySchema,
  orderEntryUserStateSchema,
  portableMediaReferenceSchema,
  resolveOrderEntrySchema,
  type OrderAssociation,
  type OrderDetail,
  type OrderEditor,
  type OrderEntry,
  type OrderEntryCompletionState,
  type OrderEntryDraft,
  type OrderEntryResolutionPreview,
  type OrderEntryInput,
  type OrderGeneratedEntryPreview,
  type OrderGeneratedPreview,
  type OrderMatchCandidate,
  type OrderProgressSummary,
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
    segment: entry.segment,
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
    const entries = await this.forViewer(user.id, storedEntries, order.id);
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
    orderId?: string,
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

    const bookIds = [...(accessibleByType.get("book") ?? [])];
    const audiobookIds = [...(accessibleByType.get("audiobook") ?? [])];
    const movieIds = [...(accessibleByType.get("movie") ?? [])];
    const showIds = [...(accessibleByType.get("show") ?? [])];
    const tvEpisodeIds = [...(accessibleByType.get("tv_episode") ?? [])];
    const podcastIds = [...(accessibleByType.get("podcast") ?? [])];
    const podcastEpisodeIds = [
      ...(accessibleByType.get("podcast_episode") ?? []),
    ];
    const albumIds = [...(accessibleByType.get("album") ?? [])];
    const comicIds = [...(accessibleByType.get("comic") ?? [])];

    const progressWorkIds = [...bookIds, ...audiobookIds];
    const userProgressTargets: Array<{ type: string; ids: string[] }> = [
      { type: "audiobook", ids: audiobookIds },
      { type: "movie", ids: movieIds },
      { type: "show", ids: showIds },
      { type: "tv_episode", ids: tvEpisodeIds },
      { type: "podcast_episode", ids: podcastEpisodeIds },
    ].filter((bucket) => bucket.ids.length > 0);

    const [
      readingProgRows,
      workRecRows,
      occurrenceRows,
      userProgRows,
      bookHrefRows,
      comicHrefRows,
      audiobookHrefRows,
      movieHrefRows,
      showHrefRows,
      albumHrefRows,
      podcastHrefRows,
      userOrderStateRows,
    ] = await Promise.all([
      progressWorkIds.length
        ? this.db
            .select({
              workType: schema.readingProgress.workType,
              workId: schema.readingProgress.workId,
              completedAt: schema.readingProgress.completedAt,
              locatorJson: schema.readingProgress.locatorJson,
            })
            .from(schema.readingProgress)
            .where(
              and(
                eq(schema.readingProgress.userId, userId),
                inArray(schema.readingProgress.workId, progressWorkIds),
              ),
            )
        : Promise.resolve([]),
      bookIds.length
        ? this.db
            .select({
              workId: schema.workReadingRecords.workId,
              status: schema.workReadingRecords.status,
            })
            .from(schema.workReadingRecords)
            .where(
              and(
                eq(schema.workReadingRecords.userId, userId),
                eq(schema.workReadingRecords.workType, "book"),
                inArray(schema.workReadingRecords.workId, bookIds),
              ),
            )
        : Promise.resolve([]),
      bookIds.length
        ? this.db
            .select({
              workId: schema.readingOccurrences.workId,
              status: schema.readingOccurrences.status,
            })
            .from(schema.readingOccurrences)
            .where(
              and(
                eq(schema.readingOccurrences.userId, userId),
                eq(schema.readingOccurrences.workType, "book"),
                eq(schema.readingOccurrences.status, "finished"),
                inArray(schema.readingOccurrences.workId, bookIds),
              ),
            )
        : Promise.resolve([]),
      userProgressTargets.length
        ? this.db
            .select({
              subjectType: schema.userProgress.subjectType,
              subjectId: schema.userProgress.subjectId,
              locatorJson: schema.userProgress.locatorJson,
            })
            .from(schema.userProgress)
            .where(
              and(
                eq(schema.userProgress.userId, userId),
                inArray(
                  schema.userProgress.subjectId,
                  userProgressTargets.flatMap((b) => b.ids),
                ),
              ),
            )
        : Promise.resolve([]),
      bookIds.length
        ? this.db
            .select({ id: schema.books.id, slug: schema.books.slug })
            .from(schema.books)
            .where(inArray(schema.books.id, bookIds))
        : Promise.resolve([]),
      comicIds.length
        ? this.db
            .select({ id: schema.comics.id, slug: schema.comics.slug })
            .from(schema.comics)
            .where(inArray(schema.comics.id, comicIds))
        : Promise.resolve([]),
      audiobookIds.length
        ? this.db
            .select({ id: schema.audiobooks.id, slug: schema.audiobooks.slug })
            .from(schema.audiobooks)
            .where(inArray(schema.audiobooks.id, audiobookIds))
        : Promise.resolve([]),
      movieIds.length
        ? this.db
            .select({ id: schema.movies.id, slug: schema.movies.slug })
            .from(schema.movies)
            .where(inArray(schema.movies.id, movieIds))
        : Promise.resolve([]),
      showIds.length
        ? this.db
            .select({ id: schema.tvShows.id, slug: schema.tvShows.slug })
            .from(schema.tvShows)
            .where(inArray(schema.tvShows.id, showIds))
        : Promise.resolve([]),
      albumIds.length
        ? this.db
            .select({
              id: schema.albums.id,
              slug: schema.albums.slug,
            })
            .from(schema.albums)
            .where(inArray(schema.albums.id, albumIds))
        : Promise.resolve([]),
      podcastIds.length
        ? this.db
            .select({
              id: schema.podcastShows.id,
              slug: schema.podcastShows.slug,
            })
            .from(schema.podcastShows)
            .where(inArray(schema.podcastShows.id, podcastIds))
        : Promise.resolve([]),
      orderId
        ? this.db
            .select({
              entryId: schema.orderEntryUserStates.entryId,
              state: schema.orderEntryUserStates.state,
            })
            .from(schema.orderEntryUserStates)
            .where(
              and(
                eq(schema.orderEntryUserStates.userId, userId),
                eq(schema.orderEntryUserStates.orderId, orderId),
              ),
            )
        : Promise.resolve([]),
    ]);

    const userOrderStateByEntry = new Map(
      userOrderStateRows.map((r) => [r.entryId, r.state]),
    );

    const hrefMap = new Map<string, string>();
    for (const r of bookHrefRows)
      hrefMap.set(`book:${r.id}`, `/books/${r.slug}`);
    for (const r of comicHrefRows)
      hrefMap.set(`comic:${r.id}`, `/comics/${r.slug}`);
    for (const r of audiobookHrefRows)
      hrefMap.set(`audiobook:${r.id}`, `/audiobooks/${r.slug}`);
    for (const r of movieHrefRows)
      hrefMap.set(`movie:${r.id}`, `/movies/${r.slug}`);
    for (const r of showHrefRows) hrefMap.set(`show:${r.id}`, `/tv/${r.slug}`);
    for (const r of albumHrefRows)
      hrefMap.set(`album:${r.id}`, `/music/albums/${r.slug}`);
    for (const r of podcastHrefRows)
      hrefMap.set(`podcast:${r.id}`, `/podcasts/${r.slug}`);

    const finishedBooks = new Set<string>();
    for (const r of workRecRows) {
      if (r.status === "finished") finishedBooks.add(r.workId);
    }
    for (const r of occurrenceRows) {
      finishedBooks.add(r.workId);
    }

    const extractPercent = (
      locator: Record<string, unknown> | null | undefined,
    ): { completed: boolean; percent: number | null } => {
      if (!locator) return { completed: false, percent: null };
      if (locator.completed === true || locator.finished === true) {
        return { completed: true, percent: 100 };
      }
      const rawPercent =
        typeof locator.progression === "number"
          ? locator.progression <= 1
            ? locator.progression * 100
            : locator.progression
          : typeof locator.percent === "number"
            ? locator.percent
            : typeof locator.progressPercent === "number"
              ? locator.progressPercent
              : typeof locator.positionSeconds === "number" &&
                  typeof locator.durationSeconds === "number" &&
                  locator.durationSeconds > 0
                ? (locator.positionSeconds / locator.durationSeconds) * 100
                : null;
      if (rawPercent === null || Number.isNaN(rawPercent)) {
        return { completed: false, percent: null };
      }
      const clamped = Math.max(0, Math.min(100, Math.round(rawPercent)));
      return { completed: clamped >= 95, percent: clamped };
    };

    const readingByKey = new Map<
      string,
      { completed: boolean; percent: number | null }
    >();
    for (const row of readingProgRows) {
      const key = `${row.workType}:${row.workId}`;
      const extracted = extractPercent(row.locatorJson);
      const completed = Boolean(row.completedAt) || extracted.completed;
      const existing = readingByKey.get(key);
      if (
        !existing ||
        (completed && !existing.completed) ||
        (extracted.percent ?? 0) > (existing.percent ?? 0)
      ) {
        readingByKey.set(key, {
          completed,
          percent: completed ? 100 : extracted.percent,
        });
      }
    }

    const userProgByKey = new Map<
      string,
      { completed: boolean; percent: number | null }
    >();
    for (const row of userProgRows) {
      const key = `${row.subjectType}:${row.subjectId}`;
      userProgByKey.set(key, extractPercent(row.locatorJson));
    }

    const rawEntries = entries.map((entry) => {
      const { state, subjectType, subjectId } = entry.resolution;
      const hasSegment = Boolean(entry.segment);
      if (
        state === "resolved" &&
        subjectType &&
        subjectId &&
        !accessibleByType.get(subjectType)?.has(subjectId)
      ) {
        return {
          ...entry,
          resolution: {
            state: "unavailable" as const,
            subjectType: null,
            subjectId: null,
          },
          completion: {
            status: "unavailable" as const,
            progressPercent: null,
            source: "none" as const,
            segmentAutoTracked: false,
            href: null,
          },
        };
      }

      if (state !== "resolved" || !subjectType || !subjectId) {
        return {
          ...entry,
          completion: {
            status: (state === "unavailable" ? "unavailable" : "unstarted") as
              "unavailable" | "unstarted",
            progressPercent: null,
            source: "none" as const,
            segmentAutoTracked: false,
            href: null,
          },
        };
      }

      const key = `${subjectType}:${subjectId}`;
      const href = hrefMap.get(key) ?? null;
      let completion: OrderEntryCompletionState = {
        status: "unstarted",
        progressPercent: null,
        source: "none",
        segmentAutoTracked: !hasSegment,
        href,
      };

      if (subjectType === "comic") {
        const reading = comicStates.get(subjectId);
        if (reading?.direct) {
          completion = {
            status: "completed",
            progressPercent: 100,
            source: "direct",
            segmentAutoTracked: !hasSegment,
            href,
          };
        } else if (reading?.derived) {
          completion = {
            status: "completed",
            progressPercent: 100,
            source: "collected_edition",
            segmentAutoTracked: !hasSegment,
            href,
          };
        } else if (reading?.partial) {
          completion = {
            status: "in_progress",
            progressPercent: 50,
            source: "collected_edition",
            segmentAutoTracked: !hasSegment,
            href,
          };
        }
        return { ...entry, readingState: reading, completion };
      }

      if (subjectType === "book") {
        const rp = readingByKey.get(key);
        if (finishedBooks.has(subjectId) || rp?.completed) {
          completion = {
            status: "completed",
            progressPercent: 100,
            source: "direct",
            segmentAutoTracked: !hasSegment,
            href,
          };
        } else if (rp?.percent && rp.percent > 0) {
          completion = {
            status: "in_progress",
            progressPercent: rp.percent,
            source: "direct",
            segmentAutoTracked: !hasSegment,
            href,
          };
        }
      } else {
        const prog = readingByKey.get(key) ?? userProgByKey.get(key);
        if (prog?.completed) {
          completion = {
            status: "completed",
            progressPercent: 100,
            source: "direct",
            segmentAutoTracked: !hasSegment,
            href,
          };
        } else if (prog?.percent && prog.percent > 0) {
          completion = {
            status: "in_progress",
            progressPercent: prog.percent,
            source: "direct",
            segmentAutoTracked: !hasSegment,
            href,
          };
        }
      }

      return { ...entry, completion };
    });

    return rawEntries.map((entry) => {
      const userState = userOrderStateByEntry.get(entry.id) ?? null;
      if (!userState || !entry.completion) return entry;
      if (userState === "skipped") {
        return {
          ...entry,
          completion: {
            ...entry.completion,
            status: "skipped",
            progressPercent: null,
            source: "order_override",
            userState: "skipped",
          },
        };
      }
      if (
        userState === "completed" &&
        entry.completion.status !== "completed"
      ) {
        return {
          ...entry,
          completion: {
            ...entry.completion,
            status: "completed",
            progressPercent: 100,
            source: "order_override",
            userState: "completed",
          },
        };
      }
      return {
        ...entry,
        completion: {
          ...entry.completion,
          userState,
        },
      };
    });
  }

  async setEntryUserState(
    user: AuthUser,
    orderId: string,
    entryId: string,
    rawInput: unknown,
  ): Promise<OrderProgressSummary> {
    const input = orderEntryUserStateSchema.parse(rawInput);
    return this.applyBulkUserState(user, orderId, [entryId], input.state);
  }

  async setBulkEntryUserState(
    user: AuthUser,
    orderId: string,
    rawInput: unknown,
  ): Promise<OrderProgressSummary> {
    const input = bulkOrderEntryUserStateSchema.parse(rawInput);
    return this.applyBulkUserState(user, orderId, input.entryIds, input.state);
  }

  private async applyBulkUserState(
    user: AuthUser,
    orderId: string,
    entryIds: string[],
    state: "completed" | "skipped" | "none",
  ): Promise<OrderProgressSummary> {
    const order = await this.requireView(user, orderId);
    const revision = await this.getRevision(
      order.id,
      order.currentRevisionNumber,
    );
    if (!revision) throw new NotFoundError("Order revision not found");
    const storedEntries = await this.getStoredRevisionEntries(revision.id);
    const entryById = new Map(storedEntries.map((e) => [e.id, e]));
    const validIds = [...new Set(entryIds)].filter((id) => entryById.has(id));
    if (!validIds.length) {
      throw new NotFoundError("Order entry not found");
    }

    const now = new Date();
    const overrideRows: Array<{
      userId: string;
      orderId: string;
      entryId: string;
      state: "completed" | "skipped";
      updatedAt: Date;
    }> = [];
    const clearOverrideIds: string[] = [];

    for (const id of validIds) {
      const entry = entryById.get(id)!;
      const isWholeResolved =
        !entry.segment &&
        entry.resolution.state === "resolved" &&
        Boolean(entry.resolution.subjectType) &&
        Boolean(entry.resolution.subjectId);

      if (state === "skipped") {
        // Skipping is strictly Order-specific & user-specific; never fabricate playback/reading state.
        overrideRows.push({
          userId: user.id,
          orderId: order.id,
          entryId: id,
          state: "skipped",
          updatedAt: now,
        });
        continue;
      }

      if (state === "none") {
        clearOverrideIds.push(id);
        if (isWholeResolved) {
          const sType = entry.resolution.subjectType!;
          const sId = entry.resolution.subjectId!;
          if (sType === "book") {
            await this.db
              .update(schema.workReadingRecords)
              .set({ status: "unread", updatedAt: now })
              .where(
                and(
                  eq(schema.workReadingRecords.userId, user.id),
                  eq(schema.workReadingRecords.workId, sId),
                  eq(schema.workReadingRecords.status, "finished"),
                ),
              );
          } else if (sType === "audiobook") {
            await this.db
              .delete(schema.readingProgress)
              .where(
                and(
                  eq(schema.readingProgress.userId, user.id),
                  eq(schema.readingProgress.workType, "audiobook"),
                  eq(schema.readingProgress.workId, sId),
                ),
              );
          } else if (sType !== "comic") {
            await this.db
              .delete(schema.userProgress)
              .where(
                and(
                  eq(schema.userProgress.userId, user.id),
                  eq(schema.userProgress.subjectType, sType),
                  eq(schema.userProgress.subjectId, sId),
                ),
              );
          }
        }
        continue;
      }

      // state === "completed"
      if (!isWholeResolved) {
        // Manual segment completion or unresolved/unavailable entry: strictly Order-scoped!
        overrideRows.push({
          userId: user.id,
          orderId: order.id,
          entryId: id,
          state: "completed",
          updatedAt: now,
        });
      } else {
        clearOverrideIds.push(id);
        const sType = entry.resolution.subjectType!;
        const sId = entry.resolution.subjectId!;
        if (sType === "book") {
          await this.db
            .insert(schema.workReadingRecords)
            .values({
              id: generateId(),
              userId: user.id,
              workType: "book",
              workId: sId,
              status: "finished",
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: [
                schema.workReadingRecords.userId,
                schema.workReadingRecords.workType,
                schema.workReadingRecords.workId,
              ],
              set: { status: "finished", updatedAt: now },
            });
        } else if (sType === "comic") {
          // Comics use readingProgress or order_override fallback if no comic representation exists
          overrideRows.push({
            userId: user.id,
            orderId: order.id,
            entryId: id,
            state: "completed",
            updatedAt: now,
          });
        } else {
          await this.db
            .insert(schema.userProgress)
            .values({
              id: generateId(),
              userId: user.id,
              subjectType: sType,
              subjectId: sId,
              locatorJson: { completed: true },
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: [
                schema.userProgress.userId,
                schema.userProgress.subjectType,
                schema.userProgress.subjectId,
              ],
              set: { locatorJson: { completed: true }, updatedAt: now },
            });
        }
      }
    }

    if (clearOverrideIds.length) {
      await this.db
        .delete(schema.orderEntryUserStates)
        .where(
          and(
            eq(schema.orderEntryUserStates.userId, user.id),
            eq(schema.orderEntryUserStates.orderId, order.id),
            inArray(schema.orderEntryUserStates.entryId, clearOverrideIds),
          ),
        );
    }

    for (const row of overrideRows) {
      await this.db
        .insert(schema.orderEntryUserStates)
        .values(row)
        .onConflictDoUpdate({
          target: [
            schema.orderEntryUserStates.userId,
            schema.orderEntryUserStates.orderId,
            schema.orderEntryUserStates.entryId,
          ],
          set: { state: row.state, updatedAt: row.updatedAt },
        });
    }

    return this.getProgressSummary(user, order.id);
  }

  async getProgressSummary(
    user: AuthUser,
    orderId: string,
    revisionNumber?: number,
  ): Promise<OrderProgressSummary> {
    const order = await this.requireView(user, orderId);
    const revNum = revisionNumber ?? order.currentRevisionNumber;
    const revision = await this.getRevision(order.id, revNum);
    if (!revision) throw new NotFoundError("Order revision not found");
    const storedEntries = await this.getStoredRevisionEntries(revision.id);
    const entries = await this.forViewer(user.id, storedEntries, order.id);

    let requiredEntries = 0;
    let completedRequiredEntries = 0;
    let inProgressEntries = 0;
    let unresolvedEntries = 0;
    let unavailableEntries = 0;
    let nextEntry: OrderProgressSummary["nextEntry"] = null;

    for (const entry of entries) {
      if (
        entry.resolution.state === "unresolved" ||
        entry.resolution.state === "ambiguous"
      ) {
        unresolvedEntries++;
      } else if (entry.resolution.state === "unavailable") {
        unavailableEntries++;
      }
      const status = entry.completion?.status ?? "unstarted";
      if (status === "in_progress") inProgressEntries++;
      if (!entry.optional && status !== "skipped") {
        requiredEntries++;
        if (status === "completed") {
          completedRequiredEntries++;
        } else if (
          !nextEntry &&
          entry.resolution.state === "resolved" &&
          status !== "unavailable"
        ) {
          nextEntry = {
            entryId: entry.id,
            position: entry.position,
            title: entry.title,
            subjectType: entry.resolution.subjectType,
            subjectId: entry.resolution.subjectId,
            href: entry.completion?.href ?? null,
            groupName: entry.group?.name ?? null,
            segmentLabel: entry.segment?.label ?? null,
          };
        }
      }
    }

    const percentComplete =
      requiredEntries > 0
        ? Math.round((completedRequiredEntries / requiredEntries) * 100)
        : 0;

    return {
      orderId: order.id,
      revisionNumber: revision.revisionNumber,
      totalEntries: entries.length,
      requiredEntries,
      completedRequiredEntries,
      inProgressEntries,
      unresolvedEntries,
      unavailableEntries,
      percentComplete,
      nextEntry,
    };
  }

  /**
   * Generates a canonical publication or release Order preview from a Shelf's
   * viewer-accessible works without saving anything until the user explicitly approves.
   */
  async generatePreviewFromShelf(
    user: AuthUser,
    rawInput: unknown,
  ): Promise<OrderGeneratedPreview> {
    const input = generateOrderPreviewSchema.parse(rawInput);
    const page = await this.shelves.listResolvedItemsPage(user, input.shelfId, {
      limit: Math.min(input.limit, 500),
    });
    const shelf = page.shelf;

    const idsByType = new Map<string, string[]>();
    const titleByKey = new Map<string, { title: string; subtitle?: string }>();
    for (const item of page.items) {
      const list = idsByType.get(item.subjectType) ?? [];
      list.push(item.subjectId);
      idsByType.set(item.subjectType, list);
      if (item.work) {
        const w = item.work;
        const creator =
          "creatorNames" in w && w.creatorNames?.length
            ? w.creatorNames.join(", ")
            : "authors" in w && Array.isArray(w.authors) && w.authors.length
              ? w.authors
                  .map((a) => (typeof a === "string" ? a : String(a)))
                  .join(", ")
              : undefined;
        titleByKey.set(`${item.subjectType}:${item.subjectId}`, {
          title: w.title,
          subtitle: creator,
        });
      }
    }

    const dateByKey = new Map<string, string | null>();
    const bookIds = idsByType.get("book") ?? [];
    const comicIds = idsByType.get("comic") ?? [];
    const audiobookIds = idsByType.get("audiobook") ?? [];
    const movieIds = idsByType.get("movie") ?? [];
    const showIds = idsByType.get("show") ?? [];
    const albumIds = idsByType.get("album") ?? [];

    const [
      bookDates,
      comicDates,
      audiobookDates,
      movieDates,
      showDates,
      albumDates,
    ] = await Promise.all([
      bookIds.length
        ? this.db.$client.query<{
            subject_id: string;
            release_date: string | null;
          }>(
            `SELECT mr.subject_id,
                    MIN(COALESCE(mr.payload->>'publishedDate', mr.payload->>'releaseDate', mr.payload->>'firstPublishYear')) AS release_date
             FROM metadata_records mr
             WHERE mr.subject_type = 'book' AND mr.subject_id = ANY($1::text[])
             GROUP BY mr.subject_id`,
            [bookIds],
          )
        : Promise.resolve({ rows: [] }),
      comicIds.length
        ? this.db
            .select({
              id: schema.comics.id,
              releaseDate: schema.comics.releaseDate,
              coverDate: schema.comics.coverDate,
            })
            .from(schema.comics)
            .where(inArray(schema.comics.id, comicIds))
        : Promise.resolve([]),
      audiobookIds.length
        ? this.db.$client.query<{
            subject_id: string;
            release_date: string | null;
          }>(
            `SELECT mr.subject_id,
                    MIN(COALESCE(mr.payload->>'releaseDate', mr.payload->>'publishedDate')) AS release_date
             FROM metadata_records mr
             WHERE mr.subject_type = 'audiobook' AND mr.subject_id = ANY($1::text[])
             GROUP BY mr.subject_id`,
            [audiobookIds],
          )
        : Promise.resolve({ rows: [] }),
      movieIds.length
        ? this.db
            .select({
              id: schema.movies.id,
              releaseDate: schema.movies.releaseDate,
            })
            .from(schema.movies)
            .where(inArray(schema.movies.id, movieIds))
        : Promise.resolve([]),
      showIds.length
        ? this.db
            .select({
              id: schema.tvShows.id,
              premiereDate: schema.tvShows.premiereDate,
            })
            .from(schema.tvShows)
            .where(inArray(schema.tvShows.id, showIds))
        : Promise.resolve([]),
      albumIds.length
        ? this.db
            .select({
              id: schema.albums.id,
              releaseDate: schema.albums.releaseDate,
            })
            .from(schema.albums)
            .where(inArray(schema.albums.id, albumIds))
        : Promise.resolve([]),
    ]);

    for (const r of bookDates.rows)
      dateByKey.set(`book:${r.subject_id}`, r.release_date ?? null);
    for (const r of comicDates)
      dateByKey.set(
        `comic:${r.id}`,
        (input.mode === "publication"
          ? (r.coverDate ?? r.releaseDate)
          : (r.releaseDate ?? r.coverDate)) ?? null,
      );
    for (const r of audiobookDates.rows)
      dateByKey.set(`audiobook:${r.subject_id}`, r.release_date ?? null);
    for (const r of movieDates)
      dateByKey.set(`movie:${r.id}`, r.releaseDate ?? null);
    for (const r of showDates)
      dateByKey.set(`show:${r.id}`, r.premiereDate ?? null);
    for (const r of albumDates)
      dateByKey.set(`album:${r.id}`, r.releaseDate ?? null);

    const normalizeDateKey = (
      raw: string | null | undefined,
    ): string | null => {
      if (!raw) return null;
      const trimmed = raw.trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
      if (/^\d{4}-\d{2}$/.test(trimmed)) return `${trimmed}-01`;
      if (/^\d{4}$/.test(trimmed)) return `${trimmed}-01-01`;
      return null;
    };

    let undatedCount = 0;
    const entries: OrderGeneratedEntryPreview[] = [];
    for (const item of page.items) {
      if (
        !(WORK_SUBJECT_TYPES as readonly string[]).includes(item.subjectType)
      ) {
        continue;
      }
      const key = `${item.subjectType}:${item.subjectId}`;
      const rawDate = dateByKey.get(key) ?? null;
      const normalized = normalizeDateKey(rawDate);
      if (!normalized) undatedCount++;
      const yearMatch = normalized?.slice(0, 4);
      const releaseYear = yearMatch
        ? Number.parseInt(yearMatch, 10)
        : undefined;
      entries.push({
        title: titleByKey.get(key)?.title ?? item.work?.title ?? item.subjectId,
        domain: item.subjectType as (typeof WORK_SUBJECT_TYPES)[number],
        creator: titleByKey.get(key)?.subtitle,
        releaseYear:
          releaseYear && releaseYear >= 1 && releaseYear <= 9999
            ? releaseYear
            : undefined,
        releaseDate: normalized,
        subjectType: item.subjectType,
        subjectId: item.subjectId,
      });
    }

    entries.sort((a, b) => {
      if (a.releaseDate && b.releaseDate) {
        const cmp = a.releaseDate.localeCompare(b.releaseDate);
        if (cmp !== 0) return cmp;
      } else if (a.releaseDate) {
        return -1;
      } else if (b.releaseDate) {
        return 1;
      }
      const titleCmp = a.title.localeCompare(b.title, undefined, {
        sensitivity: "base",
      });
      if (titleCmp !== 0) return titleCmp;
      return a.subjectId.localeCompare(b.subjectId);
    });

    return {
      mode: input.mode,
      shelfId: shelf.id,
      shelfName: shelf.name,
      suggestedName: `${shelf.name} (${input.mode === "publication" ? "Publication" : "Release"} Order)`,
      entries,
      undatedCount,
      truncated: Boolean(page.nextCursor),
    };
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

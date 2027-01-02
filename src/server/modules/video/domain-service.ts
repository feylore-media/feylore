import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { ConflictError, NotFoundError } from "../../../shared/errors.js";
import type {
  PlannedIntent,
  PlannedItemPublic,
  TvEpisodeOrderEntryPublic,
  TvEpisodeOrderPublic,
  VideoEditionPublic,
  VideoExtraPublic,
  VideoMarkerPublic,
  VideoMarkerType,
  VideoPhysicalCopyPublic,
  WatchOccurrencePublic,
} from "../../../shared/video-domain.js";
import type { z } from "zod";
import type {
  createVideoEditionSchema,
  createVideoExtraSchema,
  createVideoMarkerSchema,
  createVideoPhysicalCopySchema,
  logWatchOccurrenceSchema,
  updateVideoEditionSchema,
  upsertPlannedItemSchema,
  upsertTvEpisodeOrderSchema,
} from "../../../shared/video-domain.js";

export class VideoDomainService {
  constructor(private readonly db: Database) {}

  // --- Creative Editions / Cuts (distinct from technical representations) ---

  async listEditions(
    workType: "movie" | "tv_episode",
    workId: string,
  ): Promise<VideoEditionPublic[]> {
    const rows = await this.db
      .select()
      .from(schema.videoEditions)
      .where(
        and(
          eq(schema.videoEditions.workType, workType),
          eq(schema.videoEditions.workId, workId),
        ),
      )
      .orderBy(
        asc(schema.videoEditions.sortOrder),
        asc(schema.videoEditions.createdAt),
      );

    if (rows.length === 0) return [];
    const expressionIds = rows.map((r) => r.expressionId);
    const manifestations = await this.db
      .select({
        id: schema.creativeWorkManifestations.id,
        expressionId: schema.creativeWorkManifestations.expressionId,
      })
      .from(schema.creativeWorkManifestations)
      .where(
        inArray(schema.creativeWorkManifestations.expressionId, expressionIds),
      );

    const manifestIds = manifestations.map((m) => m.id);
    const reps = manifestIds.length
      ? await this.db
          .select({
            id: schema.representations.id,
            manifestationId: schema.representations.manifestationId,
          })
          .from(schema.representations)
          .where(
            and(
              inArray(schema.representations.manifestationId, manifestIds),
              eq(schema.representations.status, "active"),
            ),
          )
      : [];

    const manifestToExpr = new Map(
      manifestations.map((m) => [m.id, m.expressionId]),
    );
    const repCountByExpr = new Map<string, number>();
    for (const rep of reps) {
      if (!rep.manifestationId) continue;
      const exprId = manifestToExpr.get(rep.manifestationId);
      if (exprId) {
        repCountByExpr.set(exprId, (repCountByExpr.get(exprId) ?? 0) + 1);
      }
    }

    return rows.map((row) => ({
      id: row.id,
      workType: row.workType as "movie" | "tv_episode",
      workId: row.workId,
      expressionId: row.expressionId,
      editionKind: row.editionKind,
      title: row.title,
      runtimeSeconds: row.runtimeSeconds,
      releaseYear: row.releaseYear,
      notes: row.notes,
      isDefault: row.isDefault,
      sortOrder: row.sortOrder,
      representationCount: repCountByExpr.get(row.expressionId) ?? 0,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async createEdition(
    workType: "movie" | "tv_episode",
    workId: string,
    input: z.infer<typeof createVideoEditionSchema>,
  ): Promise<VideoEditionPublic> {
    const expressionId = generateId();
    const manifestationId = generateId();
    const editionId = generateId();

    await this.db.transaction(async (tx) => {
      if (input.isDefault) {
        await tx
          .update(schema.videoEditions)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(
            and(
              eq(schema.videoEditions.workType, workType),
              eq(schema.videoEditions.workId, workId),
            ),
          );
      }

      await tx.insert(schema.creativeWorkExpressions).values({
        id: expressionId,
        workType,
        workId,
        label: input.title,
      });

      await tx.insert(schema.creativeWorkManifestations).values({
        id: manifestationId,
        expressionId,
        label: input.title,
      });

      await tx.insert(schema.videoEditions).values({
        id: editionId,
        workType,
        workId,
        expressionId,
        editionKind: input.editionKind,
        title: input.title,
        runtimeSeconds: input.runtimeSeconds ?? null,
        releaseYear: input.releaseYear ?? null,
        notes: input.notes ?? null,
        isDefault: input.isDefault ?? false,
        sortOrder: input.sortOrder ?? 0,
      });
    });

    const list = await this.listEditions(workType, workId);
    const created = list.find((e) => e.id === editionId);
    if (!created) throw new NotFoundError("Edition not found");
    return created;
  }

  async updateEdition(
    editionId: string,
    input: z.infer<typeof updateVideoEditionSchema>,
  ): Promise<VideoEditionPublic> {
    const existing = await this.db.query.videoEditions.findFirst({
      where: eq(schema.videoEditions.id, editionId),
    });
    if (!existing) throw new NotFoundError("Edition not found");

    await this.db.transaction(async (tx) => {
      if (input.isDefault) {
        await tx
          .update(schema.videoEditions)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(
            and(
              eq(schema.videoEditions.workType, existing.workType),
              eq(schema.videoEditions.workId, existing.workId),
            ),
          );
      }
      await tx
        .update(schema.videoEditions)
        .set({
          ...(input.editionKind !== undefined && {
            editionKind: input.editionKind,
          }),
          ...(input.title !== undefined && { title: input.title }),
          ...(input.runtimeSeconds !== undefined && {
            runtimeSeconds: input.runtimeSeconds,
          }),
          ...(input.releaseYear !== undefined && {
            releaseYear: input.releaseYear,
          }),
          ...(input.notes !== undefined && { notes: input.notes }),
          ...(input.isDefault !== undefined && { isDefault: input.isDefault }),
          ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
          updatedAt: new Date(),
        })
        .where(eq(schema.videoEditions.id, editionId));
    });

    const list = await this.listEditions(
      existing.workType as "movie" | "tv_episode",
      existing.workId,
    );
    const updated = list.find((e) => e.id === editionId);
    if (!updated) throw new NotFoundError("Edition not found");
    return updated;
  }

  async deleteEdition(editionId: string): Promise<void> {
    const existing = await this.db.query.videoEditions.findFirst({
      where: eq(schema.videoEditions.id, editionId),
    });
    if (!existing) throw new NotFoundError("Edition not found");
    await this.db
      .delete(schema.videoEditions)
      .where(eq(schema.videoEditions.id, editionId));
  }

  // --- Supplementary Content (trailers, extras, deleted scenes, commentary) ---

  async listExtras(
    workType: "movie" | "show" | "tv_season" | "tv_episode",
    workId: string,
  ): Promise<VideoExtraPublic[]> {
    const rows = await this.db
      .select()
      .from(schema.videoExtras)
      .where(
        and(
          eq(schema.videoExtras.workType, workType),
          eq(schema.videoExtras.workId, workId),
        ),
      )
      .orderBy(
        asc(schema.videoExtras.sortOrder),
        asc(schema.videoExtras.createdAt),
      );

    return rows.map((row) => ({
      id: row.id,
      workType: row.workType as VideoExtraPublic["workType"],
      workId: row.workId,
      editionId: row.editionId,
      extraKind: row.extraKind,
      title: row.title,
      description: row.description,
      runtimeSeconds: row.runtimeSeconds,
      fileId: row.fileId,
      externalUrl: row.externalUrl,
      sortOrder: row.sortOrder,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async createExtra(
    workType: "movie" | "show" | "tv_season" | "tv_episode",
    workId: string,
    input: z.infer<typeof createVideoExtraSchema>,
  ): Promise<VideoExtraPublic> {
    const id = generateId();
    const [row] = await this.db
      .insert(schema.videoExtras)
      .values({
        id,
        workType,
        workId,
        editionId: input.editionId ?? null,
        extraKind: input.extraKind,
        title: input.title,
        description: input.description ?? null,
        runtimeSeconds: input.runtimeSeconds ?? null,
        fileId: input.fileId ?? null,
        externalUrl: input.externalUrl ?? null,
        sortOrder: input.sortOrder ?? 0,
      })
      .returning();

    return {
      id: row!.id,
      workType: row!.workType as VideoExtraPublic["workType"],
      workId: row!.workId,
      editionId: row!.editionId,
      extraKind: row!.extraKind,
      title: row!.title,
      description: row!.description,
      runtimeSeconds: row!.runtimeSeconds,
      fileId: row!.fileId,
      externalUrl: row!.externalUrl,
      sortOrder: row!.sortOrder,
      createdAt: row!.createdAt.toISOString(),
    };
  }

  async deleteExtra(extraId: string): Promise<void> {
    const deleted = await this.db
      .delete(schema.videoExtras)
      .where(eq(schema.videoExtras.id, extraId))
      .returning({ id: schema.videoExtras.id });
    if (deleted.length === 0) throw new NotFoundError("Extra not found");
  }

  // --- Physical Video Holdings & Box Sets (reuses shared physical_holdings + physical_copies) ---

  async listPhysicalCopies(
    userId: string,
    workType: "movie" | "show" | "movie_collection",
    workId: string,
  ): Promise<VideoPhysicalCopyPublic[]> {
    const holding = await this.db.query.physicalHoldings.findFirst({
      where: and(
        eq(schema.physicalHoldings.userId, userId),
        eq(schema.physicalHoldings.workType, workType),
        eq(schema.physicalHoldings.workId, workId),
      ),
    });
    if (!holding) return [];

    const copies = await this.db
      .select()
      .from(schema.physicalCopies)
      .where(eq(schema.physicalCopies.holdingId, holding.id))
      .orderBy(asc(schema.physicalCopies.createdAt));

    return copies.map((c) => ({
      id: c.id,
      holdingId: c.holdingId,
      format: c.format,
      edition: c.edition,
      location: c.location,
      condition: c.condition,
      regionCode: c.regionCode,
      upcEan: c.upcEan,
      boxSetTitle: c.boxSetTitle,
      notes: c.notes,
      createdAt: c.createdAt.toISOString(),
    }));
  }

  async addPhysicalCopy(
    userId: string,
    workType: "movie" | "show" | "movie_collection",
    workId: string,
    input: z.infer<typeof createVideoPhysicalCopySchema>,
  ): Promise<VideoPhysicalCopyPublic> {
    let holding = await this.db.query.physicalHoldings.findFirst({
      where: and(
        eq(schema.physicalHoldings.userId, userId),
        eq(schema.physicalHoldings.workType, workType),
        eq(schema.physicalHoldings.workId, workId),
      ),
    });
    if (!holding) {
      const holdingId = generateId();
      const [inserted] = await this.db
        .insert(schema.physicalHoldings)
        .values({ id: holdingId, userId, workType, workId })
        .returning();
      holding = inserted!;
    }

    const copyId = generateId();
    const [copy] = await this.db
      .insert(schema.physicalCopies)
      .values({
        id: copyId,
        holdingId: holding.id,
        format: input.format,
        edition: input.edition ?? null,
        location: input.location ?? null,
        condition: input.condition ?? null,
        regionCode: input.regionCode ?? null,
        upcEan: input.upcEan ?? null,
        boxSetTitle: input.boxSetTitle ?? null,
        notes: input.notes ?? null,
      })
      .returning();

    return {
      id: copy!.id,
      holdingId: copy!.holdingId,
      format: copy!.format,
      edition: copy!.edition,
      location: copy!.location,
      condition: copy!.condition,
      regionCode: copy!.regionCode,
      upcEan: copy!.upcEan,
      boxSetTitle: copy!.boxSetTitle,
      notes: copy!.notes,
      createdAt: copy!.createdAt.toISOString(),
    };
  }

  async deletePhysicalCopy(userId: string, copyId: string): Promise<void> {
    const rows = await this.db
      .select({
        copyId: schema.physicalCopies.id,
        holdingId: schema.physicalCopies.holdingId,
        ownerUserId: schema.physicalHoldings.userId,
      })
      .from(schema.physicalCopies)
      .innerJoin(
        schema.physicalHoldings,
        eq(schema.physicalHoldings.id, schema.physicalCopies.holdingId),
      )
      .where(eq(schema.physicalCopies.id, copyId));
    const row = rows[0];
    if (!row || row.ownerUserId !== userId) {
      throw new NotFoundError("Physical copy not found");
    }
    const activeLoan = await this.db.query.physicalCopyLoans.findFirst({
      where: and(
        eq(schema.physicalCopyLoans.copyId, copyId),
        isNull(schema.physicalCopyLoans.returnedAt),
      ),
      columns: { id: true },
    });
    if (activeLoan) {
      throw new ConflictError(
        "Cannot delete a physical copy that is currently on loan",
      );
    }
    await this.db
      .delete(schema.physicalCopies)
      .where(eq(schema.physicalCopies.id, copyId));
    const remaining = await this.db
      .select({ id: schema.physicalCopies.id })
      .from(schema.physicalCopies)
      .where(eq(schema.physicalCopies.holdingId, row.holdingId))
      .limit(1);
    if (remaining.length === 0) {
      await this.db
        .delete(schema.physicalHoldings)
        .where(eq(schema.physicalHoldings.id, row.holdingId));
    }
  }

  // --- Named / Provider-Defined Alternate TV Episode Orders ---

  async listTvEpisodeOrders(showId: string): Promise<TvEpisodeOrderPublic[]> {
    const orders = await this.db
      .select()
      .from(schema.tvEpisodeOrders)
      .where(eq(schema.tvEpisodeOrders.showId, showId))
      .orderBy(
        desc(schema.tvEpisodeOrders.isDefault),
        asc(schema.tvEpisodeOrders.name),
      );
    if (orders.length === 0) return [];

    const orderIds = orders.map((o) => o.id);
    const entries = await this.db
      .select({ orderId: schema.tvEpisodeOrderEntries.orderId })
      .from(schema.tvEpisodeOrderEntries)
      .where(inArray(schema.tvEpisodeOrderEntries.orderId, orderIds));

    const counts = new Map<string, number>();
    for (const e of entries) {
      counts.set(e.orderId, (counts.get(e.orderId) ?? 0) + 1);
    }

    return orders.map((o) => ({
      id: o.id,
      showId: o.showId,
      slug: o.slug,
      name: o.name,
      orderKind: o.orderKind,
      provider: o.provider,
      externalOrderId: o.externalOrderId,
      description: o.description,
      isDefault: o.isDefault,
      entryCount: counts.get(o.id) ?? 0,
    }));
  }

  async upsertTvEpisodeOrder(
    showId: string,
    input: z.infer<typeof upsertTvEpisodeOrderSchema>,
  ): Promise<TvEpisodeOrderPublic> {
    const existing = await this.db.query.tvEpisodeOrders.findFirst({
      where: and(
        eq(schema.tvEpisodeOrders.showId, showId),
        eq(schema.tvEpisodeOrders.slug, input.slug),
      ),
    });

    const orderId = existing?.id ?? generateId();

    await this.db.transaction(async (tx) => {
      if (input.isDefault) {
        await tx
          .update(schema.tvEpisodeOrders)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(eq(schema.tvEpisodeOrders.showId, showId));
      }

      if (existing) {
        await tx
          .update(schema.tvEpisodeOrders)
          .set({
            name: input.name,
            orderKind: input.orderKind,
            provider: input.provider ?? null,
            externalOrderId: input.externalOrderId ?? null,
            description: input.description ?? null,
            isDefault: input.isDefault ?? existing.isDefault,
            updatedAt: new Date(),
          })
          .where(eq(schema.tvEpisodeOrders.id, orderId));
        await tx
          .delete(schema.tvEpisodeOrderEntries)
          .where(eq(schema.tvEpisodeOrderEntries.orderId, orderId));
      } else {
        await tx.insert(schema.tvEpisodeOrders).values({
          id: orderId,
          showId,
          slug: input.slug,
          name: input.name,
          orderKind: input.orderKind,
          provider: input.provider ?? null,
          externalOrderId: input.externalOrderId ?? null,
          description: input.description ?? null,
          isDefault: input.isDefault ?? false,
        });
      }

      if (input.entries.length > 0) {
        await tx.insert(schema.tvEpisodeOrderEntries).values(
          input.entries.map((entry) => ({
            id: generateId(),
            orderId,
            episodeId: entry.episodeId,
            groupNumber: entry.groupNumber,
            groupTitle: entry.groupTitle ?? null,
            position: entry.position,
            absolutePosition: entry.absolutePosition ?? null,
          })),
        );
      }
    });

    const orders = await this.listTvEpisodeOrders(showId);
    const saved = orders.find((o) => o.id === orderId);
    if (!saved) throw new NotFoundError("Episode order not found");
    return saved;
  }

  async getTvEpisodeOrderDetail(
    showId: string,
    orderSlug: string,
  ): Promise<{
    order: TvEpisodeOrderPublic;
    entries: TvEpisodeOrderEntryPublic[];
  }> {
    const order = await this.db.query.tvEpisodeOrders.findFirst({
      where: and(
        eq(schema.tvEpisodeOrders.showId, showId),
        eq(schema.tvEpisodeOrders.slug, orderSlug),
      ),
    });
    if (!order) throw new NotFoundError("Episode order not found");

    const rows = await this.db
      .select({
        episodeId: schema.tvEpisodeOrderEntries.episodeId,
        groupNumber: schema.tvEpisodeOrderEntries.groupNumber,
        groupTitle: schema.tvEpisodeOrderEntries.groupTitle,
        position: schema.tvEpisodeOrderEntries.position,
        absolutePosition: schema.tvEpisodeOrderEntries.absolutePosition,
        episodeTitle: schema.tvEpisodes.title,
        originalSeasonNumber: schema.tvSeasons.seasonNumber,
        originalEpisodeNumber: schema.tvEpisodes.episodeNumber,
        airDate: schema.tvEpisodes.airDate,
        runtimeSeconds: schema.tvEpisodes.runtimeSeconds,
        episodeType: schema.tvEpisodes.episodeType,
      })
      .from(schema.tvEpisodeOrderEntries)
      .innerJoin(
        schema.tvEpisodes,
        eq(schema.tvEpisodes.id, schema.tvEpisodeOrderEntries.episodeId),
      )
      .innerJoin(
        schema.tvSeasons,
        eq(schema.tvSeasons.id, schema.tvEpisodes.seasonId),
      )
      .where(eq(schema.tvEpisodeOrderEntries.orderId, order.id))
      .orderBy(
        asc(schema.tvEpisodeOrderEntries.groupNumber),
        asc(schema.tvEpisodeOrderEntries.position),
      );

    return {
      order: {
        id: order.id,
        showId: order.showId,
        slug: order.slug,
        name: order.name,
        orderKind: order.orderKind,
        provider: order.provider,
        externalOrderId: order.externalOrderId,
        description: order.description,
        isDefault: order.isDefault,
        entryCount: rows.length,
      },
      entries: rows,
    };
  }

  async deleteTvEpisodeOrder(showId: string, orderSlug: string): Promise<void> {
    const deleted = await this.db
      .delete(schema.tvEpisodeOrders)
      .where(
        and(
          eq(schema.tvEpisodeOrders.showId, showId),
          eq(schema.tvEpisodeOrders.slug, orderSlug),
        ),
      )
      .returning({ id: schema.tvEpisodeOrders.id });
    if (deleted.length === 0)
      throw new NotFoundError("Episode order not found");
  }

  // --- Planned Consumption (Watchlist / TBR) vs Acquisition Wishlist ---

  async listPlannedItems(
    userId: string,
    filters?: { intent?: PlannedIntent; subjectType?: string },
  ): Promise<PlannedItemPublic[]> {
    const conditions = [eq(schema.userPlannedItems.userId, userId)];
    if (filters?.intent) {
      conditions.push(eq(schema.userPlannedItems.intent, filters.intent));
    }
    if (filters?.subjectType) {
      conditions.push(
        eq(schema.userPlannedItems.subjectType, filters.subjectType),
      );
    }

    const rows = await this.db
      .select()
      .from(schema.userPlannedItems)
      .where(and(...conditions))
      .orderBy(desc(schema.userPlannedItems.addedAt));

    return rows.map((r) => ({
      id: r.id,
      subjectType: r.subjectType,
      subjectId: r.subjectId,
      intent: r.intent as PlannedIntent,
      priority: r.priority,
      notes: r.notes,
      addedAt: r.addedAt.toISOString(),
    }));
  }

  async upsertPlannedItem(
    userId: string,
    subjectType: string,
    subjectId: string,
    input: z.infer<typeof upsertPlannedItemSchema>,
  ): Promise<PlannedItemPublic> {
    const existing = await this.db.query.userPlannedItems.findFirst({
      where: and(
        eq(schema.userPlannedItems.userId, userId),
        eq(schema.userPlannedItems.subjectType, subjectType),
        eq(schema.userPlannedItems.subjectId, subjectId),
        eq(schema.userPlannedItems.intent, input.intent),
      ),
    });

    if (existing) {
      const [updated] = await this.db
        .update(schema.userPlannedItems)
        .set({
          priority:
            input.priority !== undefined ? input.priority : existing.priority,
          notes: input.notes !== undefined ? input.notes : existing.notes,
        })
        .where(eq(schema.userPlannedItems.id, existing.id))
        .returning();
      return {
        id: updated!.id,
        subjectType: updated!.subjectType,
        subjectId: updated!.subjectId,
        intent: updated!.intent as PlannedIntent,
        priority: updated!.priority,
        notes: updated!.notes,
        addedAt: updated!.addedAt.toISOString(),
      };
    }

    const id = generateId();
    const [inserted] = await this.db
      .insert(schema.userPlannedItems)
      .values({
        id,
        userId,
        subjectType,
        subjectId,
        intent: input.intent,
        priority: input.priority ?? null,
        notes: input.notes ?? null,
      })
      .returning();

    return {
      id: inserted!.id,
      subjectType: inserted!.subjectType,
      subjectId: inserted!.subjectId,
      intent: inserted!.intent as PlannedIntent,
      priority: inserted!.priority,
      notes: inserted!.notes,
      addedAt: inserted!.addedAt.toISOString(),
    };
  }

  async removePlannedItem(
    userId: string,
    subjectType: string,
    subjectId: string,
    intent: PlannedIntent = "planned",
  ): Promise<void> {
    await this.db
      .delete(schema.userPlannedItems)
      .where(
        and(
          eq(schema.userPlannedItems.userId, userId),
          eq(schema.userPlannedItems.subjectType, subjectType),
          eq(schema.userPlannedItems.subjectId, subjectId),
          eq(schema.userPlannedItems.intent, intent),
        ),
      );
  }

  // --- Watch Occurrences, Rewatches, Intentional Progress Reset & Bulk Watched ---

  async listWatchOccurrences(
    userId: string,
    subjectType: "movie" | "tv_episode",
    subjectId: string,
  ): Promise<WatchOccurrencePublic[]> {
    const rows = await this.db
      .select()
      .from(schema.consumptionOccurrences)
      .where(
        and(
          eq(schema.consumptionOccurrences.userId, userId),
          eq(schema.consumptionOccurrences.workType, subjectType),
          eq(schema.consumptionOccurrences.workId, subjectId),
          isNull(schema.consumptionOccurrences.dismissedAt),
        ),
      )
      .orderBy(
        desc(
          sql`coalesce(${schema.consumptionOccurrences.completedAt}, ${schema.consumptionOccurrences.startedAt}, ${schema.consumptionOccurrences.createdAt})`,
        ),
      );

    return rows.map((r) => ({
      id: r.id,
      subjectType: r.workType as "movie" | "tv_episode",
      subjectId: r.workId,
      editionId: r.editionId,
      watchedAt: (r.completedAt ?? r.startedAt ?? r.createdAt).toISOString(),
      isRewatch: r.isRepeat,
      source: r.sourceType,
      notes: r.notes,
    }));
  }

  async logWatchOccurrence(
    userId: string,
    subjectType: "movie" | "tv_episode",
    subjectId: string,
    input: z.infer<typeof logWatchOccurrenceSchema>,
  ): Promise<WatchOccurrencePublic> {
    const [maxRow] = await this.db
      .select({
        maxNum: sql<number>`coalesce(max(${schema.consumptionOccurrences.occurrenceNumber}), 0)::int`,
      })
      .from(schema.consumptionOccurrences)
      .where(
        and(
          eq(schema.consumptionOccurrences.userId, userId),
          eq(schema.consumptionOccurrences.workType, subjectType),
          eq(schema.consumptionOccurrences.workId, subjectId),
          isNull(schema.consumptionOccurrences.dismissedAt),
        ),
      );

    const occurrenceNumber = (maxRow?.maxNum ?? 0) + 1;
    const isRewatch = input.isRewatch ?? occurrenceNumber > 1;
    const watchedAt = input.watchedAt ? new Date(input.watchedAt) : new Date();
    const id = generateId();

    const [inserted] = await this.db
      .insert(schema.consumptionOccurrences)
      .values({
        id,
        userId,
        workType: subjectType,
        workId: subjectId,
        occurrenceNumber,
        isRepeat: isRewatch,
        status: "completed",
        startedAt: watchedAt,
        completedAt: watchedAt,
        editionId: input.editionId ?? null,
        provenance: input.source === "playback" ? "observed" : "imported",
        sourceType: input.source,
        notes: input.notes ?? null,
      })
      .returning();

    await this.db
      .insert(schema.occurrenceWorkLinks)
      .values({
        occurrenceId: id,
        workType: subjectType,
        workId: subjectId,
        role: "primary",
      })
      .onConflictDoNothing();

    if (input.markCompleted) {
      await this.upsertCompletedProgress(userId, subjectType, subjectId);
    }

    return {
      id: inserted!.id,
      subjectType: inserted!.workType as "movie" | "tv_episode",
      subjectId: inserted!.workId,
      editionId: inserted!.editionId,
      watchedAt: (
        inserted!.completedAt ??
        inserted!.startedAt ??
        inserted!.createdAt
      ).toISOString(),
      isRewatch: inserted!.isRepeat,
      source: inserted!.sourceType,
      notes: inserted!.notes,
    };
  }

  async deleteWatchOccurrence(
    userId: string,
    occurrenceId: string,
  ): Promise<void> {
    const deleted = await this.db
      .delete(schema.consumptionOccurrences)
      .where(
        and(
          eq(schema.consumptionOccurrences.id, occurrenceId),
          eq(schema.consumptionOccurrences.userId, userId),
        ),
      )
      .returning({ id: schema.consumptionOccurrences.id });
    if (deleted.length === 0) {
      throw new NotFoundError("Watch occurrence not found");
    }
  }

  /**
   * Intentional progress reset: clears live resume position in user_progress
   * WITHOUT deleting historical watch_occurrences.
   */
  async resetProgress(
    userId: string,
    subjectType: "movie" | "tv_episode",
    subjectId: string,
  ): Promise<void> {
    await this.db
      .delete(schema.representationProgress)
      .where(
        and(
          eq(schema.representationProgress.userId, userId),
          eq(schema.representationProgress.workType, subjectType),
          eq(schema.representationProgress.workId, subjectId),
        ),
      );
  }

  async bulkMarkEpisodesWatched(
    userId: string,
    episodeIds: string[],
    options: { watchedAt?: Date; unwatched?: boolean; notes?: string | null },
  ): Promise<{ affectedCount: number }> {
    if (episodeIds.length === 0) return { affectedCount: 0 };

    if (options.unwatched) {
      await this.db
        .delete(schema.representationProgress)
        .where(
          and(
            eq(schema.representationProgress.userId, userId),
            eq(schema.representationProgress.workType, "tv_episode"),
            inArray(schema.representationProgress.workId, episodeIds),
          ),
        );
      return { affectedCount: episodeIds.length };
    }

    const watchedAt = options.watchedAt ?? new Date();
    const existingPrior = await this.db
      .select({ workId: schema.consumptionOccurrences.workId })
      .from(schema.consumptionOccurrences)
      .where(
        and(
          eq(schema.consumptionOccurrences.userId, userId),
          eq(schema.consumptionOccurrences.workType, "tv_episode"),
          inArray(schema.consumptionOccurrences.workId, episodeIds),
          isNull(schema.consumptionOccurrences.dismissedAt),
        ),
      );
    const priorSet = new Set(existingPrior.map((r) => r.workId));

    const newOccurrences = episodeIds.map((episodeId) => ({
      id: generateId(),
      userId,
      workType: "tv_episode",
      workId: episodeId,
      occurrenceNumber: priorSet.has(episodeId) ? 2 : 1,
      isRepeat: priorSet.has(episodeId),
      status: "completed" as const,
      startedAt: watchedAt,
      completedAt: watchedAt,
      provenance: "manual" as const,
      sourceType: "manual",
      notes: options.notes ?? null,
    }));
    await this.db.insert(schema.consumptionOccurrences).values(newOccurrences);
    await this.db
      .insert(schema.occurrenceWorkLinks)
      .values(
        newOccurrences.map((o) => ({
          occurrenceId: o.id,
          workType: o.workType,
          workId: o.workId,
          role: "primary" as const,
        })),
      )
      .onConflictDoNothing();

    for (const episodeId of episodeIds) {
      await this.upsertCompletedProgress(userId, "tv_episode", episodeId);
    }

    return { affectedCount: episodeIds.length };
  }

  private async upsertCompletedProgress(
    userId: string,
    subjectType: "movie" | "tv_episode",
    subjectId: string,
  ): Promise<void> {
    const existing = await this.db.query.representationProgress.findFirst({
      where: and(
        eq(schema.representationProgress.userId, userId),
        eq(schema.representationProgress.workType, subjectType),
        eq(schema.representationProgress.workId, subjectId),
      ),
    });

    const prov = existing?.nativeProvenanceJson as {
      rawValue?: Record<string, unknown>;
    } | null;
    const prevRaw = prov?.rawValue ?? existing?.locatorJson ?? {};
    const locatorJson = {
      ...prevRaw,
      positionSeconds:
        typeof prevRaw.durationSeconds === "number"
          ? prevRaw.durationSeconds
          : 0,
      completed: true,
    };

    const now = new Date();
    if (existing) {
      await this.db
        .update(schema.representationProgress)
        .set({
          locatorJson,
          nativeProvenanceJson: {
            scheme: "gpodder_seconds",
            rawValue: locatorJson,
            receivedAt: now.toISOString(),
          },
          completedAt: now,
          updatedAt: now,
        })
        .where(eq(schema.representationProgress.id, existing.id));
    } else {
      await this.db.insert(schema.representationProgress).values({
        id: generateId(),
        userId,
        workType: subjectType,
        workId: subjectId,
        isFilelessManual: true,
        locatorJson,
        nativeProvenanceJson: {
          scheme: "gpodder_seconds",
          rawValue: locatorJson,
          receivedAt: now.toISOString(),
        },
        mappingQuality: "exact",
        completedAt: now,
        sourceType: "playback",
        updatedAt: now,
      });
    }
  }

  // --- Video Skip Markers (intro, recap, credits, post-credits, chapters) ---

  async listMarkers(
    subjectType: "movie" | "tv_episode",
    subjectId: string,
  ): Promise<VideoMarkerPublic[]> {
    const rows = await this.db
      .select()
      .from(schema.videoMarkers)
      .where(
        and(
          eq(schema.videoMarkers.subjectType, subjectType),
          eq(schema.videoMarkers.subjectId, subjectId),
        ),
      )
      .orderBy(asc(schema.videoMarkers.startSeconds));

    return rows.map((r) => ({
      id: r.id,
      subjectType: r.subjectType as "movie" | "tv_episode",
      subjectId: r.subjectId,
      representationId: r.representationId,
      markerType: r.markerType as VideoMarkerType,
      label: r.label,
      startSeconds: r.startSeconds,
      endSeconds: r.endSeconds,
      source: r.source,
    }));
  }

  async createMarker(
    subjectType: "movie" | "tv_episode",
    subjectId: string,
    input: z.infer<typeof createVideoMarkerSchema>,
  ): Promise<VideoMarkerPublic> {
    const id = generateId();
    const [row] = await this.db
      .insert(schema.videoMarkers)
      .values({
        id,
        subjectType,
        subjectId,
        representationId: input.representationId ?? null,
        markerType: input.markerType,
        label: input.label ?? null,
        startSeconds: input.startSeconds,
        endSeconds: input.endSeconds,
        source: input.source,
      })
      .returning();

    return {
      id: row!.id,
      subjectType: row!.subjectType as "movie" | "tv_episode",
      subjectId: row!.subjectId,
      representationId: row!.representationId,
      markerType: row!.markerType as VideoMarkerType,
      label: row!.label,
      startSeconds: row!.startSeconds,
      endSeconds: row!.endSeconds,
      source: row!.source,
    };
  }

  async deleteMarker(markerId: string): Promise<void> {
    const deleted = await this.db
      .delete(schema.videoMarkers)
      .where(eq(schema.videoMarkers.id, markerId))
      .returning({ id: schema.videoMarkers.id });
    if (deleted.length === 0) throw new NotFoundError("Marker not found");
  }
}

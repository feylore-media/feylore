import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import type { AuthUser } from "../authorization/service.js";
import type { ContentAudiencePolicyService } from "../audience/policy.js";
import {
  wishlistAcquireSchema,
  wishlistCreateSchema,
  wishlistItemCreateSchema,
  wishlistItemUpdateSchema,
  wishlistUpdateSchema,
  type WishlistItemPublic,
  type WishlistPublic,
  type WishlistStatus,
} from "../../../shared/wishlist.js";
import type { z } from "zod";

function resolveItemHref(
  subjectType: string | null,
  subjectId: string | null,
  slug?: string | null,
): string | null {
  if (!subjectType || !subjectId) return null;
  const ref = slug ?? subjectId;
  switch (subjectType) {
    case "book":
      return `/books/${ref}`;
    case "audiobook":
      return `/audiobooks/${ref}`;
    case "comic":
      return `/comics/${ref}`;
    case "album":
      return `/music/albums/${ref}`;
    case "movie":
      return `/movies/${ref}`;
    case "show":
    case "tv_show":
      return `/tv/shows/${ref}`;
    case "podcast":
      return `/podcasts/${ref}`;
    default:
      return null;
  }
}

export class WishlistService {
  constructor(
    private readonly db: Database,
    private readonly audience?: ContentAudiencePolicyService,
  ) {}

  async getOrCreateDefaultWishlist(
    userId: string,
  ): Promise<typeof schema.wishlists.$inferSelect> {
    const existing = await this.db.query.wishlists.findFirst({
      where: and(
        eq(schema.wishlists.ownerUserId, userId),
        eq(schema.wishlists.isDefault, true),
      ),
    });
    if (existing) return existing;

    const id = generateId();
    const now = new Date();
    await this.db
      .insert(schema.wishlists)
      .values({
        id,
        ownerUserId: userId,
        name: "Wishlist",
        isDefault: true,
        visibility: "private",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    const row = await this.db.query.wishlists.findFirst({
      where: and(
        eq(schema.wishlists.ownerUserId, userId),
        eq(schema.wishlists.isDefault, true),
      ),
    });
    return row!;
  }

  private async canViewWishlist(
    user: AuthUser,
    wishlist: typeof schema.wishlists.$inferSelect,
  ): Promise<{ canView: boolean; canEdit: boolean }> {
    if (wishlist.ownerUserId === user.id) {
      return { canView: true, canEdit: true };
    }
    const grant = await this.db.query.wishlistGrants.findFirst({
      where: and(
        eq(schema.wishlistGrants.wishlistId, wishlist.id),
        eq(schema.wishlistGrants.userId, user.id),
      ),
    });
    if (grant) {
      return { canView: true, canEdit: grant.canEdit };
    }
    if (wishlist.clubId) {
      const member = await this.db.query.clubMembers.findFirst({
        where: and(
          eq(schema.clubMembers.clubId, wishlist.clubId),
          eq(schema.clubMembers.userId, user.id),
        ),
      });
      if (member) return { canView: true, canEdit: false };
    }
    if (wishlist.visibility === "private") {
      return { canView: false, canEdit: false };
    }
    if (this.audience) {
      const allowed = await this.audience.canViewRecord({
        viewerUserId: user.id,
        ownerUserId: wishlist.ownerUserId,
        visibility: wishlist.visibility as "private" | "followers" | "app",
      });
      return { canView: allowed, canEdit: false };
    }
    return { canView: wishlist.visibility === "app", canEdit: false };
  }

  async listWishlists(user: AuthUser): Promise<WishlistPublic[]> {
    await this.getOrCreateDefaultWishlist(user.id);

    const grants = await this.db
      .select()
      .from(schema.wishlistGrants)
      .where(eq(schema.wishlistGrants.userId, user.id));
    const grantedIds = grants.map((g) => g.wishlistId);
    const grantEditMap = new Map(grants.map((g) => [g.wishlistId, g.canEdit]));

    const rows = await this.db
      .select()
      .from(schema.wishlists)
      .where(
        grantedIds.length > 0
          ? or(
              eq(schema.wishlists.ownerUserId, user.id),
              inArray(schema.wishlists.id, grantedIds),
            )
          : eq(schema.wishlists.ownerUserId, user.id),
      )
      .orderBy(
        desc(schema.wishlists.isDefault),
        asc(schema.wishlists.sortOrder),
        asc(schema.wishlists.createdAt),
      );

    if (rows.length === 0) return [];
    const counts = await this.db
      .select({
        wishlistId: schema.wishlistItems.wishlistId,
        cnt: sql<number>`count(*)::int`,
      })
      .from(schema.wishlistItems)
      .where(
        inArray(
          schema.wishlistItems.wishlistId,
          rows.map((r) => r.id),
        ),
      )
      .groupBy(schema.wishlistItems.wishlistId);
    const countMap = new Map(counts.map((c) => [c.wishlistId, c.cnt]));

    return rows.map((w) => ({
      id: w.id,
      ownerUserId: w.ownerUserId,
      name: w.name,
      description: w.description,
      isDefault: w.isDefault,
      visibility: w.visibility as WishlistPublic["visibility"],
      clubId: w.clubId,
      shareNotesAndPrices: w.shareNotesAndPrices,
      sortOrder: w.sortOrder,
      isOwner: w.ownerUserId === user.id,
      canEdit: w.ownerUserId === user.id || (grantEditMap.get(w.id) ?? false),
      itemCount: countMap.get(w.id) ?? 0,
      createdAt: w.createdAt.toISOString(),
      updatedAt: w.updatedAt.toISOString(),
    }));
  }

  async createWishlist(
    user: AuthUser,
    raw: z.infer<typeof wishlistCreateSchema>,
  ): Promise<WishlistPublic> {
    const input = wishlistCreateSchema.parse(raw);
    if (input.visibility !== "private") {
      if (!user.permissions.has(PERMISSIONS.SHELF_PUBLISH)) {
        throw new ForbiddenError(
          "Publishing shared wishlists is not permitted",
        );
      }
    }
    const id = generateId();
    const now = new Date();
    const [row] = await this.db
      .insert(schema.wishlists)
      .values({
        id,
        ownerUserId: user.id,
        name: input.name,
        description: input.description ?? null,
        isDefault: false,
        visibility: input.visibility,
        clubId: input.clubId ?? null,
        shareNotesAndPrices: input.shareNotesAndPrices,
        federateEnabled: false,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return {
      id: row!.id,
      ownerUserId: row!.ownerUserId,
      name: row!.name,
      description: row!.description,
      isDefault: false,
      visibility: row!.visibility as WishlistPublic["visibility"],
      clubId: row!.clubId,
      shareNotesAndPrices: row!.shareNotesAndPrices,
      sortOrder: row!.sortOrder,
      isOwner: true,
      canEdit: true,
      itemCount: 0,
      createdAt: row!.createdAt.toISOString(),
      updatedAt: row!.updatedAt.toISOString(),
    };
  }

  async updateWishlist(
    user: AuthUser,
    wishlistId: string,
    raw: z.infer<typeof wishlistUpdateSchema>,
  ): Promise<WishlistPublic> {
    const existing = await this.db.query.wishlists.findFirst({
      where: eq(schema.wishlists.id, wishlistId),
    });
    if (!existing || existing.ownerUserId !== user.id) {
      throw new NotFoundError("Wishlist not found");
    }
    const input = wishlistUpdateSchema.parse(raw);
    if (
      input.visibility !== undefined &&
      input.visibility !== "private" &&
      !user.permissions.has(PERMISSIONS.SHELF_PUBLISH)
    ) {
      throw new ForbiddenError("Publishing shared wishlists is not permitted");
    }
    const [updated] = await this.db
      .update(schema.wishlists)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.visibility !== undefined
          ? { visibility: input.visibility }
          : {}),
        ...(input.clubId !== undefined ? { clubId: input.clubId } : {}),
        ...(input.shareNotesAndPrices !== undefined
          ? { shareNotesAndPrices: input.shareNotesAndPrices }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(schema.wishlists.id, wishlistId))
      .returning();

    const [{ cnt }] = await this.db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(schema.wishlistItems)
      .where(eq(schema.wishlistItems.wishlistId, wishlistId));

    return {
      id: updated!.id,
      ownerUserId: updated!.ownerUserId,
      name: updated!.name,
      description: updated!.description,
      isDefault: updated!.isDefault,
      visibility: updated!.visibility as WishlistPublic["visibility"],
      clubId: updated!.clubId,
      shareNotesAndPrices: updated!.shareNotesAndPrices,
      sortOrder: updated!.sortOrder,
      isOwner: true,
      canEdit: true,
      itemCount: cnt ?? 0,
      createdAt: updated!.createdAt.toISOString(),
      updatedAt: updated!.updatedAt.toISOString(),
    };
  }

  async deleteWishlist(user: AuthUser, wishlistId: string): Promise<void> {
    const existing = await this.db.query.wishlists.findFirst({
      where: eq(schema.wishlists.id, wishlistId),
    });
    if (!existing || existing.ownerUserId !== user.id) {
      throw new NotFoundError("Wishlist not found");
    }
    if (existing.isDefault) {
      throw new ValidationError("Cannot delete default personal wishlist");
    }
    await this.db
      .delete(schema.wishlists)
      .where(eq(schema.wishlists.id, wishlistId));
  }

  async setGrant(
    user: AuthUser,
    wishlistId: string,
    targetUserId: string,
    canEdit: boolean,
  ): Promise<void> {
    const existing = await this.db.query.wishlists.findFirst({
      where: eq(schema.wishlists.id, wishlistId),
    });
    if (!existing || existing.ownerUserId !== user.id) {
      throw new NotFoundError("Wishlist not found");
    }
    if (!user.permissions.has(PERMISSIONS.SHELF_PUBLISH)) {
      throw new ForbiddenError("Sharing wishlists is not permitted");
    }
    if (targetUserId === user.id) {
      throw new ValidationError("Cannot grant access to yourself");
    }
    await this.db
      .insert(schema.wishlistGrants)
      .values({ wishlistId, userId: targetUserId, canEdit })
      .onConflictDoUpdate({
        target: [
          schema.wishlistGrants.wishlistId,
          schema.wishlistGrants.userId,
        ],
        set: { canEdit },
      });
  }

  async removeGrant(
    user: AuthUser,
    wishlistId: string,
    targetUserId: string,
  ): Promise<void> {
    const existing = await this.db.query.wishlists.findFirst({
      where: eq(schema.wishlists.id, wishlistId),
    });
    if (!existing || existing.ownerUserId !== user.id) {
      throw new NotFoundError("Wishlist not found");
    }
    await this.db
      .delete(schema.wishlistGrants)
      .where(
        and(
          eq(schema.wishlistGrants.wishlistId, wishlistId),
          eq(schema.wishlistGrants.userId, targetUserId),
        ),
      );
  }

  async listItems(
    user: AuthUser,
    filters: {
      wishlistId?: string;
      status?: WishlistStatus;
      medium?: string;
      subjectType?: string;
    } = {},
  ): Promise<WishlistItemPublic[]> {
    let targetWishlist: typeof schema.wishlists.$inferSelect;
    let isOwner = true;
    let shareNotesAndPrices = true;

    if (filters.wishlistId) {
      const found = await this.db.query.wishlists.findFirst({
        where: eq(schema.wishlists.id, filters.wishlistId),
      });
      if (!found) throw new NotFoundError("Wishlist not found");
      const access = await this.canViewWishlist(user, found);
      if (!access.canView) throw new NotFoundError("Wishlist not found");
      targetWishlist = found;
      isOwner = found.ownerUserId === user.id;
      shareNotesAndPrices = isOwner || found.shareNotesAndPrices;
    } else {
      targetWishlist = await this.getOrCreateDefaultWishlist(user.id);
    }

    const conditions = [eq(schema.wishlistItems.wishlistId, targetWishlist.id)];
    if (filters.status) {
      conditions.push(eq(schema.wishlistItems.status, filters.status));
    }
    if (filters.medium) {
      conditions.push(
        eq(schema.wishlistItems.acquisitionMedium, filters.medium),
      );
    }
    if (filters.subjectType) {
      conditions.push(
        eq(schema.wishlistItems.subjectType, filters.subjectType),
      );
    }

    const rows = await this.db
      .select()
      .from(schema.wishlistItems)
      .where(and(...conditions))
      .orderBy(
        asc(schema.wishlistItems.priority),
        desc(schema.wishlistItems.createdAt),
      );

    // Enrich with library availability, available digital formats, and exact physical/digital ownership match
    const workRefs = rows
      .filter((r) => r.subjectType && r.subjectId)
      .map((r) => ({ type: r.subjectType!, id: r.subjectId! }));
    const membershipSet = new Set<string>();
    const formatsByWork = new Map<string, Set<string>>();
    const physicalByWork = new Map<
      string,
      Array<{
        format: string | null;
        edition: string | null;
        manifestationId: string | null;
      }>
    >();

    if (workRefs.length > 0) {
      const uniqueIds = [...new Set(workRefs.map((w) => w.id))];
      const memberships = await this.db
        .select({
          targetType: schema.libraryMemberships.targetType,
          targetId: schema.libraryMemberships.targetId,
        })
        .from(schema.libraryMemberships)
        .where(
          and(
            eq(schema.libraryMemberships.userId, user.id),
            inArray(schema.libraryMemberships.targetId, uniqueIds),
          ),
        );
      for (const m of memberships) {
        membershipSet.add(`${m.targetType}:${m.targetId}`);
      }

      const manifestations = await this.db
        .select({
          workType: schema.creativeWorkExpressions.workType,
          workId: schema.creativeWorkExpressions.workId,
          format: schema.representations.format,
        })
        .from(schema.creativeWorkExpressions)
        .innerJoin(
          schema.creativeWorkManifestations,
          eq(
            schema.creativeWorkManifestations.expressionId,
            schema.creativeWorkExpressions.id,
          ),
        )
        .innerJoin(
          schema.representations,
          eq(
            schema.representations.manifestationId,
            schema.creativeWorkManifestations.id,
          ),
        )
        .where(
          and(
            inArray(schema.creativeWorkExpressions.workId, uniqueIds),
            eq(schema.representations.status, "active"),
          ),
        );
      for (const row of manifestations) {
        const key = `${row.workType}:${row.workId}`;
        const set = formatsByWork.get(key) ?? new Set<string>();
        set.add(row.format.toUpperCase());
        formatsByWork.set(key, set);
      }

      const holdings = await this.db
        .select({
          workType: schema.physicalHoldings.workType,
          workId: schema.physicalHoldings.workId,
          format: schema.physicalCopies.format,
          edition: schema.physicalCopies.edition,
          manifestationId: schema.physicalCopies.manifestationId,
        })
        .from(schema.physicalHoldings)
        .innerJoin(
          schema.physicalCopies,
          eq(schema.physicalCopies.holdingId, schema.physicalHoldings.id),
        )
        .where(
          and(
            eq(schema.physicalHoldings.userId, user.id),
            inArray(schema.physicalHoldings.workId, uniqueIds),
          ),
        );
      for (const h of holdings) {
        const key = `${h.workType}:${h.workId}`;
        const arr = physicalByWork.get(key) ?? [];
        arr.push({
          format: h.format,
          edition: h.edition,
          manifestationId: h.manifestationId,
        });
        physicalByWork.set(key, arr);
      }
    }

    return rows.map((row) => {
      const base = this.toItemPublic(
        row,
        shareNotesAndPrices || row.addedByUserId === user.id,
      );
      if (row.subjectType && row.subjectId) {
        const key = `${row.subjectType}:${row.subjectId}`;
        const inLibrary = membershipSet.has(key);
        const avail = [...(formatsByWork.get(key) ?? [])];
        const copies = physicalByWork.get(key) ?? [];
        const desiredFmt = (row.desiredFormat ?? "").trim().toLowerCase();
        let exactOwnedMatch = false;
        if (row.status !== "acquired" && row.status !== "no_longer_wanted") {
          if (row.acquisitionMedium === "physical") {
            exactOwnedMatch = copies.some((c) => {
              if (
                row.manifestationId &&
                c.manifestationId === row.manifestationId
              ) {
                return true;
              }
              if (desiredFmt) {
                return (
                  (c.format ?? "").trim().toLowerCase() === desiredFmt ||
                  (c.edition ?? "").trim().toLowerCase() === desiredFmt
                );
              }
              return copies.length > 0 && !row.manifestationId;
            });
          } else if (row.acquisitionMedium === "digital" && inLibrary) {
            exactOwnedMatch = desiredFmt
              ? avail.some((f) => f.toLowerCase() === desiredFmt)
              : avail.length > 0;
          }
        }
        return {
          ...base,
          inLibrary,
          availableFormats: avail,
          exactOwnedMatch,
        };
      }
      return base;
    });
  }

  async addItem(
    user: AuthUser,
    raw: z.infer<typeof wishlistItemCreateSchema>,
  ): Promise<WishlistItemPublic> {
    const input = wishlistItemCreateSchema.parse(raw);
    const wishlist = input.wishlistId
      ? await this.db.query.wishlists.findFirst({
          where: eq(schema.wishlists.id, input.wishlistId),
        })
      : await this.getOrCreateDefaultWishlist(user.id);
    if (!wishlist) throw new NotFoundError("Wishlist not found");
    const access = await this.canViewWishlist(user, wishlist);
    if (!access.canEdit) throw new ForbiddenError();

    const id = generateId();
    const now = new Date();
    const [inserted] = await this.db
      .insert(schema.wishlistItems)
      .values({
        id,
        wishlistId: wishlist.id,
        addedByUserId: user.id,
        targetKind: input.targetKind,
        subjectType: input.subjectType ?? null,
        subjectId: input.subjectId ?? null,
        manifestationId: input.manifestationId ?? null,
        externalReleaseId: input.externalReleaseId ?? null,
        titleSnapshot: input.titleSnapshot,
        creatorSnapshot: input.creatorSnapshot ?? null,
        artworkFileId: input.artworkFileId ?? null,
        externalCoverUrl: input.externalCoverUrl ?? null,
        externalProvider: input.externalProvider ?? null,
        externalIdentifier: input.externalIdentifier ?? null,
        status: input.status,
        acquisitionMedium: input.acquisitionMedium,
        desiredFormat: input.desiredFormat ?? null,
        editionNote: input.editionNote ?? null,
        priority: input.priority,
        targetPriceCents: input.targetPriceCents ?? null,
        currency: input.currency ?? null,
        acquisitionUrl: input.acquisitionUrl ?? null,
        notes: input.notes ?? null,
        expectedReleaseDate: input.expectedReleaseDate ?? null,
        expectedReleaseBucket: input.expectedReleaseBucket ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return this.toItemPublic(inserted!, true);
  }

  async updateItem(
    user: AuthUser,
    itemId: string,
    raw: z.infer<typeof wishlistItemUpdateSchema>,
  ): Promise<WishlistItemPublic> {
    const item = await this.db.query.wishlistItems.findFirst({
      where: eq(schema.wishlistItems.id, itemId),
    });
    if (!item) throw new NotFoundError("Wishlist item not found");
    const wishlist = await this.db.query.wishlists.findFirst({
      where: eq(schema.wishlists.id, item.wishlistId),
    });
    if (!wishlist) throw new NotFoundError("Wishlist not found");
    const access = await this.canViewWishlist(user, wishlist);
    if (!access.canEdit) throw new ForbiddenError();

    const input = wishlistItemUpdateSchema.parse(raw);
    const [updated] = await this.db
      .update(schema.wishlistItems)
      .set({
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.acquisitionMedium !== undefined
          ? { acquisitionMedium: input.acquisitionMedium }
          : {}),
        ...(input.desiredFormat !== undefined
          ? { desiredFormat: input.desiredFormat }
          : {}),
        ...(input.editionNote !== undefined
          ? { editionNote: input.editionNote }
          : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        ...(input.targetPriceCents !== undefined
          ? { targetPriceCents: input.targetPriceCents }
          : {}),
        ...(input.currency !== undefined ? { currency: input.currency } : {}),
        ...(input.acquisitionUrl !== undefined
          ? { acquisitionUrl: input.acquisitionUrl }
          : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.manifestationId !== undefined
          ? { manifestationId: input.manifestationId }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(schema.wishlistItems.id, itemId))
      .returning();

    return this.toItemPublic(updated!, true);
  }

  async removeItem(user: AuthUser, itemId: string): Promise<void> {
    const item = await this.db.query.wishlistItems.findFirst({
      where: eq(schema.wishlistItems.id, itemId),
    });
    if (!item) throw new NotFoundError("Wishlist item not found");
    const wishlist = await this.db.query.wishlists.findFirst({
      where: eq(schema.wishlists.id, item.wishlistId),
    });
    if (!wishlist) throw new NotFoundError("Wishlist not found");
    const access = await this.canViewWishlist(user, wishlist);
    if (!access.canEdit && item.addedByUserId !== user.id) {
      throw new ForbiddenError();
    }
    await this.db
      .delete(schema.wishlistItems)
      .where(eq(schema.wishlistItems.id, itemId));
  }

  async acquireItem(
    user: AuthUser,
    itemId: string,
    raw: z.infer<typeof wishlistAcquireSchema>,
  ): Promise<WishlistItemPublic> {
    const item = await this.db.query.wishlistItems.findFirst({
      where: eq(schema.wishlistItems.id, itemId),
    });
    if (!item) throw new NotFoundError("Wishlist item not found");
    const wishlist = await this.db.query.wishlists.findFirst({
      where: eq(schema.wishlists.id, item.wishlistId),
    });
    if (!wishlist) throw new NotFoundError("Wishlist not found");
    // Shared wishlist guard (D1): only owner or the item's creator can resolve acquisition
    if (wishlist.ownerUserId !== user.id && item.addedByUserId !== user.id) {
      throw new ForbiddenError();
    }
    const input = wishlistAcquireSchema.parse(raw);
    const now = new Date();
    const [updated] = await this.db
      .update(schema.wishlistItems)
      .set({
        status: "acquired",
        acquiredAt: now,
        resolvedPhysicalCopyId:
          input.mode === "physical_copy"
            ? (input.resolvedPhysicalCopyId ?? null)
            : null,
        resolvedWorkId:
          input.mode === "digital_library"
            ? (input.resolvedWorkId ?? item.subjectId ?? null)
            : null,
        updatedAt: now,
      })
      .where(eq(schema.wishlistItems.id, itemId))
      .returning();

    return this.toItemPublic(updated!, true);
  }

  /**
   * Strict D6 acquisition matching for intake / physical registration.
   * Never matches mismatched medium (e.g. EPUB vs physical) or mismatched format/manifestation.
   */
  async findMatchingCandidatesForAcquisition(
    userId: string,
    match: {
      subjectType: string;
      subjectId: string;
      manifestationId?: string | null;
      medium: "physical" | "digital";
      format?: string | null;
    },
  ): Promise<{ matches: WishlistItemPublic[]; ambiguous: boolean }> {
    const rows = await this.db
      .select({ item: schema.wishlistItems })
      .from(schema.wishlistItems)
      .innerJoin(
        schema.wishlists,
        eq(schema.wishlistItems.wishlistId, schema.wishlists.id),
      )
      .where(
        and(
          eq(schema.wishlists.ownerUserId, userId),
          eq(schema.wishlistItems.subjectType, match.subjectType),
          eq(schema.wishlistItems.subjectId, match.subjectId),
          inArray(schema.wishlistItems.status, [
            "wanted",
            "announced",
            "preordered",
            "ordered",
          ]),
        ),
      );

    const incomingFmt = (match.format ?? "").trim().toLowerCase();
    const compatible = rows
      .map((r) => r.item)
      .filter((item) => {
        if (
          item.acquisitionMedium !== "any" &&
          item.acquisitionMedium !== match.medium
        ) {
          return false;
        }
        if (
          item.manifestationId &&
          match.manifestationId &&
          item.manifestationId !== match.manifestationId
        ) {
          return false;
        }
        if (item.manifestationId && !match.manifestationId) {
          return false;
        }
        if (item.desiredFormat) {
          const desired = item.desiredFormat.trim().toLowerCase();
          if (!incomingFmt || desired !== incomingFmt) {
            return false;
          }
        }
        return true;
      });

    return {
      matches: compatible.map((r) => this.toItemPublic(r, true)),
      ambiguous: compatible.length > 1,
    };
  }

  private toItemPublic(
    row: typeof schema.wishlistItems.$inferSelect,
    includePrivateFields: boolean,
  ): WishlistItemPublic {
    return {
      id: row.id,
      wishlistId: row.wishlistId,
      addedByUserId: row.addedByUserId,
      targetKind: row.targetKind as WishlistItemPublic["targetKind"],
      subjectType: row.subjectType,
      subjectId: row.subjectId,
      manifestationId: row.manifestationId,
      externalReleaseId: row.externalReleaseId,
      titleSnapshot: row.titleSnapshot,
      creatorSnapshot: row.creatorSnapshot,
      artworkFileId: row.artworkFileId,
      externalCoverUrl: row.externalCoverUrl,
      externalProvider: row.externalProvider,
      externalIdentifier: row.externalIdentifier,
      status: row.status as WishlistStatus,
      acquisitionMedium:
        row.acquisitionMedium as WishlistItemPublic["acquisitionMedium"],
      desiredFormat: row.desiredFormat,
      editionNote: row.editionNote,
      priority: row.priority,
      targetPriceCents: includePrivateFields ? row.targetPriceCents : null,
      currency: includePrivateFields ? row.currency : null,
      acquisitionUrl: includePrivateFields ? row.acquisitionUrl : null,
      notes: includePrivateFields ? row.notes : null,
      expectedReleaseDate: row.expectedReleaseDate,
      expectedReleaseBucket: row.expectedReleaseBucket,
      acquiredAt: row.acquiredAt ? row.acquiredAt.toISOString() : null,
      resolvedPhysicalCopyId: row.resolvedPhysicalCopyId,
      resolvedWorkId: row.resolvedWorkId,
      href: resolveItemHref(row.subjectType, row.subjectId),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

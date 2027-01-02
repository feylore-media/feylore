import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import type { AuthUser } from "../authorization/service.js";
import type { ShelfService } from "../shelves/service.js";
import type { OrderService } from "../orders/service.js";
import type { FileService } from "../files/service.js";
import type { SystemSettingsService } from "../settings/system-service.js";
import type { ImageDiscoveryService } from "../images/discovery.js";
import { validateShelfArtwork } from "../shelves/artwork-validation.js";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import {
  createUniverseContributionSchema,
  createUniverseMapSchema,
  createUniverseResourceSchema,
  DEFAULT_UNIVERSE_OVERVIEW_SECTIONS,
  DEFAULT_UNIVERSE_TABS,
  type PortableUniverseDocument,
  type UniverseContinueEntry,
  type UniverseContributionKind,
  type UniverseContributionPublic,
  type UniverseDirectoryCard,
  type UniverseFeaturedItem,
  type UniverseMapPublic,
  type UniverseMapType,
  type UniverseNavigationConfig,
  type UniverseOrderSummary,
  type UniverseOverviewConfig,
  type UniverseOverviewResponse,
  type UniversePlaylistRef,
  type UniverseProfilePublic,
  type UniverseResourcePublic,
  type UniverseResourceType,
  type UniverseSoundtrackSummary,
  type UniverseTab,
  type UniverseThematicRow,
  type UniverseUpcomingItem,
  universeFeaturedItemSchema,
  universeNavigationConfigSchema,
  universeOverviewConfigSchema,
  universePlaylistRefSchema,
  updateUniverseContributionSchema,
  updateUniverseMapSchema,
  updateUniverseProfileSchema,
  updateUniverseResourceSchema,
} from "../../../shared/universes.js";
import { imageImportApprovalSchema } from "../../../shared/image-discovery.js";
import {
  portableDocumentToCreateInput,
  portableDocumentToUpdateInput,
} from "../orders/portability.js";
import {
  makePortableSlug,
  parsePortableUniverseYaml,
  serializePortableUniverse,
} from "./portability.js";
import {
  ACTIVE_SHELF_SCOPE_IDS,
  type ShelfScopeId,
} from "../../../shared/shelf-scopes.js";
import type {
  ShelfPublic,
  ShelfSortLevel,
  ShelfWorkSummary,
} from "../../../shared/shelves.js";
import type { ShelfExpression } from "../../../shared/shelf-expression.js";
import type { MentionService } from "../mentions/service.js";

type ProfileRow = typeof schema.universeProfiles.$inferSelect;
type MapRow = typeof schema.universeMaps.$inferSelect;
type ResourceRow = typeof schema.universeResources.$inferSelect;

function parseNavigationConfig(raw: unknown): UniverseNavigationConfig {
  const parsed = universeNavigationConfigSchema.safeParse(raw ?? {});
  if (!parsed.success || !parsed.data.tabs.length) {
    return { tabs: [...DEFAULT_UNIVERSE_TABS] };
  }
  const seen = new Set(parsed.data.tabs.map((t) => t.tab));
  const merged = [...parsed.data.tabs];
  for (const def of DEFAULT_UNIVERSE_TABS) {
    if (!seen.has(def.tab)) merged.push(def);
  }
  return { tabs: merged };
}

function parseOverviewConfig(raw: unknown): UniverseOverviewConfig {
  const parsed = universeOverviewConfigSchema.safeParse(raw ?? {});
  if (!parsed.success || !parsed.data.sections.length) {
    return {
      heroStyle: parsed.success ? parsed.data.heroStyle : "cinematic",
      sections: [...DEFAULT_UNIVERSE_OVERVIEW_SECTIONS],
    };
  }
  return parsed.data;
}

function parseFeaturedItems(raw: unknown): UniverseFeaturedItem[] {
  if (!Array.isArray(raw)) return [];
  const out: UniverseFeaturedItem[] = [];
  for (const item of raw) {
    const parsed = universeFeaturedItemSchema.safeParse(item);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

function parseFeaturedPlaylists(raw: unknown): UniversePlaylistRef[] {
  if (!Array.isArray(raw)) return [];
  const out: UniversePlaylistRef[] = [];
  for (const item of raw) {
    const parsed = universePlaylistRefSchema.safeParse(item);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

function toProfilePublic(
  shelfId: string,
  row?: ProfileRow | null,
): UniverseProfilePublic {
  return {
    shelfId,
    portableId: row?.portableId ?? null,
    tagline: row?.tagline ?? null,
    alternateNames: Array.isArray(row?.alternateNames)
      ? row.alternateNames
      : [],
    heroFileId: row?.heroFileId ?? null,
    heroSourceUrl: row?.heroSourceUrl ?? null,
    heroAttribution: row?.heroAttribution ?? null,
    emblemFileId: row?.emblemFileId ?? null,
    emblemSourceUrl: row?.emblemSourceUrl ?? null,
    emblemAttribution: row?.emblemAttribution ?? null,
    accentColor: row?.accentColor ?? null,
    defaultTab: (row?.defaultTab as UniverseTab | undefined) ?? "overview",
    defaultOrderId: row?.defaultOrderId ?? null,
    navigationConfig: parseNavigationConfig(row?.navigationConfig),
    overviewConfig: parseOverviewConfig(row?.overviewConfig),
    featuredItems: parseFeaturedItems(row?.featuredItems),
    featuredShelfIds: Array.isArray(row?.featuredShelfIds)
      ? row.featuredShelfIds
      : [],
    featuredPlaylists: parseFeaturedPlaylists(row?.featuredPlaylists),
    updatedAt: (row?.updatedAt ?? new Date()).toISOString(),
  };
}

function toMapPublic(row: MapRow): UniverseMapPublic {
  return {
    id: row.id,
    shelfId: row.shelfId,
    name: row.name,
    description: row.description,
    mapType: row.mapType as UniverseMapType,
    region: row.region,
    continuity: row.continuity,
    fileId: row.fileId,
    sourceUrl: row.sourceUrl,
    attribution: row.attribution,
    spoilerNote: row.spoilerNote,
    isFeatured: row.isFeatured,
    sortOrder: row.sortOrder,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toResourcePublic(row: ResourceRow): UniverseResourcePublic {
  return {
    id: row.id,
    shelfId: row.shelfId,
    name: row.name,
    description: row.description,
    resourceType: row.resourceType as UniverseResourceType,
    url: row.url,
    attribution: row.attribution,
    isFeatured: row.isFeatured,
    sortOrder: row.sortOrder,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class UniverseService {
  private mentions?: MentionService;
  setMentions(service: MentionService) {
    this.mentions = service;
  }

  constructor(
    private readonly db: Database,
    private readonly shelves: ShelfService,
    private readonly orders: OrderService,
    private readonly files: FileService,
    private readonly systemSettings: SystemSettingsService,
    private readonly imageDiscovery: ImageDiscoveryService,
  ) {}

  private async ensureEditableShelf(user: AuthUser, shelfId: string) {
    const shelf = await this.shelves.requireView(user, shelfId);
    if (!(await this.shelves.canEdit(user, shelf))) {
      throw new ForbiddenError(
        "You do not have permission to edit this Universe",
      );
    }
    return shelf;
  }

  private async getProfileRow(shelfId: string): Promise<ProfileRow | null> {
    const row = await this.db.query.universeProfiles.findFirst({
      where: eq(schema.universeProfiles.shelfId, shelfId),
    });
    return row ?? null;
  }

  async getProfile(
    user: AuthUser,
    shelfId: string,
  ): Promise<UniverseProfilePublic> {
    await this.shelves.requireView(user, shelfId);
    const row = await this.getProfileRow(shelfId);
    return toProfilePublic(shelfId, row);
  }

  async updateProfile(
    user: AuthUser,
    shelfId: string,
    rawInput: unknown,
  ): Promise<UniverseProfilePublic> {
    await this.ensureEditableShelf(user, shelfId);
    const input = updateUniverseProfileSchema.parse(rawInput);

    if (input.defaultOrderId) {
      const associated = await this.db.query.shelfOrders.findFirst({
        where: and(
          eq(schema.shelfOrders.shelfId, shelfId),
          eq(schema.shelfOrders.orderId, input.defaultOrderId),
        ),
      });
      if (!associated) {
        throw new ValidationError(
          "Default Order must be associated with this Universe",
        );
      }
    }

    const existing = await this.getProfileRow(shelfId);
    const now = new Date();
    const values = {
      shelfId,
      portableId:
        input.portableId !== undefined
          ? input.portableId
          : (existing?.portableId ?? null),
      tagline:
        input.tagline !== undefined
          ? input.tagline
          : (existing?.tagline ?? null),
      alternateNames:
        input.alternateNames !== undefined
          ? input.alternateNames
          : (existing?.alternateNames ?? []),
      accentColor:
        input.accentColor !== undefined
          ? input.accentColor
          : (existing?.accentColor ?? null),
      defaultTab: input.defaultTab ?? existing?.defaultTab ?? "overview",
      defaultOrderId:
        input.defaultOrderId !== undefined
          ? input.defaultOrderId
          : (existing?.defaultOrderId ?? null),
      navigationConfig:
        input.navigationConfig !== undefined
          ? (input.navigationConfig as unknown as Record<string, unknown>)
          : (existing?.navigationConfig ?? {}),
      overviewConfig:
        input.overviewConfig !== undefined
          ? (input.overviewConfig as unknown as Record<string, unknown>)
          : (existing?.overviewConfig ?? {}),
      featuredItems:
        input.featuredItems !== undefined
          ? (input.featuredItems as unknown as Array<Record<string, unknown>>)
          : (existing?.featuredItems ?? []),
      featuredShelfIds:
        input.featuredShelfIds !== undefined
          ? input.featuredShelfIds
          : (existing?.featuredShelfIds ?? []),
      featuredPlaylists:
        input.featuredPlaylists !== undefined
          ? (input.featuredPlaylists as unknown as Array<
              Record<string, unknown>
            >)
          : (existing?.featuredPlaylists ?? []),
      updatedAt: now,
    };

    const [saved] = await this.db
      .insert(schema.universeProfiles)
      .values(values)
      .onConflictDoUpdate({
        target: schema.universeProfiles.shelfId,
        set: {
          portableId: values.portableId,
          tagline: values.tagline,
          alternateNames: values.alternateNames,
          accentColor: values.accentColor,
          defaultTab: values.defaultTab,
          defaultOrderId: values.defaultOrderId,
          navigationConfig: values.navigationConfig,
          overviewConfig: values.overviewConfig,
          featuredItems: values.featuredItems,
          featuredShelfIds: values.featuredShelfIds,
          featuredPlaylists: values.featuredPlaylists,
          updatedAt: now,
        },
      })
      .returning();

    return toProfilePublic(shelfId, saved);
  }

  private async storeImageBuffer(
    category: string,
    ownerKey: string,
    data: Buffer,
    declaredMime: string,
  ): Promise<string> {
    const validated = validateShelfArtwork(data, declaredMime);
    const storageLocationId = await this.files.getManagedStorageLocationId();
    if (!storageLocationId) {
      throw new ValidationError("Managed storage is not configured");
    }
    return this.files.storeDerivedFile({
      storageLocationId,
      relativePath: `universes/${category}/${ownerKey}-${generateId()}${validated.extension}`,
      data,
      mediaType: validated.mediaType,
    });
  }

  async uploadProfileAsset(
    user: AuthUser,
    shelfId: string,
    slot: "hero" | "emblem",
    data: Buffer,
    declaredMime: string,
    meta?: { sourceUrl?: string | null; attribution?: string | null },
  ): Promise<UniverseProfilePublic> {
    await this.ensureEditableShelf(user, shelfId);
    const fileId = await this.storeImageBuffer(
      slot,
      shelfId,
      data,
      declaredMime,
    );
    const now = new Date();
    const patch =
      slot === "hero"
        ? {
            heroFileId: fileId,
            heroSourceUrl: meta?.sourceUrl ?? null,
            heroAttribution: meta?.attribution ?? null,
            updatedAt: now,
          }
        : {
            emblemFileId: fileId,
            emblemSourceUrl: meta?.sourceUrl ?? null,
            emblemAttribution: meta?.attribution ?? null,
            updatedAt: now,
          };

    const [saved] = await this.db
      .insert(schema.universeProfiles)
      .values({ shelfId, ...patch })
      .onConflictDoUpdate({
        target: schema.universeProfiles.shelfId,
        set: patch,
      })
      .returning();

    return toProfilePublic(shelfId, saved);
  }

  async importApprovedProfileAsset(
    user: AuthUser,
    shelfId: string,
    slot: "hero" | "emblem",
    rawInput: unknown,
  ): Promise<UniverseProfilePublic> {
    await this.ensureEditableShelf(user, shelfId);
    const input = imageImportApprovalSchema.parse(rawInput);
    const { buffer, validated } =
      await this.imageDiscovery.downloadApprovedImage(input.imageUrl);
    return this.uploadProfileAsset(
      user,
      shelfId,
      slot,
      buffer,
      validated.mediaType,
      {
        sourceUrl: input.sourceUrl ?? input.imageUrl,
        attribution: input.attribution ?? null,
      },
    );
  }

  async clearProfileAsset(
    user: AuthUser,
    shelfId: string,
    slot: "hero" | "emblem",
  ): Promise<UniverseProfilePublic> {
    await this.ensureEditableShelf(user, shelfId);
    const now = new Date();
    const patch =
      slot === "hero"
        ? {
            heroFileId: null,
            heroSourceUrl: null,
            heroAttribution: null,
            updatedAt: now,
          }
        : {
            emblemFileId: null,
            emblemSourceUrl: null,
            emblemAttribution: null,
            updatedAt: now,
          };
    const [saved] = await this.db
      .insert(schema.universeProfiles)
      .values({ shelfId, ...patch })
      .onConflictDoUpdate({
        target: schema.universeProfiles.shelfId,
        set: patch,
      })
      .returning();
    return toProfilePublic(shelfId, saved);
  }

  /**
   * Verifies the viewer can access at least one Universe shelf referencing `fileId`
   * (hero, emblem, or world map) before serving the managed image file.
   */
  async requireAssetFileAccess(user: AuthUser, fileId: string): Promise<void> {
    const [profileRefs, mapRefs] = await Promise.all([
      this.db
        .select({ shelfId: schema.universeProfiles.shelfId })
        .from(schema.universeProfiles)
        .where(
          sql`${schema.universeProfiles.heroFileId} = ${fileId}::uuid OR ${schema.universeProfiles.emblemFileId} = ${fileId}::uuid`,
        ),
      this.db
        .select({ shelfId: schema.universeMaps.shelfId })
        .from(schema.universeMaps)
        .where(eq(schema.universeMaps.fileId, fileId)),
    ]);
    const shelfIds = [
      ...new Set([
        ...profileRefs.map((r) => r.shelfId),
        ...mapRefs.map((r) => r.shelfId),
      ]),
    ];
    for (const sid of shelfIds) {
      try {
        await this.shelves.requireView(user, sid);
        return;
      } catch {
        // continue checking other references
      }
    }
    throw new ForbiddenError("Universe asset is not accessible");
  }

  // --- Rich Bounded Directory ---

  async listDirectory(
    user: AuthUser,
    query: { q?: string; cursor?: string; limit?: number },
  ): Promise<{ items: UniverseDirectoryCard[]; nextCursor: string | null }> {
    const page = await this.shelves.listUniverseDirectory(user, {
      q: query.q,
      cursor: query.cursor,
      limit: query.limit ?? 30,
    });
    if (!page.items.length) {
      return { items: [], nextCursor: page.nextCursor };
    }
    const shelfIds = page.items.map((s) => s.id);

    const [profiles, childCounts, orderCounts, directCounts] =
      await Promise.all([
        this.db
          .select()
          .from(schema.universeProfiles)
          .where(inArray(schema.universeProfiles.shelfId, shelfIds)),
        this.db
          .select({
            parentShelfId: schema.shelfRelationships.parentShelfId,
            count: sql<number>`count(*)::int`,
          })
          .from(schema.shelfRelationships)
          .where(inArray(schema.shelfRelationships.parentShelfId, shelfIds))
          .groupBy(schema.shelfRelationships.parentShelfId),
        this.db
          .select({
            shelfId: schema.shelfOrders.shelfId,
            count: sql<number>`count(*)::int`,
          })
          .from(schema.shelfOrders)
          .where(inArray(schema.shelfOrders.shelfId, shelfIds))
          .groupBy(schema.shelfOrders.shelfId),
        this.db
          .select({
            shelfId: schema.shelfItems.shelfId,
            count: sql<number>`count(*)::int`,
          })
          .from(schema.shelfItems)
          .where(inArray(schema.shelfItems.shelfId, shelfIds))
          .groupBy(schema.shelfItems.shelfId),
      ]);

    const profileMap = new Map(profiles.map((p) => [p.shelfId, p]));
    const childMap = new Map(
      childCounts.map((r) => [r.parentShelfId, r.count]),
    );
    const orderMap = new Map(orderCounts.map((r) => [r.shelfId, r.count]));
    const itemMap = new Map(directCounts.map((r) => [r.shelfId, r.count]));

    return {
      items: page.items.map((shelf) => {
        const profile = profileMap.get(shelf.id);
        return {
          shelf,
          tagline: profile?.tagline ?? null,
          heroFileId: profile?.heroFileId ?? null,
          emblemFileId: profile?.emblemFileId ?? null,
          accentColor: profile?.accentColor ?? null,
          itemCount: itemMap.get(shelf.id) ?? 0,
          subShelfCount: childMap.get(shelf.id) ?? 0,
          orderCount: orderMap.get(shelf.id) ?? 0,
        };
      }),
      nextCursor: page.nextCursor,
    };
  }

  // --- Bounded Immersive Overview ---

  async getOverview(
    user: AuthUser,
    shelfId: string,
  ): Promise<UniverseOverviewResponse> {
    const shelf = await this.shelves.requireView(user, shelfId);
    const hierarchyAndProfilePromise = Promise.all([
      this.getProfileRow(shelfId),
      this.shelves.listHierarchy(user, shelfId),
    ]);

    const [
      shelfPublicList,
      canEdit,
      [profileRow],
      itemsPage,
      associatedOrders,
      mapRows,
      resourceRows,
      contributionTotalRow,
      thematicResult,
      communityHighlights,
    ] = await Promise.all([
      this.shelves.toPublicMany(user, [shelf]),
      this.shelves.canEdit(user, shelf),
      hierarchyAndProfilePromise,
      this.shelves.listItemsPage(user, shelfId, { limit: 60 }),
      this.orders.listAccessible(user, { shelfId }),
      this.db
        .select()
        .from(schema.universeMaps)
        .where(eq(schema.universeMaps.shelfId, shelfId))
        .orderBy(
          desc(schema.universeMaps.isFeatured),
          asc(schema.universeMaps.sortOrder),
          asc(schema.universeMaps.id),
        )
        .limit(24),
      this.db
        .select()
        .from(schema.universeResources)
        .where(eq(schema.universeResources.shelfId, shelfId))
        .orderBy(
          desc(schema.universeResources.isFeatured),
          asc(schema.universeResources.sortOrder),
          asc(schema.universeResources.id),
        )
        .limit(40),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.universeContributions)
        .where(eq(schema.universeContributions.shelfId, shelfId))
        .then((rows) => rows[0]?.count ?? 0),
      hierarchyAndProfilePromise.then(async ([pRow, hier]) => {
        const prof = toProfilePublic(shelfId, pRow);
        const childShelves = hier.children.map((c) => c.shelf);
        const featuredShelfCandidates = new Map(
          childShelves.map((c) => [c.id, c]),
        );
        const extraFeaturedIds = prof.featuredShelfIds.filter(
          (id) => id !== shelfId && !featuredShelfCandidates.has(id),
        );
        if (extraFeaturedIds.length) {
          const extraRows = await this.db
            .select()
            .from(schema.shelves)
            .where(inArray(schema.shelves.id, extraFeaturedIds.slice(0, 12)));
          const accessibleExtras = [];
          for (const candidate of extraRows) {
            if (await this.shelves.canView(user, candidate)) {
              accessibleExtras.push(candidate);
            }
          }
          if (accessibleExtras.length) {
            const publics = await this.shelves.toPublicMany(
              user,
              accessibleExtras,
            );
            for (const pub of publics) featuredShelfCandidates.set(pub.id, pub);
          }
        }
        const orderedSubShelfIds = prof.featuredShelfIds.length
          ? [
              ...prof.featuredShelfIds.filter((id) =>
                featuredShelfCandidates.has(id),
              ),
              ...childShelves
                .map((c) => c.id)
                .filter((id) => !prof.featuredShelfIds.includes(id)),
            ]
          : childShelves.map((c) => c.id);
        const visibleSubShelves = orderedSubShelfIds
          .slice(0, 12)
          .map((id) => featuredShelfCandidates.get(id)!)
          .filter(Boolean);
        const thematicTargetShelves = visibleSubShelves.slice(0, 6);
        const thematicPages = await this.loadThematicPagesForShelves(
          user,
          thematicTargetShelves,
        );
        return {
          visibleSubShelves,
          thematicPages,
        };
      }),
      this.listContributions(user, shelfId, { featuredOnly: false, limit: 6 }),
    ]);

    const shelfPublic = shelfPublicList[0]!;
    const profile = toProfilePublic(shelfId, profileRow);
    const canContribute = !shelfPublic.mirror;

    const domainCounts: Record<string, number> = {};
    for (const item of itemsPage.items) {
      domainCounts[item.subjectType] =
        (domainCounts[item.subjectType] ?? 0) + 1;
    }

    // Resolve featured media items (viewer-access filtered)
    const featuredItemRefs = profile.featuredItems.slice(0, 12);
    const featuredWorkMap = featuredItemRefs.length
      ? await this.shelves.resolveWorkSummariesForUser(
          user.id,
          featuredItemRefs.map((f) => ({
            subjectType: f.subjectType,
            subjectId: f.subjectId,
          })),
        )
      : new Map();
    const featuredItems: UniverseOverviewResponse["featuredItems"] = [];
    for (const ref of featuredItemRefs) {
      const work = featuredWorkMap.get(`${ref.subjectType}:${ref.subjectId}`);
      if (work) {
        featuredItems.push({
          ...work,
          caption: ref.caption,
          aspectRatio: ref.aspectRatio ?? "auto",
        });
      }
    }

    const { visibleSubShelves, thematicPages } = thematicResult;

    // Run personal continue + orders + soundtracks + upcoming in parallel
    const [continueItems, recommendedOrders, soundtracks, upcomingReleases] =
      await Promise.all([
        this.loadPersonalContinueForWorks(user.id, itemsPage.items),
        this.loadRecommendedOrderSummaries(
          user,
          associatedOrders,
          profile.defaultOrderId,
        ),
        this.loadSoundtracks(user, profile.featuredPlaylists),
        this.loadUpcomingReleasesForWorks(user, itemsPage.items),
      ]);

    const countBySubShelfId = new Map(
      thematicPages.map((entry) => [entry.shelf.id, entry.total]),
    );
    const featuredShelves = visibleSubShelves.map((sub) => ({
      id: sub.id,
      name: sub.name,
      description: sub.description,
      kind: sub.kind,
      scope: sub.scope,
      artworkFileId: sub.artworkFileId,
      icon: sub.icon,
      itemCount: countBySubShelfId.get(sub.id) ?? 0,
    }));

    const thematicRows: UniverseThematicRow[] = thematicPages
      .filter((entry) => entry.works.length > 0)
      .map((entry) => ({
        shelfId: entry.shelf.id,
        name: entry.shelf.name,
        description: entry.shelf.description,
        kind: entry.shelf.kind,
        scope: entry.shelf.scope,
        artworkFileId: entry.shelf.artworkFileId,
        itemCount: entry.total,
        items: entry.works,
      }));

    const maps = mapRows.map(toMapPublic);
    const resources = resourceRows.map(toResourcePublic);

    // Progressive disclosure tab visibility
    const contentByTab: Record<
      UniverseTab,
      { hasContent: boolean; count: number }
    > = {
      overview: { hasContent: true, count: itemsPage.total },
      collection: { hasContent: true, count: itemsPage.total },
      orders: {
        hasContent: associatedOrders.length > 0,
        count: associatedOrders.length,
      },
      world: {
        hasContent: maps.length > 0 || resources.length > 0,
        count: maps.length + resources.length,
      },
      community: {
        hasContent: contributionTotalRow > 0 || soundtracks.length > 0,
        count: contributionTotalRow,
      },
    };

    const tabs = profile.navigationConfig.tabs.map((cfg) => {
      const info = contentByTab[cfg.tab];
      const visible =
        cfg.tab === "overview" || cfg.tab === "collection"
          ? cfg.visibility !== "hidden"
          : cfg.visibility === "always"
            ? true
            : cfg.visibility === "hidden"
              ? false
              : info.hasContent;
      return {
        tab: cfg.tab,
        visible,
        hasContent: info.hasContent,
        count: info.count,
      };
    });

    return {
      shelf: shelfPublic,
      profile,
      canEdit,
      canContribute,
      totalItemCount: itemsPage.total,
      domainCounts,
      tabs,
      continueItems,
      featuredItems,
      featuredShelves,
      thematicRows,
      recommendedOrders,
      maps,
      resources,
      soundtracks,
      upcomingReleases,
      communityHighlights: communityHighlights.items,
    };
  }

  private async loadThematicPagesForShelves(
    user: AuthUser,
    thematicTargetShelves: ShelfPublic[],
  ): Promise<
    Array<{
      shelf: ShelfPublic;
      total: number;
      works: ShelfWorkSummary[];
    }>
  > {
    if (!thematicTargetShelves.length) {
      return [];
    }
    const targetIds = thematicTargetShelves.map((s) => s.id);
    const [rawMetaRows, childEdgeRows, mirrorEdgeRows] = await Promise.all([
      this.db
        .select({
          id: schema.shelves.id,
          hasRules: sql<boolean>`(${schema.shelves.membershipExpression} IS NOT NULL OR ${schema.shelves.rules} IS NOT NULL)`,
        })
        .from(schema.shelves)
        .where(inArray(schema.shelves.id, targetIds)),
      this.db
        .select({ parentShelfId: schema.shelfRelationships.parentShelfId })
        .from(schema.shelfRelationships)
        .where(inArray(schema.shelfRelationships.parentShelfId, targetIds)),
      this.db
        .select({ shelfId: schema.shelfMirrors.shelfId })
        .from(schema.shelfMirrors)
        .where(inArray(schema.shelfMirrors.shelfId, targetIds)),
    ]);
    const complexIds = new Set<string>([
      ...rawMetaRows.filter((r) => r.hasRules).map((r) => r.id),
      ...childEdgeRows.map((r) => r.parentShelfId),
      ...mirrorEdgeRows.map((r) => r.shelfId),
    ]);
    const simpleIds = targetIds.filter((id) => !complexIds.has(id));
    const complexShelves = thematicTargetShelves.filter((s) =>
      complexIds.has(s.id),
    );

    const [simpleTopRows, simpleCountRows, complexPages] = await Promise.all([
      simpleIds.length
        ? this.db.$client.query<{
            shelf_id: string;
            subject_type: string;
            subject_id: string;
          }>(
            `SELECT shelf_id, subject_type, subject_id
             FROM (
               SELECT si.shelf_id, si.subject_type, si.subject_id,
                      ROW_NUMBER() OVER (
                        PARTITION BY si.shelf_id
                        ORDER BY si.sort_order ASC, si.added_at DESC, si.subject_id ASC
                      ) AS rn
               FROM shelf_items si
               WHERE si.shelf_id = ANY($1::uuid[])
             ) ranked
             WHERE rn <= 10
             ORDER BY shelf_id, rn`,
            [simpleIds],
          )
        : Promise.resolve({ rows: [] }),
      simpleIds.length
        ? this.db
            .select({
              shelfId: schema.shelfItems.shelfId,
              count: sql<number>`count(*)::int`,
            })
            .from(schema.shelfItems)
            .where(inArray(schema.shelfItems.shelfId, simpleIds))
            .groupBy(schema.shelfItems.shelfId)
        : Promise.resolve([]),
      Promise.all(
        complexShelves.map(async (sub) => {
          try {
            const p = await this.shelves.listItemsPage(user, sub.id, {
              limit: 10,
            });
            return {
              shelf: sub,
              total: p.total,
              refs: p.items.map((i) => ({
                subjectType: i.subjectType,
                subjectId: i.subjectId,
              })),
            };
          } catch {
            return {
              shelf: sub,
              total: 0,
              refs: [] as Array<{ subjectType: string; subjectId: string }>,
            };
          }
        }),
      ),
    ]);

    const allComplexRefs = complexPages.flatMap((p) => p.refs);
    const [resolvedSimple, resolvedComplex] = await Promise.all([
      simpleTopRows.rows.length
        ? this.shelves.resolveWorkSummariesForUser(
            user.id,
            simpleTopRows.rows.map((r) => ({
              subjectType: r.subject_type,
              subjectId: r.subject_id,
            })),
          )
        : Promise.resolve(new Map<string, ShelfWorkSummary>()),
      allComplexRefs.length
        ? this.shelves.resolveWorkSummariesForUser(user.id, allComplexRefs)
        : Promise.resolve(new Map<string, ShelfWorkSummary>()),
    ]);

    const simpleCounts = new Map(
      simpleCountRows.map((r) => [r.shelfId, r.count]),
    );
    const simpleRefsByShelf = new Map<string, ShelfWorkSummary[]>();
    for (const row of simpleTopRows.rows) {
      const work = resolvedSimple.get(`${row.subject_type}:${row.subject_id}`);
      if (!work) continue;
      const list = simpleRefsByShelf.get(row.shelf_id) ?? [];
      list.push(work);
      simpleRefsByShelf.set(row.shelf_id, list);
    }
    const complexMap = new Map(
      complexPages.map((p) => [
        p.shelf.id,
        {
          shelf: p.shelf,
          total: p.total,
          works: p.refs
            .map((r) => resolvedComplex.get(`${r.subjectType}:${r.subjectId}`))
            .filter((w): w is ShelfWorkSummary => Boolean(w)),
        },
      ]),
    );

    return thematicTargetShelves.map((sub) => {
      const complex = complexMap.get(sub.id);
      if (complex) return complex;
      const works = simpleRefsByShelf.get(sub.id) ?? [];
      return {
        shelf: sub,
        total:
          works.length > 0 ? (simpleCounts.get(sub.id) ?? works.length) : 0,
        works,
      };
    });
  }

  private async loadPersonalContinueForWorks(
    userId: string,
    items: Array<{ subjectType: string; subjectId: string }>,
  ): Promise<UniverseContinueEntry[]> {
    const readingIds: string[] = [];
    const mediaIds: string[] = [];
    for (const item of items) {
      if (
        item.subjectType === "book" ||
        item.subjectType === "comic" ||
        item.subjectType === "audiobook"
      ) {
        readingIds.push(item.subjectId);
      } else {
        mediaIds.push(item.subjectId);
      }
    }

    const [readingRows, mediaRows] = await Promise.all([
      readingIds.length
        ? this.db
            .select({
              workType: schema.representationProgress.workType,
              workId: schema.representationProgress.workId,
              locatorJson: schema.representationProgress.locatorJson,
              completedAt: schema.representationProgress.completedAt,
              updatedAt: schema.representationProgress.updatedAt,
            })
            .from(schema.representationProgress)
            .where(
              and(
                eq(schema.representationProgress.userId, userId),
                inArray(schema.representationProgress.workId, readingIds),
              ),
            )
            .orderBy(desc(schema.representationProgress.updatedAt))
            .limit(16)
        : Promise.resolve([]),
      mediaIds.length
        ? this.db
            .select({
              subjectType: schema.representationProgress.workType,
              subjectId: schema.representationProgress.workId,
              locatorJson: schema.representationProgress.locatorJson,
              updatedAt: schema.representationProgress.updatedAt,
            })
            .from(schema.representationProgress)
            .where(
              and(
                eq(schema.representationProgress.userId, userId),
                inArray(schema.representationProgress.workId, mediaIds),
              ),
            )
            .orderBy(desc(schema.representationProgress.updatedAt))
            .limit(16)
        : Promise.resolve([]),
    ]);

    if (!readingRows.length && !mediaRows.length) return [];

    const candidateRefs = [
      ...readingRows.map((r) => ({
        subjectType: r.workType,
        subjectId: r.workId,
      })),
      ...mediaRows.map((r) => ({
        subjectType: r.subjectType,
        subjectId: r.subjectId,
      })),
    ];
    const worksByKey = await this.shelves.resolveWorkSummariesForUser(
      userId,
      candidateRefs,
    );

    const entries: UniverseContinueEntry[] = [];
    const seen = new Set<string>();

    const parsePercent = (
      loc: Record<string, unknown> | null,
    ): number | null => {
      if (!loc) return null;
      if (typeof loc.progression === "number") {
        return Math.round(
          loc.progression <= 1 ? loc.progression * 100 : loc.progression,
        );
      }
      if (typeof loc.percent === "number") return Math.round(loc.percent);
      if (typeof loc.progressPercent === "number") {
        return Math.round(loc.progressPercent);
      }
      if (
        typeof loc.positionSeconds === "number" &&
        typeof loc.durationSeconds === "number" &&
        loc.durationSeconds > 0
      ) {
        return Math.round((loc.positionSeconds / loc.durationSeconds) * 100);
      }
      return null;
    };

    for (const row of readingRows) {
      if (row.completedAt) continue;
      const key = `${row.workType}:${row.workId}`;
      if (seen.has(key)) continue;
      const work = worksByKey.get(key);
      if (!work) continue;
      const pct = parsePercent(row.locatorJson);
      if (pct !== null && pct >= 98) continue;
      seen.add(key);
      entries.push({
        subjectType: row.workType,
        subjectId: row.workId,
        title: work.title,
        subtitle: work.creatorNames?.join(", ") ?? null,
        href: work.href ?? `/${row.workType}/${work.slug ?? row.workId}`,
        artworkFileId: work.coverFileId ?? null,
        progressPercent: pct,
        progressLabel:
          pct !== null
            ? `${pct}%`
            : row.workType === "audiobook"
              ? "In progress"
              : "Reading",
        updatedAt: row.updatedAt.toISOString(),
      });
    }

    for (const row of mediaRows) {
      const key = `${row.subjectType}:${row.subjectId}`;
      if (seen.has(key)) continue;
      const work = worksByKey.get(key);
      if (!work) continue;
      const loc = row.locatorJson;
      if (loc?.completed === true || loc?.finished === true) continue;
      const pct = parsePercent(loc);
      if (pct !== null && pct >= 95) continue;
      seen.add(key);
      entries.push({
        subjectType: row.subjectType,
        subjectId: row.subjectId,
        title: work.title,
        subtitle: work.creatorNames?.join(", ") ?? null,
        href: work.href ?? `/${row.subjectType}/${work.slug ?? row.subjectId}`,
        artworkFileId: work.coverFileId ?? null,
        progressPercent: pct,
        progressLabel: pct !== null ? `${pct}%` : "In progress",
        updatedAt: row.updatedAt.toISOString(),
      });
    }

    entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return entries.slice(0, 8);
  }

  private async loadRecommendedOrderSummaries(
    user: AuthUser,
    associatedOrders: Awaited<ReturnType<OrderService["listAccessible"]>>,
    defaultOrderId: string | null,
  ): Promise<UniverseOrderSummary[]> {
    if (!associatedOrders.length) return [];
    const sorted = [...associatedOrders].sort((a, b) => {
      if (a.order.id === defaultOrderId) return -1;
      if (b.order.id === defaultOrderId) return 1;
      return a.order.name.localeCompare(b.order.name);
    });
    const top = sorted.slice(0, 6);
    const summaries = await Promise.all(
      top.map(async ({ order }) => {
        const progress = await this.orders.getProgressSummary(user, order.id);
        return {
          id: order.id,
          portableId: order.portableId,
          name: order.name,
          description: order.description,
          type: order.type,
          continuity: order.continuity,
          currentRevision: order.currentRevision,
          totalEntries: progress.totalEntries,
          requiredEntries: progress.requiredEntries,
          completedEntries: progress.completedRequiredEntries,
          nextEntry: progress.nextEntry
            ? {
                entryId: progress.nextEntry.entryId,
                position: progress.nextEntry.position,
                title: progress.nextEntry.title,
                subjectType: progress.nextEntry.subjectType,
                subjectId: progress.nextEntry.subjectId,
              }
            : null,
        };
      }),
    );
    return summaries;
  }

  private async loadSoundtracks(
    user: AuthUser,
    refs: UniversePlaylistRef[],
  ): Promise<UniverseSoundtrackSummary[]> {
    if (!refs.length) return [];
    const enabledModules = await this.systemSettings.getEnabledModules();
    const musicEnabled = enabledModules.includes("music");
    const localIds = musicEnabled
      ? refs
          .filter(
            (r): r is Extract<UniversePlaylistRef, { kind: "local" }> =>
              r.kind === "local",
          )
          .map((r) => r.playlistId)
      : [];

    const localMap = new Map<
      string,
      {
        id: string;
        slug: string;
        name: string;
        description: string | null;
        trackCount: number;
      }
    >();
    if (localIds.length) {
      const rows = await this.db
        .select({
          id: schema.musicPlaylists.id,
          slug: schema.musicPlaylists.slug,
          name: schema.musicPlaylists.name,
          description: schema.musicPlaylists.description,
          trackCount: sql<number>`(SELECT count(*)::int FROM music_playlist_tracks t WHERE t.playlist_id = ${schema.musicPlaylists.id})`,
        })
        .from(schema.musicPlaylists)
        .where(
          and(
            eq(schema.musicPlaylists.userId, user.id),
            inArray(schema.musicPlaylists.id, localIds),
          ),
        );
      for (const r of rows) localMap.set(r.id, r);
    }

    const out: UniverseSoundtrackSummary[] = [];
    for (const [idx, ref] of refs.entries()) {
      if (ref.kind === "local") {
        const pl = localMap.get(ref.playlistId);
        if (!pl) continue;
        out.push({
          kind: "local",
          id: pl.id,
          name: ref.label || pl.name,
          description: ref.description ?? pl.description,
          href: `/music/playlists/${pl.slug}`,
          external: false,
          trackCount: pl.trackCount,
        });
      } else {
        out.push({
          kind: "external",
          id: `ext-${idx}`,
          name: ref.name,
          description: ref.description ?? null,
          href: ref.url,
          external: true,
          sourceName: ref.sourceName ?? null,
        });
      }
    }
    return out;
  }

  /**
   * Bounded upcoming releases strictly matched from canonical dates/IDs of works
   * already in this Universe (never triggering external provider searches or
   * title-only guessing).
   */
  private async loadUpcomingReleasesForWorks(
    user: AuthUser,
    items: Array<{ subjectType: string; subjectId: string }>,
  ): Promise<UniverseUpcomingItem[]> {
    const enabled = new Set(await this.systemSettings.getEnabledModules());
    const today = new Date().toISOString().slice(0, 10);
    const results: UniverseUpcomingItem[] = [];

    const comicIds = enabled.has("comics")
      ? items.filter((i) => i.subjectType === "comic").map((i) => i.subjectId)
      : [];
    const movieIds = enabled.has("video")
      ? items.filter((i) => i.subjectType === "movie").map((i) => i.subjectId)
      : [];
    const showIds = enabled.has("video")
      ? items.filter((i) => i.subjectType === "show").map((i) => i.subjectId)
      : [];
    const bookIds = enabled.has("books")
      ? items.filter((i) => i.subjectType === "book").map((i) => i.subjectId)
      : [];

    // Also pull future external_releases linked to canonical People credited on works in this Universe
    const allWorkIds = items.map((i) => i.subjectId).slice(0, 60);

    const [futureComics, futureMovies, futureShows, creditedPeople] =
      await Promise.all([
        comicIds.length
          ? this.db
              .select({
                id: schema.comics.id,
                slug: schema.comics.slug,
                title: schema.comics.title,
                releaseDate: schema.comics.releaseDate,
                coverFileId: schema.comics.coverFileId,
              })
              .from(schema.comics)
              .where(
                and(
                  inArray(schema.comics.id, comicIds),
                  sql`${schema.comics.releaseDate} >= ${today}::date`,
                ),
              )
              .orderBy(asc(schema.comics.releaseDate))
              .limit(8)
          : Promise.resolve([]),
        movieIds.length
          ? this.db
              .select({
                id: schema.movies.id,
                slug: schema.movies.slug,
                title: schema.movies.title,
                releaseDate: schema.movies.releaseDate,
                coverFileId: schema.movies.coverFileId,
              })
              .from(schema.movies)
              .where(
                and(
                  inArray(schema.movies.id, movieIds),
                  sql`${schema.movies.releaseDate} >= ${today}`,
                ),
              )
              .orderBy(asc(schema.movies.releaseDate))
              .limit(8)
          : Promise.resolve([]),
        showIds.length
          ? this.db
              .select({
                id: schema.tvShows.id,
                slug: schema.tvShows.slug,
                title: schema.tvShows.title,
                premiereDate: schema.tvShows.premiereDate,
                coverFileId: schema.tvShows.coverFileId,
              })
              .from(schema.tvShows)
              .where(
                and(
                  inArray(schema.tvShows.id, showIds),
                  sql`${schema.tvShows.premiereDate} >= ${today}`,
                ),
              )
              .orderBy(asc(schema.tvShows.premiereDate))
              .limit(8)
          : Promise.resolve([]),
        allWorkIds.length
          ? this.db
              .select({ peopleId: schema.personCredits.peopleId })
              .from(schema.personCredits)
              .where(inArray(schema.personCredits.targetId, allWorkIds))
              .limit(25)
          : Promise.resolve([]),
      ]);

    for (const c of futureComics) {
      results.push({
        id: `comic:${c.id}`,
        domain: "comic",
        title: c.title,
        releaseDate: c.releaseDate,
        releaseLabel: c.releaseDate ?? "Upcoming",
        href: `/comics/${c.slug}`,
        artworkFileId: c.coverFileId,
        reason: "Upcoming issue in Universe",
      });
    }
    for (const m of futureMovies) {
      results.push({
        id: `movie:${m.id}`,
        domain: "movie",
        title: m.title,
        releaseDate: m.releaseDate,
        releaseLabel: m.releaseDate ?? "Upcoming",
        href: `/movies/${m.slug}`,
        artworkFileId: m.coverFileId,
        reason: "Upcoming film in Universe",
      });
    }
    for (const s of futureShows) {
      results.push({
        id: `show:${s.id}`,
        domain: "show",
        title: s.title,
        releaseDate: s.premiereDate,
        releaseLabel: s.premiereDate ?? "Upcoming",
        href: `/tv/shows/${s.slug}`,
        artworkFileId: s.coverFileId,
        reason: "Upcoming series premiere",
      });
    }

    // Check tracked book series & followed people external releases
    const personIds = [...new Set(creditedPeople.map((p) => p.peopleId))];
    if (personIds.length && results.length < 8) {
      const extRows = await this.db.$client.query<{
        id: string;
        media_domain: string;
        title: string;
        release_date: string | null;
        url: string | null;
      }>(
        `SELECT DISTINCT er.id, er.media_domain, er.title, er.release_date, er.url
         FROM external_releases er
         JOIN external_release_credits erc ON erc.external_release_id = er.id
         JOIN user_release_tracks urt
           ON urt.user_id = $1::uuid
          AND urt.subject_type = 'person'
          AND urt.subject_id = erc.people_id
         WHERE erc.people_id = ANY($2::text[])
           AND er.release_date IS NOT NULL
           AND er.release_date >= $3::text
         ORDER BY er.release_date ASC
         LIMIT 6`,
        [user.id, personIds, today],
      );
      for (const r of extRows.rows) {
        results.push({
          id: `ext:${r.id}`,
          domain: r.media_domain,
          title: r.title,
          releaseDate: r.release_date,
          releaseLabel: r.release_date ?? "Upcoming",
          href: r.url ?? "/calendar",
          artworkFileId: null,
          reason: "Followed Universe creator",
        });
      }
    }

    // Suppress unused variable warning for bookIds if future books metadata exists
    if (bookIds.length && results.length < 8) {
      const futureBooks = await this.db.$client.query<{
        id: string;
        slug: string;
        title: string;
        cover_file_id: string | null;
        pub_date: string;
      }>(
        `SELECT b.id, b.slug, b.title, b.cover_file_id,
                COALESCE(mr.payload->>'publicationDate', mr.payload->>'publishedDate', mr.payload->>'releaseDate') AS pub_date
         FROM books b
         JOIN metadata_records mr ON mr.subject_type = 'book' AND mr.subject_id = b.id
         WHERE b.id = ANY($1::text[])
           AND COALESCE(mr.payload->>'publicationDate', mr.payload->>'publishedDate', mr.payload->>'releaseDate') >= $2::text
         ORDER BY pub_date ASC
         LIMIT 6`,
        [bookIds, today],
      );
      for (const b of futureBooks.rows) {
        results.push({
          id: `book:${b.id}`,
          domain: "book",
          title: b.title,
          releaseDate: b.pub_date,
          releaseLabel: b.pub_date,
          href: `/books/${b.slug}`,
          artworkFileId: b.cover_file_id,
          reason: "Upcoming book in Universe",
        });
      }
    }

    results.sort((a, b) =>
      (a.releaseDate ?? "9999").localeCompare(b.releaseDate ?? "9999"),
    );
    return results.slice(0, 8);
  }

  // --- World Maps CRUD ---

  async listMaps(
    user: AuthUser,
    shelfId: string,
  ): Promise<UniverseMapPublic[]> {
    await this.shelves.requireView(user, shelfId);
    const rows = await this.db
      .select()
      .from(schema.universeMaps)
      .where(eq(schema.universeMaps.shelfId, shelfId))
      .orderBy(
        asc(schema.universeMaps.sortOrder),
        asc(schema.universeMaps.createdAt),
        asc(schema.universeMaps.id),
      );
    return rows.map(toMapPublic);
  }

  async createMap(
    user: AuthUser,
    shelfId: string,
    rawInput: unknown,
  ): Promise<UniverseMapPublic> {
    await this.ensureEditableShelf(user, shelfId);
    const input = createUniverseMapSchema.parse(rawInput);

    let fileId: string | null = null;
    if (input.remoteImageUrl) {
      if (!input.approveRemoteDownload) {
        throw new ValidationError(
          "Remote image downloads require explicit user approval",
        );
      }
      const { buffer, validated } =
        await this.imageDiscovery.downloadApprovedImage(input.remoteImageUrl);
      fileId = await this.storeImageBuffer(
        "maps",
        shelfId,
        buffer,
        validated.mediaType,
      );
    }

    const id = generateId();
    const [created] = await this.db
      .insert(schema.universeMaps)
      .values({
        id,
        shelfId,
        name: input.name,
        description: input.description ?? null,
        mapType: input.mapType,
        region: input.region ?? null,
        continuity: input.continuity ?? null,
        fileId,
        sourceUrl: input.sourceUrl ?? input.remoteImageUrl ?? null,
        attribution: input.attribution ?? null,
        spoilerNote: input.spoilerNote ?? null,
        isFeatured: input.isFeatured,
        sortOrder: input.sortOrder,
        createdByUserId: user.id,
      })
      .returning();
    if (!created) throw new Error("Failed to create map");
    return toMapPublic(created);
  }

  async updateMap(
    user: AuthUser,
    shelfId: string,
    mapId: string,
    rawInput: unknown,
  ): Promise<UniverseMapPublic> {
    await this.ensureEditableShelf(user, shelfId);
    const input = updateUniverseMapSchema.parse(rawInput);
    const existing = await this.db.query.universeMaps.findFirst({
      where: and(
        eq(schema.universeMaps.id, mapId),
        eq(schema.universeMaps.shelfId, shelfId),
      ),
    });
    if (!existing) throw new NotFoundError("Map not found");

    let fileId = existing.fileId;
    if (input.remoteImageUrl) {
      if (!input.approveRemoteDownload) {
        throw new ValidationError(
          "Remote image downloads require explicit user approval",
        );
      }
      const { buffer, validated } =
        await this.imageDiscovery.downloadApprovedImage(input.remoteImageUrl);
      fileId = await this.storeImageBuffer(
        "maps",
        shelfId,
        buffer,
        validated.mediaType,
      );
    }

    const [updated] = await this.db
      .update(schema.universeMaps)
      .set({
        name: input.name ?? existing.name,
        description:
          input.description !== undefined
            ? input.description
            : existing.description,
        mapType: input.mapType ?? existing.mapType,
        region: input.region !== undefined ? input.region : existing.region,
        continuity:
          input.continuity !== undefined
            ? input.continuity
            : existing.continuity,
        fileId,
        sourceUrl:
          input.sourceUrl !== undefined ? input.sourceUrl : existing.sourceUrl,
        attribution:
          input.attribution !== undefined
            ? input.attribution
            : existing.attribution,
        spoilerNote:
          input.spoilerNote !== undefined
            ? input.spoilerNote
            : existing.spoilerNote,
        isFeatured: input.isFeatured ?? existing.isFeatured,
        sortOrder: input.sortOrder ?? existing.sortOrder,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.universeMaps.id, mapId),
          eq(schema.universeMaps.shelfId, shelfId),
        ),
      )
      .returning();
    if (!updated) throw new NotFoundError("Map not found");
    return toMapPublic(updated);
  }

  async uploadMapImage(
    user: AuthUser,
    shelfId: string,
    mapId: string,
    data: Buffer,
    declaredMime: string,
  ): Promise<UniverseMapPublic> {
    await this.ensureEditableShelf(user, shelfId);
    const existing = await this.db.query.universeMaps.findFirst({
      where: and(
        eq(schema.universeMaps.id, mapId),
        eq(schema.universeMaps.shelfId, shelfId),
      ),
    });
    if (!existing) throw new NotFoundError("Map not found");
    const fileId = await this.storeImageBuffer(
      "maps",
      mapId,
      data,
      declaredMime,
    );
    const [updated] = await this.db
      .update(schema.universeMaps)
      .set({ fileId, updatedAt: new Date() })
      .where(eq(schema.universeMaps.id, mapId))
      .returning();
    if (!updated) throw new NotFoundError("Map not found");
    return toMapPublic(updated);
  }

  async deleteMap(
    user: AuthUser,
    shelfId: string,
    mapId: string,
  ): Promise<void> {
    await this.ensureEditableShelf(user, shelfId);
    const deleted = await this.db
      .delete(schema.universeMaps)
      .where(
        and(
          eq(schema.universeMaps.id, mapId),
          eq(schema.universeMaps.shelfId, shelfId),
        ),
      )
      .returning({ id: schema.universeMaps.id });
    if (!deleted.length) throw new NotFoundError("Map not found");
  }

  // --- Lore Resources CRUD ---

  async listResources(
    user: AuthUser,
    shelfId: string,
  ): Promise<UniverseResourcePublic[]> {
    await this.shelves.requireView(user, shelfId);
    const rows = await this.db
      .select()
      .from(schema.universeResources)
      .where(eq(schema.universeResources.shelfId, shelfId))
      .orderBy(
        asc(schema.universeResources.sortOrder),
        asc(schema.universeResources.createdAt),
        asc(schema.universeResources.id),
      );
    return rows.map(toResourcePublic);
  }

  async createResource(
    user: AuthUser,
    shelfId: string,
    rawInput: unknown,
  ): Promise<UniverseResourcePublic> {
    await this.ensureEditableShelf(user, shelfId);
    const input = createUniverseResourceSchema.parse(rawInput);
    const [created] = await this.db
      .insert(schema.universeResources)
      .values({
        id: generateId(),
        shelfId,
        name: input.name,
        description: input.description ?? null,
        resourceType: input.resourceType,
        url: input.url,
        attribution: input.attribution ?? null,
        isFeatured: input.isFeatured,
        sortOrder: input.sortOrder,
        createdByUserId: user.id,
      })
      .returning();
    if (!created) throw new Error("Failed to create resource");
    return toResourcePublic(created);
  }

  async updateResource(
    user: AuthUser,
    shelfId: string,
    resourceId: string,
    rawInput: unknown,
  ): Promise<UniverseResourcePublic> {
    await this.ensureEditableShelf(user, shelfId);
    const input = updateUniverseResourceSchema.parse(rawInput);
    const existing = await this.db.query.universeResources.findFirst({
      where: and(
        eq(schema.universeResources.id, resourceId),
        eq(schema.universeResources.shelfId, shelfId),
      ),
    });
    if (!existing) throw new NotFoundError("Resource not found");
    const [updated] = await this.db
      .update(schema.universeResources)
      .set({
        name: input.name ?? existing.name,
        description:
          input.description !== undefined
            ? input.description
            : existing.description,
        resourceType: input.resourceType ?? existing.resourceType,
        url: input.url ?? existing.url,
        attribution:
          input.attribution !== undefined
            ? input.attribution
            : existing.attribution,
        isFeatured: input.isFeatured ?? existing.isFeatured,
        sortOrder: input.sortOrder ?? existing.sortOrder,
        updatedAt: new Date(),
      })
      .where(eq(schema.universeResources.id, resourceId))
      .returning();
    if (!updated) throw new NotFoundError("Resource not found");
    return toResourcePublic(updated);
  }

  async deleteResource(
    user: AuthUser,
    shelfId: string,
    resourceId: string,
  ): Promise<void> {
    await this.ensureEditableShelf(user, shelfId);
    const deleted = await this.db
      .delete(schema.universeResources)
      .where(
        and(
          eq(schema.universeResources.id, resourceId),
          eq(schema.universeResources.shelfId, shelfId),
        ),
      )
      .returning({ id: schema.universeResources.id });
    if (!deleted.length) throw new NotFoundError("Resource not found");
  }

  // --- Explicitly Shared Community Contributions ---

  async listContributions(
    user: AuthUser,
    shelfId: string,
    query: {
      kind?: UniverseContributionKind;
      featuredOnly?: boolean;
      limit?: number;
      offset?: number;
    } = {},
  ): Promise<{ items: UniverseContributionPublic[]; total: number }> {
    const shelf = await this.shelves.requireView(user, shelfId);
    const canEdit = await this.shelves.canEdit(user, shelf);
    const limit = Math.min(Math.max(query.limit ?? 30, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);

    const conditions = [eq(schema.universeContributions.shelfId, shelfId)];
    if (query.kind) {
      conditions.push(eq(schema.universeContributions.kind, query.kind));
    }
    if (query.featuredOnly) {
      conditions.push(eq(schema.universeContributions.isFeatured, true));
    }

    const [rows, countRow] = await Promise.all([
      this.db
        .select({
          contribution: schema.universeContributions,
          authorDisplayName: schema.users.displayName,
        })
        .from(schema.universeContributions)
        .innerJoin(
          schema.users,
          eq(schema.users.id, schema.universeContributions.userId),
        )
        .where(and(...conditions))
        .orderBy(
          desc(schema.universeContributions.isFeatured),
          desc(schema.universeContributions.createdAt),
          desc(schema.universeContributions.id),
        )
        .limit(limit)
        .offset(offset),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.universeContributions)
        .where(and(...conditions))
        .then((r) => r[0]?.count ?? 0),
    ]);

    // Filter referenced subjects through viewer's library access
    const subjectRefs = rows
      .filter((r) => r.contribution.subjectType && r.contribution.subjectId)
      .map((r) => ({
        subjectType: r.contribution.subjectType!,
        subjectId: r.contribution.subjectId!,
      }));
    const accessibleSubjects = subjectRefs.length
      ? await this.shelves.resolveWorkSummariesForUser(user.id, subjectRefs)
      : new Map();

    // Viewer-scoped completion check for spoiler protection
    const spoilerWorkIds = rows
      .filter((r) => r.contribution.spoilerSubjectId)
      .map((r) => r.contribution.spoilerSubjectId!);
    const completedSpoilers = new Set<string>();
    if (spoilerWorkIds.length) {
      const [rpRows, wrRows, upRows] = await Promise.all([
        this.db
          .select({
            workType: schema.representationProgress.workType,
            workId: schema.representationProgress.workId,
            completedAt: schema.representationProgress.completedAt,
          })
          .from(schema.representationProgress)
          .where(
            and(
              eq(schema.representationProgress.userId, user.id),
              inArray(schema.representationProgress.workId, spoilerWorkIds),
            ),
          ),
        this.db
          .select({
            workType: schema.workConsumptionRecords.workType,
            workId: schema.workConsumptionRecords.workId,
          })
          .from(schema.workConsumptionRecords)
          .where(
            and(
              eq(schema.workConsumptionRecords.userId, user.id),
              eq(schema.workConsumptionRecords.status, "completed"),
              inArray(schema.workConsumptionRecords.workId, spoilerWorkIds),
            ),
          ),
        this.db
          .select({
            subjectType: schema.representationProgress.workType,
            subjectId: schema.representationProgress.workId,
            completedAt: schema.representationProgress.completedAt,
            locatorJson: schema.representationProgress.locatorJson,
          })
          .from(schema.representationProgress)
          .where(
            and(
              eq(schema.representationProgress.userId, user.id),
              inArray(schema.representationProgress.workId, spoilerWorkIds),
            ),
          ),
      ]);
      for (const r of rpRows) {
        if (r.completedAt) completedSpoilers.add(`${r.workType}:${r.workId}`);
      }
      for (const r of wrRows) {
        completedSpoilers.add(`${r.workType}:${r.workId}`);
      }
      for (const r of upRows) {
        if (r.completedAt || r.locatorJson?.completed === true) {
          completedSpoilers.add(`${r.subjectType}:${r.subjectId}`);
        }
      }
    }

    const mentionMap = this.mentions
      ? await this.mentions.loadForSources(
          "universe_contribution",
          rows.map((r) => r.contribution.id),
        )
      : new Map();

    const items: UniverseContributionPublic[] = rows.map(
      ({ contribution: c, authorDisplayName }) => {
        const work =
          c.subjectType && c.subjectId
            ? (accessibleSubjects.get(`${c.subjectType}:${c.subjectId}`) ??
              null)
            : null;
        const spoilerKey =
          c.spoilerSubjectType && c.spoilerSubjectId
            ? `${c.spoilerSubjectType}:${c.spoilerSubjectId}`
            : null;
        const spoilerHiddenByProgress =
          Boolean(c.spoilerWarning) ||
          (Boolean(spoilerKey) && !completedSpoilers.has(spoilerKey!));
        return {
          id: c.id,
          shelfId: c.shelfId,
          userId: c.userId,
          authorDisplayName,
          kind: c.kind as UniverseContributionKind,
          title: c.title,
          body: c.body,
          subjectType: work ? c.subjectType : null,
          subjectId: work ? c.subjectId : null,
          subjectTitle: work ? work.title : null,
          subjectHref: work ? work.href : null,
          externalTitle: c.externalTitle,
          externalUrl: c.externalUrl,
          locatorLabel: c.locatorLabel,
          spoilerWarning: c.spoilerWarning,
          spoilerHiddenByProgress,
          mentions: spoilerHiddenByProgress ? [] : (mentionMap.get(c.id) ?? []),
          isFeatured: c.isFeatured,
          canDelete: canEdit || c.userId === user.id,
          canFeature: canEdit,
          createdAt: c.createdAt.toISOString(),
          updatedAt: c.updatedAt.toISOString(),
        };
      },
    );

    return { items, total: countRow };
  }

  async createContribution(
    user: AuthUser,
    shelfId: string,
    rawInput: unknown,
  ): Promise<UniverseContributionPublic> {
    const shelf = await this.shelves.requireView(user, shelfId);
    const mirror = await this.db.query.shelfMirrors.findFirst({
      where: eq(schema.shelfMirrors.shelfId, shelfId),
    });
    if (mirror) {
      throw new ForbiddenError(
        "Cannot add community contributions to a read-only Live Mirror",
      );
    }
    const input = createUniverseContributionSchema.parse(rawInput);
    if (input.subjectType && input.subjectId) {
      const accessible = await this.shelves.accessibleSubjectIdsForUser(
        user.id,
        input.subjectType,
        [input.subjectId],
      );
      if (!accessible.has(input.subjectId)) {
        throw new ForbiddenError("Referenced work is not accessible");
      }
    }

    const id = generateId();
    const mentionInput = {
      authorUserId: user.id,
      authorDisplayName: user.displayName,
      authorDiscriminator: user.discriminator,
      authorProfileHandle: user.profileHandle,
      sourceType: "universe_contribution" as const,
      sourceId: id,
      contextType: "universe" as const,
      contextId: shelf.id,
      body: input.body,
      href: `/universes/${shelf.id}`,
      spoilerProtected: Boolean(input.spoilerWarning || input.spoilerSubjectId),
      contextLabel: shelf.name,
    };
    let notifyUserIds: string[] = [];
    const [created] = await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(schema.universeContributions)
        .values({
          id,
          shelfId: shelf.id,
          userId: user.id,
          kind: input.kind,
          title: input.title ?? null,
          body: input.body,
          subjectType: input.subjectType ?? null,
          subjectId: input.subjectId ?? null,
          externalTitle: input.externalTitle ?? null,
          externalUrl: input.externalUrl ?? null,
          locatorLabel: input.locatorLabel ?? null,
          spoilerSubjectType: input.spoilerSubjectType ?? null,
          spoilerSubjectId: input.spoilerSubjectId ?? null,
          spoilerWarning: input.spoilerWarning ?? null,
        })
        .returning();
      if (this.mentions) {
        const resolved = await this.mentions.resolveAndPersist(
          tx,
          mentionInput,
        );
        notifyUserIds = resolved.notifyUserIds;
      }
      return inserted;
    });
    if (!created) throw new Error("Failed to create contribution");
    if (this.mentions) {
      await this.mentions.emitMentionNotifications(mentionInput, notifyUserIds);
    }
    const list = await this.listContributions(user, shelfId, { limit: 100 });
    return list.items.find((item) => item.id === created.id)!;
  }

  async updateContribution(
    user: AuthUser,
    shelfId: string,
    contributionId: string,
    rawInput: unknown,
  ): Promise<UniverseContributionPublic> {
    const shelf = await this.shelves.requireView(user, shelfId);
    const canEdit = await this.shelves.canEdit(user, shelf);
    const existing = await this.db.query.universeContributions.findFirst({
      where: and(
        eq(schema.universeContributions.id, contributionId),
        eq(schema.universeContributions.shelfId, shelfId),
      ),
    });
    if (!existing) throw new NotFoundError("Contribution not found");

    const input = updateUniverseContributionSchema.parse(rawInput);
    if (input.isFeatured !== undefined && !canEdit) {
      throw new ForbiddenError(
        "Only Universe editors can feature contributions",
      );
    }
    const modifyingBody =
      input.title !== undefined ||
      input.body !== undefined ||
      input.locatorLabel !== undefined ||
      input.spoilerWarning !== undefined;
    if (modifyingBody && existing.userId !== user.id && !canEdit) {
      throw new ForbiddenError("Cannot edit another user's contribution");
    }

    const nextBody = input.body ?? existing.body;
    const spoilerProtected = Boolean(
      (input.spoilerWarning !== undefined
        ? input.spoilerWarning
        : existing.spoilerWarning) || existing.spoilerSubjectId,
    );
    const mentionInput = {
      authorUserId: user.id,
      authorDisplayName: user.displayName,
      authorDiscriminator: user.discriminator,
      authorProfileHandle: user.profileHandle,
      sourceType: "universe_contribution" as const,
      sourceId: contributionId,
      contextType: "universe" as const,
      contextId: shelf.id,
      body: nextBody,
      href: `/universes/${shelf.id}`,
      spoilerProtected,
      contextLabel: shelf.name,
    };
    let notifyUserIds: string[] = [];
    await this.db.transaction(async (tx) => {
      await tx
        .update(schema.universeContributions)
        .set({
          title: input.title !== undefined ? input.title : existing.title,
          body: nextBody,
          locatorLabel:
            input.locatorLabel !== undefined
              ? input.locatorLabel
              : existing.locatorLabel,
          spoilerWarning:
            input.spoilerWarning !== undefined
              ? input.spoilerWarning
              : existing.spoilerWarning,
          isFeatured:
            input.isFeatured !== undefined
              ? input.isFeatured
              : existing.isFeatured,
          updatedAt: new Date(),
        })
        .where(eq(schema.universeContributions.id, contributionId));
      if (this.mentions && input.body !== undefined) {
        const resolved = await this.mentions.resolveAndPersist(
          tx,
          mentionInput,
        );
        notifyUserIds = resolved.notifyUserIds;
      }
    });
    if (this.mentions && input.body !== undefined) {
      this.mentions.emitMentionNotifications(mentionInput, notifyUserIds);
    }

    const list = await this.listContributions(user, shelfId, { limit: 100 });
    return list.items.find((item) => item.id === contributionId)!;
  }

  async deleteContribution(
    user: AuthUser,
    shelfId: string,
    contributionId: string,
  ): Promise<void> {
    const shelf = await this.shelves.requireView(user, shelfId);
    const canEdit = await this.shelves.canEdit(user, shelf);
    const existing = await this.db.query.universeContributions.findFirst({
      where: and(
        eq(schema.universeContributions.id, contributionId),
        eq(schema.universeContributions.shelfId, shelfId),
      ),
    });
    if (!existing) throw new NotFoundError("Contribution not found");
    if (!canEdit && existing.userId !== user.id) {
      throw new ForbiddenError("Cannot delete another user's contribution");
    }
    await this.db.transaction(async (tx) => {
      if (this.mentions) {
        await this.mentions.deleteForSource(
          tx,
          "universe_contribution",
          contributionId,
        );
      }
      await tx
        .delete(schema.universeContributions)
        .where(eq(schema.universeContributions.id, contributionId));
    });
  }

  // --- Cross-Domain Canonical Relationships ---

  async listUniverseRelationships(user: AuthUser, shelfId: string) {
    const page = await this.shelves.listResolvedItemsPage(user, shelfId, {
      limit: 100,
    });
    const ids = page.items.map((i) => i.subjectId);
    if (!ids.length) return [];
    const relRows = await this.db
      .select()
      .from(schema.creativeWorkRelationships)
      .where(
        or(
          inArray(schema.creativeWorkRelationships.sourceId, ids),
          inArray(schema.creativeWorkRelationships.targetId, ids),
        ),
      )
      .limit(100);
    if (!relRows.length) return [];

    const endpointRefs = relRows.flatMap((r) => [
      {
        subjectType: r.sourceType === "tv" ? "show" : r.sourceType,
        subjectId: r.sourceId,
      },
      {
        subjectType: r.targetType === "tv" ? "show" : r.targetType,
        subjectId: r.targetId,
      },
    ]);
    const accessibleMap = await this.shelves.resolveWorkSummariesForUser(
      user.id,
      endpointRefs,
    );

    return relRows
      .map((r) => {
        const srcType = r.sourceType === "tv" ? "show" : r.sourceType;
        const tgtType = r.targetType === "tv" ? "show" : r.targetType;
        const source = accessibleMap.get(`${srcType}:${r.sourceId}`);
        const target = accessibleMap.get(`${tgtType}:${r.targetId}`);
        if (!source || !target) return null;
        return {
          id: r.id,
          relationshipType: r.relationshipType,
          source,
          target,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }

  // --- Versioned Universe YAML v1 Portability ---

  async exportYaml(
    user: AuthUser,
    shelfId: string,
    options: {
      includeRules?: boolean;
      includeSubShelves?: boolean;
      includeOrders?: boolean;
      includeMaps?: boolean;
      includeResources?: boolean;
      includePlaylists?: boolean;
    } = {},
  ): Promise<string> {
    const shelf = await this.shelves.requireView(user, shelfId);
    const [profileRow, hierarchy, associatedOrders, maps, resources] =
      await Promise.all([
        this.getProfileRow(shelfId),
        options.includeSubShelves !== false
          ? this.shelves.listHierarchy(user, shelfId)
          : Promise.resolve({ parents: [], children: [] }),
        options.includeOrders !== false
          ? this.orders.listAccessible(user, { shelfId })
          : Promise.resolve([]),
        options.includeMaps !== false
          ? this.listMaps(user, shelfId)
          : Promise.resolve([]),
        options.includeResources !== false
          ? this.listResources(user, shelfId)
          : Promise.resolve([]),
      ]);

    const profile = toProfilePublic(shelfId, profileRow);
    const portableId = profile.portableId ?? makePortableSlug(shelf.name);
    const activeScope = (ACTIVE_SHELF_SCOPE_IDS as readonly string[]).includes(
      shelf.scope,
    )
      ? (shelf.scope as (typeof ACTIVE_SHELF_SCOPE_IDS)[number])
      : "global";

    // Resolve full Order details for portable export (never exporting local DB IDs or permissions)
    const exportedOrders: PortableUniverseDocument["orders"] = [];
    for (const item of associatedOrders) {
      const detail = await this.orders.getDetail(user, item.order.id);
      exportedOrders.push({
        schema_version: 1,
        kind: "media_order",
        id: detail.order.portableId,
        name: detail.revision.name,
        description: detail.revision.description ?? undefined,
        type: detail.revision.type,
        source: detail.revision.source ?? undefined,
        continuity: detail.revision.continuity ?? undefined,
        entries: detail.entries.map((e) => ({
          id: e.id,
          title: e.title,
          domain: e.domain,
          creator: e.creator,
          release_year: e.releaseYear,
          season_number: e.seasonNumber,
          episode_number: e.episodeNumber,
          identifiers: e.identifiers,
          source: e.source,
          note: e.note,
          optional: e.optional,
          alternatives: e.alternatives.map((a) => ({
            title: a.title,
            domain: a.domain,
            creator: a.creator,
            release_year: a.releaseYear,
            season_number: a.seasonNumber,
            episode_number: a.episodeNumber,
            identifiers: a.identifiers,
            source: a.source,
          })),
          group: e.group,
          segment: e.segment,
        })),
      });
    }

    const childRows =
      hierarchy.children.length > 0
        ? await this.db
            .select()
            .from(schema.shelves)
            .where(
              inArray(
                schema.shelves.id,
                hierarchy.children.map((c) => c.shelf.id),
              ),
            )
        : [];
    const childRowMap = new Map(childRows.map((r) => [r.id, r]));

    const subShelves: PortableUniverseDocument["sub_shelves"] =
      hierarchy.children.map(({ shelf: child }) => {
        const rawChild = childRowMap.get(child.id);
        const childScope = (
          ACTIVE_SHELF_SCOPE_IDS as readonly string[]
        ).includes(child.scope)
          ? (child.scope as (typeof ACTIVE_SHELF_SCOPE_IDS)[number])
          : "global";
        return {
          id: makePortableSlug(child.name, "sub-shelf"),
          name: child.name,
          description: child.description ?? undefined,
          scope: childScope,
          icon: child.icon,
          membership_expression:
            (rawChild?.membershipExpression as ShelfExpression | null) ??
            undefined,
          sort_levels: (rawChild?.sortLevels as ShelfSortLevel[] | undefined)
            ?.length
            ? (rawChild?.sortLevels as ShelfSortLevel[])
            : undefined,
          featured: profile.featuredShelfIds.includes(child.id) || undefined,
        };
      });

    const exportedPlaylists: PortableUniverseDocument["playlists"] =
      options.includePlaylists !== false
        ? profile.featuredPlaylists
            .filter(
              (p): p is Extract<UniversePlaylistRef, { kind: "external" }> =>
                p.kind === "external",
            )
            .map((p) => ({
              name: p.name,
              url: p.url,
              description: p.description ?? undefined,
              source_name: p.sourceName ?? undefined,
            }))
        : [];

    const doc: PortableUniverseDocument = {
      schema_version: 1,
      kind: "universe",
      id: portableId,
      name: shelf.name,
      description: shelf.description ?? undefined,
      tagline: profile.tagline ?? undefined,
      alternate_names: profile.alternateNames.length
        ? profile.alternateNames
        : undefined,
      appearance: {
        accent_color: profile.accentColor ?? undefined,
        hero_url: profile.heroSourceUrl ?? undefined,
        hero_attribution: profile.heroAttribution ?? undefined,
        emblem_url: profile.emblemSourceUrl ?? undefined,
        emblem_attribution: profile.emblemAttribution ?? undefined,
        hero_style: profile.overviewConfig.heroStyle,
        default_tab: profile.defaultTab,
        tabs: profile.navigationConfig.tabs,
        sections: profile.overviewConfig.sections,
      },
      ...(options.includeRules !== false
        ? {
            membership: {
              scope: activeScope,
              membership_expression:
                (shelf.membershipExpression as ShelfExpression | null) ??
                undefined,
              sort_levels: (shelf.sortLevels as ShelfSortLevel[] | undefined)
                ?.length
                ? (shelf.sortLevels as ShelfSortLevel[])
                : undefined,
            },
          }
        : {}),
      ...(subShelves.length ? { sub_shelves: subShelves } : {}),
      ...(exportedOrders.length ? { orders: exportedOrders } : {}),
      ...(maps.length
        ? {
            maps: maps.map((m) => ({
              name: m.name,
              description: m.description ?? undefined,
              type: m.mapType,
              region: m.region ?? undefined,
              continuity: m.continuity ?? undefined,
              image_url: m.sourceUrl ?? undefined,
              source_url: m.sourceUrl ?? undefined,
              attribution: m.attribution ?? undefined,
              spoiler_note: m.spoilerNote ?? undefined,
              featured: m.isFeatured || undefined,
            })),
          }
        : {}),
      ...(resources.length
        ? {
            resources: resources.map((r) => ({
              name: r.name,
              description: r.description ?? undefined,
              type: r.resourceType,
              url: r.url,
              attribution: r.attribution ?? undefined,
              featured: r.isFeatured || undefined,
            })),
          }
        : {}),
      ...(exportedPlaylists.length ? { playlists: exportedPlaylists } : {}),
    };

    return serializePortableUniverse(doc);
  }

  async previewImport(
    user: AuthUser,
    input: {
      yaml: string;
      mode?: "create" | "merge" | "replace";
      targetShelfId?: string;
    },
  ) {
    const document = parsePortableUniverseYaml(input.yaml);
    const mode = input.mode ?? "create";

    // Check existing accessible Universe matching portableId or targetShelfId
    const conflicts: string[] = [];
    let matchedShelf: { id: string; name: string } | null = null;
    if (input.targetShelfId) {
      const target = await this.ensureEditableShelf(user, input.targetShelfId);
      matchedShelf = { id: target.id, name: target.name };
    } else {
      const existingProfiles = await this.db
        .select({
          shelfId: schema.universeProfiles.shelfId,
          shelfName: schema.shelves.name,
        })
        .from(schema.universeProfiles)
        .innerJoin(
          schema.shelves,
          eq(schema.shelves.id, schema.universeProfiles.shelfId),
        )
        .where(
          and(
            eq(schema.universeProfiles.portableId, document.id),
            eq(schema.shelves.ownerUserId, user.id),
          ),
        );
      if (existingProfiles[0]) {
        matchedShelf = {
          id: existingProfiles[0].shelfId,
          name: existingProfiles[0].shelfName,
        };
        if (mode === "create") {
          conflicts.push(
            `You already own a Universe with portable ID "${document.id}" (${existingProfiles[0].shelfName}). Choose merge/replace or import as a separate copy.`,
          );
        }
      }
    }

    // Preview Order resolution against viewer's accessible library
    const orderPreviews = await Promise.all(
      (document.orders ?? []).map(async (orderDoc) => {
        const matches = await this.orders.previewPortableOrder(
          user,
          orderDoc.entries,
        );
        const resolvedCount = matches.filter(
          (m) => m.state === "resolved",
        ).length;
        const unresolvedCount = matches.filter(
          (m) => m.state !== "resolved",
        ).length;
        return {
          id: orderDoc.id,
          name: orderDoc.name,
          type: orderDoc.type,
          entryCount: orderDoc.entries.length,
          resolvedCount,
          unresolvedCount,
        };
      }),
    );

    // Collect remote asset URLs requiring explicit user approval
    const remoteAssets: Array<{ slot: string; name: string; url: string }> = [];
    if (document.appearance?.hero_url) {
      remoteAssets.push({
        slot: "hero",
        name: "Universe hero artwork",
        url: document.appearance.hero_url,
      });
    }
    if (document.appearance?.emblem_url) {
      remoteAssets.push({
        slot: "emblem",
        name: "Universe emblem",
        url: document.appearance.emblem_url,
      });
    }
    for (const m of document.maps ?? []) {
      if (m.image_url) {
        remoteAssets.push({
          slot: "map",
          name: m.name,
          url: m.image_url,
        });
      }
    }

    return {
      document: {
        id: document.id,
        name: document.name,
        description: document.description ?? null,
        tagline: document.tagline ?? null,
        subShelfCount: document.sub_shelves?.length ?? 0,
        orderCount: document.orders?.length ?? 0,
        mapCount: document.maps?.length ?? 0,
        resourceCount: document.resources?.length ?? 0,
        playlistCount: document.playlists?.length ?? 0,
      },
      mode,
      matchedShelf,
      conflicts,
      orderPreviews,
      remoteAssets,
    };
  }

  async applyImport(
    user: AuthUser,
    input: {
      yaml: string;
      mode: "create" | "merge" | "replace";
      targetShelfId?: string;
      visibility?: "private" | "shared" | "collaborative";
      approveRemoteAssets?: boolean;
    },
  ): Promise<{
    shelfId: string;
    createdSubShelves: number;
    importedOrders: number;
    importedMaps: number;
    importedResources: number;
    warnings: string[];
  }> {
    const document = parsePortableUniverseYaml(input.yaml);
    const warnings: string[] = [];

    let shelfId: string;
    if (input.mode === "create") {
      shelfId = await this.shelves.create(user, {
        name: document.name,
        description: document.description ?? null,
        kind: "universe",
        scope: (document.membership?.scope ?? "global") as ShelfScopeId,
        visibility: input.visibility ?? "private",
        membershipExpression:
          document.membership?.membership_expression ?? null,
        sortLevels: document.membership?.sort_levels ?? [],
      });
    } else {
      if (!input.targetShelfId) {
        throw new ValidationError(
          "targetShelfId is required for merge or replace imports",
        );
      }
      await this.ensureEditableShelf(user, input.targetShelfId);
      shelfId = input.targetShelfId;
      await this.shelves.update(user, shelfId, {
        name: document.name,
        description: document.description ?? null,
        kind: "universe",
        ...(document.membership
          ? {
              scope: document.membership.scope as ShelfScopeId,
              membershipExpression:
                document.membership.membership_expression ?? null,
              sortLevels: document.membership.sort_levels ?? [],
            }
          : {}),
      });
    }

    // Update Universe presentation profile
    const externalPlaylists: UniversePlaylistRef[] = (document.playlists ?? [])
      .filter((p) => Boolean(p.url))
      .map((p) => ({
        kind: "external",
        name: p.name,
        url: p.url!,
        description: p.description ?? undefined,
        sourceName: p.source_name ?? undefined,
      }));

    await this.updateProfile(user, shelfId, {
      portableId: document.id,
      tagline: document.tagline ?? null,
      alternateNames: document.alternate_names ?? [],
      accentColor: document.appearance?.accent_color ?? null,
      defaultTab: document.appearance?.default_tab ?? "overview",
      navigationConfig: document.appearance?.tabs
        ? { tabs: document.appearance.tabs }
        : undefined,
      overviewConfig:
        document.appearance?.sections || document.appearance?.hero_style
          ? {
              heroStyle: document.appearance?.hero_style ?? "cinematic",
              sections:
                document.appearance?.sections ??
                DEFAULT_UNIVERSE_OVERVIEW_SECTIONS,
            }
          : undefined,
      featuredPlaylists: externalPlaylists,
    });

    // Optional remote hero/emblem download ONLY if explicitly approved
    if (input.approveRemoteAssets) {
      if (document.appearance?.hero_url) {
        try {
          await this.importApprovedProfileAsset(user, shelfId, "hero", {
            imageUrl: document.appearance.hero_url,
            sourceUrl: document.appearance.hero_url,
            attribution: document.appearance.hero_attribution ?? null,
            approved: true,
          });
        } catch (err) {
          warnings.push(
            `Hero image skipped: ${err instanceof Error ? err.message : "download failed"}`,
          );
        }
      }
      if (document.appearance?.emblem_url) {
        try {
          await this.importApprovedProfileAsset(user, shelfId, "emblem", {
            imageUrl: document.appearance.emblem_url,
            sourceUrl: document.appearance.emblem_url,
            attribution: document.appearance.emblem_attribution ?? null,
            approved: true,
          });
        } catch (err) {
          warnings.push(
            `Emblem image skipped: ${err instanceof Error ? err.message : "download failed"}`,
          );
        }
      }
    }

    // Sub-shelves
    let createdSubShelves = 0;
    const featuredShelfIds: string[] = [];
    const existingHierarchy = await this.shelves.listHierarchy(user, shelfId);
    const existingChildByName = new Map(
      existingHierarchy.children.map((c) => [
        c.shelf.name.toLowerCase(),
        c.shelf,
      ]),
    );
    for (const sub of document.sub_shelves ?? []) {
      const existingChild = existingChildByName.get(sub.name.toLowerCase());
      if (existingChild && input.mode !== "create") {
        if (input.mode === "replace") {
          await this.shelves.update(user, existingChild.id, {
            description: sub.description ?? null,
            scope: sub.scope as ShelfScopeId,
            membershipExpression: sub.membership_expression ?? null,
            sortLevels: sub.sort_levels ?? [],
          });
        }
        if (sub.featured) featuredShelfIds.push(existingChild.id);
        continue;
      }
      const childId = await this.shelves.create(user, {
        name: sub.name,
        description: sub.description ?? null,
        kind: "basic",
        scope: sub.scope as ShelfScopeId,
        icon: sub.icon ?? "books",
        visibility: input.visibility ?? "private",
        membershipExpression: sub.membership_expression ?? null,
        sortLevels: sub.sort_levels ?? [],
      });
      await this.shelves.attachChild(user, shelfId, childId);
      createdSubShelves++;
      if (sub.featured) featuredShelfIds.push(childId);
    }
    if (featuredShelfIds.length) {
      await this.updateProfile(user, shelfId, { featuredShelfIds });
    }

    // Orders (reusing canonical OrderService)
    let importedOrders = 0;
    const existingOrders = await this.orders.listAccessible(user, { shelfId });
    const existingOrderByPortable = new Map(
      existingOrders.map((o) => [o.order.portableId, o.order]),
    );
    for (const orderDoc of document.orders ?? []) {
      const existing = existingOrderByPortable.get(orderDoc.id);
      if (existing && input.mode !== "create") {
        if (input.mode === "replace" && existing.canEdit) {
          await this.orders.update(
            user,
            existing.id,
            portableDocumentToUpdateInput(orderDoc, existing.currentRevision),
          );
          importedOrders++;
        }
        continue;
      }
      try {
        await this.orders.create(
          user,
          portableDocumentToCreateInput(orderDoc, { shelfId }),
        );
        importedOrders++;
      } catch (err) {
        if (err instanceof ConflictError) {
          // Create with unique suffixed portable ID if another Order already claims it
          await this.orders.create(
            user,
            portableDocumentToCreateInput(
              { ...orderDoc, id: `${orderDoc.id}-${generateId().slice(-6)}` },
              { shelfId },
            ),
          );
          importedOrders++;
          warnings.push(
            `Order "${orderDoc.name}" imported with a suffixed portable ID due to an existing Order ID.`,
          );
        } else {
          throw err;
        }
      }
    }

    // Maps (replace clears existing maps on this Universe only)
    if (input.mode === "replace") {
      await this.db
        .delete(schema.universeMaps)
        .where(eq(schema.universeMaps.shelfId, shelfId));
      await this.db
        .delete(schema.universeResources)
        .where(eq(schema.universeResources.shelfId, shelfId));
    }

    let importedMaps = 0;
    const existingMaps =
      input.mode === "merge" ? await this.listMaps(user, shelfId) : [];
    const existingMapNames = new Set(
      existingMaps.map((m) => m.name.toLowerCase()),
    );
    for (const [idx, m] of (document.maps ?? []).entries()) {
      if (
        input.mode === "merge" &&
        existingMapNames.has(m.name.toLowerCase())
      ) {
        continue;
      }
      let remoteImageUrl: string | undefined;
      if (m.image_url && input.approveRemoteAssets) {
        remoteImageUrl = m.image_url;
      }
      try {
        await this.createMap(user, shelfId, {
          name: m.name,
          description: m.description ?? null,
          mapType: m.type,
          region: m.region ?? null,
          continuity: m.continuity ?? null,
          sourceUrl: m.source_url ?? m.image_url ?? null,
          attribution: m.attribution ?? null,
          spoilerNote: m.spoiler_note ?? null,
          isFeatured: Boolean(m.featured),
          sortOrder: idx,
          ...(remoteImageUrl
            ? { remoteImageUrl, approveRemoteDownload: true }
            : {}),
        });
        importedMaps++;
      } catch (err) {
        // Fallback: save map metadata without remote image if download failed
        if (remoteImageUrl) {
          await this.createMap(user, shelfId, {
            name: m.name,
            description: m.description ?? null,
            mapType: m.type,
            region: m.region ?? null,
            continuity: m.continuity ?? null,
            sourceUrl: m.source_url ?? m.image_url ?? null,
            attribution: m.attribution ?? null,
            spoilerNote: m.spoiler_note ?? null,
            isFeatured: Boolean(m.featured),
            sortOrder: idx,
          });
          importedMaps++;
          warnings.push(
            `Map "${m.name}" image skipped: ${err instanceof Error ? err.message : "download failed"}`,
          );
        } else {
          throw err;
        }
      }
    }

    let importedResources = 0;
    const existingResources =
      input.mode === "merge" ? await this.listResources(user, shelfId) : [];
    const existingResUrls = new Set(existingResources.map((r) => r.url));
    for (const [idx, r] of (document.resources ?? []).entries()) {
      if (input.mode === "merge" && existingResUrls.has(r.url)) continue;
      await this.createResource(user, shelfId, {
        name: r.name,
        description: r.description ?? null,
        resourceType: r.type,
        url: r.url,
        attribution: r.attribution ?? null,
        isFeatured: Boolean(r.featured),
        sortOrder: idx,
      });
      importedResources++;
    }

    return {
      shelfId,
      createdSubShelves,
      importedOrders,
      importedMaps,
      importedResources,
      warnings,
    };
  }
}

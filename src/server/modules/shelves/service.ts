import { eq, and, sql, or, ilike, asc, inArray, isNull, ne } from "drizzle-orm";
import { createHash } from "node:crypto";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import type { AuthUser } from "../authorization/service.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import type { BooksService } from "../books/service.js";
import type { PhysicalHoldingService } from "../books/physical-holdings.js";
import type { ComicsService } from "../comics/service.js";
import type { MoviesService } from "../movies/service.js";
import type { LibraryMembershipService } from "../library-membership/service.js";
import type { UserStateService } from "../user-state/service.js";
import type {
  ResolvedShelfItem,
  ShelfDetail,
  ShelfEditorPublic,
  ShelfItemRef,
  ShelfKind,
  ShelfMembershipSource,
  ShelfPublic,
  ShelfScopeChangeInput,
  ShelfItemsPage,
  ShelfVisibility,
  ShelfMembershipFilter,
  ShelfHierarchy,
  ShelfClonePreview,
  ShelfArtworkCandidate,
  ShelfArtworkMode,
  ShelfMirrorInfo,
  ShelfPreviewItem,
  ShelfWorkSummary,
} from "../../../shared/shelves.js";
import type { ShelfSortLevel } from "../../../shared/shelf-sort.js";
import type { ShelfExpression } from "../../../shared/shelf-expression.js";
import {
  isShelfExpression,
  shelfExpressionSchemaExport,
} from "../../../shared/shelf-expression.js";
import { normalizeProfileCosmetics } from "../../../shared/profile-cosmetics.js";
import type { ShelfScopeId } from "../../../shared/shelf-scopes.js";
import {
  isShelfScopeId,
  isShelfVisibleInScope,
  isSubjectEligibleForScope,
  subjectTypesForShelfScope,
} from "../../../shared/shelf-scopes.js";
import { ShelfExpressionEvaluator } from "./expression-evaluator.js";
import { ShelfMembershipService } from "./membership.js";
import { ShelfItemResolver } from "./item-resolver.js";
import { sortShelfMembers, type SortableShelfMember } from "./sort.js";
import { lockShelfHierarchy, validateShelfRelationship } from "./hierarchy.js";
import type { ApplicationConfigService } from "../settings/application-config-service.js";
import type { SystemSettingsService } from "../settings/system-service.js";
import type { ClubService } from "../clubs/service.js";
import type { FileService } from "../files/service.js";
import { validateLibraryFilter } from "./filter-compiler.js";
import {
  convertMirrorToCloneSchema,
  createShelfMirrorSchema,
  shelfArtworkSelectionSchema,
  shelfCloneOptionsSchema,
} from "../../../shared/shelves.js";
import { normalizeRelativePath } from "../../security/paths.js";

type ShelfRow = typeof schema.shelves.$inferSelect;
type ShelfTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type ShelfCloneEdge = {
  parentShelfId: string;
  childShelfId: string;
  sortOrder: number;
};

interface ShelfOrderCloner {
  cloneShelfOrdersInTransaction(
    tx: ShelfTransaction,
    user: AuthUser,
    sourceToTargetShelfIds: ReadonlyMap<string, string>,
  ): Promise<number>;
}

const MAX_CLONE_SHELVES = 100;
const MAX_CLONE_EDGES = 500;
const MAX_CLONE_MEMBERSHIP_REFS = 10_000;
const CLONE_TRAVERSAL_DEPTH = 4;

export class ShelfService {
  private readonly evaluator: ShelfExpressionEvaluator;
  private readonly membership: ShelfMembershipService;
  private readonly resolver: ShelfItemResolver;
  private orderCloner: ShelfOrderCloner | null = null;

  constructor(
    private readonly db: Database,
    private readonly books: BooksService,
    private readonly movies: MoviesService,
    private readonly libraryMembership: LibraryMembershipService,
    private readonly userState: UserStateService,
    audiobooks: import("../audiobooks/service.js").AudiobooksService,
    music: import("../music/service.js").MusicService,
    tv: import("../tv/service.js").TvService,
    podcasts: import("../podcasts/service.js").PodcastsService,
    systemSettings: SystemSettingsService,
    private readonly applicationConfig: ApplicationConfigService,
    private readonly clubs: ClubService,
    private readonly files: FileService,
    comics?: ComicsService,
    physicalHoldings?: PhysicalHoldingService,
  ) {
    this.evaluator = new ShelfExpressionEvaluator(db);
    this.resolver = new ShelfItemResolver(
      books,
      movies,
      libraryMembership,
      audiobooks,
      music,
      tv,
      podcasts,
      systemSettings,
      comics,
      physicalHoldings,
    );
    this.membership = new ShelfMembershipService(
      db,
      this.evaluator,
      this.resolver,
    );
  }

  accessibleSubjectIdsForUser(
    userId: string,
    subjectType: string,
    subjectIds: string[],
  ): Promise<Set<string>> {
    return this.resolver.accessibleIdsForUser(userId, subjectType, subjectIds);
  }

  setOrderCloner(orderCloner: ShelfOrderCloner) {
    this.orderCloner = orderCloner;
  }

  async setArtwork(user: AuthUser, shelfId: string, rawInput: unknown) {
    const input = shelfArtworkSelectionSchema.parse(rawInput);
    const shelf = await this.getShelf(shelfId);
    if (!(await this.canEdit(user, shelf))) throw new ForbiddenError();
    let artworkSubjectType: string | null = null;
    let artworkSubjectId: string | null = null;
    if (input.mode === "media") {
      const [resolved] = await this.resolver.resolveArtworkMembers(user.id, [
        {
          subjectType: input.subjectType,
          subjectId: input.subjectId,
        },
      ]);
      if (!resolved?.coverFileId) {
        throw new ValidationError(
          "Choose media with artwork that is accessible in your library",
        );
      }
      const file = await this.files.getFile(resolved.coverFileId);
      if (file.missingAt) throw new ValidationError("Artwork is unavailable");
      artworkSubjectType = input.subjectType;
      artworkSubjectId = input.subjectId;
    }
    await this.db
      .update(schema.shelves)
      .set({
        artworkMode: input.mode,
        artworkFileId: null,
        artworkSubjectType,
        artworkSubjectId,
        updatedAt: new Date(),
      })
      .where(eq(schema.shelves.id, shelfId));
  }

  async uploadArtwork(
    user: AuthUser,
    shelfId: string,
    data: Buffer,
    mediaType: string,
    extension: string,
  ) {
    const shelf = await this.getShelf(shelfId);
    if (!(await this.canEdit(user, shelf))) throw new ForbiddenError();
    if (data.length > 10 * 1024 * 1024) {
      throw new ValidationError("Shelf artwork must be 10 MB or smaller");
    }
    const storageLocationId = await this.files.getManagedStorageLocationId();
    if (!storageLocationId) {
      throw new ValidationError("Managed storage is not configured");
    }
    const checksum = createHash("sha256").update(data).digest("hex");
    const relativePath = normalizeRelativePath(
      `artwork/shelves/${shelf.ownerUserId}/${checksum}${extension}`,
    );
    const artworkFileId = await this.files.storeDerivedFile({
      storageLocationId,
      relativePath,
      data,
      mediaType,
    });
    await this.db
      .update(schema.shelves)
      .set({
        artworkMode: "upload",
        artworkFileId,
        artworkSubjectType: null,
        artworkSubjectId: null,
        updatedAt: new Date(),
      })
      .where(eq(schema.shelves.id, shelfId));
  }

  async artworkCandidates(
    user: AuthUser,
    shelfId: string,
  ): Promise<ShelfArtworkCandidate[]> {
    const shelf = await this.requireView(user, shelfId);
    const page = await this.membership.getUnifiedMembershipPage(
      user.id,
      shelf,
      { limit: 100 },
    );
    const resolved = await this.resolver.resolveArtworkMembers(
      user.id,
      page.items,
    );
    const fileIds = [
      ...new Set(
        resolved
          .map((item) => item?.coverFileId)
          .filter((id): id is string => !!id),
      ),
    ];
    const files = fileIds.length
      ? await this.db
          .select({ id: schema.files.id })
          .from(schema.files)
          .where(
            and(
              inArray(schema.files.id, fileIds),
              sql`${schema.files.missingAt} IS NULL`,
            ),
          )
      : [];
    const available = new Set(files.map((file) => file.id));
    return resolved.flatMap((item) => {
      const coverFileId = item?.coverFileId;
      if (!item || !coverFileId || !available.has(coverFileId)) return [];
      return [
        {
          subjectType: item.subjectType,
          subjectId: item.subjectId,
          title: item.title,
          coverFileId,
          selected:
            shelf.artworkMode === "media" &&
            shelf.artworkSubjectType === item.subjectType &&
            shelf.artworkSubjectId === item.subjectId,
        },
      ];
    });
  }

  async resolveArtworkFileIds(
    user: AuthUser,
    shelves: ShelfRow[],
  ): Promise<Map<string, string | null>> {
    const output = new Map<string, string | null>(
      shelves.map((shelf) => [shelf.id, null]),
    );
    const uploadIds = [
      ...new Set(
        shelves
          .filter((shelf) => shelf.artworkMode === "upload")
          .map((shelf) => shelf.artworkFileId)
          .filter((id): id is string => !!id),
      ),
    ];
    const availableUploads = uploadIds.length
      ? await this.db
          .select({ id: schema.files.id })
          .from(schema.files)
          .where(
            and(
              inArray(schema.files.id, uploadIds),
              sql`${schema.files.missingAt} IS NULL`,
            ),
          )
      : [];
    const availableUploadIds = new Set(availableUploads.map(({ id }) => id));
    for (const shelf of shelves) {
      if (
        shelf.artworkMode === "upload" &&
        shelf.artworkFileId &&
        availableUploadIds.has(shelf.artworkFileId)
      ) {
        output.set(shelf.id, shelf.artworkFileId);
      }
    }

    const mediaShelves = shelves.filter(
      (shelf) =>
        shelf.artworkMode === "media" &&
        shelf.artworkSubjectType &&
        shelf.artworkSubjectId,
    );
    const automaticShelves = shelves.filter(
      (shelf) => shelf.artworkMode === "automatic",
    );
    const automaticMembers = await this.membership.getArtworkRepresentatives(
      user.id,
      automaticShelves,
      user.permissions.has(PERMISSIONS.SHELVES_READ),
    );
    const refs = [
      ...mediaShelves.map((shelf) => ({
        shelf,
        subjectType: shelf.artworkSubjectType!,
        subjectId: shelf.artworkSubjectId!,
      })),
      ...[...automaticMembers].flatMap(([shelfId, members]) =>
        members.map((member) => ({
          shelf: shelves.find((shelf) => shelf.id === shelfId)!,
          subjectType: member.subjectType,
          subjectId: member.subjectId,
        })),
      ),
    ];
    const resolved = await this.resolver.resolveArtworkMembers(
      user.id,
      refs.map((ref) => ({
        subjectType: ref.subjectType,
        subjectId: ref.subjectId,
      })),
    );
    const resolvedFileIds = [
      ...new Set(
        resolved
          .map((item) => item?.coverFileId)
          .filter((id): id is string => !!id),
      ),
    ];
    const activeFiles = resolvedFileIds.length
      ? await this.db
          .select({ id: schema.files.id })
          .from(schema.files)
          .where(
            and(
              inArray(schema.files.id, resolvedFileIds),
              sql`${schema.files.missingAt} IS NULL`,
            ),
          )
      : [];
    const activeFileIds = new Set(activeFiles.map(({ id }) => id));
    const chosenAutomatic = new Set<string>();
    refs.forEach((ref, index) => {
      const fileId = resolved[index]?.coverFileId;
      if (!fileId || !activeFileIds.has(fileId)) return;
      if (ref.shelf.artworkMode === "media") {
        output.set(ref.shelf.id, fileId);
      } else if (!chosenAutomatic.has(ref.shelf.id)) {
        chosenAutomatic.add(ref.shelf.id);
        output.set(ref.shelf.id, fileId);
      }
    });
    return output;
  }

  async requireUploadedArtworkAccess(user: AuthUser, fileId: string) {
    const shelves = await this.db
      .select()
      .from(schema.shelves)
      .where(
        and(
          eq(schema.shelves.artworkMode, "upload"),
          eq(schema.shelves.artworkFileId, fileId),
        ),
      );
    if (!shelves.length) {
      const file = await this.db.query.files.findFirst({
        where: eq(schema.files.id, fileId),
        columns: { relativePath: true },
      });
      if (!file) throw new NotFoundError("File not found");
      if (file.relativePath.startsWith("artwork/shelves/")) {
        throw new NotFoundError("File not found");
      }
      return;
    }
    for (const shelf of shelves) {
      if (await this.canView(user, shelf)) return;
    }
    throw new NotFoundError("File not found");
  }

  async previewClone(
    user: AuthUser,
    shelfId: string,
    rawOptions: unknown,
  ): Promise<ShelfClonePreview> {
    const options = shelfCloneOptionsSchema.parse(rawOptions);
    return this.db.transaction(async (tx) => {
      await lockShelfHierarchy(tx);
      const source = await tx.query.shelves.findFirst({
        where: eq(schema.shelves.id, shelfId),
      });
      if (!source) throw new NotFoundError("Shelf not found");
      if (!(await this.canViewInTransaction(tx, user, source)))
        throw new ForbiddenError();
      const plan = await this.buildClonePlan(tx, user, source, options);
      const orderCount = options.copyOrders
        ? await this.countCloneOrders(tx, plan.sourceToTargetShelfIds.keys())
        : 0;
      return {
        name: options.name ?? this.defaultCloneName(source.name),
        kind: source.kind === "universe" ? "universe" : "basic",
        descendantCount: plan.shelves.length - 1,
        directItemCount: plan.items.length,
        exclusionCount: plan.exclusions.length,
        orderCount,
      };
    });
  }

  async clone(
    user: AuthUser,
    shelfId: string,
    rawOptions: unknown,
  ): Promise<{
    id: string;
    kind: "basic" | "universe";
    shelfCount: number;
    orderCount: number;
  }> {
    const options = shelfCloneOptionsSchema.parse(rawOptions);
    return this.db.transaction(async (tx) => {
      await lockShelfHierarchy(tx);
      const source = await tx.query.shelves.findFirst({
        where: eq(schema.shelves.id, shelfId),
      });
      if (!source) throw new NotFoundError("Shelf not found");
      if (!(await this.canViewInTransaction(tx, user, source)))
        throw new ForbiddenError();
      const plan = await this.buildClonePlan(tx, user, source, options);
      if (options.copyOrders && !this.orderCloner) {
        throw new ValidationError("Order cloning is unavailable");
      }

      const now = new Date();
      const cloneRows = plan.shelves.map((shelf) => {
        const id = plan.sourceToTargetShelfIds.get(shelf.id)!;
        const isRoot = shelf.id === source.id;
        const name = isRoot
          ? (options.name ?? this.defaultCloneName(shelf.name))
          : this.defaultCloneName(shelf.name);
        const expression = plan.membershipExpressions.get(shelf.id) ?? null;
        return {
          id,
          ownerUserId: user.id,
          name,
          description: shelf.description,
          kind: shelf.kind,
          scope: shelf.scope,
          icon: options.preserveAppearance ? shelf.icon : "books",
          artworkMode: options.preserveAppearance ? shelf.artworkMode : "icon",
          artworkFileId: options.preserveAppearance
            ? shelf.artworkFileId
            : null,
          artworkSubjectType: options.preserveAppearance
            ? shelf.artworkSubjectType
            : null,
          artworkSubjectId: options.preserveAppearance
            ? shelf.artworkSubjectId
            : null,
          visibility: "private" as const,
          clubId: null,
          rules: shelf.rules,
          membershipExpression: expression,
          sortLevels: shelf.sortLevels,
          createdAt: now,
          updatedAt: now,
        };
      });
      await tx.insert(schema.shelves).values(cloneRows);
      if (plan.edges.length) {
        await tx.insert(schema.shelfRelationships).values(
          plan.edges.map((edge) => ({
            parentShelfId: plan.sourceToTargetShelfIds.get(edge.parentShelfId)!,
            childShelfId: plan.sourceToTargetShelfIds.get(edge.childShelfId)!,
            sortOrder: edge.sortOrder,
          })),
        );
      }
      if (plan.items.length) {
        await tx.insert(schema.shelfItems).values(
          plan.items.map((item) => ({
            shelfId: plan.sourceToTargetShelfIds.get(item.shelfId)!,
            subjectType: item.subjectType,
            subjectId: item.subjectId,
            sortOrder: item.sortOrder,
            addedAt: now,
          })),
        );
      }
      if (plan.exclusions.length) {
        await tx.insert(schema.shelfExcludedItems).values(
          plan.exclusions.map((item) => ({
            shelfId: plan.sourceToTargetShelfIds.get(item.shelfId)!,
            subjectType: item.subjectType,
            subjectId: item.subjectId,
          })),
        );
      }
      const orderCount = options.copyOrders
        ? await this.orderCloner!.cloneShelfOrdersInTransaction(
            tx,
            user,
            plan.sourceToTargetShelfIds,
          )
        : 0;
      return {
        id: plan.sourceToTargetShelfIds.get(source.id)!,
        kind: source.kind === "universe" ? "universe" : "basic",
        shelfCount: plan.shelves.length,
        orderCount,
      };
    });
  }

  private defaultCloneName(name: string): string {
    return `${name} (copy)`.slice(0, 120);
  }

  private async canViewInTransaction(
    tx: ShelfTransaction,
    user: AuthUser,
    shelf: ShelfRow,
  ): Promise<boolean> {
    if (shelf.ownerUserId === user.id) return true;
    if (
      (shelf.visibility === "shared" || shelf.visibility === "collaborative") &&
      user.permissions.has(PERMISSIONS.SHELVES_READ)
    ) {
      return true;
    }
    if (shelf.visibility === "collaborative") {
      return Boolean(
        await tx.query.shelfGrants.findFirst({
          where: and(
            eq(schema.shelfGrants.shelfId, shelf.id),
            eq(schema.shelfGrants.userId, user.id),
          ),
          columns: { shelfId: true },
        }),
      );
    }
    if (shelf.visibility === "club" && shelf.clubId) {
      return Boolean(
        await tx.query.clubMembers.findFirst({
          where: and(
            eq(schema.clubMembers.clubId, shelf.clubId),
            eq(schema.clubMembers.userId, user.id),
          ),
          columns: { clubId: true, userId: true },
        }),
      );
    }
    return false;
  }

  private async buildClonePlan(
    tx: ShelfTransaction,
    user: AuthUser,
    source: ShelfRow,
    options: ReturnType<typeof shelfCloneOptionsSchema.parse>,
  ) {
    let shelves = [source];
    let edges: ShelfCloneEdge[] = [];
    if (options.includeDescendants) {
      const result = await tx.execute(sql`
        WITH RECURSIVE visible_shelves(shelf_id, depth, path) AS (
          SELECT ${source.id}::uuid, 0, ARRAY[${source.id}::uuid]
          UNION ALL
          SELECT child.id, visible_shelves.depth + 1,
                 visible_shelves.path || child.id
          FROM visible_shelves
          JOIN shelf_relationships AS relationship
            ON relationship.parent_shelf_id = visible_shelves.shelf_id
          JOIN shelves AS child ON child.id = relationship.child_shelf_id
          WHERE visible_shelves.depth < ${CLONE_TRAVERSAL_DEPTH + 1}
            AND NOT child.id = ANY(visible_shelves.path)
            AND (
              child.owner_user_id = ${user.id}::uuid
              OR (
                child.visibility IN ('shared', 'collaborative')
                AND ${user.permissions.has(PERMISSIONS.SHELVES_READ)}
              )
              OR (
                child.visibility = 'club'
                AND EXISTS (
                  SELECT 1 FROM club_members member
                  WHERE member.club_id = child.club_id
                    AND member.user_id = ${user.id}::uuid
                )
              )
              OR (
                child.visibility = 'collaborative'
                AND EXISTS (
                  SELECT 1 FROM shelf_grants grant_row
                  WHERE grant_row.shelf_id = child.id
                    AND grant_row.user_id = ${user.id}::uuid
                )
              )
            )
        )
        SELECT DISTINCT shelf_id AS "shelfId" FROM visible_shelves
        LIMIT ${MAX_CLONE_SHELVES + 1}
      `);
      const reached = result.rows as Array<{ shelfId: string }>;
      if (reached.length > MAX_CLONE_SHELVES) {
        throw new ValidationError(
          "This accessible Shelf hierarchy exceeds the clone limit",
        );
      }
      const reachedIds = [...new Set(reached.map((row) => row.shelfId))];
      if (reachedIds.length > 1) {
        const rows = await tx
          .select()
          .from(schema.shelves)
          .where(inArray(schema.shelves.id, reachedIds));
        const byId = new Map(rows.map((row) => [row.id, row]));
        const relationshipRows = await tx
          .select()
          .from(schema.shelfRelationships)
          .where(
            and(
              inArray(schema.shelfRelationships.parentShelfId, reachedIds),
              inArray(schema.shelfRelationships.childShelfId, reachedIds),
            ),
          )
          .limit(MAX_CLONE_EDGES + 1);
        const visible = new Set(reachedIds);
        const visibleEdges = relationshipRows.filter(
          (edge) =>
            visible.has(edge.parentShelfId) && visible.has(edge.childShelfId),
        );
        if (visibleEdges.length > MAX_CLONE_EDGES) {
          throw new ValidationError(
            "This accessible Shelf hierarchy exceeds the relationship clone limit",
          );
        }
        shelves = reachedIds.map((id) => byId.get(id)!).filter(Boolean);
        edges = visibleEdges.map((edge) => ({
          parentShelfId: edge.parentShelfId,
          childShelfId: edge.childShelfId,
          sortOrder: edge.sortOrder,
        }));
      }
    }
    if (shelves.length > MAX_CLONE_SHELVES) {
      throw new ValidationError("This Shelf hierarchy exceeds the clone limit");
    }
    const shelfIds = shelves.map((shelf) => shelf.id);
    const maximumDepth = (await this.applicationConfig.getConfig(tx)).general
      .shelfNestingLimit;
    this.assertCloneHierarchyDepth(source.id, shelves, edges, maximumDepth);
    const membershipExpressions = await this.cloneMembershipExpressions(
      tx,
      user.id,
      shelves,
    );

    const [manualRows, exclusionRows] = await Promise.all([
      tx
        .select()
        .from(schema.shelfItems)
        .where(inArray(schema.shelfItems.shelfId, shelfIds))
        .limit(MAX_CLONE_MEMBERSHIP_REFS + 1),
      tx
        .select()
        .from(schema.shelfExcludedItems)
        .where(inArray(schema.shelfExcludedItems.shelfId, shelfIds))
        .limit(MAX_CLONE_MEMBERSHIP_REFS + 1),
    ]);
    if (manualRows.length + exclusionRows.length > MAX_CLONE_MEMBERSHIP_REFS) {
      throw new ValidationError(
        "Shelf memberships exceed the direct-reference clone limit",
      );
    }
    const scopeByShelfId = new Map(
      shelves.map((shelf) => [shelf.id, shelf.scope as ShelfScopeId]),
    );
    const eligibleItems = manualRows.filter((row) =>
      isSubjectEligibleForScope(
        row.subjectType,
        scopeByShelfId.get(row.shelfId)!,
      ),
    );
    const eligibleExclusions = exclusionRows.filter((row) =>
      isSubjectEligibleForScope(
        row.subjectType,
        scopeByShelfId.get(row.shelfId)!,
      ),
    );
    const [items, exclusions] = await Promise.all([
      this.accessibleCloneRefs(user.id, eligibleItems),
      this.accessibleCloneRefs(user.id, eligibleExclusions),
    ]);
    const sourceToTargetShelfIds = new Map(
      shelves.map((shelf) => [shelf.id, generateId()]),
    );
    return {
      shelves,
      edges,
      items,
      exclusions,
      membershipExpressions,
      sourceToTargetShelfIds,
    };
  }

  private async cloneMembershipExpressions(
    tx: ShelfTransaction,
    userId: string,
    shelves: ShelfRow[],
  ): Promise<Map<string, ShelfExpression>> {
    const expressions = new Map<string, ShelfExpression>();
    const referencedIds = new Map<string, Set<string>>([
      ["bookSeriesId", new Set()],
      ["comicSeriesId", new Set()],
      ["audiobookSeriesId", new Set()],
      ["movieCollectionId", new Set()],
      ["tvShowId", new Set()],
      ["podcastShowId", new Set()],
      ["musicArtistId", new Set()],
    ]);
    const collect = (node: ShelfExpression) => {
      if (node.type === "group") {
        node.children.forEach(collect);
      } else if (referencedIds.has(node.field)) {
        const ids = referencedIds.get(node.field)!;
        if (typeof node.value === "string") ids.add(node.value);
        else if (Array.isArray(node.value))
          node.value.forEach((id) => ids.add(id));
      }
    };
    for (const shelf of shelves) {
      if (shelf.membershipExpression === null) continue;
      const parsed = shelfExpressionSchemaExport.safeParse(
        shelf.membershipExpression,
      );
      if (!parsed.success) {
        throw new ValidationError(
          "A saved Shelf rule is invalid and cannot be cloned safely",
        );
      }
      validateLibraryFilter(parsed.data, shelf.scope as ShelfScopeId);
      expressions.set(shelf.id, parsed.data);
      collect(parsed.data);
    }
    const totalReferences = [...referencedIds.values()].reduce(
      (total, ids) => total + ids.size,
      0,
    );
    if (totalReferences > MAX_CLONE_MEMBERSHIP_REFS) {
      throw new ValidationError(
        "Shelf rules exceed the identifier reference clone limit",
      );
    }
    const seriesIds = [...referencedIds.get("bookSeriesId")!];
    const comicSeriesIds = [...referencedIds.get("comicSeriesId")!];
    const audiobookSeriesIds = [...referencedIds.get("audiobookSeriesId")!];
    const collectionIds = [...referencedIds.get("movieCollectionId")!];
    const tvShowIds = [...referencedIds.get("tvShowId")!];
    const podcastShowIds = [...referencedIds.get("podcastShowId")!];
    const musicArtistIds = [...referencedIds.get("musicArtistId")!];
    const [
      seriesMembers,
      comicRows,
      audiobookSeriesMembers,
      collectionMembers,
      accessibleShows,
      accessiblePodcasts,
      accessibleArtists,
    ] = await Promise.all([
      seriesIds.length
        ? tx
            .select({
              seriesId: schema.bookSeriesMembers.seriesId,
              bookId: schema.bookSeriesMembers.bookId,
            })
            .from(schema.bookSeriesMembers)
            .where(inArray(schema.bookSeriesMembers.seriesId, seriesIds))
        : Promise.resolve([]),
      comicSeriesIds.length
        ? tx
            .select({
              seriesId: schema.comics.seriesId,
              comicId: schema.comics.id,
            })
            .from(schema.comics)
            .where(inArray(schema.comics.seriesId, comicSeriesIds))
        : Promise.resolve([]),
      audiobookSeriesIds.length
        ? tx
            .select({
              seriesId: schema.audiobookSeriesMembers.seriesId,
              audiobookId: schema.audiobookSeriesMembers.audiobookId,
            })
            .from(schema.audiobookSeriesMembers)
            .where(
              inArray(
                schema.audiobookSeriesMembers.seriesId,
                audiobookSeriesIds,
              ),
            )
        : Promise.resolve([]),
      collectionIds.length
        ? tx
            .select({
              collectionId: schema.movieCollectionItems.collectionId,
              movieId: schema.movieCollectionItems.movieId,
            })
            .from(schema.movieCollectionItems)
            .where(
              inArray(schema.movieCollectionItems.collectionId, collectionIds),
            )
        : Promise.resolve([]),
      tvShowIds.length
        ? this.resolver.accessibleIdsForUser(userId, "show", tvShowIds)
        : Promise.resolve(new Set<string>()),
      podcastShowIds.length
        ? this.resolver.accessibleIdsForUser(userId, "podcast", podcastShowIds)
        : Promise.resolve(new Set<string>()),
      musicArtistIds.length
        ? this.resolver.accessibleIdsForUser(userId, "artist", musicArtistIds)
        : Promise.resolve(new Set<string>()),
    ]);
    const [
      accessibleBooks,
      accessibleComics,
      accessibleAudiobooks,
      accessibleMovies,
    ] = await Promise.all([
      this.books.accessibleBookIdsForUser(userId, [
        ...new Set(seriesMembers.map(({ bookId }) => bookId)),
      ]),
      this.resolver.accessibleIdsForUser(userId, "comic", [
        ...new Set(comicRows.map(({ comicId }) => comicId)),
      ]),
      this.resolver.accessibleIdsForUser(userId, "audiobook", [
        ...new Set(
          audiobookSeriesMembers.map(({ audiobookId }) => audiobookId),
        ),
      ]),
      this.resolver.accessibleIdsForUser(userId, "movie", [
        ...new Set(collectionMembers.map(({ movieId }) => movieId)),
      ]),
    ]);
    const visibleSeries = new Set(
      seriesMembers
        .filter(({ bookId }) => accessibleBooks.includes(bookId))
        .map(({ seriesId }) => seriesId),
    );
    const visibleComicSeries = new Set(
      comicRows
        .filter(
          (row): row is { seriesId: string; comicId: string } =>
            !!row.seriesId && accessibleComics.has(row.comicId),
        )
        .map(({ seriesId }) => seriesId),
    );
    const visibleAudiobookSeries = new Set(
      audiobookSeriesMembers
        .filter(({ audiobookId }) => accessibleAudiobooks.has(audiobookId))
        .map(({ seriesId }) => seriesId),
    );
    const visibleCollections = new Set(
      collectionMembers
        .filter(({ movieId }) => accessibleMovies.has(movieId))
        .map(({ collectionId }) => collectionId),
    );
    const sanitize = (node: ShelfExpression): ShelfExpression => {
      if (node.type === "group") {
        return { ...node, children: node.children.map(sanitize) };
      }
      const visibleIds =
        node.field === "bookSeriesId"
          ? visibleSeries
          : node.field === "comicSeriesId"
            ? visibleComicSeries
            : node.field === "audiobookSeriesId"
              ? visibleAudiobookSeries
              : node.field === "movieCollectionId"
                ? visibleCollections
                : node.field === "tvShowId"
                  ? accessibleShows
                  : node.field === "podcastShowId"
                    ? accessiblePodcasts
                    : node.field === "musicArtistId"
                      ? accessibleArtists
                      : null;
      if (!visibleIds) return node;
      if (typeof node.value === "string") {
        return visibleIds.has(node.value)
          ? node
          : { type: "rule", field: "inLibrary", operator: "eq", value: false };
      }
      if (Array.isArray(node.value)) {
        const safeIds = node.value.filter((id) => visibleIds.has(id));
        return safeIds.length
          ? { ...node, value: safeIds }
          : { type: "rule", field: "inLibrary", operator: "eq", value: false };
      }
      return node;
    };
    for (const [shelfId, expression] of expressions) {
      expressions.set(shelfId, sanitize(expression));
    }
    return expressions;
  }

  private async accessibleCloneRefs<
    T extends { subjectType: string; subjectId: string },
  >(userId: string, refs: T[]): Promise<T[]> {
    const idsByType = new Map<string, Set<string>>();
    for (const ref of refs) {
      const ids = idsByType.get(ref.subjectType) ?? new Set<string>();
      ids.add(ref.subjectId);
      idsByType.set(ref.subjectType, ids);
    }
    const accessible = new Map(
      await Promise.all(
        [...idsByType].map(
          async ([subjectType, ids]) =>
            [
              subjectType,
              await this.resolver.accessibleIdsForUser(userId, subjectType, [
                ...ids,
              ]),
            ] as const,
        ),
      ),
    );
    return refs.filter((ref) =>
      accessible.get(ref.subjectType)?.has(ref.subjectId),
    );
  }

  private assertCloneHierarchyDepth(
    rootId: string,
    shelves: ShelfRow[],
    edges: ShelfCloneEdge[],
    maximumDepth: number,
  ) {
    const children = new Map<string, string[]>();
    for (const edge of edges) {
      const list = children.get(edge.parentShelfId) ?? [];
      list.push(edge.childShelfId);
      children.set(edge.parentShelfId, list);
    }
    const visiting = new Set<string>();
    const depthById = new Map<string, number>();
    const depthFrom = (id: string): number => {
      if (visiting.has(id))
        throw new ValidationError("Shelf hierarchy cannot be cloned safely");
      const cached = depthById.get(id);
      if (cached !== undefined) return cached;
      visiting.add(id);
      const depth = Math.max(
        0,
        ...(children.get(id) ?? []).map((childId) => depthFrom(childId) + 1),
      );
      visiting.delete(id);
      depthById.set(id, depth);
      return depth;
    };
    const depth = depthFrom(rootId);
    if (depth > maximumDepth) {
      throw new ValidationError(
        "The accessible Shelf hierarchy exceeds the current nesting limit",
        { maximumDepth },
      );
    }
    if (depthById.size !== shelves.length) {
      throw new ValidationError("Shelf hierarchy cannot be cloned safely");
    }
  }

  private async countCloneOrders(
    tx: ShelfTransaction,
    sourceShelfIds: Iterable<string>,
  ) {
    const ids = [...sourceShelfIds];
    if (!ids.length) return 0;
    const rows = await tx
      .selectDistinct({ orderId: schema.shelfOrders.orderId })
      .from(schema.shelfOrders)
      .where(inArray(schema.shelfOrders.shelfId, ids));
    if (rows.length > 50) {
      throw new ValidationError(
        "This Shelf hierarchy has more associated Orders than one clone can copy",
      );
    }
    return rows.length;
  }

  async listAccessible(
    user: AuthUser,
    contextScope?: ShelfScopeId,
    options?: { ownedOnly?: boolean },
  ) {
    const owned = await this.db
      .select()
      .from(schema.shelves)
      .where(eq(schema.shelves.ownerUserId, user.id));

    const sharedShelves =
      !options?.ownedOnly && user.permissions.has(PERMISSIONS.SHELVES_READ)
        ? await this.db
            .select()
            .from(schema.shelves)
            .where(
              or(
                eq(schema.shelves.visibility, "shared"),
                eq(schema.shelves.visibility, "collaborative"),
              ),
            )
        : [];

    const grantedShelves = !options?.ownedOnly
      ? await this.db
          .select({ shelf: schema.shelves })
          .from(schema.shelves)
          .innerJoin(
            schema.shelfGrants,
            eq(schema.shelfGrants.shelfId, schema.shelves.id),
          )
          .where(
            and(
              eq(schema.shelves.visibility, "collaborative"),
              eq(schema.shelfGrants.userId, user.id),
            ),
          )
      : [];

    const clubShelves = !options?.ownedOnly
      ? await this.db
          .select({ shelf: schema.shelves })
          .from(schema.shelves)
          .innerJoin(
            schema.clubMembers,
            eq(schema.clubMembers.clubId, schema.shelves.clubId),
          )
          .where(
            and(
              eq(schema.shelves.visibility, "club"),
              eq(schema.clubMembers.userId, user.id),
            ),
          )
      : [];

    const map = new Map<string, ShelfRow>();
    for (const s of [
      ...owned,
      ...sharedShelves,
      ...grantedShelves.map(({ shelf }) => shelf),
      ...clubShelves.map(({ shelf }) => shelf),
    ]) {
      map.set(s.id, s);
    }

    let shelves = [...map.values()];
    if (contextScope && isShelfScopeId(contextScope)) {
      shelves = shelves.filter((s) =>
        isShelfVisibleInScope(s.scope as ShelfScopeId, contextScope),
      );
    }
    return shelves;
  }

  async listShelfPreviews(
    user: AuthUser,
    options: { scope?: ShelfScopeId; limit?: number; exactScopeOnly?: boolean },
  ): Promise<ShelfPreviewItem[]> {
    if (!user.permissions.has(PERMISSIONS.SHELVES_READ)) return [];
    const accessible = await this.listAccessible(user, options.scope);
    const filtered =
      options.exactScopeOnly && options.scope
        ? accessible.filter((s) => s.scope === options.scope)
        : accessible;
    const top = filtered
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .slice(0, options.limit ?? 6);
    if (!top.length) return [];

    const canReadShared = user.permissions.has(PERMISSIONS.SHELVES_READ);
    const [publicShelves, repsByShelf] = await Promise.all([
      this.toPublicMany(user, top),
      this.membership.getArtworkRepresentatives(user.id, top, canReadShared, 4),
    ]);
    const allRefs = [...repsByShelf.values()].flat();
    const resolvedArtwork = await this.resolver.resolveArtworkMembers(
      user.id,
      allRefs,
    );
    const coverByKey = new Map<string, string | null>();
    allRefs.forEach((ref, i) => {
      coverByKey.set(
        `${ref.subjectType}:${ref.subjectId}`,
        resolvedArtwork[i]?.coverFileId ?? null,
      );
    });
    const counts = await Promise.all(
      top.map(async (shelf) => {
        try {
          const page = await this.membership.getUnifiedMembershipPage(
            user.id,
            shelf,
            { limit: 1 },
            undefined,
            undefined,
            canReadShared,
          );
          return page.total;
        } catch {
          return 0;
        }
      }),
    );
    return top.map((shelf, index) => {
      const reps = repsByShelf.get(shelf.id) ?? [];
      const coverFileIds = reps
        .map(
          (ref) =>
            coverByKey.get(`${ref.subjectType}:${ref.subjectId}`) ?? null,
        )
        .filter((id): id is string => id !== null)
        .slice(0, 4);
      return {
        shelf: publicShelves[index]!,
        coverFileIds,
        itemCount: counts[index] ?? 0,
      };
    });
  }

  async listAccessibleDirectory(
    user: AuthUser,
    query: {
      q?: string;
      scope?: ShelfScopeId;
      kind?: ShelfKind;
      visibility?: ShelfVisibility;
      ownedOnly?: boolean;
      hasRules?: boolean;
      mirrorOnly?: boolean;
      sort?: "name" | "updatedAt" | "createdAt";
      order?: "asc" | "desc";
      cursor?: string;
      limit?: number;
    },
  ): Promise<{
    items: ShelfPublic[];
    total: number;
    nextCursor?: string;
  }> {
    let shelves = await this.listAccessible(user, query.scope, {
      ownedOnly: query.ownedOnly,
    });
    if (query.kind) shelves = shelves.filter((s) => s.kind === query.kind);
    if (query.visibility) {
      shelves = shelves.filter((s) => s.visibility === query.visibility);
    }
    if (query.ownedOnly) {
      shelves = shelves.filter((s) => s.ownerUserId === user.id);
    }
    if (query.hasRules !== undefined) {
      shelves = shelves.filter(
        (s) => Boolean(s.membershipExpression) === query.hasRules,
      );
    }
    if (query.q) {
      const needle = query.q.toLowerCase();
      shelves = shelves.filter(
        (s) =>
          s.name.toLowerCase().includes(needle) ||
          (s.description?.toLowerCase().includes(needle) ?? false),
      );
    }
    if (query.mirrorOnly !== undefined && shelves.length > 0) {
      const mirrorRows = await this.db
        .select({ shelfId: schema.shelfMirrors.shelfId })
        .from(schema.shelfMirrors)
        .where(
          inArray(
            schema.shelfMirrors.shelfId,
            shelves.map((s) => s.id),
          ),
        );
      const mirrorSet = new Set(mirrorRows.map((r) => r.shelfId));
      shelves = shelves.filter((s) => mirrorSet.has(s.id) === query.mirrorOnly);
    }
    const dir = query.order === "desc" ? -1 : 1;
    shelves.sort((a, b) => {
      if (query.sort === "updatedAt") {
        return (a.updatedAt.getTime() - b.updatedAt.getTime()) * dir;
      }
      if (query.sort === "createdAt") {
        return (a.createdAt.getTime() - b.createdAt.getTime()) * dir;
      }
      return a.name.localeCompare(b.name) * dir || a.id.localeCompare(b.id);
    });
    const total = shelves.length;
    const offset = query.cursor ? Number(query.cursor) : 0;
    const limit = query.limit ?? total;
    const sliced = limit > 0 ? shelves.slice(offset, offset + limit) : [];
    const items = await this.toPublicMany(user, sliced);
    return {
      items,
      total,
      ...(offset + items.length < total
        ? { nextCursor: String(offset + limit) }
        : {}),
    };
  }

  async listUniverseDirectory(
    user: AuthUser,
    query: { q?: string; cursor?: string; limit: number },
  ) {
    let cursor: { name: string; id: string } | null = null;
    if (query.cursor) {
      try {
        const parsed = JSON.parse(
          Buffer.from(query.cursor, "base64url").toString("utf8"),
        ) as unknown;
        if (
          typeof parsed !== "object" ||
          parsed === null ||
          !("name" in parsed) ||
          !("id" in parsed) ||
          typeof parsed.name !== "string" ||
          typeof parsed.id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            parsed.id,
          )
        )
          throw new Error();
        cursor = { name: parsed.name, id: parsed.id };
      } catch {
        throw new ValidationError("Invalid Universe directory cursor");
      }
    }
    const result = await this.db
      .select({
        shelf: schema.shelves,
        sortName: sql<string>`lower(${schema.shelves.name})`,
      })
      .from(schema.shelves)
      .where(
        and(
          eq(schema.shelves.kind, "universe"),
          or(
            eq(schema.shelves.ownerUserId, user.id),
            and(
              or(
                eq(schema.shelves.visibility, "shared"),
                eq(schema.shelves.visibility, "collaborative"),
              ),
              sql`${user.permissions.has(PERMISSIONS.SHELVES_READ)}`,
            ),
            and(
              eq(schema.shelves.visibility, "collaborative"),
              sql`exists (select 1 from shelf_grants grant_row where grant_row.shelf_id=${schema.shelves.id} and grant_row.user_id=${user.id}::uuid)`,
            ),
            and(
              eq(schema.shelves.visibility, "club"),
              sql`exists (select 1 from club_members member where member.club_id=${schema.shelves.clubId} and member.user_id=${user.id}::uuid)`,
            ),
          ),
          query.q
            ? or(
                ilike(schema.shelves.name, `%${query.q}%`),
                ilike(schema.shelves.description, `%${query.q}%`),
              )
            : undefined,
          cursor
            ? sql`(lower(${schema.shelves.name}),${schema.shelves.id}) > (${cursor.name},${cursor.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(sql`lower(${schema.shelves.name})`, asc(schema.shelves.id))
      .limit(query.limit + 1);
    const hasMore = result.length > query.limit;
    const rows = result.slice(0, query.limit);
    const shelves = await this.toPublicMany(
      user,
      rows.map((row) => row.shelf),
    );
    const last = rows.at(-1);
    return {
      items: shelves,
      nextCursor:
        hasMore && last
          ? Buffer.from(
              JSON.stringify({
                name: last.sortName,
                id: last.shelf.id,
              }),
            ).toString("base64url")
          : null,
    };
  }

  async canView(user: AuthUser, shelf: ShelfRow): Promise<boolean> {
    if (shelf.ownerUserId === user.id) return true;

    if (
      (shelf.visibility === "shared" || shelf.visibility === "collaborative") &&
      user.permissions.has(PERMISSIONS.SHELVES_READ)
    ) {
      return true;
    }

    if (shelf.visibility === "collaborative") {
      return Boolean(
        await this.db.query.shelfGrants.findFirst({
          where: and(
            eq(schema.shelfGrants.shelfId, shelf.id),
            eq(schema.shelfGrants.userId, user.id),
          ),
          columns: { shelfId: true },
        }),
      );
    }

    if (shelf.visibility === "club" && shelf.clubId) {
      return Boolean(await this.clubs.getMembership(shelf.clubId, user.id));
    }

    return false;
  }

  async canEdit(user: AuthUser, shelf: ShelfRow): Promise<boolean> {
    if (shelf.ownerUserId === user.id) return true;

    if (shelf.visibility === "club" && shelf.clubId) {
      const club = await this.clubs.getClub(shelf.clubId);
      return this.clubs.canModerate(user, club);
    }

    if (shelf.visibility !== "collaborative") return false;

    const grant = await this.db.query.shelfGrants.findFirst({
      where: and(
        eq(schema.shelfGrants.shelfId, shelf.id),
        eq(schema.shelfGrants.userId, user.id),
        eq(schema.shelfGrants.canEdit, true),
      ),
    });
    return !!grant;
  }

  private requirePublishPermission(
    user: AuthUser,
    visibility: ShelfVisibility,
  ): void {
    if (
      (visibility === "shared" || visibility === "collaborative") &&
      !user.permissions.has(PERMISSIONS.SHELF_PUBLISH)
    ) {
      throw new ForbiddenError("Cannot publish shared shelf");
    }
  }

  async create(
    user: AuthUser,
    input: {
      kind?: ShelfKind;
      name: string;
      description?: string | null;
      icon?: string;
      scope?: ShelfScopeId;
      visibility?: ShelfVisibility;
      clubId?: string;
      membershipExpression?: ShelfExpression | null;
      sortLevels?: ShelfSortLevel[];
      editors?: string[];
      confirmEmptyEditors?: boolean;
    },
  ) {
    const scope = input.scope ?? "global";
    if (scope === "photos" || scope === "ttrpg") {
      throw new ValidationError("This shelf scope is not available in V1");
    }
    const visibility = input.visibility ?? "private";
    if (visibility === "club") {
      if (!input.clubId)
        throw new ValidationError("Club-scoped Shelf requires a Club");
      const club = await this.clubs.getClub(input.clubId);
      if (!(await this.clubs.canModerate(user, club)))
        throw new ForbiddenError();
    } else {
      if (input.clubId)
        throw new ValidationError("clubId requires Club-scoped visibility");
      this.requirePublishPermission(user, visibility);
    }
    if (input.membershipExpression) {
      validateLibraryFilter(
        input.membershipExpression,
        input.scope ?? "global",
      );
    }

    if (visibility === "collaborative") {
      const editors = input.editors ?? [];
      if (editors.length === 0 && !input.confirmEmptyEditors) {
        throw new ValidationError(
          "Collaborative shelf requires editors or explicit empty confirmation",
        );
      }
    }

    const id = generateId();
    await this.db.insert(schema.shelves).values({
      id,
      ownerUserId: user.id,
      kind: input.kind ?? "basic",
      name: input.name,
      description: input.description ?? null,
      icon: input.icon ?? "books",
      scope: input.scope ?? "global",
      visibility,
      clubId: input.clubId ?? null,
      membershipExpression: input.membershipExpression ?? null,
      sortLevels: input.sortLevels ?? [],
    });

    if (visibility === "collaborative" && input.editors?.length) {
      await this.setEditors(user, id, input.editors);
    }

    return id;
  }

  async previewLibraryView(
    user: AuthUser,
    scope: ShelfScopeId,
    expression: ShelfExpression,
  ) {
    if (scope === "photos" || scope === "ttrpg") {
      throw new ValidationError("This shelf scope is not available in V1");
    }
    validateLibraryFilter(expression, scope);
    return this.evaluator.previewForUser(user.id, scope, expression);
  }

  async createFromLibraryView(
    user: AuthUser,
    input: {
      name: string;
      scope: ShelfScopeId;
      expression: ShelfExpression;
      sortLevels: ShelfSortLevel[];
      mode: "snapshot" | "dynamic";
      visibility?: Exclude<ShelfVisibility, "club">;
    },
  ) {
    validateLibraryFilter(input.expression, input.scope);
    const id = await this.create(user, {
      name: input.name,
      scope: input.scope,
      visibility: input.visibility,
      sortLevels: input.sortLevels,
      membershipExpression: input.mode === "dynamic" ? input.expression : null,
    });
    if (input.mode === "snapshot") {
      try {
        await this.evaluator.snapshotForShelf(
          user.id,
          id,
          input.scope,
          input.expression,
          input.sortLevels,
        );
      } catch (error) {
        await this.db.delete(schema.shelves).where(eq(schema.shelves.id, id));
        throw error;
      }
    }
    return id;
  }

  async createClubScoped(
    user: AuthUser,
    clubId: string,
    input: Omit<Parameters<ShelfService["create"]>[1], "visibility" | "clubId">,
  ) {
    return this.create(user, { ...input, visibility: "club", clubId });
  }

  async listClubShelves(user: AuthUser, clubId: string) {
    await this.clubs.requireView(user, clubId);
    const [governed, linked] = await Promise.all([
      this.db
        .select()
        .from(schema.shelves)
        .where(
          and(
            eq(schema.shelves.clubId, clubId),
            eq(schema.shelves.visibility, "club"),
          ),
        ),
      this.db
        .select({ shelf: schema.shelves })
        .from(schema.clubShelves)
        .innerJoin(
          schema.shelves,
          eq(schema.clubShelves.shelfId, schema.shelves.id),
        )
        .where(eq(schema.clubShelves.clubId, clubId)),
    ]);
    const rows = new Map<string, { shelf: ShelfRow; clubScoped: boolean }>();
    for (const shelf of governed)
      rows.set(shelf.id, { shelf, clubScoped: true });
    for (const { shelf } of linked) {
      if (!rows.has(shelf.id)) {
        rows.set(shelf.id, { shelf, clubScoped: false });
      }
    }
    const visible = await Promise.all(
      [...rows.values()].map(async (entry) =>
        (await this.canView(user, entry.shelf)) ? entry : null,
      ),
    );
    const visibleRows = visible.filter(
      (entry): entry is { shelf: ShelfRow; clubScoped: boolean } =>
        entry !== null,
    );
    const artwork = await this.resolveArtworkFileIds(
      user,
      visibleRows.map(({ shelf }) => shelf),
    );
    return Promise.all(
      visibleRows.map(async ({ shelf, clubScoped }) => ({
        shelf: this.toPublic(shelf, user.id, artwork.get(shelf.id) ?? null),
        clubScoped,
        canManage: await this.canEdit(user, shelf),
      })),
    );
  }

  async associateClubShelf(user: AuthUser, clubId: string, shelfId: string) {
    await this.clubs.requireModerator(user, clubId);
    const shelf = await this.requireView(user, shelfId);
    if (shelf.visibility === "club") {
      throw new ValidationError(
        "Club-scoped Shelves are governed by their Club and cannot be linked elsewhere",
      );
    }
    await this.db
      .insert(schema.clubShelves)
      .values({ clubId, shelfId, createdByUserId: user.id })
      .onConflictDoNothing();
  }

  async disassociateClubShelf(user: AuthUser, clubId: string, shelfId: string) {
    await this.clubs.requireModerator(user, clubId);
    const shelf = await this.getShelf(shelfId);
    if (shelf.visibility === "club" && shelf.clubId === clubId) {
      throw new ValidationError(
        "Change Club-scoped Shelf visibility from its Shelf settings",
      );
    }
    await this.db
      .delete(schema.clubShelves)
      .where(
        and(
          eq(schema.clubShelves.clubId, clubId),
          eq(schema.clubShelves.shelfId, shelfId),
        ),
      );
  }

  async update(
    user: AuthUser,
    shelfId: string,
    input: Partial<{
      kind: ShelfKind;
      name: string;
      description: string | null;
      icon: string;
      scope: ShelfScopeId;
      visibility: ShelfVisibility;
      clubId: string | null;
      membershipExpression: ShelfExpression | null;
      sortLevels: ShelfSortLevel[];
      editors: string[];
      confirmEmptyEditors: boolean;
      scopeChange: ShelfScopeChangeInput;
    }>,
  ) {
    const shelf = await this.getShelf(shelfId);
    if (!(await this.canEdit(user, shelf))) throw new ForbiddenError();
    if (await this.isMirror(shelfId)) {
      const allowedMirrorFields = new Set(["name", "description", "icon"]);
      const attempted = Object.keys(input).filter(
        (key) => input[key as keyof typeof input] !== undefined,
      );
      if (attempted.some((key) => !allowedMirrorFields.has(key))) {
        throw new ValidationError(
          "A Live Mirror only supports local name, description, icon, and artwork overrides",
        );
      }
    }

    const effectiveExpression =
      input.membershipExpression !== undefined
        ? input.membershipExpression
        : shelf.membershipExpression;
    if (effectiveExpression) {
      const parsed = shelfExpressionSchemaExport.safeParse(effectiveExpression);
      if (!parsed.success) {
        throw new ValidationError("The existing Shelf rule is invalid");
      }
      validateLibraryFilter(
        parsed.data,
        input.scope ?? (shelf.scope as ShelfScopeId),
      );
    }

    const nextVisibility = input.visibility ?? shelf.visibility;
    let nextClubId = shelf.clubId;
    if (nextVisibility === "club") {
      nextClubId = input.clubId ?? shelf.clubId;
      if (!nextClubId)
        throw new ValidationError("Club-scoped Shelf requires a Club");
      if (nextClubId !== shelf.clubId && user.id !== shelf.ownerUserId) {
        throw new ForbiddenError("Only the Shelf owner can change its Club");
      }
      const club = await this.clubs.getClub(nextClubId);
      if (!(await this.clubs.canModerate(user, club)))
        throw new ForbiddenError();
    } else {
      if (shelf.visibility === "club" && user.id !== shelf.ownerUserId) {
        const club = shelf.clubId
          ? await this.clubs.getClub(shelf.clubId)
          : null;
        if (!club || !(await this.clubs.canAdmin(user, club))) {
          throw new ForbiddenError(
            "Only the Shelf owner or Club owner can change Club visibility",
          );
        }
      }
      if (input.clubId)
        throw new ValidationError("clubId requires Club-scoped visibility");
      nextClubId = null;
      if (input.visibility)
        this.requirePublishPermission(user, input.visibility);
    }

    if (
      input.visibility === "collaborative" ||
      (input.visibility === undefined && shelf.visibility === "collaborative")
    ) {
      if (nextVisibility === "collaborative" && input.editors !== undefined) {
        if (input.editors.length === 0 && !input.confirmEmptyEditors) {
          throw new ValidationError(
            "Collaborative shelf requires editors or explicit empty confirmation",
          );
        }
      }
    }

    if (input.scope && input.scope !== shelf.scope) {
      if (input.scope === "photos" || input.scope === "ttrpg") {
        throw new ValidationError("This shelf scope is not available in V1");
      }
      await this.handleScopeChange(user, shelf, input.scope, input.scopeChange);
    }

    const {
      editors,
      confirmEmptyEditors,
      scopeChange,
      scope,
      clubId,
      ...shelfPatch
    } = input;
    void confirmEmptyEditors;
    void scopeChange;

    if (Object.keys(shelfPatch).length > 0 || clubId !== undefined || scope) {
      await this.db
        .update(schema.shelves)
        .set({
          ...shelfPatch,
          ...(input.visibility !== undefined || clubId !== undefined
            ? { clubId: nextClubId }
            : {}),
          ...(scope ? { scope } : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.shelves.id, shelfId));
    }

    if (editors !== undefined && shelf.ownerUserId === user.id) {
      await this.setEditors(user, shelfId, editors);
    }
  }

  private async handleScopeChange(
    user: AuthUser,
    shelf: ShelfRow,
    newScope: ShelfScopeId,
    scopeChange?: ShelfScopeChangeInput,
  ) {
    if (shelf.ownerUserId !== user.id) {
      throw new ForbiddenError("Only owner can change scope");
    }

    const incompatible = await this.membership.listIncompatibleManualItems(
      shelf.id,
      newScope,
      subjectTypesForShelfScope(newScope),
    );

    if (incompatible.length === 0) return;

    if (!scopeChange?.confirm || !scopeChange.removeIncompatibleManualItems) {
      throw new ValidationError("Scope change has incompatible manual items", {
        incompatibleItems: incompatible,
      });
    }

    await this.membership.removeIncompatibleManualItems(
      shelf.id,
      subjectTypesForShelfScope(newScope),
    );

    if (scopeChange.pruneIncompatibleExclusions) {
      await this.membership.pruneIncompatibleExclusions(
        shelf.id,
        subjectTypesForShelfScope(newScope),
      );
    }
  }

  async previewScopeChange(shelfId: string, newScope: ShelfScopeId) {
    return this.membership.listIncompatibleManualItems(
      shelfId,
      newScope,
      subjectTypesForShelfScope(newScope),
    );
  }

  async toPublicMany(user: AuthUser, shelves: ShelfRow[]) {
    const [artwork, mirrors] = await Promise.all([
      this.resolveArtworkFileIds(user, shelves),
      this.resolveMirrorInfoMap(user, shelves),
    ]);
    return shelves.map((shelf) =>
      this.toPublic(
        shelf,
        user.id,
        artwork.get(shelf.id) ?? null,
        mirrors.get(shelf.id) ?? null,
      ),
    );
  }

  toPublic(
    shelf: ShelfRow,
    viewerUserId: string,
    resolvedArtworkFileId?: string | null,
    mirror?: ShelfMirrorInfo | null,
  ): ShelfPublic {
    const sortLevels = (shelf.sortLevels ?? []) as ShelfSortLevel[];
    const membershipExpression =
      shelf.membershipExpression &&
      isShelfExpression(shelf.membershipExpression)
        ? shelf.membershipExpression
        : undefined;

    return {
      id: shelf.id,
      kind: shelf.kind === "universe" ? "universe" : "basic",
      name: shelf.name,
      description: shelf.description,
      icon: shelf.icon,
      artworkMode: shelf.artworkMode as ShelfArtworkMode,
      artworkFileId:
        resolvedArtworkFileId === undefined ? null : resolvedArtworkFileId,
      scope: shelf.scope as ShelfScopeId,
      visibility: shelf.visibility as ShelfVisibility,
      clubId: shelf.clubId,
      membershipExpression,
      sortLevels,
      ownerUserId: shelf.ownerUserId,
      isOwner: shelf.ownerUserId === viewerUserId,
      ...(mirror ? { mirror } : {}),
      createdAt: shelf.createdAt.toISOString(),
      updatedAt: shelf.updatedAt.toISOString(),
    };
  }

  private async isMirror(shelfId: string): Promise<boolean> {
    const row = await this.db.query.shelfMirrors.findFirst({
      where: eq(schema.shelfMirrors.shelfId, shelfId),
      columns: { shelfId: true },
    });
    return Boolean(row);
  }

  private async resolveMirrorInfoMap(
    user: AuthUser,
    shelves: ShelfRow[],
  ): Promise<Map<string, ShelfMirrorInfo>> {
    const map = new Map<string, ShelfMirrorInfo>();
    if (!shelves.length) return map;
    const mirrorRows = await this.db
      .select()
      .from(schema.shelfMirrors)
      .where(
        inArray(
          schema.shelfMirrors.shelfId,
          shelves.map((s) => s.id),
        ),
      );
    if (!mirrorRows.length) return map;
    const sourceIds = [
      ...new Set(
        mirrorRows
          .map((row) => row.sourceShelfId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const sourceShelves = sourceIds.length
      ? await this.db
          .select()
          .from(schema.shelves)
          .where(inArray(schema.shelves.id, sourceIds))
      : [];
    const sourceById = new Map(sourceShelves.map((s) => [s.id, s]));
    const viewableSourceIds = new Set<string>();
    for (const source of sourceShelves) {
      if (await this.canView(user, source)) viewableSourceIds.add(source.id);
    }
    for (const row of mirrorRows) {
      const source = row.sourceShelfId
        ? sourceById.get(row.sourceShelfId)
        : undefined;
      const available = Boolean(source && viewableSourceIds.has(source.id));
      map.set(row.shelfId, {
        sourceShelfId: available ? row.sourceShelfId : null,
        sourceAvailable: available,
        sourceName: available && source ? source.name : null,
      });
    }
    return map;
  }

  async createMirror(
    user: AuthUser,
    sourceShelfId: string,
    rawInput: unknown,
  ): Promise<{ id: string }> {
    const input = createShelfMirrorSchema.parse(rawInput ?? {});
    const source = await this.requireView(user, sourceShelfId);
    if (await this.isMirror(source.id)) {
      throw new ValidationError("Cannot create a mirror of another mirror");
    }
    if (input.parentShelfId) {
      const parent = await this.getShelf(input.parentShelfId);
      if (!(await this.canEdit(user, parent))) throw new ForbiddenError();
      if (await this.isMirror(parent.id)) {
        throw new ValidationError("A Live Mirror cannot have child shelves");
      }
    }
    const mirrorId = generateId();
    await this.db.transaction(async (tx) => {
      await lockShelfHierarchy(tx);
      const now = new Date();
      await tx.insert(schema.shelves).values({
        id: mirrorId,
        ownerUserId: user.id,
        kind: source.kind,
        name: input.name ?? source.name,
        description: input.description ?? null,
        icon: source.icon,
        artworkMode: "automatic",
        scope: source.scope,
        visibility: "private",
        clubId: null,
        membershipExpression: null,
        sortLevels: source.sortLevels,
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(schema.shelfMirrors).values({
        shelfId: mirrorId,
        sourceShelfId: source.id,
        createdAt: now,
      });
      if (input.parentShelfId) {
        const maxDepth = (await this.applicationConfig.getConfig(tx)).general
          .shelfNestingLimit;
        await validateShelfRelationship(
          tx,
          input.parentShelfId,
          mirrorId,
          maxDepth,
        );
        const [row] = await tx
          .select({
            maxOrder: sql<number>`coalesce(max(${schema.shelfRelationships.sortOrder}), -1)`,
          })
          .from(schema.shelfRelationships)
          .where(
            eq(schema.shelfRelationships.parentShelfId, input.parentShelfId),
          );
        await tx.insert(schema.shelfRelationships).values({
          parentShelfId: input.parentShelfId,
          childShelfId: mirrorId,
          sortOrder: (row?.maxOrder ?? -1) + 1,
        });
      }
    });
    return { id: mirrorId };
  }

  async convertMirrorToClone(
    user: AuthUser,
    mirrorShelfId: string,
    rawOptions: unknown,
  ) {
    const options = convertMirrorToCloneSchema.parse(rawOptions ?? {});
    const mirrorShelf = await this.getShelf(mirrorShelfId);
    if (!(await this.canEdit(user, mirrorShelf))) throw new ForbiddenError();
    const mirrorRow = await this.db.query.shelfMirrors.findFirst({
      where: eq(schema.shelfMirrors.shelfId, mirrorShelfId),
    });
    if (!mirrorRow) {
      throw new ValidationError("This shelf is not a Live Mirror");
    }
    if (!mirrorRow.sourceShelfId) {
      throw new ValidationError(
        "The source shelf is no longer available to clone",
      );
    }
    const result = await this.clone(user, mirrorRow.sourceShelfId, {
      name: options.name ?? mirrorShelf.name,
      includeDescendants: options.includeDescendants,
      copyOrders: options.copyOrders,
      preserveAppearance: options.preserveAppearance,
    });
    if (options.deleteMirror) {
      await this.delete(user, mirrorShelfId);
    }
    return result;
  }

  async getShelf(shelfId: string) {
    const shelf = await this.db.query.shelves.findFirst({
      where: eq(schema.shelves.id, shelfId),
    });
    if (!shelf) throw new NotFoundError("Shelf not found");
    return shelf;
  }

  async requireView(user: AuthUser, shelfId: string) {
    const shelf = await this.getShelf(shelfId);
    if (!(await this.canView(user, shelf))) throw new ForbiddenError();
    return shelf;
  }

  async delete(user: AuthUser, shelfId: string) {
    const shelf = await this.getShelf(shelfId);
    if (!(await this.canEdit(user, shelf))) throw new ForbiddenError();
    await this.db.transaction(async (tx) => {
      await lockShelfHierarchy(tx);
      await tx.delete(schema.shelves).where(eq(schema.shelves.id, shelfId));
    });
  }

  async listHierarchy(
    user: AuthUser,
    shelfId: string,
  ): Promise<ShelfHierarchy> {
    await this.requireView(user, shelfId);
    const [parents, children] = await Promise.all([
      this.db
        .select({
          shelf: schema.shelves,
          sortOrder: schema.shelfRelationships.sortOrder,
        })
        .from(schema.shelfRelationships)
        .innerJoin(
          schema.shelves,
          eq(schema.shelfRelationships.parentShelfId, schema.shelves.id),
        )
        .where(eq(schema.shelfRelationships.childShelfId, shelfId))
        .orderBy(
          asc(schema.shelfRelationships.sortOrder),
          asc(schema.shelves.name),
        ),
      this.db
        .select({
          shelf: schema.shelves,
          sortOrder: schema.shelfRelationships.sortOrder,
        })
        .from(schema.shelfRelationships)
        .innerJoin(
          schema.shelves,
          eq(schema.shelfRelationships.childShelfId, schema.shelves.id),
        )
        .where(eq(schema.shelfRelationships.parentShelfId, shelfId))
        .orderBy(
          asc(schema.shelfRelationships.sortOrder),
          asc(schema.shelves.name),
        ),
    ]);
    const [visibleParents, visibleChildren] = await Promise.all(
      [parents, children].map(async (rows) =>
        Promise.all(
          rows.map(async (entry) =>
            (await this.canView(user, entry.shelf)) ? entry : null,
          ),
        ).then((entries) => entries.filter((entry) => entry !== null)),
      ),
    );
    const hierarchyShelves = [
      ...visibleParents.map(({ shelf }) => shelf),
      ...visibleChildren.map(({ shelf }) => shelf),
    ];
    const artwork = await this.resolveArtworkFileIds(user, hierarchyShelves);
    return {
      parents: visibleParents.map(({ shelf: row }, sortOrder) => ({
        shelf: this.toPublic(row, user.id, artwork.get(row.id) ?? null),
        sortOrder,
      })),
      children: visibleChildren.map(({ shelf: row }, sortOrder) => ({
        shelf: this.toPublic(row, user.id, artwork.get(row.id) ?? null),
        sortOrder,
      })),
    };
  }

  async listHierarchyCandidates(user: AuthUser, shelfId: string) {
    const parent = await this.requireView(user, shelfId);
    if (!(await this.canEdit(user, parent))) throw new ForbiddenError();
    if (await this.isMirror(shelfId)) return [];
    const currentChildren = await this.db
      .select({ id: schema.shelfRelationships.childShelfId })
      .from(schema.shelfRelationships)
      .where(eq(schema.shelfRelationships.parentShelfId, shelfId));
    const excluded = new Set([shelfId, ...currentChildren.map(({ id }) => id)]);
    const candidates = (await this.listAccessible(user)).filter(
      (candidate) => !excluded.has(candidate.id),
    );
    const collaborativeIds = candidates
      .filter((candidate) => candidate.visibility === "collaborative")
      .map((candidate) => candidate.id);
    const grants = collaborativeIds.length
      ? await this.db
          .select({ shelfId: schema.shelfGrants.shelfId })
          .from(schema.shelfGrants)
          .where(
            and(
              eq(schema.shelfGrants.userId, user.id),
              eq(schema.shelfGrants.canEdit, true),
              inArray(schema.shelfGrants.shelfId, collaborativeIds),
            ),
          )
      : [];
    const editableIds = new Set(grants.map((grant) => grant.shelfId));
    const editableClubShelves = new Set(
      (
        await Promise.all(
          candidates
            .filter((candidate) => candidate.visibility === "club")
            .map(async (candidate) =>
              (await this.canEdit(user, candidate)) ? candidate.id : null,
            ),
        )
      ).filter((id): id is string => id !== null),
    );
    const editableCandidates = candidates.filter(
      (candidate) =>
        candidate.ownerUserId === user.id ||
        editableIds.has(candidate.id) ||
        editableClubShelves.has(candidate.id),
    );
    return this.toPublicMany(user, editableCandidates);
  }

  async attachChild(
    user: AuthUser,
    parentShelfId: string,
    childShelfId: string,
  ) {
    const { parent, child } = await this.requireEditableRelationshipEndpoints(
      user,
      parentShelfId,
      childShelfId,
    );
    if (parent.id === child.id)
      throw new ValidationError("A Shelf cannot be its own child");
    if (await this.isMirror(parent.id)) {
      throw new ValidationError("A Live Mirror cannot have child shelves");
    }
    await this.db.transaction(async (tx) => {
      await lockShelfHierarchy(tx);
      const alreadyConnected = await tx.query.shelfRelationships.findFirst({
        where: and(
          eq(schema.shelfRelationships.parentShelfId, parent.id),
          eq(schema.shelfRelationships.childShelfId, child.id),
        ),
      });
      if (alreadyConnected) return;
      const maxDepth = (await this.applicationConfig.getConfig(tx)).general
        .shelfNestingLimit;
      await validateShelfRelationship(tx, parent.id, child.id, maxDepth);
      const [row] = await tx
        .select({
          maxOrder: sql<number>`coalesce(max(${schema.shelfRelationships.sortOrder}), -1)`,
        })
        .from(schema.shelfRelationships)
        .where(eq(schema.shelfRelationships.parentShelfId, parent.id));
      await tx
        .insert(schema.shelfRelationships)
        .values({
          parentShelfId: parent.id,
          childShelfId: child.id,
          sortOrder: (row?.maxOrder ?? -1) + 1,
        })
        .onConflictDoNothing();
    });
  }

  async detachChild(
    user: AuthUser,
    parentShelfId: string,
    childShelfId: string,
  ) {
    await this.requireEditableRelationshipEndpoints(
      user,
      parentShelfId,
      childShelfId,
    );
    await this.db.transaction(async (tx) => {
      await lockShelfHierarchy(tx);
      await tx
        .delete(schema.shelfRelationships)
        .where(
          and(
            eq(schema.shelfRelationships.parentShelfId, parentShelfId),
            eq(schema.shelfRelationships.childShelfId, childShelfId),
          ),
        );
    });
  }

  async moveChild(
    user: AuthUser,
    parentShelfId: string,
    childShelfId: string,
    targetParentShelfId: string,
  ) {
    const source = await this.requireEditableRelationshipEndpoints(
      user,
      parentShelfId,
      childShelfId,
    );
    const target = await this.requireEditableRelationshipEndpoints(
      user,
      targetParentShelfId,
      childShelfId,
    );
    if (await this.isMirror(target.parent.id)) {
      throw new ValidationError("A Live Mirror cannot have child shelves");
    }
    if (target.parent.id === source.parent.id) return;
    await this.db.transaction(async (tx) => {
      await lockShelfHierarchy(tx);
      const [existing] = await tx
        .delete(schema.shelfRelationships)
        .where(
          and(
            eq(schema.shelfRelationships.parentShelfId, source.parent.id),
            eq(schema.shelfRelationships.childShelfId, source.child.id),
          ),
        )
        .returning({ parentShelfId: schema.shelfRelationships.parentShelfId });
      if (!existing) throw new NotFoundError("Shelf relationship not found");
      const alreadyConnected = await tx.query.shelfRelationships.findFirst({
        where: and(
          eq(schema.shelfRelationships.parentShelfId, target.parent.id),
          eq(schema.shelfRelationships.childShelfId, target.child.id),
        ),
      });
      if (alreadyConnected) return;
      const maxDepth = (await this.applicationConfig.getConfig(tx)).general
        .shelfNestingLimit;
      await validateShelfRelationship(
        tx,
        target.parent.id,
        target.child.id,
        maxDepth,
      );
      const [row] = await tx
        .select({
          maxOrder: sql<number>`coalesce(max(${schema.shelfRelationships.sortOrder}), -1)`,
        })
        .from(schema.shelfRelationships)
        .where(eq(schema.shelfRelationships.parentShelfId, target.parent.id));
      await tx
        .insert(schema.shelfRelationships)
        .values({
          parentShelfId: target.parent.id,
          childShelfId: target.child.id,
          sortOrder: (row?.maxOrder ?? -1) + 1,
        })
        .onConflictDoNothing();
    });
  }

  async reorderChildren(
    user: AuthUser,
    parentShelfId: string,
    children: { shelfId: string; sortOrder: number }[],
  ) {
    const parent = await this.getShelf(parentShelfId);
    if (!(await this.canEdit(user, parent))) throw new ForbiddenError();
    if (
      new Set(children.map((child) => child.shelfId)).size !==
        children.length ||
      new Set(children.map((child) => child.sortOrder)).size !== children.length
    ) {
      throw new ValidationError(
        "Child ordering must not contain duplicate shelves or positions",
      );
    }
    await this.db.transaction(async (tx) => {
      await lockShelfHierarchy(tx);
      const actual = await tx
        .select({
          childShelfId: schema.shelfRelationships.childShelfId,
          shelf: schema.shelves,
        })
        .from(schema.shelfRelationships)
        .innerJoin(
          schema.shelves,
          eq(schema.shelfRelationships.childShelfId, schema.shelves.id),
        )
        .where(eq(schema.shelfRelationships.parentShelfId, parentShelfId));
      const visibleIds: string[] = [];
      for (const row of actual) {
        if (await this.canView(user, row.shelf)) {
          if (!(await this.canEdit(user, row.shelf)))
            throw new ForbiddenError();
          visibleIds.push(row.childShelfId);
        }
      }
      const actualIds = new Set(visibleIds);
      if (
        actualIds.size !== children.length ||
        children.some(({ shelfId }) => !actualIds.has(shelfId))
      ) {
        throw new ValidationError(
          "Ordering must include every direct child exactly once",
        );
      }
      for (const child of children) {
        await tx
          .update(schema.shelfRelationships)
          .set({ sortOrder: child.sortOrder })
          .where(
            and(
              eq(schema.shelfRelationships.parentShelfId, parentShelfId),
              eq(schema.shelfRelationships.childShelfId, child.shelfId),
            ),
          );
      }
    });
  }

  private async requireEditableRelationshipEndpoints(
    user: AuthUser,
    parentShelfId: string,
    childShelfId: string,
  ) {
    const parent = await this.getShelf(parentShelfId);
    const child = await this.getShelf(childShelfId);
    if (
      !(await this.canEdit(user, parent)) ||
      !(await this.canEdit(user, child))
    )
      throw new ForbiddenError();
    return { parent, child };
  }

  private async nextSortOrder(shelfId: string): Promise<number> {
    const [row] = await this.db
      .select({
        maxOrder: sql<number>`coalesce(max(${schema.shelfItems.sortOrder}), -1)`,
      })
      .from(schema.shelfItems)
      .where(eq(schema.shelfItems.shelfId, shelfId));
    return (row?.maxOrder ?? -1) + 1;
  }

  async addItem(
    user: AuthUser,
    shelfId: string,
    subjectType: string,
    subjectId: string,
  ) {
    const shelf = await this.getShelf(shelfId);
    if (!(await this.canEdit(user, shelf))) throw new ForbiddenError();
    if (await this.isMirror(shelfId)) {
      throw new ValidationError("A Live Mirror is read-only");
    }

    if (!isSubjectEligibleForScope(subjectType, shelf.scope as ShelfScopeId)) {
      throw new ValidationError("Item not eligible for shelf scope");
    }
    await this.requireAccessibleSubject(user.id, subjectType, subjectId);

    const sortOrder = await this.nextSortOrder(shelfId);
    await this.db.transaction(async (tx) => {
      await tx
        .insert(schema.shelfItems)
        .values({ shelfId, subjectType, subjectId, sortOrder })
        .onConflictDoNothing();

      await tx
        .delete(schema.shelfExcludedItems)
        .where(
          and(
            eq(schema.shelfExcludedItems.shelfId, shelfId),
            eq(schema.shelfExcludedItems.subjectType, subjectType),
            eq(schema.shelfExcludedItems.subjectId, subjectId),
          ),
        );
    });
  }

  async removeItem(
    user: AuthUser,
    shelfId: string,
    subjectType: string,
    subjectId: string,
  ) {
    const shelf = await this.getShelf(shelfId);
    if (!(await this.canEdit(user, shelf))) throw new ForbiddenError();
    if (await this.isMirror(shelfId)) {
      throw new ValidationError("A Live Mirror is read-only");
    }

    const isManual = await this.membership.isManuallyMember(
      shelfId,
      subjectType,
      subjectId,
    );
    let isRuleMember = false;
    let isInheritedMember = false;
    if (!isManual) {
      await this.requireAccessibleSubject(user.id, subjectType, subjectId);
    }
    const existingMembership = (
      await this.membership.getUnifiedMembershipPage(
        user.id,
        shelf,
        { limit: 1 },
        undefined,
        [{ subjectType, subjectId }],
        user.permissions.has(PERMISSIONS.SHELVES_READ),
      )
    ).items[0];
    if (existingMembership) {
      isRuleMember = existingMembership.membershipSources.includes("rule");
      isInheritedMember =
        existingMembership.membershipSources.includes("inherited");
    }

    if (!isManual && !isRuleMember && !isInheritedMember) return;
    await this.db.transaction(async (tx) => {
      if (isManual) {
        await tx
          .delete(schema.shelfItems)
          .where(
            and(
              eq(schema.shelfItems.shelfId, shelfId),
              eq(schema.shelfItems.subjectType, subjectType),
              eq(schema.shelfItems.subjectId, subjectId),
            ),
          );
      }
      if (shelf.membershipExpression || isInheritedMember) {
        await tx
          .insert(schema.shelfExcludedItems)
          .values({ shelfId, subjectType, subjectId })
          .onConflictDoNothing();
      }
    });
  }

  async mutateItemsBulk(
    user: AuthUser,
    shelfId: string,
    action: "add" | "remove" | "exclude",
    subjects: Array<{ subjectType: string; subjectId: string }>,
  ) {
    const shelf = await this.getShelf(shelfId);
    if (!(await this.canEdit(user, shelf))) throw new ForbiddenError();
    if (await this.isMirror(shelfId)) {
      throw new ValidationError("A Live Mirror is read-only");
    }
    if (subjects.length === 0 || subjects.length > 100) {
      throw new ValidationError("Bulk Shelf actions accept 1 to 100 items");
    }
    const unique = new Set(
      subjects.map((item) => `${item.subjectType}:${item.subjectId}`),
    );
    if (unique.size !== subjects.length) {
      throw new ValidationError("Bulk Shelf items must not contain duplicates");
    }
    if (
      action === "add" &&
      subjects.some(
        ({ subjectType }) =>
          !isSubjectEligibleForScope(subjectType, shelf.scope as ShelfScopeId),
      )
    ) {
      throw new ValidationError("Item not eligible for shelf scope");
    }

    const { rows: manualRows } = await this.db.$client.query<{
      subject_type: string;
      subject_id: string;
    }>(
      `SELECT subject_type, subject_id FROM shelf_items
       WHERE shelf_id=$1::uuid
         AND (subject_type, subject_id) IN (
           SELECT * FROM unnest($2::text[], $3::text[])
         )`,
      [
        shelfId,
        subjects.map((item) => item.subjectType),
        subjects.map((item) => item.subjectId),
      ],
    );
    const manual = new Set(
      manualRows.map((row) => `${row.subject_type}:${row.subject_id}`),
    );
    const subjectsRequiringAccess =
      action === "add" || action === "exclude"
        ? subjects
        : subjects.filter(
            (item) => !manual.has(`${item.subjectType}:${item.subjectId}`),
          );
    if (subjectsRequiringAccess.length > 0) {
      await this.requireAccessibleSubjects(user.id, subjectsRequiringAccess);
    }

    const current =
      action === "remove"
        ? await this.membership.getUnifiedMembershipPage(
            user.id,
            shelf,
            { limit: subjects.length },
            undefined,
            subjects,
            user.permissions.has(PERMISSIONS.SHELVES_READ),
          )
        : undefined;
    const effective = new Map(
      (current?.items ?? []).map((item) => [
        `${item.subjectType}:${item.subjectId}`,
        item.membershipSources,
      ]),
    );
    const groups = new Map<string, string[]>();
    for (const item of subjects) {
      const ids = groups.get(item.subjectType) ?? [];
      ids.push(item.subjectId);
      groups.set(item.subjectType, ids);
    }
    const exclusionsToAdd =
      action === "exclude"
        ? subjects
        : action === "remove"
          ? subjects.filter((item) => {
              const sources = effective.get(
                `${item.subjectType}:${item.subjectId}`,
              );
              return (
                !!sources &&
                (shelf.membershipExpression !== null ||
                  sources.includes("rule") ||
                  sources.includes("inherited"))
              );
            })
          : [];

    await this.db.transaction(async (tx) => {
      if (action === "add") {
        const start = await this.nextSortOrder(shelfId);
        await tx
          .insert(schema.shelfItems)
          .values(
            subjects.map((item, index) => ({
              shelfId,
              subjectType: item.subjectType,
              subjectId: item.subjectId,
              sortOrder: start + index,
            })),
          )
          .onConflictDoNothing();
      } else {
        for (const [subjectType, ids] of groups) {
          await tx
            .delete(schema.shelfItems)
            .where(
              and(
                eq(schema.shelfItems.shelfId, shelfId),
                eq(schema.shelfItems.subjectType, subjectType),
                inArray(schema.shelfItems.subjectId, ids),
              ),
            );
        }
      }

      if (action === "add") {
        for (const [subjectType, ids] of groups) {
          await tx
            .delete(schema.shelfExcludedItems)
            .where(
              and(
                eq(schema.shelfExcludedItems.shelfId, shelfId),
                eq(schema.shelfExcludedItems.subjectType, subjectType),
                inArray(schema.shelfExcludedItems.subjectId, ids),
              ),
            );
        }
      } else if (exclusionsToAdd.length > 0) {
        await tx
          .insert(schema.shelfExcludedItems)
          .values(
            exclusionsToAdd.map((item) => ({
              shelfId,
              subjectType: item.subjectType,
              subjectId: item.subjectId,
            })),
          )
          .onConflictDoNothing();
      }
    });
  }

  async listItems(
    user: AuthUser,
    shelfId: string,
    source?: ShelfMembershipFilter,
  ) {
    const shelf = await this.requireView(user, shelfId);
    const members = await this.membership.getUnifiedMembership(
      user.id,
      shelf,
      source,
      user.permissions.has(PERMISSIONS.SHELVES_READ),
    );
    return members;
  }

  async listItemsPage(
    user: AuthUser,
    shelfId: string,
    query: { cursor?: string; limit?: number },
    source?: ShelfMembershipFilter,
  ): Promise<ShelfItemsPage> {
    const shelf = await this.requireView(user, shelfId);
    const page = await this.membership.getUnifiedMembershipPage(
      user.id,
      shelf,
      { cursor: query.cursor, limit: query.limit ?? 50 },
      source,
      undefined,
      user.permissions.has(PERMISSIONS.SHELVES_READ),
    );
    return {
      items: page.items.map((member) => this.toItemRef(member)),
      total: page.total,
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    };
  }

  async resolveWorkSummariesForUser(
    userId: string,
    refs: Array<{ subjectType: string; subjectId: string }>,
  ): Promise<Map<string, ShelfWorkSummary>> {
    if (!refs.length) return new Map();
    const byKey = new Map<string, ShelfWorkSummary>();

    // Fast lightweight path for books (avoids full BookListItem 10-table hydration on overview rows)
    const bookIds = [
      ...new Set(
        refs.filter((r) => r.subjectType === "book").map((r) => r.subjectId),
      ),
    ];
    const otherRefs = refs.filter((r) => r.subjectType !== "book");

    if (bookIds.length) {
      const accessibleBookIds = [
        ...(await this.accessibleSubjectIdsForUser(userId, "book", bookIds)),
      ];
      if (accessibleBookIds.length) {
        const [bookRows, authorRows] = await Promise.all([
          this.db
            .select({
              id: schema.books.id,
              slug: schema.books.slug,
              title: schema.books.title,
              coverFileId: schema.books.coverFileId,
            })
            .from(schema.books)
            .where(inArray(schema.books.id, accessibleBookIds)),
          this.db
            .select({
              bookId: schema.bookAuthors.bookId,
              name: schema.bookAuthors.name,
            })
            .from(schema.bookAuthors)
            .where(inArray(schema.bookAuthors.bookId, accessibleBookIds)),
        ]);
        const authorsByBook = new Map<string, string[]>();
        for (const row of authorRows) {
          const list = authorsByBook.get(row.bookId) ?? [];
          list.push(row.name);
          authorsByBook.set(row.bookId, list);
        }
        for (const b of bookRows) {
          byKey.set(`book:${b.id}`, {
            subjectType: "book",
            subjectId: b.id,
            title: b.title,
            coverFileId: b.coverFileId ?? null,
            slug: b.slug,
            creatorNames: authorsByBook.get(b.id) ?? [],
            href: `/books/${b.slug}`,
          });
        }
      }
    }

    if (otherRefs.length) {
      const now = new Date();
      const members = otherRefs.map((ref, index) => ({
        subjectType: ref.subjectType,
        subjectId: ref.subjectId,
        sortOrder: index,
        addedAt: now,
        membershipSources: ["manual"] as ShelfMembershipSource[],
      }));
      const resolved = await this.resolver.resolveMembers(userId, members);
      for (const item of resolved) {
        if (item.work) {
          const w = item.work;
          const creatorNames =
            "creatorNames" in w
              ? w.creatorNames
              : "authors" in w && Array.isArray(w.authors)
                ? w.authors.map((a) => (typeof a === "string" ? a : String(a)))
                : undefined;
          const href =
            "href" in w && w.href
              ? w.href
              : item.subjectType === "movie"
                ? `/movies/${w.slug ?? item.subjectId}`
                : `/${item.subjectType}/${w.slug ?? item.subjectId}`;
          byKey.set(`${item.subjectType}:${item.subjectId}`, {
            subjectType: item.subjectType,
            subjectId: item.subjectId,
            title: w.title,
            coverFileId: w.coverFileId ?? null,
            slug: w.slug ?? null,
            creatorNames,
            href,
          });
        }
      }
    }
    return byKey;
  }

  async listResolvedItemsPage(
    user: AuthUser,
    shelfId: string,
    query: { cursor?: string; limit?: number },
    source?: ShelfMembershipFilter,
  ) {
    const shelf = await this.requireView(user, shelfId);
    const page = await this.membership.getUnifiedMembershipPage(
      user.id,
      shelf,
      { cursor: query.cursor, limit: query.limit ?? 24 },
      source,
      undefined,
      user.permissions.has(PERMISSIONS.SHELVES_READ),
    );
    const resolved = await this.resolver.resolveMembers(user.id, page.items);
    return {
      shelf,
      items: resolved,
      total: page.total,
      nextCursor: page.nextCursor,
    };
  }

  toItemRef(member: {
    subjectType: string;
    subjectId: string;
    sortOrder: number;
    addedAt: Date;
    membershipSources: ShelfMembershipSource[];
  }): ShelfItemRef {
    return {
      subjectType: member.subjectType,
      subjectId: member.subjectId,
      sortOrder: member.sortOrder,
      addedAt: member.addedAt.toISOString(),
      membershipSources: member.membershipSources,
    };
  }

  async getShelfDetailForUser(
    user: AuthUser,
    shelfId: string,
    source?: ShelfMembershipFilter,
    pageQuery?: { cursor?: string; limit: number },
  ): Promise<ShelfDetail> {
    const shelf = await this.requireView(user, shelfId);
    const page = pageQuery
      ? await this.membership.getUnifiedMembershipPage(
          user.id,
          shelf,
          pageQuery,
          source,
          undefined,
          user.permissions.has(PERMISSIONS.SHELVES_READ),
        )
      : undefined;
    const members = page
      ? page.items
      : await this.membership.getUnifiedMembership(
          user.id,
          shelf,
          source,
          user.permissions.has(PERMISSIONS.SHELVES_READ),
        );

    const resolved = await this.resolver.resolveMembers(user.id, members);
    const sortLevels = (shelf.sortLevels ?? []) as ShelfSortLevel[];
    const sortable: SortableShelfMember[] = resolved.map((r, i) => ({
      ...members[i]!,
      work: r.work,
    }));
    const sorted = page ? sortable : sortShelfMembers(sortable, sortLevels);
    const sortedResolved: ResolvedShelfItem[] = sorted.map((m) => {
      const r = resolved.find(
        (x) => x.subjectType === m.subjectType && x.subjectId === m.subjectId,
      )!;
      return { ...r, sortOrder: m.sortOrder };
    });

    const editors = await this.listEditors(shelf);

    const [artwork, mirrors] = await Promise.all([
      this.resolveArtworkFileIds(user, [shelf]),
      this.resolveMirrorInfoMap(user, [shelf]),
    ]);
    return {
      shelf: this.toPublic(
        shelf,
        user.id,
        artwork.get(shelf.id) ?? null,
        mirrors.get(shelf.id) ?? null,
      ),
      canEdit: await this.canEdit(user, shelf),
      editors,
      hierarchy: await this.listHierarchy(user, shelfId),
      items: sortedResolved,
      ...(page
        ? {
            page: {
              total: page.total,
              ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
            },
          }
        : {}),
    };
  }

  async reorderItems(
    user: AuthUser,
    shelfId: string,
    items: { subjectType: string; subjectId: string; sortOrder: number }[],
  ) {
    const shelf = await this.getShelf(shelfId);
    if (!(await this.canEdit(user, shelf))) throw new ForbiddenError();
    if (await this.isMirror(shelfId)) {
      throw new ValidationError("A Live Mirror is read-only");
    }

    if (
      items.some(
        (item) =>
          !isSubjectEligibleForScope(
            item.subjectType,
            shelf.scope as ShelfScopeId,
          ),
      )
    ) {
      throw new ValidationError("Item not eligible for shelf scope");
    }
    await this.requireAccessibleSubjects(
      user.id,
      items.map(({ subjectType, subjectId }) => ({ subjectType, subjectId })),
    );

    await this.db.transaction(async (tx) => {
      for (const item of items) {
        await tx
          .update(schema.shelfItems)
          .set({ sortOrder: item.sortOrder })
          .where(
            and(
              eq(schema.shelfItems.shelfId, shelfId),
              eq(schema.shelfItems.subjectType, item.subjectType),
              eq(schema.shelfItems.subjectId, item.subjectId),
            ),
          );
      }
    });
  }

  private async requireAccessibleSubject(
    userId: string,
    subjectType: string,
    subjectId: string,
  ) {
    await this.requireAccessibleSubjects(userId, [{ subjectType, subjectId }]);
  }

  private async requireAccessibleSubjects(
    userId: string,
    subjects: Array<{ subjectType: string; subjectId: string }>,
  ) {
    const idsByType = new Map<string, Set<string>>();
    for (const subject of subjects) {
      const ids = idsByType.get(subject.subjectType) ?? new Set<string>();
      ids.add(subject.subjectId);
      idsByType.set(subject.subjectType, ids);
    }
    const accessibleByType = await Promise.all(
      [...idsByType].map(
        async ([subjectType, ids]) =>
          [
            subjectType,
            await this.resolver.accessibleIdsForUser(userId, subjectType, [
              ...ids,
            ]),
          ] as const,
      ),
    );
    const accessible = new Map(accessibleByType);
    if (
      subjects.some(
        ({ subjectType, subjectId }) =>
          !accessible.get(subjectType)?.has(subjectId),
      )
    ) {
      throw new ValidationError("Item is not accessible in this library");
    }
  }

  async listShelvesForSubject(
    user: AuthUser,
    subjectType: string,
    subjectId: string,
    contextScope?: ShelfScopeId,
  ) {
    const result = await this.discoverShelvesForSubject(
      user,
      subjectType,
      subjectId,
      contextScope,
    );
    return result.map((item) => item.shelf);
  }

  async discoverShelvesForSubject(
    user: AuthUser,
    subjectType: string,
    subjectId: string,
    contextScope?: ShelfScopeId,
  ): Promise<import("../../../shared/shelves.js").ShelfSubjectDiscoveryItem[]> {
    const accessibleIds = await this.resolver.accessibleIdsForUser(
      user.id,
      subjectType,
      [subjectId],
    );
    if (!accessibleIds.has(subjectId))
      throw new NotFoundError("Work not found");

    const candidates = await this.db
      .select()
      .from(schema.shelves)
      .where(
        and(
          or(
            eq(schema.shelves.ownerUserId, user.id),
            and(
              or(
                eq(schema.shelves.visibility, "shared"),
                eq(schema.shelves.visibility, "collaborative"),
              ),
              sql`${user.permissions.has(PERMISSIONS.SHELVES_READ)}`,
            ),
            and(
              eq(schema.shelves.visibility, "collaborative"),
              sql`exists (select 1 from shelf_grants grant_row where grant_row.shelf_id=${schema.shelves.id} and grant_row.user_id=${user.id}::uuid)`,
            ),
            and(
              eq(schema.shelves.visibility, "club"),
              sql`exists (select 1 from club_members member where member.club_id=${schema.shelves.clubId} and member.user_id=${user.id}::uuid)`,
            ),
          ),
          contextScope
            ? or(
                eq(schema.shelves.scope, "global"),
                eq(schema.shelves.scope, contextScope),
              )
            : undefined,
        ),
      )
      .orderBy(sql`lower(${schema.shelves.name})`, asc(schema.shelves.id));
    if (!candidates.length) return [];
    const candidateIds = candidates.map((shelf) => shelf.id);
    const directResult = await this.db.$client.query<{ shelf_id: string }>(
      `SELECT shelf_id FROM shelf_items
       WHERE shelf_id=ANY($1::uuid[]) AND subject_type=$2::text AND subject_id=$3::text`,
      [candidateIds, subjectType, subjectId],
    );
    const directIds = new Set(directResult.rows.map((row) => row.shelf_id));
    const ruleSets = candidates.flatMap((shelf) => {
      if (
        !shelf.membershipExpression ||
        !isSubjectEligibleForScope(subjectType, shelf.scope as ShelfScopeId)
      )
        return [];
      const parsed = shelfExpressionSchemaExport.safeParse(
        shelf.membershipExpression,
      );
      return parsed.success
        ? [
            {
              shelfId: shelf.id,
              scope: shelf.scope as ShelfScopeId,
              expression: parsed.data,
            },
          ]
        : [];
    });
    if (ruleSets.length > 2000) {
      throw new ValidationError(
        "Shelf discovery has too many dynamic rules to evaluate at once",
      );
    }
    const ruleIds = await this.evaluator.evaluateForSubject(
      user.id,
      { subjectType, subjectId },
      ruleSets,
    );
    if (new Set([...directIds, ...ruleIds]).size > 2000) {
      throw new ValidationError(
        "Shelf discovery has too many matching Shelves to return at once",
      );
    }
    const candidateById = new Map(candidates.map((shelf) => [shelf.id, shelf]));
    const matched = new Map<string, Set<"manual" | "rule">>();
    for (const id of directIds) {
      const shelf = candidateById.get(id);
      if (
        !shelf ||
        !isSubjectEligibleForScope(subjectType, shelf.scope as ShelfScopeId)
      )
        continue;
      matched.set(id, new Set(["manual"]));
    }
    for (const id of ruleIds) {
      const sources = matched.get(id) ?? new Set<"manual" | "rule">();
      sources.add("rule");
      matched.set(id, sources);
    }
    // Direct references are indexed; dynamic rules are compiled and evaluated in fixed-size batches.
    if (!matched.size) return [];

    const sourceIds = [...matched.keys()];
    const pathResult = await this.db.$client.query<{
      source_id: string;
      shelf_id: string;
      shelf_path: string[];
      scope_path: string[];
      depth: number;
    }>(
      `WITH RECURSIVE
       reverse_edges(child_shelf_id, parent_shelf_id, max_depth) AS (
         SELECT child_shelf_id, parent_shelf_id, 4 FROM shelf_relationships
         UNION ALL
         SELECT source_shelf_id, shelf_id, 5 FROM shelf_mirrors WHERE source_shelf_id IS NOT NULL
       ),
       paths(source_id,shelf_id,shelf_path,scope_path,depth) AS (
         SELECT shelf.id,shelf.id,ARRAY[shelf.id]::uuid[],ARRAY[shelf.scope]::text[],0
         FROM shelves shelf WHERE shelf.id=ANY($1::uuid[])
         UNION ALL
         SELECT paths.source_id,parent.id,paths.shelf_path || parent.id,paths.scope_path || parent.scope,paths.depth+1
         FROM paths
         JOIN reverse_edges relationship ON relationship.child_shelf_id=paths.shelf_id
         JOIN shelves parent ON parent.id=relationship.parent_shelf_id
         WHERE paths.depth<relationship.max_depth AND NOT parent.id=ANY(paths.shelf_path)
           AND (parent.owner_user_id=$2::uuid
             OR (parent.visibility IN ('shared','collaborative') AND $3::boolean)
             OR (parent.visibility='collaborative' AND EXISTS (
               SELECT 1 FROM shelf_grants grant_row WHERE grant_row.shelf_id=parent.id AND grant_row.user_id=$2::uuid
             ))
             OR (parent.visibility='club' AND EXISTS (
               SELECT 1 FROM club_members member WHERE member.club_id=parent.club_id AND member.user_id=$2::uuid
             )))
       ) SELECT source_id,shelf_id,shelf_path,scope_path,depth FROM paths LIMIT 5001`,
      [sourceIds, user.id, user.permissions.has(PERMISSIONS.SHELVES_READ)],
    );
    if (pathResult.rows.length > 5000) {
      throw new ValidationError(
        "Shelf hierarchy has too many overlapping paths for contextual discovery",
      );
    }
    const paths = pathResult.rows.filter((path) =>
      path.scope_path.every((scope) =>
        isSubjectEligibleForScope(subjectType, scope as ShelfScopeId),
      ),
    );
    const pathShelfIds = [...new Set(paths.flatMap((path) => path.shelf_path))];
    const exclusions = pathShelfIds.length
      ? await this.db.$client.query<{ shelf_id: string }>(
          `SELECT shelf_id FROM shelf_excluded_items WHERE shelf_id=ANY($1::uuid[])
       AND subject_type=$2::text AND subject_id=$3::text`,
          [pathShelfIds, subjectType, subjectId],
        )
      : { rows: [] as { shelf_id: string }[] };
    const excluded = new Set(exclusions.rows.map((row) => row.shelf_id));
    const effective = new Map<string, Set<"manual" | "rule" | "inherited">>();
    for (const path of paths) {
      if (path.shelf_path.some((id) => excluded.has(id))) continue;
      const sources =
        effective.get(path.shelf_id) ??
        new Set<"manual" | "rule" | "inherited">();
      if (path.depth === 0)
        for (const source of matched.get(path.source_id) ?? [])
          sources.add(source);
      else sources.add("inherited");
      effective.set(path.shelf_id, sources);
    }
    const shelfById = new Map(candidates.map((shelf) => [shelf.id, shelf]));
    const matchingRows = [...effective.keys()]
      .flatMap((id) => {
        const shelf = shelfById.get(id);
        return shelf ? [shelf] : [];
      })
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const publicShelves = await this.toPublicMany(user, matchingRows);
    const publicById = new Map(publicShelves.map((shelf) => [shelf.id, shelf]));
    return matchingRows.flatMap((row) => {
      const shelf = publicById.get(row.id);
      return shelf
        ? [{ shelf, membershipSources: [...(effective.get(row.id) ?? [])] }]
        : [];
    });
  }

  async listEditors(shelf: ShelfRow): Promise<ShelfEditorPublic[]> {
    if (shelf.visibility !== "collaborative") return [];

    const grants = await this.db
      .select({
        userId: schema.shelfGrants.userId,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        cosmetics: schema.userProfiles.cosmetics,
      })
      .from(schema.shelfGrants)
      .innerJoin(schema.users, eq(schema.shelfGrants.userId, schema.users.id))
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(
        and(
          eq(schema.shelfGrants.shelfId, shelf.id),
          eq(schema.shelfGrants.canEdit, true),
        ),
      );

    return grants.map((g) => ({
      userId: g.userId,
      displayName: g.displayName,
      discriminator: g.discriminator,
      profileHandle: g.profileHandle,
      cosmetics: normalizeProfileCosmetics(g.cosmetics),
    }));
  }

  async getEditors(user: AuthUser, shelfId: string) {
    const shelf = await this.getShelf(shelfId);
    if (shelf.ownerUserId !== user.id) throw new ForbiddenError();
    return this.listEditors(shelf);
  }

  async setEditors(user: AuthUser, shelfId: string, userIds: string[]) {
    const shelf = await this.getShelf(shelfId);
    if (shelf.ownerUserId !== user.id) throw new ForbiddenError();

    if (userIds.includes(user.id)) {
      throw new ValidationError("Owner cannot be added as editor");
    }

    await this.db.transaction(async (tx) => {
      await tx
        .delete(schema.shelfGrants)
        .where(
          and(
            eq(schema.shelfGrants.shelfId, shelfId),
            eq(schema.shelfGrants.canEdit, true),
          ),
        );

      for (const editorId of userIds) {
        await tx
          .insert(schema.shelfGrants)
          .values({ shelfId, userId: editorId, canEdit: true })
          .onConflictDoUpdate({
            target: [schema.shelfGrants.shelfId, schema.shelfGrants.userId],
            set: { canEdit: true },
          });
      }
    });
  }

  async addEditor(user: AuthUser, shelfId: string, editorUserId: string) {
    const shelf = await this.getShelf(shelfId);
    if (shelf.ownerUserId !== user.id) throw new ForbiddenError();
    if (editorUserId === user.id) {
      throw new ValidationError("Owner cannot be added as editor");
    }

    await this.db
      .insert(schema.shelfGrants)
      .values({ shelfId, userId: editorUserId, canEdit: true })
      .onConflictDoUpdate({
        target: [schema.shelfGrants.shelfId, schema.shelfGrants.userId],
        set: { canEdit: true },
      });
  }

  async removeEditor(user: AuthUser, shelfId: string, editorUserId: string) {
    const shelf = await this.getShelf(shelfId);
    if (shelf.ownerUserId !== user.id) throw new ForbiddenError();

    await this.db
      .delete(schema.shelfGrants)
      .where(
        and(
          eq(schema.shelfGrants.shelfId, shelfId),
          eq(schema.shelfGrants.userId, editorUserId),
          eq(schema.shelfGrants.canEdit, true),
        ),
      );
  }

  async searchUsers(user: AuthUser, query: string) {
    if (!user.permissions.has(PERMISSIONS.SHELVES_WRITE)) {
      throw new ForbiddenError();
    }

    const pattern = `%${query.trim()}%`;
    if (pattern === "%%") return [];

    const rows = await this.db
      .select({
        id: schema.users.id,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        cosmetics: schema.userProfiles.cosmetics,
      })
      .from(schema.users)
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(
        and(
          isNull(schema.users.disabledAt),
          ne(schema.users.profileVisibility, "private"),
          or(
            ilike(schema.users.displayNameNormalized, pattern),
            ilike(schema.users.displayName, pattern),
            ilike(schema.users.profileHandle, pattern),
          ),
        ),
      )
      .limit(20);

    return rows.map((row) => ({
      id: row.id,
      displayName: row.displayName,
      discriminator: row.discriminator,
      profileHandle: row.profileHandle,
      cosmetics: normalizeProfileCosmetics(row.cosmetics),
    }));
  }
}

import { eq, and, sql, or, ilike, asc, inArray } from "drizzle-orm";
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
} from "../../../shared/shelves.js";
import type { ShelfSortLevel } from "../../../shared/shelf-sort.js";
import type { ShelfExpression } from "../../../shared/shelf-expression.js";
import { isShelfExpression } from "../../../shared/shelf-expression.js";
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
import { validateLibraryFilter } from "./filter-compiler.js";

type ShelfRow = typeof schema.shelves.$inferSelect;

export class ShelfService {
  private readonly evaluator: ShelfExpressionEvaluator;
  private readonly membership: ShelfMembershipService;
  private readonly resolver: ShelfItemResolver;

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
    );
    this.membership = new ShelfMembershipService(
      db,
      this.evaluator,
      this.resolver,
    );
  }

  async listAccessible(user: AuthUser, contextScope?: ShelfScopeId) {
    const owned = await this.db
      .select()
      .from(schema.shelves)
      .where(eq(schema.shelves.ownerUserId, user.id));

    const sharedShelves = user.permissions.has(PERMISSIONS.SHELVES_READ)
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

    const clubShelves = await this.db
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
      );

    const map = new Map<string, ShelfRow>();
    for (const s of [
      ...owned,
      ...sharedShelves,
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

  async canView(user: AuthUser, shelf: ShelfRow): Promise<boolean> {
    if (shelf.ownerUserId === user.id) return true;

    if (
      (shelf.visibility === "shared" || shelf.visibility === "collaborative") &&
      user.permissions.has(PERMISSIONS.SHELVES_READ)
    ) {
      return true;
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
      rows.set(shelf.id, { shelf, clubScoped: false });
    }
    const visible = await Promise.all(
      [...rows.values()].map(async (entry) =>
        (await this.canView(user, entry.shelf)) ? entry : null,
      ),
    );
    return Promise.all(
      visible
        .filter(
          (entry): entry is { shelf: ShelfRow; clubScoped: boolean } =>
            entry !== null,
        )
        .map(async ({ shelf, clubScoped }) => ({
          shelf: this.toPublic(shelf, user.id),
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

    if (
      input.membershipExpression &&
      JSON.stringify(input.membershipExpression) !==
        JSON.stringify(shelf.membershipExpression)
    ) {
      validateLibraryFilter(
        input.membershipExpression,
        input.scope ?? (shelf.scope as ShelfScopeId),
      );
    }

    const nextVisibility = input.visibility ?? shelf.visibility;
    let nextClubId = shelf.clubId;
    if (nextVisibility === "club") {
      nextClubId = input.clubId ?? shelf.clubId;
      if (!nextClubId)
        throw new ValidationError("Club-scoped Shelf requires a Club");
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

    if (Object.keys(shelfPatch).length > 0) {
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
    } else if (scope) {
      await this.db
        .update(schema.shelves)
        .set({ scope, updatedAt: new Date() })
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

  toPublic(shelf: ShelfRow, viewerUserId: string): ShelfPublic {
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
      scope: shelf.scope as ShelfScopeId,
      visibility: shelf.visibility as ShelfVisibility,
      clubId: shelf.clubId,
      membershipExpression,
      sortLevels,
      ownerUserId: shelf.ownerUserId,
      isOwner: shelf.ownerUserId === viewerUserId,
      createdAt: shelf.createdAt.toISOString(),
      updatedAt: shelf.updatedAt.toISOString(),
    };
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
    return {
      parents: visibleParents.map(({ shelf: row }, sortOrder) => ({
        shelf: this.toPublic(row, user.id),
        sortOrder,
      })),
      children: visibleChildren.map(({ shelf: row }, sortOrder) => ({
        shelf: this.toPublic(row, user.id),
        sortOrder,
      })),
    };
  }

  async listHierarchyCandidates(user: AuthUser, shelfId: string) {
    const parent = await this.requireView(user, shelfId);
    if (!(await this.canEdit(user, parent))) throw new ForbiddenError();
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
    return candidates
      .filter(
        (candidate) =>
          candidate.ownerUserId === user.id ||
          editableIds.has(candidate.id) ||
          editableClubShelves.has(candidate.id),
      )
      .map((candidate) => this.toPublic(candidate, user.id));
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
    await this.db.transaction(async (tx) => {
      await lockShelfHierarchy(tx);
      const alreadyConnected = await tx.query.shelfRelationships.findFirst({
        where: and(
          eq(schema.shelfRelationships.parentShelfId, parent.id),
          eq(schema.shelfRelationships.childShelfId, child.id),
        ),
      });
      if (alreadyConnected) return;
      const maxDepth = (await this.applicationConfig.getConfig()).general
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
      const maxDepth = (await this.applicationConfig.getConfig()).general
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
      await this.membership.getUnifiedMembership(user.id, shelf)
    ).find(
      (member) =>
        member.subjectType === subjectType && member.subjectId === subjectId,
    );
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
    );
    return {
      items: page.items.map((member) => this.toItemRef(member)),
      total: page.total,
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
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
        )
      : undefined;
    const members = page
      ? page.items
      : await this.membership.getUnifiedMembership(user.id, shelf, source);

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

    return {
      shelf: this.toPublic(shelf, user.id),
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
        const isManual = await tx.query.shelfItems.findFirst({
          where: and(
            eq(schema.shelfItems.shelfId, shelfId),
            eq(schema.shelfItems.subjectType, item.subjectType),
            eq(schema.shelfItems.subjectId, item.subjectId),
          ),
        });
        if (isManual) {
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
        } else {
          await tx.insert(schema.shelfItems).values({
            shelfId,
            subjectType: item.subjectType,
            subjectId: item.subjectId,
            sortOrder: item.sortOrder,
          });
        }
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
    const manualRows = await this.db
      .select({ shelf: schema.shelves })
      .from(schema.shelfItems)
      .innerJoin(
        schema.shelves,
        eq(schema.shelfItems.shelfId, schema.shelves.id),
      )
      .where(
        and(
          eq(schema.shelfItems.subjectType, subjectType),
          eq(schema.shelfItems.subjectId, subjectId),
        ),
      );

    const map = new Map<string, ShelfRow>();
    for (const row of manualRows) {
      if (await this.canView(user, row.shelf)) {
        map.set(row.shelf.id, row.shelf);
      }
    }

    const accessible = await this.listAccessible(user, contextScope);
    for (const shelf of accessible) {
      if (map.has(shelf.id)) continue;
      const members = await this.membership.getUnifiedMembership(
        user.id,
        shelf,
      );
      if (
        members.some(
          (m) => m.subjectType === subjectType && m.subjectId === subjectId,
        )
      ) {
        map.set(shelf.id, shelf);
      }
    }

    let shelves = [...map.values()];
    if (contextScope) {
      shelves = shelves.filter((s) =>
        isShelfVisibleInScope(s.scope as ShelfScopeId, contextScope),
      );
    }

    return shelves.map((s) => this.toPublic(s, user.id));
  }

  async listEditors(shelf: ShelfRow): Promise<ShelfEditorPublic[]> {
    if (shelf.visibility !== "collaborative") return [];

    const grants = await this.db
      .select({
        userId: schema.shelfGrants.userId,
        username: schema.users.username,
        displayName: schema.users.displayName,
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
      username: g.username,
      displayName: g.displayName,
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
        username: schema.users.username,
        displayName: schema.users.displayName,
        cosmetics: schema.userProfiles.cosmetics,
      })
      .from(schema.users)
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(
        or(
          ilike(schema.users.username, pattern),
          ilike(schema.users.displayName, pattern),
        ),
      )
      .limit(20);

    return rows.map((row) => ({
      id: row.id,
      username: row.username,
      displayName: row.displayName,
      cosmetics: normalizeProfileCosmetics(row.cosmetics),
    }));
  }
}

import { savedQueueSchema } from "../../shared/music-queue.js";
import { playbackRecentQuery } from "../../shared/playback.js";
import { recentPlayback } from "../modules/playback/recent.js";
import { registerAdministrationRoutes } from "./administration-routes.js";
import { registerPhysicalRegistrationRoutes } from "./physical-registration-routes.js";
import { physicalLoanSchema } from "../../shared/physical-registration.js";
import { registerSecurityAdministrationRoutes } from "./security-administration-routes.js";
import { registerPluginAdministrationRoutes } from "./plugin-administration-routes.js";
import { redactMetadataDiagnostic } from "../modules/metadata/diagnostics.js";
import { reconciliationPreviewSchema } from "../../shared/metadata-settings.js";
import { opfToPayload } from "../modules/metadata/merge.js";
import { mountOperationsSchema } from "../../shared/storage-policy.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { registerMetadataDatasetRoutes } from "./metadata-dataset-routes.js";
import { registerMetadataEnrichmentRoutes } from "./metadata-enrichment-routes.js";
import { queueBookMetadataRefresh } from "../modules/metadata/refresh.js";
import { ttrpgPublicationsQuery } from "../../shared/ttrpg.js";
import { listTtrpgPublications } from "../modules/ttrpg/service.js";
import { z } from "zod";
import { eq, inArray, and, asc } from "drizzle-orm";
import type { AppContext } from "../context.js";
import { requireAuth, requireExpectedAccountMatch } from "./auth-hooks.js";
import { feyloreSurfaceLayoutSchema } from "../../shared/home-layout.js";
import { registerAuthRoutes } from "./auth-routes.js";
import { registerProfileRoutes } from "./profile-routes.js";
import { registerProfilePlatformRoutes } from "./profile-platform-routes.js";
import { registerStatsRoutes } from "./stats-routes.js";
import {
  PERMISSIONS,
  ROLE_NAMES,
  type Permission,
} from "../../shared/permissions.js";
import { validateDisplayName } from "../../shared/user-identity.js";
import {
  ForbiddenError,
  ValidationError,
  AppError,
} from "../../shared/errors.js";
import { generateId } from "../security/crypto.js";
import * as schema from "../db/schema.js";
import {
  listStorageLocationsForAdmin,
  validateStorageRoot,
  patchStorageLocation,
} from "../modules/storage/admin-service.js";
import {
  bookListQuerySchema,
  bulkBookMetadataFetchSchema,
  createBookSchema,
  updateBookSchema,
  setAuthorsSchema,
  setGenresSchema,
  setSeriesSchema,
  fieldOverrideSchema,
  updateBookMetadataFieldsSchema,
  progressUpdateSchema,
  ratingUpdateSchema,
  favoriteUpdateSchema,
  bookmarkCreateSchema,
  annotationCreateSchema,
  annotationUpdateSchema,
  bookImportSchema,
  physicalHoldingCreateSchema,
  physicalHoldingIdentifySchema,
  physicalHoldingIsbnSchema,
  physicalHoldingsQuerySchema,
  seriesListQuerySchema,
  seriesUpdateSchema,
  trackUpdateSchema,
  editionPatchSchema,
  representationRemoveSchema,
  genresListQuerySchema,
} from "../../shared/books.js";
import { extractAndCacheBookTechnicalMetadata } from "../modules/books/technical-metadata.js";
import { inferFormatFromPath } from "../../shared/subject.js";
import {
  audiobookListQuerySchema,
  createAudiobookSchema,
  updateAudiobookSchema,
  setAuthorsSchema as setAudiobookAuthorsSchema,
  setNarratorsSchema,
  setGenresSchema as setAudiobookGenresSchema,
  setSeriesSchema as setAudiobookSeriesSchema,
  ratingUpdateSchema as audiobookRatingUpdateSchema,
  favoriteUpdateSchema as audiobookFavoriteUpdateSchema,
  audiobookImportSchema,
} from "../../shared/audiobooks.js";
import {
  relatedGroupsQuerySchema,
  relationshipCreateSchema as sharedRelationshipCreateSchema,
  relationshipUpdateSchema as sharedRelationshipUpdateSchema,
} from "../../shared/relationships.js";
import {
  ensureRelationshipTargetAccess as ensureSharedRelationshipTargetAccess,
  registerEntityRelationshipRoutes,
  registerRelationshipSearchRoute,
} from "./relationship-routes.js";
import {
  albumListQuerySchema,
  artistListQuerySchema,
  createAlbumSchema,
  updateAlbumSchema,
  setAlbumArtistsSchema,
  setAlbumGenresSchema,
  favoriteUpdateSchema as musicFavoriteUpdateSchema,
  musicImportSchema,
  createPlaylistSchema,
  updatePlaylistSchema,
  playlistTrackMutationSchema,
  playlistReorderSchema,
} from "../../shared/music.js";
import {
  movieListQuerySchema,
  createMovieSchema,
  updateMovieSchema,
  setMovieGenresSchema,
  setMovieCreditsSchema,
  createMovieCollectionSchema,
  updateMovieCollectionSchema,
  movieCollectionMembershipSchema,
  movieCollectionReorderSchema,
  favoriteUpdateSchema as movieFavoriteUpdateSchema,
  ratingUpdateSchema as movieRatingUpdateSchema,
  movieImportSchema,
} from "../../shared/movies.js";
import {
  podcastImportSchema,
  subscribePodcastSchema,
  podcastListQuerySchema,
  podcastEpisodeListQuerySchema,
} from "../../shared/podcasts.js";
import {
  SHELF_KINDS,
  shelfItemOrderSchema,
  shelfItemRefSchema,
  shelfBulkItemsSchema,
  shelfItemsPageQuerySchema,
  shelfAttachChildSchema,
  shelfMoveChildSchema,
  shelfChildOrderSchema,
  createShelfSchema,
  saveLibraryViewSchema,
  updateShelfSchema,
  shelfEditorsSchema,
  shelfCloneOptionsSchema,
  shelfDirectoryQuerySchema,
  shelfArtworkSelectionSchema,
  shelfSubjectDiscoveryQuerySchema,
  universeDirectoryQuerySchema,
} from "../../shared/shelves.js";
import {
  goalCreateSchema,
  goalUpdateSchema,
  GOAL_RULE_FIELDS,
} from "../../shared/goals.js";
import { listGoalCapabilities } from "../../shared/goal-registry.js";
import { isShelfScopeId } from "../../shared/shelf-scopes.js";
import {
  readerSettingsUpdateSchema,
  playbackSettingsUpdateSchema,
  appearanceSettingsUpdateSchema,
  privacySettingsUpdateSchema,
  librarySettingsUpdateSchema,
  languageSettingsUpdateSchema,
} from "../../shared/settings.js";
import { metadataSettingsUpdateSchema } from "../../shared/metadata-edition-preference.js";
import {
  playbackProgressQuerySchema,
  playbackProgressUpdateSchema,
  playbackHistoryQuerySchema,
} from "../../shared/playback.js";
import { isMediaModuleId } from "../../shared/media-modules.js";
import {
  updateFieldPrioritiesSchema,
  updateMatchingRulesSchema,
  updateMetadataPersistenceSchema,
  providerConfigPatchSchema,
  providerConfigTestSchema,
} from "../../shared/metadata-settings.js";
import { setCustomFieldValuesSchema } from "../../shared/custom-metadata-fields.js";
import {
  FIELD_GROUP_LABELS,
  FIELD_GROUP_ORDER,
  getCanonicalFieldsForModule,
  type CanonicalFieldId,
} from "../../shared/metadata-fields.js";
import { isBookUserFacingField } from "../../shared/book-metadata-field-kinds.js";
import { isPersonUserFacingField } from "../../shared/person-metadata-field-kinds.js";
import {
  setPersonMetadataFieldsSchema,
  setPersonFieldLockSchema,
  personLinkInputSchema,
  updatePersonIdentitySchema,
  personProviderIdentifierSchema,
  mergePeopleSchema,
} from "../../shared/person-metadata-editor.js";
import { METADATA_PROVIDER_CONTRACT } from "../../shared/metadata-contract/index.js";
import { ModuleDisabledError, NotFoundError } from "../../shared/errors.js";
import { ACTIVITY_TYPES } from "../../shared/activity.js";
import { JOB_TYPES } from "../modules/jobs/types.js";
import {
  formatTaskImportResultSummary,
  parseTaskImportResultSummary,
} from "../../shared/task-platform.js";
import {
  buildBookMetadataEditor,
  resolveAdoptSourceCategory,
} from "../modules/metadata/book-metadata-editor.js";
import { reextractBookImportedMetadata } from "../modules/metadata/book-reextract-metadata.js";
import { getPeopleBySlug } from "../modules/people/identity.js";
import { PersonActivityService } from "../modules/people/activity.js";
import { PersonEnrichmentService } from "../modules/people/enrichment.js";
import { getViewerAllowedTargetTypes } from "../modules/people/visibility.js";
import {
  readUserPreferenceJsonKey,
  setUserPreferenceJsonKey,
} from "../modules/settings/user-preference-json.js";
import {
  PEOPLE_DIRECTORY_PREFERENCES_KEY,
  peopleDirectoryPreferencesSchema,
  peopleListQuerySchema,
  personFollowPreferencesSchema,
} from "../../shared/people.js";
import { buildPersonMetadataEditor } from "../modules/people/person-metadata-editor.js";
import { adoptPersonPhoto } from "../modules/people/person-photo.js";
import {
  MAX_SHELF_ARTWORK_BYTES,
  validateShelfArtwork,
} from "../modules/shelves/artwork-validation.js";
import { registerIntakeRoutes } from "./intake-routes.js";
import { registerMediaProcessingRoutes } from "./media-processing-routes.js";
import { registerGoodreadsImportRoutes } from "./goodreads-import-routes.js";
import { registerTaskPlatformRoutes } from "./task-platform-routes.js";
import { safeReason, TaskOperations } from "../modules/jobs/operations.js";
import { registerFormattingRoutes } from "./formatting-routes.js";
import { registerTvRoutes } from "./tv-routes.js";
import { registerChannelsRoutes } from "./channels-routes.js";
import { registerClubsRoutes } from "./clubs-routes.js";
import { registerOrdersRoutes } from "./orders-routes.js";
import { registerUniversesRoutes } from "./universes-routes.js";
import { registerCalendarRoutes } from "./calendar-routes.js";
import { registerFollowingRoutes } from "./following-routes.js";
import { registerWishlistRoutes } from "./wishlist-routes.js";
import { registerApplicationConfigRoutes } from "./application-config-routes.js";
import { registerReadingProgressRoutes } from "./reading-progress-routes.js";
import { registerReadingHistoryRoutes } from "./reading-history-routes.js";
import { registerReadingActivityRoutes } from "./reading-activity-routes.js";
import { registerReadingSessionRoutes } from "./reading-session-routes.js";
import { registerRatingsRoutes } from "./ratings-routes.js";
import { registerRatingConfigRoutes } from "./rating-config-routes.js";
import { registerPresenceRoutes } from "./presence-routes.js";
import { registerMentionsRoutes } from "./mentions-routes.js";
import { registerUserBlocksRoutes } from "./user-blocks-routes.js";
import { registerSocialRoutes } from "./social-routes.js";
import { registerMessagingRoutes } from "./messaging-routes.js";
import { registerPlaybackPartyRoutes } from "./playback-party-routes.js";
import { registerNotificationsRoutes } from "./notifications-routes.js";
import { registerAchievementsRoutes } from "./achievements-routes.js";
import { registerChallengesRoutes } from "./challenges-routes.js";
import { registerFontRoutes } from "./font-routes.js";
import { registerVideoRoutes } from "./video-routes.js";
import { registerVideoDomainRoutes } from "./video-domain-routes.js";
import { registerMusicDomainRoutes } from "./music-domain-routes.js";
import { registerComicsRoutes } from "./comics-routes.js";
import { registerAudiobookMaturityRoutes } from "./audiobook-m4b-routes.js";
import { registerOpenSubsonicRoutes } from "./opensubsonic-routes.js";
import { registerPodcastDomainRoutes } from "./podcast-domain-routes.js";
import { registerOpdsRoutes } from "./opds-routes.js";
import { registerGpodderRoutes } from "./gpodder-routes.js";
import { registerConnectedAccountsRoutes } from "./connected-accounts-routes.js";
import { registerUserRatingRoutes } from "./user-rating-routes.js";
import { registerCanonicalJournalRoutes } from "./journal-canonical-routes.js";
import { registerRealtimeRoutes } from "./realtime-routes.js";
import { registerKosyncRoutes } from "./kosync-routes.js";
import { ensureProgressSyncEnabled } from "../modules/reading-progress/sync-preference.js";

export async function registerRoutes(app: FastifyInstance, ctx: AppContext) {
  await registerGoodreadsImportRoutes(app, ctx);
  registerPhysicalRegistrationRoutes(app, ctx);
  registerAdministrationRoutes(app, ctx);
  registerFontRoutes(app, ctx);
  registerVideoRoutes(app, ctx);
  registerVideoDomainRoutes(app, ctx);
  registerMusicDomainRoutes(app, ctx);
  registerComicsRoutes(app, ctx);
  registerAudiobookMaturityRoutes(app, ctx);
  registerRelationshipSearchRoute(app, ctx);
  registerOpenSubsonicRoutes(app, ctx);
  registerPodcastDomainRoutes(app, ctx);
  registerGpodderRoutes(app, ctx);
  await registerOpdsRoutes(app, ctx);
  registerConnectedAccountsRoutes(app, ctx);
  registerUserRatingRoutes(app, ctx);
  registerCanonicalJournalRoutes(
    app,
    ctx.db,
    ctx.federationPolicy,
    ctx.audience,
  );
  registerRealtimeRoutes(app, ctx);
  registerKosyncRoutes(app, ctx.db, ctx.clientCredentials);
  await registerMetadataDatasetRoutes(app, ctx);
  await registerMetadataEnrichmentRoutes(app, ctx);
  app.get("/api/v1/ttrpg/publications", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const enabledFeatureModules =
      await ctx.systemSettings.getEnabledFeatureModules();
    if (!enabledFeatureModules.includes("ttrpg")) {
      throw new ModuleDisabledError("ttrpg", "TTRPG module is disabled");
    }
    return {
      data: await listTtrpgPublications(
        ctx.db,
        user.id,
        ttrpgPublicationsQuery.parse(request.query),
      ),
    };
  });
  async function bookFromSlug(userId: string, slug: string) {
    const book = await ctx.books.getBookByRef(slug);
    await ctx.books.ensureUserAccess(userId, book.id);
    return book;
  }

  async function audiobookFromSlug(userId: string, slug: string) {
    const audiobook = await ctx.audiobooks.getAudiobookByRef(slug);
    await ctx.audiobooks.ensureUserAccess(userId, audiobook.id);
    return audiobook;
  }

  async function ensureRelationshipTargetAccess(
    user: NonNullable<ReturnType<typeof requireAuth>>,
    targetType: string,
    targetId: string,
  ) {
    await ensureSharedRelationshipTargetAccess(ctx, user, targetType, targetId);
  }

  async function albumFromSlug(userId: string, slug: string) {
    const album = await ctx.music.getAlbumByRef(slug);
    await ctx.music.ensureUserAccess(userId, album.id);
    return album;
  }

  async function movieFromSlug(userId: string, slug: string) {
    const movie = await ctx.movies.getMovieByRef(slug);
    await ctx.movies.ensureUserAccess(userId, movie.id);
    return movie;
  }

  async function artistFromSlug(userId: string, slug: string) {
    const artist = await ctx.music.getArtistByRef(slug);
    const memberships = await ctx.libraryMembership.listForUser(
      userId,
      "album",
    );
    const albumIds = memberships.map((m) => m.targetId);
    if (albumIds.length === 0) {
      throw new ForbiddenError("Artist not in your library");
    }
    const rows = await ctx.db
      .select({ albumId: schema.albumArtists.albumId })
      .from(schema.albumArtists)
      .where(
        and(
          eq(schema.albumArtists.artistId, artist.id),
          inArray(schema.albumArtists.albumId, albumIds),
        ),
      )
      .limit(1);
    if (rows.length === 0) {
      throw new ForbiddenError("Artist not in your library");
    }
    return artist;
  }

  app.get("/api/v1/health", async () => ({ data: { status: "ok" } }));

  registerAuthRoutes(app, ctx);
  registerProfileRoutes(app, ctx);
  registerProfilePlatformRoutes(app, ctx);
  registerStatsRoutes(app, ctx);

  app.get("/api/v1/roles", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.ROLES_READ);
    const rows = await ctx.roleAdmin.listRolesWithPermissions();
    return { data: rows };
  });

  app.get("/api/v1/roles/:name", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.ROLES_READ);
    const { name } = request.params as { name: string };
    const row = await ctx.roleAdmin.getRole(name);
    return { data: row };
  });

  app.put("/api/v1/roles/:name/permissions", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.ROLES_WRITE);
    const { name } = request.params as { name: string };
    const body = z
      .object({
        permissions: z.array(z.string()).max(256),
        token: z.string().length(64).optional(),
      })
      .parse(request.body);
    const row = await ctx.roleAdmin.setRolePermissions(
      name,
      body.permissions,
      user.id,
      body.token,
    );
    return { data: row };
  });

  app.get("/api/v1/permissions", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.ROLES_READ);
    const rows = await ctx.db.select().from(schema.permissions);
    return { data: rows };
  });

  app.get("/api/v1/users", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.USERS_READ);
    return ctx.userAdmin.listUsers(request.query);
  });

  app.get("/api/v1/users/search", async (request) => {
    const user = requireAuth(request);
    const { q } = request.query as { q?: string };
    const results = await ctx.shelves.searchUsers(user, q ?? "");
    return { data: results };
  });

  app.get("/api/v1/users/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.USERS_READ);
    const { id } = request.params as { id: string };
    const row = await ctx.userAdmin.getUser(id);
    return { data: row };
  });

  app.post("/api/v1/users", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.USERS_WRITE);
    const body = z
      .object({
        email: z.string().email(),
        displayName: z
          .string()
          .min(1)
          .max(64)
          .refine((v) => validateDisplayName(v).ok, "Invalid display name"),
        password: z.string().min(8).optional(),
        roleNames: z.array(z.string()).default(["member"]),
      })
      .parse(request.body);

    const isDefaultMemberOnly =
      body.roleNames.length === 1 && body.roleNames[0] === ROLE_NAMES.MEMBER;
    if (!isDefaultMemberOnly) {
      ctx.authz.require(user, PERMISSIONS.USERS_ROLES_ASSIGN);
    }

    const result = await ctx.userAdmin.createUser(
      {
        email: body.email,
        displayName: body.displayName,
        password: body.password,
        roleNames: body.roleNames,
      },
      user.id,
    );
    return { data: result };
  });

  app.patch("/api/v1/users/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.USERS_WRITE);
    const { id } = request.params as { id: string };
    const body = z
      .object({
        email: z.string().email().optional(),
        displayName: z
          .string()
          .min(1)
          .max(64)
          .refine((v) => validateDisplayName(v).ok, "Invalid display name")
          .optional(),
        password: z.string().min(8).optional(),
        token: z.string().length(64).optional(),
      })
      .parse(request.body);
    const row = await ctx.userAdmin.updateUser(id, body, user.id, body.token);
    return { data: row };
  });

  app.post("/api/v1/users/:id/disable", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.USERS_WRITE);
    const { id } = request.params as { id: string };
    const body = z
      .object({
        disabled: z.boolean(),
        token: z.string().length(64).optional(),
      })
      .parse(request.body);
    const row = await ctx.userAdmin.setDisabled(
      id,
      body.disabled,
      user.id,
      body.token,
    );
    if (body.disabled) {
      ctx.realtime.invalidateViewer(id);
      ctx.presenceRealtime.invalidateViewer(id);
      ctx.playbackPartyRealtime.invalidateViewer(id);
      ctx.channelRealtime.invalidateViewer(id);
      await ctx.presenceRealtime.publishForUser(id, "access_revoked");
    }
    return { data: row };
  });

  app.delete("/api/v1/users/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.USERS_WRITE);
    const { id } = request.params as { id: string };
    const _body = z
      .object({
        confirm: z.literal(true),
        token: z.string().length(64).optional(),
      })
      .parse(request.body ?? {});
    void _body;
    await ctx.userAdmin.deleteUser(id, user.id, _body.token);
    return { data: { deleted: true } };
  });

  app.put("/api/v1/users/:id/roles", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.USERS_ROLES_ASSIGN);
    const { id } = request.params as { id: string };
    const body = z
      .object({
        roleNames: z.array(z.string()).min(1).max(32),
        token: z.string().length(64).optional(),
      })
      .parse(request.body);
    const result = await ctx.userAdmin.setUserRoles(
      id,
      body.roleNames,
      user.id,
      body.token,
    );
    return { data: result };
  });

  app.get("/api/v1/libraries", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.LIBRARIES_READ);
    const rows = await ctx.db.select().from(schema.libraries);
    return { data: rows };
  });

  app.post("/api/v1/libraries", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.LIBRARIES_WRITE);
    const body = z
      .object({
        name: z.string(),
        description: z.string().optional(),
        intendedDomain: z.string().optional(),
        contentType: z
          .enum(["book", "audiobook", "music", "movies", "tv"])
          .optional(),
        enabled: z.boolean().optional(),
        storageLocationId: z.string().uuid().optional(),
        organizationPolicy: z
          .object({
            mode: z.enum(["in_place", "managed"]),
            template: z.string().optional(),
          })
          .optional(),
        normalizationPolicy: z
          .object({
            epub: z
              .object({
                enabled: z.boolean(),
                target: z.literal("epub-3.3"),
              })
              .optional(),
          })
          .optional(),
        supportedFormats: z.array(z.string()).optional(),
      })
      .parse(request.body);
    const id = await ctx.libraries.create({
      name: body.name,
      description: body.description,
      contentType: body.contentType,
      enabled: body.enabled,
      storageLocationId: body.storageLocationId,
      organizationPolicy: body.organizationPolicy,
      normalizationPolicy: body.normalizationPolicy,
      supportedFormats: body.supportedFormats,
    });
    return { data: { id } };
  });

  app.get("/api/v1/storage/locations", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.STORAGE_READ);
    const query = z
      .object({
        q: z.string().max(100).optional(),
        cursor: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(256).default(256),
      })
      .parse(request.query);
    const rows = await listStorageLocationsForAdmin(ctx.db, ctx.files, query);
    return {
      data: rows.map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        rootPath: row.rootPath,
        watchEnabled: row.watchEnabled,
        createdAt: row.createdAt.toISOString(),
        health: row.health,
        roles: row.roles,
        modules: row.modules,
        operations: row.operations,
        hashEnabled: row.hashEnabled,
        processingEnabled: row.processingEnabled,
        externalManager: row.externalManager,
        revision: row.revision,
        capacity: row.capacity,
      })),
    };
  });

  app.patch("/api/v1/storage/locations/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.STORAGE_WRITE);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(1).optional(),
        revision: z.number().int().nonnegative().optional(),
        processingEnabled: z.boolean().optional(),
        hashEnabled: z.boolean().optional(),
        externalManager: z.string().trim().max(100).nullable().optional(),
        watchEnabled: z.boolean().optional(),
        operations: mountOperationsSchema.optional(),
      })
      .parse(request.body);
    await patchStorageLocation(ctx.db, id, body);
    await ctx.files.loadStorageLocations();
    await ctx.audit.log(
      user.id,
      "storage.updated",
      { resourceId: id },
      request.ip,
    );
    return { data: { id } };
  });

  app.post("/api/v1/storage/locations", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.STORAGE_WRITE);
    const body = z
      .object({
        name: z.string(),
        kind: z.enum(["managed", "external", "read_only"]),
        rootPath: z.string(),
        watchEnabled: z.boolean().optional(),
        hashEnabled: z.boolean().optional(),
        operations: mountOperationsSchema.optional(),
      })
      .refine(
        (value) => value.kind !== "managed" || value.hashEnabled !== false,
        {
          message: "Managed storage requires integrity hashing",
          path: ["hashEnabled"],
        },
      )
      .parse(request.body);
    const id = generateId();
    const resolvedRoot = await validateStorageRoot(ctx.db, body.rootPath);
    await ctx.db.insert(schema.storageLocations).values({
      id,
      name: body.name,
      kind: body.kind,
      rootPath: resolvedRoot,
      watchEnabled: body.watchEnabled ?? false,
      hashEnabled: body.hashEnabled ?? true,
      operations:
        body.operations ??
        (body.kind !== "managed"
          ? { write: false, move: false, delete: false, hardlink: false }
          : undefined),
    });
    await ctx.audit.log(
      user.id,
      "storage.created",
      { resourceId: id },
      request.ip,
    );
    return { data: { id } };
  });

  app.post("/api/v1/storage/scans", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.STORAGE_SCAN);
    const body = z
      .object({ storageLocationId: z.string().uuid() })
      .parse(request.body);
    const jobId = await ctx.jobs.enqueue("library.scan", {
      storageLocationId: body.storageLocationId,
      userId: user.id,
    });
    reply.status(202);
    return { data: { jobId } };
  });

  app.post("/api/v1/storage/associations", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const body = z
      .object({
        storageLocationId: z.string().uuid().optional(),
        fileIds: z.array(z.string().uuid()).optional(),
      })
      .parse(request.body);
    const jobId = await ctx.jobs.enqueue("library.associate", {
      storageLocationId: body.storageLocationId,
      fileIds: body.fileIds,
      userId: user.id,
    });
    reply.status(202);
    return { data: { jobId } };
  });

  app.get("/api/v1/settings/reader", async (request) => {
    const user = requireAuth(request);
    const settings = await ctx.settings.getReaderSettings(user.id);
    return { data: settings };
  });

  app.patch("/api/v1/settings/reader", async (request) => {
    const user = requireAuth(request);
    const body = readerSettingsUpdateSchema.parse(request.body);
    const settings = await ctx.settings.updateReaderSettings(user.id, body);
    return { data: settings };
  });

  app.get("/api/v1/settings/playback", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const settings = await ctx.settings.getPlaybackSettings(user.id);
    return { data: settings };
  });

  app.patch("/api/v1/settings/playback", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = playbackSettingsUpdateSchema.parse(request.body);
    const settings = await ctx.settings.updatePlaybackSettings(user.id, body);
    return { data: settings };
  });

  app.get("/api/v1/settings/appearance", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const settings = await ctx.settings.getAppearanceSettings(user.id);
    return { data: settings };
  });

  app.patch("/api/v1/settings/appearance", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = appearanceSettingsUpdateSchema.parse(request.body);
    const settings = await ctx.settings.updateAppearanceSettings(user.id, body);
    return { data: settings };
  });

  app.get("/api/v1/settings/privacy", async (request) => {
    const user = requireAuth(request);
    const settings = await ctx.settings.getPrivacySettings(user.id);
    return { data: settings };
  });

  app.patch("/api/v1/settings/privacy", async (request) => {
    const user = requireAuth(request);
    const body = privacySettingsUpdateSchema.parse(request.body);
    const settings = await ctx.settings.updatePrivacySettings(user.id, body);
    await ctx.presenceRealtime.publishForUser(user.id, "privacy");
    return { data: settings };
  });

  app.get("/api/v1/settings/metadata", async (request) => {
    const user = requireAuth(request);
    const settings = await ctx.settings.getMetadataSettings(user.id);
    return { data: settings };
  });

  app.patch("/api/v1/settings/metadata", async (request) => {
    const user = requireAuth(request);
    const body = metadataSettingsUpdateSchema.parse(request.body);
    const settings = await ctx.settings.updateMetadataSettings(user.id, body);
    return { data: settings };
  });

  app.get("/api/v1/settings/language", async (request) => {
    const user = requireAuth(request);
    const instanceDefault = await ctx.applicationConfig.getDefaultLocale();
    const settings = await ctx.settings.getLanguageSettings(
      user.id,
      instanceDefault,
    );
    return { data: settings };
  });

  app.patch("/api/v1/settings/language", async (request) => {
    const user = requireAuth(request);
    const body = languageSettingsUpdateSchema.parse(request.body);
    const instanceDefault = await ctx.applicationConfig.getDefaultLocale();
    const settings = await ctx.settings.updateLanguageSettings(
      user.id,
      body,
      instanceDefault,
    );
    return { data: settings };
  });

  app.get("/api/v1/settings/library", async (request) => {
    const user = requireAuth(request);
    const settings = await ctx.settings.getLibrarySettings(user.id);
    return { data: settings };
  });

  app.patch("/api/v1/settings/library", async (request) => {
    const user = requireAuth(request);
    const body = librarySettingsUpdateSchema.parse(request.body);
    const settings = await ctx.settings.updateLibrarySettings(user.id, body);
    return { data: settings };
  });

  app.get("/api/v1/admin/system/modules", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_READ);
    const modules = await ctx.systemSettings.listModulesWithState();
    return { data: modules };
  });

  app.get("/api/v1/modules/enabled", async (request) => {
    requireAuth(request);
    const [enabledModules, enabledFeatureModules] = await Promise.all([
      ctx.systemSettings.getEnabledModules(),
      ctx.systemSettings.getEnabledFeatureModules(),
    ]);
    return { data: { enabledModules, enabledFeatureModules } };
  });

  app.get("/api/v1/books", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const query = bookListQuerySchema.parse(request.query);
    const settings = await ctx.settings.getLibrarySettings(user.id);
    const result = await ctx.books.listBooksForUser(user.id, {
      ...query,
      sort: query.sort ?? settings.librarySort,
      availability: query.availability ?? settings.defaultMediaAvailability,
    });
    return {
      data: result.items,
      page: {
        nextCursor: result.nextCursor ?? null,
        prevCursor: result.prevCursor ?? null,
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
      },
    };
  });

  app.post("/api/v1/books", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const body = createBookSchema.parse(request.body);
    const id = await ctx.books.createBook(body);
    await ctx.libraryMembership.ensureWorkMembership(user.id, "book", id);
    const book = await ctx.books.getBook(id);
    reply.status(201);
    return {
      data: {
        id: book.id,
        slug: book.slug,
        slugStatus: book.slugStatus,
      },
    };
  });

  app.get("/api/v1/books/authors", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const authors = await ctx.books.listAuthorsForUser(user.id);
    return { data: authors };
  });

  app.get("/api/v1/books/genres", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const query = genresListQuerySchema.parse(request.query);
    const result = await ctx.books.listGenresForUser(user.id, query);
    return {
      data: result.items,
      page: {
        nextCursor: result.nextCursor ?? null,
        prevCursor: result.prevCursor ?? null,
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
      },
    };
  });

  app.get("/api/v1/books/series", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const query = seriesListQuerySchema.parse(request.query);
    const result = await ctx.books.listSeriesForUser(user.id, query);
    return {
      data: result.items,
      page: {
        nextCursor: result.nextCursor ?? null,
        prevCursor: result.prevCursor ?? null,
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
      },
    };
  });

  app.get("/api/v1/books/series/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { id } = request.params as { id: string };
    const q = z
      .object({
        current: z.string().optional(),
        page: z.coerce.number().int().min(1).max(100000).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      })
      .parse(request.query);
    const detail = await ctx.books.getSeriesDetail(id, user.id, q.current, {
      page: q.page,
      limit: q.limit,
    });
    return { data: detail };
  });

  app.patch("/api/v1/books/series/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { id } = request.params as { id: string };
    await ctx.books.ensureSeriesAccess(user.id, id, {
      allowElevated: ctx.authz.can(user, PERMISSIONS.STORAGE_WRITE),
    });
    const body = seriesUpdateSchema.parse(request.body);
    const updated = await ctx.books.updateSeries(id, body);
    return { data: updated };
  });

  app.put("/api/v1/books/series/:id/favorite", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { id } = request.params as { id: string };
    await ctx.books.ensureSeriesAccess(user.id, id, {
      allowElevated: ctx.authz.can(user, PERMISSIONS.STORAGE_WRITE),
    });
    const body = favoriteUpdateSchema.parse(request.body);
    await ctx.userState.setFavorite(user.id, "book_series", id, body.favorite);
    return { data: { favorite: body.favorite } };
  });

  app.put("/api/v1/books/series/:id/track", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { id } = request.params as { id: string };
    await ctx.books.ensureSeriesAccess(user.id, id, {
      allowElevated: ctx.authz.can(user, PERMISSIONS.STORAGE_WRITE),
    });
    const body = trackUpdateSchema.parse(request.body);
    const tracked = await ctx.releaseTracks.setTracked(
      user.id,
      "book_series",
      id,
      body.tracked,
    );
    return { data: { tracked } };
  });

  app.get("/api/v1/books/physical-holdings", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const query = physicalHoldingsQuerySchema.parse(request.query);
    const holdings = await ctx.physicalHoldings.listForUser(user.id, {
      withoutDigital: query.withoutDigital === true,
    });
    return { data: holdings };
  });

  // Barcode-scan entry point (no scanner UI in V1): resolve an ISBN to a
  // manifestation/Work, then mark it owned. Idempotent; reconciles an
  // existing edition-unknown holding for the same Work.
  app.post(
    "/api/v1/books/physical-holdings/by-isbn",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
      const body = physicalHoldingIsbnSchema.parse(request.body);
      const { holding, created } = await ctx.physicalHoldings.markOwnedByIsbn(
        user.id,
        body.isbn,
      );
      reply.status(created ? 201 : 200);
      return { data: holding };
    },
  );

  app.post("/api/v1/books/import", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const body = bookImportSchema.parse(request.body);
    const libraryId =
      body.targetLibraryId ?? (await ctx.libraries.getDefaultBookLibrary())?.id;
    if (!libraryId)
      throw new ValidationError("Select an enabled books destination library");
    const items = await ctx.intake.importIndexedFileIds(
      user.id,
      libraryId,
      body.fileIds,
    );
    reply.status(200);
    return { data: { items } };
  });

  app.get("/api/v1/books/:slug", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const detail = await ctx.books.getBookDetail(book.id, user.id, {
      canReadStorage: ctx.authz.can(user, PERMISSIONS.STORAGE_READ),
    });
    const related = await ctx.relationships.getRelated(
      user.id,
      { type: "book", id: book.id },
      ["semantic"],
      { limit: 50, cursor: 0 },
    );
    const semantic = related.semantic as {
      items: Array<{
        relationshipId: string;
        relationshipType: string;
        type: string;
        id: string;
        title: string;
        slug: string;
        href: string;
      }>;
    };
    const enrichedByKey = new Map(
      detail.relationships.map((r) => [`${r.targetType}:${r.targetId}`, r]),
    );
    const relationships = semantic.items.map((item) => {
      const enriched = enrichedByKey.get(`${item.type}:${item.id}`);
      return {
        ...enriched,
        id: item.relationshipId,
        targetType: item.type,
        targetId: item.id,
        relationshipType: item.relationshipType,
        targetTitle: enriched?.targetTitle ?? item.title,
        targetSlug: enriched?.targetSlug ?? item.slug,
        targetHref: enriched?.targetHref ?? item.href,
      };
    });
    return { data: { ...detail, relationships } };
  });

  // --- Editions (Manifestations) CRUD & custom metadata ---

  app.post("/api/v1/books/:slug/editions", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = editionPatchSchema.parse(request.body);
    const id = await ctx.editions.createEdition("book", book.id, user.id, body);
    reply.status(201);
    return { data: { id } };
  });

  app.patch("/api/v1/books/:slug/editions/:editionId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug, editionId } = request.params as {
      slug: string;
      editionId: string;
    };
    const book = await bookFromSlug(user.id, slug);
    const body = editionPatchSchema.parse(request.body);
    await ctx.editions.updateEdition("book", book.id, editionId, user.id, body);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/books/:slug/editions/:editionId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug, editionId } = request.params as {
      slug: string;
      editionId: string;
    };
    const book = await bookFromSlug(user.id, slug);
    await ctx.editions.deleteEdition("book", book.id, editionId);
    return { data: { ok: true } };
  });

  app.get(
    "/api/v1/books/:slug/editions/:editionId/custom-fields",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
      const { slug, editionId } = request.params as {
        slug: string;
        editionId: string;
      };
      const book = await bookFromSlug(user.id, slug);
      await ctx.editions.ensureManifestationBelongsToWork(
        "book",
        book.id,
        editionId,
      );
      const includeUnset =
        (request.query as Record<string, string | undefined>).includeUnset ===
        "true";
      const values = await ctx.customFields.getValuesForSubject(
        "books",
        "edition",
        editionId,
        { includeUnset },
      );
      return { data: values };
    },
  );

  app.patch(
    "/api/v1/books/:slug/editions/:editionId/custom-fields",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
      const { slug, editionId } = request.params as {
        slug: string;
        editionId: string;
      };
      const book = await bookFromSlug(user.id, slug);
      await ctx.editions.ensureManifestationBelongsToWork(
        "book",
        book.id,
        editionId,
      );
      const body = setCustomFieldValuesSchema.parse(request.body);
      const values = await ctx.customFields.patchValues(
        "books",
        "edition",
        editionId,
        body.values,
        user.id,
      );
      return { data: values };
    },
  );

  // --- Shared Representation Lifecycle (Books contextual routes) ---

  app.get(
    "/api/v1/books/:slug/representations/:repId/impact",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
      const { slug, repId } = request.params as {
        slug: string;
        repId: string;
      };
      const book = await bookFromSlug(user.id, slug);
      const repBookId = await ctx.books.findBookIdForRepresentation(repId);
      if (repBookId !== book.id) {
        throw new NotFoundError("Representation does not belong to this book");
      }
      const impact = await ctx.representations.previewRemovalImpact({
        representationId: repId,
        requestingUserId: user.id,
        workType: "book",
        workId: book.id,
        canDeleteUnderlyingFiles: ctx.authz.can(
          user,
          PERMISSIONS.STORAGE_WRITE,
        ),
      });
      return { data: impact };
    },
  );

  app.delete("/api/v1/books/:slug/representations/:repId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug, repId } = request.params as {
      slug: string;
      repId: string;
    };
    const book = await bookFromSlug(user.id, slug);
    const repBookId = await ctx.books.findBookIdForRepresentation(repId);
    if (repBookId !== book.id) {
      throw new NotFoundError("Representation does not belong to this book");
    }
    const body = representationRemoveSchema.parse(
      request.body && typeof request.body === "object" ? request.body : {},
    );
    const canDeleteFiles = ctx.authz.can(user, PERMISSIONS.STORAGE_WRITE);
    const result = await ctx.representations.removeRepresentation({
      representationId: repId,
      fileService: ctx.files,
      deleteUnderlyingFiles: body.deleteUnderlyingFiles,
      canDeleteUnderlyingFiles: canDeleteFiles,
      onFileDeleted: async (fileId) => {
        await ctx.customFields.deleteValuesForSubject(fileId);
      },
    });
    await ctx.audit.log(
      user.id,
      "representation.removed",
      {
        bookId: book.id,
        deleteUnderlyingFiles: body.deleteUnderlyingFiles,
        deletedFileCount: result.deletedFileIds.length,
      },
      request.ip,
      "representation",
      repId,
    );
    return { data: result };
  });

  app.post(
    "/api/v1/books/:slug/representations/:repId/replace",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
      ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
      const { slug, repId } = request.params as {
        slug: string;
        repId: string;
      };
      const book = await bookFromSlug(user.id, slug);
      const repBookId = await ctx.books.findBookIdForRepresentation(repId);
      if (repBookId !== book.id) {
        throw new NotFoundError("Representation does not belong to this book");
      }

      const ALLOWED_BOOK_EXTS = new Map<string, string>([
        ["epub", "application/epub+zip"],
        ["pdf", "application/pdf"],
        ["cbz", "application/vnd.comicbook+zip"],
        ["cbr", "application/vnd.comicbook-rar"],
        ["mobi", "application/x-mobipocket-ebook"],
        ["azw3", "application/vnd.amazon.ebook"],
      ]);

      let newFileId: string;
      let newFormat: string;
      let deletePreviousFiles = false;

      if (request.isMultipart()) {
        const parts = request.parts();
        let fileBuf: Buffer | null = null;
        let originalFilename = "";
        for await (const part of parts) {
          if (part.type === "file") {
            originalFilename = part.filename ?? "";
            fileBuf = await part.toBuffer();
          } else if (part.fieldname === "deletePreviousFiles") {
            deletePreviousFiles = String(part.value) === "true";
          }
        }
        if (!fileBuf || fileBuf.length === 0) {
          throw new ValidationError("Replacement file is required");
        }
        if (fileBuf.length > ctx.config.MAX_UPLOAD_BYTES) {
          throw new ValidationError("File exceeds maximum upload size");
        }
        const ext = originalFilename.split(".").pop()?.toLowerCase() ?? "";
        const expectedMime = ALLOWED_BOOK_EXTS.get(ext);
        if (!expectedMime) {
          throw new ValidationError(
            `Unsupported book format ".${ext || "unknown"}". Allowed: epub, pdf, cbz, cbr, mobi, azw3.`,
          );
        }
        // Validate magic signature for ZIP-based (EPUB/CBZ) and PDF formats
        if (
          (ext === "epub" || ext === "cbz") &&
          !(fileBuf[0] === 0x50 && fileBuf[1] === 0x4b)
        ) {
          throw new ValidationError(
            `File signature does not match ${ext.toUpperCase()} archive container`,
          );
        }
        if (
          ext === "pdf" &&
          fileBuf.subarray(0, 5).toString("latin1") !== "%PDF-"
        ) {
          throw new ValidationError("File signature does not match PDF header");
        }

        const storageId = await ctx.files.getManagedStorageLocationId();
        if (!storageId) {
          throw new ValidationError("No managed storage location configured");
        }
        const safeName = `books/${book.id}/replacements/${generateId()}.${ext}`;
        newFileId = await ctx.files.storeDerivedFile({
          storageLocationId: storageId,
          relativePath: safeName,
          data: fileBuf,
          mediaType: expectedMime,
        });
        newFormat = ext;
      } else {
        const body = z
          .object({
            fileId: z.string().uuid(),
            deletePreviousFiles: z.boolean().default(false),
          })
          .parse(request.body);
        deletePreviousFiles = body.deletePreviousFiles;
        await ctx.files.requireLibraryAccess(user.id, body.fileId, {
          allowStorageRead: ctx.authz.can(user, PERMISSIONS.STORAGE_READ),
        });
        const existingFile = await ctx.files.getFile(body.fileId);
        const inferred = inferFormatFromPath(existingFile.relativePath);
        if (!ALLOWED_BOOK_EXTS.has(inferred)) {
          throw new ValidationError(
            `Unsupported replacement book format "${inferred}"`,
          );
        }
        newFileId = existingFile.id;
        newFormat = inferred;
      }

      const canDeleteFiles = ctx.authz.can(user, PERMISSIONS.STORAGE_WRITE);
      const result = await ctx.representations.replaceRepresentation({
        representationId: repId,
        newFileId,
        newFormat,
        fileService: ctx.files,
        deletePreviousFiles,
        canDeletePreviousFiles: canDeleteFiles,
        onFileDeleted: async (fileId) => {
          await ctx.customFields.deleteValuesForSubject(fileId);
        },
      });

      // Extract & cache technical metadata once on replacement
      await extractAndCacheBookTechnicalMetadata(
        ctx.db,
        ctx.files,
        newFileId,
        newFormat,
      );

      await ctx.audit.log(
        user.id,
        "representation.replaced",
        {
          bookId: book.id,
          newRepresentationId: result.newRepresentationId,
          sameFormat: result.sameFormat,
          deletePreviousFiles,
        },
        request.ip,
        "representation",
        repId,
      );

      return { data: result };
    },
  );

  app.patch("/api/v1/books/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = updateBookSchema.parse(request.body);
    await ctx.metadataCanonical.setBookFieldsFromEdit(book.id, user.id, body);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/books/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    await ctx.books.deleteBook(book.id);
    return { data: { ok: true } };
  });

  // Destructive-action summary consumed by deletion confirmation before
  // DELETE. Reports files, manifestations, physical holdings/users, Journal
  // data, reviews, and relationships.
  app.get("/api/v1/books/:slug/deletion-preview", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const preview = await ctx.books.getDeletionPreview(book.id);
    return { data: preview };
  });

  // Physical ownership is separate from library membership: holding endpoints
  // resolve the Work without requiring a membership row.
  app.get("/api/v1/books/:slug/physical-holding", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await ctx.books.getBookByRef(slug);
    const holding = await ctx.physicalHoldings.getForUser(user.id, book.id);
    return { data: holding };
  });

  app.post("/api/v1/books/:slug/physical-holding", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { slug } = request.params as { slug: string };
    const book = await ctx.books.getBookByRef(slug);
    const body = physicalHoldingCreateSchema.parse(request.body ?? {});
    const { holding, created } = await ctx.physicalHoldings.markOwned(
      user.id,
      book.id,
      body.manifestationId,
    );
    reply.status(created ? 201 : 200);
    return { data: holding };
  });

  app.patch("/api/v1/books/:slug/physical-holding", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { slug } = request.params as { slug: string };
    const book = await ctx.books.getBookByRef(slug);
    const body = physicalHoldingIdentifySchema.parse(request.body);
    const holding = await ctx.physicalHoldings.identifyEdition(
      user.id,
      book.id,
      body.manifestationId,
    );
    return { data: holding };
  });

  app.delete("/api/v1/books/:slug/physical-holding", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { slug } = request.params as { slug: string };
    const book = await ctx.books.getBookByRef(slug);
    await ctx.physicalHoldings.removeOwnership(user.id, book.id);
    return { data: { ok: true } };
  });

  // Physical copies: Individual copy management (location, condition, etc.)
  // Register specific copyId routes BEFORE slug routes to avoid slug capturing "physical-copies"
  app.get("/api/v1/books/physical-copies/:copyId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { copyId } = request.params as { copyId: string };
    const copy = await ctx.physicalHoldings.getCopy(copyId);
    if (!copy) throw new NotFoundError("Physical copy not found");
    const holding = await ctx.db.query.physicalHoldings.findFirst({
      where: eq(schema.physicalHoldings.id, copy.holdingId),
    });
    if (!holding || holding.userId !== user.id) {
      throw new NotFoundError("Physical copy not found");
    }
    return { data: copy };
  });

  app.patch("/api/v1/books/physical-copies/:copyId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { copyId } = request.params as { copyId: string };
    const copy = await ctx.physicalHoldings.getCopy(copyId);
    if (!copy) throw new NotFoundError("Physical copy not found");
    const holding = await ctx.db.query.physicalHoldings.findFirst({
      where: eq(schema.physicalHoldings.id, copy.holdingId),
    });
    if (!holding || holding.userId !== user.id) {
      throw new NotFoundError("Physical copy not found");
    }
    const body = z
      .object({
        manifestationId: z.string().uuid().optional().nullable(),
        format: z.string().trim().min(1).max(80).optional().nullable(),
        edition: z.string().optional().nullable(),
        location: z.string().optional().nullable(),
        condition: z.string().optional().nullable(),
        isSigned: z.boolean().optional(),
        signer: z.string().optional().nullable(),
        copyNumber: z.number().int().positive().optional().nullable(),
        notes: z.string().optional().nullable(),
      })
      .parse(request.body ?? {});
    const updated = await ctx.physicalHoldings.updateCopy(copyId, body);
    return { data: updated };
  });

  app.delete("/api/v1/books/physical-copies/:copyId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { copyId } = request.params as { copyId: string };
    const copy = await ctx.physicalHoldings.getCopy(copyId);
    if (!copy) throw new NotFoundError("Physical copy not found");
    const holding = await ctx.db.query.physicalHoldings.findFirst({
      where: eq(schema.physicalHoldings.id, copy.holdingId),
    });
    if (!holding || holding.userId !== user.id) {
      throw new NotFoundError("Physical copy not found");
    }
    await ctx.physicalHoldings.deleteCopy(copyId);
    return { data: { ok: true } };
  });

  // Physical copy loans: Lending and return
  app.post(
    "/api/v1/books/physical-copies/:copyId/lend",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
      const { copyId } = request.params as { copyId: string };
      const copy = await ctx.physicalHoldings.getCopy(copyId);
      if (!copy) throw new NotFoundError("Physical copy not found");
      const holding = await ctx.db.query.physicalHoldings.findFirst({
        where: eq(schema.physicalHoldings.id, copy.holdingId),
      });
      if (!holding || holding.userId !== user.id) {
        throw new NotFoundError("Physical copy not found");
      }
      const body = physicalLoanSchema.parse(request.body ?? {});
      const loan = await ctx.physicalHoldings.lendCopy(copyId, body);
      reply.status(201);
      return { data: loan };
    },
  );

  app.post("/api/v1/books/physical-copies/:copyId/return", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { copyId } = request.params as { copyId: string };
    const copy = await ctx.physicalHoldings.getCopy(copyId);
    if (!copy) throw new NotFoundError("Physical copy not found");
    const holding = await ctx.db.query.physicalHoldings.findFirst({
      where: eq(schema.physicalHoldings.id, copy.holdingId),
    });
    if (!holding || holding.userId !== user.id) {
      throw new NotFoundError("Physical copy not found");
    }
    const loan = await ctx.physicalHoldings.returnCopy(copyId);
    if (!loan) {
      throw new ValidationError("No active loan for this copy");
    }
    return { data: loan };
  });

  app.get("/api/v1/books/physical-copies/:copyId/loans", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { copyId } = request.params as { copyId: string };
    const copy = await ctx.physicalHoldings.getCopy(copyId);
    if (!copy) throw new NotFoundError("Physical copy not found");
    const holding = await ctx.db.query.physicalHoldings.findFirst({
      where: eq(schema.physicalHoldings.id, copy.holdingId),
    });
    if (!holding || holding.userId !== user.id) {
      throw new NotFoundError("Physical copy not found");
    }
    const loans = await ctx.physicalHoldings.listLoansForCopy(copyId);
    return { data: loans };
  });

  // Book-scoped copy listing and creation
  app.get("/api/v1/books/:slug/physical-copies", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await ctx.books.getBookByRef(slug);
    const holding = await ctx.physicalHoldings.getForUser(user.id, book.id);
    if (!holding) {
      return { data: [] };
    }
    const copies = await ctx.physicalHoldings.listCopiesForHolding(holding.id);
    return { data: copies };
  });

  app.post("/api/v1/books/:slug/physical-copies", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    const { slug } = request.params as { slug: string };
    const book = await ctx.books.getBookByRef(slug);
    const holding = await ctx.physicalHoldings.getForUser(user.id, book.id);
    if (!holding) {
      throw new ValidationError(
        "Must own work before creating copies (call POST /physical-holding first)",
      );
    }
    const body = z
      .object({
        manifestationId: z.string().uuid().optional().nullable(),
        format: z.string().trim().min(1).max(80).optional().nullable(),
        edition: z.string().optional().nullable(),
        location: z.string().optional().nullable(),
        condition: z.string().optional().nullable(),
        isSigned: z.boolean().optional().default(false),
        signer: z.string().optional().nullable(),
        copyNumber: z.number().int().positive().optional().nullable(),
        notes: z.string().optional().nullable(),
      })
      .parse(request.body ?? {});
    const copy = await ctx.physicalHoldings.createCopy(holding.id, body);
    reply.status(201);
    return { data: copy };
  });

  app.post("/api/v1/books/:slug/membership", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await ctx.books.getBookByRef(slug);
    await ctx.libraryMembership.ensureWorkMembership(user.id, "book", book.id);
    reply.status(201);
    return { data: { ok: true } };
  });

  app.put("/api/v1/books/:slug/authors", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = setAuthorsSchema.parse(request.body);
    await ctx.metadataCanonical.setBookFieldsFromEdit(book.id, user.id, {
      authors: body.authors,
    });
    return { data: { ok: true } };
  });

  app.put("/api/v1/books/:slug/genres", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = setGenresSchema.parse(request.body);
    await ctx.metadataCanonical.setBookFieldsFromEdit(book.id, user.id, {
      genres: body.genres,
    });
    return { data: { ok: true } };
  });

  app.put("/api/v1/books/:slug/series", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = setSeriesSchema.parse(request.body);
    await ctx.books.setSeries(book.id, body.seriesId, body.position);
    return { data: { ok: true } };
  });

  app.patch("/api/v1/books/:slug/metadata", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = fieldOverrideSchema.parse(request.body);
    if (body.field.startsWith("custom.")) {
      throw new ValidationError(
        "Use the custom-fields endpoint for custom metadata fields",
      );
    }
    const customDefs = await ctx.customFields.listByScope("books", "item");
    if (customDefs.some((d) => d.key === body.field)) {
      throw new ValidationError(
        "Use the custom-fields endpoint for custom metadata fields",
      );
    }
    if (
      !getCanonicalFieldsForModule("books").some((f) => f.id === body.field)
    ) {
      throw new ValidationError("Unknown canonical metadata field");
    }
    if (!isBookUserFacingField(body.field as CanonicalFieldId)) {
      throw new ValidationError("This metadata field is not user-editable");
    }
    let canonicalValue = body.value;
    if (body.field === "cover" && body.sourceKey) {
      const coverUrl = z
        .string()
        .trim()
        .url()
        .max(2048)
        .refine((value) => {
          const protocol = new URL(value).protocol;
          return protocol === "https:" || protocol === "http:";
        }, "Cover URL must use HTTP or HTTPS")
        .parse(body.value);
      const target = await ctx.books.getMetadataIngestTarget(book.id);
      if (!target) {
        throw new ValidationError(
          "No file representation is available for cover artwork",
        );
      }
      const coverFileId = await ctx.coverPipeline.fetchAndStoreCoverFromUrl({
        bookId: book.id,
        representationId: target.representationId,
        coverUrl,
        replaceExisting: true,
      });
      if (!coverFileId) {
        throw new ValidationError("The selected cover could not be imported");
      }
      canonicalValue = coverFileId;
    } else if (body.field === "cover") {
      canonicalValue = z.string().uuid().parse(body.value);
    }
    await ctx.metadataCanonical.setCanonicalField({
      subjectType: "book",
      subjectId: book.id,
      field: body.field,
      value: canonicalValue,
      userId: user.id,
      provenance: {
        sourceKey: body.sourceKey ?? "feylore",
        sourceCategory: body.sourceKey
          ? resolveAdoptSourceCategory(body.sourceKey, ctx.metadataRegistry)
          : "canonical",
        origin: body.sourceKey ? "adopt" : "edit",
      },
      lock: true,
    });
    return { data: { ok: true } };
  });

  app.patch("/api/v1/books/:slug/metadata/fields", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = updateBookMetadataFieldsSchema.parse(request.body);
    await ctx.metadataCanonical.setBookFieldsFromEdit(
      book.id,
      user.id,
      body.fields,
    );
    return { data: { ok: true } };
  });

  app.get("/api/v1/books/:slug/metadata/editor", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const editor = await buildBookMetadataEditor(
      ctx.db,
      ctx.metadata,
      ctx.metadataPolicy,
      ctx.metadataProvenance,
      ctx.metadataRegistry,
      ctx.books,
      book.id,
    );
    return { data: editor };
  });

  app.delete("/api/v1/books/:slug/metadata/:field", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug, field } = request.params as { slug: string; field: string };
    const book = await bookFromSlug(user.id, slug);
    if (field.startsWith("custom.")) {
      throw new ValidationError(
        "Use the custom-fields endpoint for custom metadata fields",
      );
    }
    if (!getCanonicalFieldsForModule("books").some((f) => f.id === field)) {
      throw new ValidationError("Unknown canonical metadata field");
    }
    await ctx.metadata.clearOverride("book", book.id, field);
    return { data: { ok: true } };
  });

  app.post("/api/v1/books/:slug/metadata/reextract", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const target = await ctx.books.getMetadataIngestTarget(book.id);
    if (!target) {
      reply.status(404);
      return {
        error: {
          message:
            "No file representation available for metadata re-extraction",
        },
      };
    }
    const result = await reextractBookImportedMetadata(
      ctx.files,
      ctx.metadata,
      ctx.metadataPolicy,
      ctx.metadataCanonical,
      ctx.metadataRegistry,
      ctx.books,
      book.id,
      [target.fileId],
    );
    return { data: { log: result.log } };
  });

  app.post("/api/v1/books/metadata/fetch", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const body = bulkBookMetadataFetchSchema.parse(request.body);
    if (body.refreshCache)
      ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
    const results = await queueBookMetadataRefresh(
      ctx.books,
      ctx.jobs,
      user.id,
      body.bookRefs,
      "bulk",
      body.refreshCache,
    );
    reply.status(202);
    return { data: { results } };
  });

  app.post("/api/v1/books/:slug/metadata/fetch", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const body = z
      .object({ refreshCache: z.boolean().optional() })
      .parse(request.body ?? {});
    if (body.refreshCache)
      ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
    const [result] = await queueBookMetadataRefresh(
      ctx.books,
      ctx.jobs,
      user.id,
      [slug],
      "interactive",
      body.refreshCache,
    );
    if (result?.outcome === "no-file") {
      reply.status(404);
      return {
        error: {
          message: "No file representation available for metadata fetch",
        },
      };
    }
    reply.status(202);
    return { data: { jobId: result!.jobId } };
  });

  app.get("/api/v1/books/:slug/custom-fields", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const includeUnset =
      (request.query as Record<string, string | undefined>).includeUnset ===
      "true";
    const values = await ctx.customFields.getValuesForSubjectWithGlobal(
      "books",
      "item",
      book.id,
      { includeUnset },
    );
    return { data: values };
  });

  app.patch("/api/v1/books/:slug/custom-fields", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = setCustomFieldValuesSchema.parse(request.body);
    const values = await ctx.customFields.patchValuesWithGlobal(
      "books",
      "item",
      book.id,
      body.values,
      user.id,
    );
    return { data: values };
  });

  app.get("/api/v1/books/series/:id/custom-fields", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { id } = request.params as { id: string };
    await ctx.books.ensureSeriesAccess(user.id, id, {
      allowElevated: ctx.authz.can(user, PERMISSIONS.STORAGE_WRITE),
    });
    const values = await ctx.customFields.getValuesForSubject(
      "books",
      "series",
      id,
    );
    return { data: values };
  });

  app.patch("/api/v1/books/series/:id/custom-fields", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { id } = request.params as { id: string };
    await ctx.books.ensureSeriesAccess(user.id, id, {
      allowElevated: ctx.authz.can(user, PERMISSIONS.STORAGE_WRITE),
    });
    const body = setCustomFieldValuesSchema.parse(request.body);
    const values = await ctx.customFields.patchValues(
      "books",
      "series",
      id,
      body.values,
      user.id,
    );
    return { data: values };
  });

  app.get("/api/v1/books/:slug/relationships", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const related = await ctx.relationships.getRelated(
      user.id,
      { type: "book", id: book.id },
      ["semantic"],
      { limit: 50, cursor: 0 },
    );
    const semantic = related.semantic as {
      items: Array<{
        relationshipId: string;
        relationshipType: string;
        type: string;
        id: string;
        title: string;
        slug: string;
        href: string;
        coverFileId: string | null;
        connectionKind: "direct" | "derived_via_source";
      }>;
    };
    return {
      data: semantic.items
        .filter((item) => item.connectionKind === "direct")
        .map((item) => ({
          id: item.relationshipId,
          sourceType: "book",
          sourceId: book.id,
          targetType: item.type,
          targetId: item.id,
          relationshipType: item.relationshipType,
          targetTitle: item.title,
          targetSlug: item.slug,
          targetHref: item.href,
          targetCoverFileId: item.coverFileId,
        })),
    };
  });

  app.get("/api/v1/books/:slug/related", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const query = relatedGroupsQuerySchema.parse(request.query);
    const data = await ctx.relationships.getRelated(
      user.id,
      { type: "book", id: book.id },
      query.groups,
      { limit: query.limit, cursor: query.cursor },
    );
    return { data };
  });

  app.post("/api/v1/books/:slug/relationships", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = sharedRelationshipCreateSchema.parse(request.body);
    await ensureRelationshipTargetAccess(user, body.targetType, body.targetId);
    const relId = await ctx.relationships.create({
      sourceType: "book",
      sourceId: book.id,
      ...body,
    });
    reply.status(201);
    return { data: { id: relId } };
  });

  app.patch("/api/v1/books/:slug/relationships/:relId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const { relId } = request.params as { relId: string };
    const body = sharedRelationshipUpdateSchema.parse(request.body);
    await ctx.relationships.update(relId, body.relationshipType, {
      type: "book",
      id: book.id,
    });
    return { data: { ok: true } };
  });

  app.delete("/api/v1/books/:slug/relationships/:relId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const { relId } = request.params as { relId: string };
    await ctx.relationships.remove(relId, { type: "book", id: book.id });
    return { data: { ok: true } };
  });

  app.get("/api/v1/books/:slug/favorite", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const favorite = await ctx.userState.getFavorite(user.id, "book", book.id);
    return { data: { favorite } };
  });

  app.put("/api/v1/books/:slug/favorite", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = favoriteUpdateSchema.parse(request.body);
    await ctx.userState.setFavorite(user.id, "book", book.id, body.favorite);
    await ctx.activity.record(
      user.id,
      body.favorite
        ? ACTIVITY_TYPES.BOOK_FAVORITED
        : ACTIVITY_TYPES.BOOK_UNFAVORITED,
      {
        subjectType: "book",
        subjectId: book.id,
        payload: { title: book.title, slug: book.slug },
      },
    );
    return { data: { favorite: body.favorite } };
  });

  app.get("/api/v1/books/:slug/rating", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const rating = await ctx.userState.getRating(user.id, "book", book.id);
    return { data: { rating } };
  });

  app.put("/api/v1/books/:slug/rating", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = ratingUpdateSchema.parse(request.body);
    await ctx.userState.setRating(user.id, "book", book.id, body.rating);
    await ctx.activity.record(
      user.id,
      body.rating === null
        ? ACTIVITY_TYPES.BOOK_RATING_CLEARED
        : ACTIVITY_TYPES.BOOK_RATED,
      {
        subjectType: "book",
        subjectId: book.id,
        payload: { title: book.title, slug: book.slug, rating: body.rating },
      },
    );
    return { data: { rating: body.rating } };
  });

  app.get("/api/v1/books/:slug/progress", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const primary = await ctx.readingProgress.getPrimaryProgressForWork(
      user.id,
      "book",
      book.id,
    );
    if (!primary) return { data: null };
    return {
      data: {
        locator: primary.progress.locator,
        representationId: primary.representationId,
        updatedAt: primary.progress.updatedAt,
      },
    };
  });

  app.put("/api/v1/books/:slug/progress", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    await ensureProgressSyncEnabled(ctx.db, user.id);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = progressUpdateSchema.parse(request.body);
    if (!body.representationId) {
      throw new ValidationError("representationId is required");
    }
    await ctx.books.ensureRepresentationAccess(user.id, body.representationId);
    const previous = await ctx.readingProgress.getPrimaryProgressForWork(
      user.id,
      "book",
      book.id,
    );
    const result = await ctx.readingProgress.setProgress(
      user.id,
      body.representationId,
      body,
    );
    if (!result.accepted) {
      throw new AppError("STALE_PROGRESS", "Stale progress", 409, {
        current: result.current,
      });
    }
    await ctx.userState.addHistory(
      user.id,
      "book",
      book.id,
      "progress_updated",
      {
        locator: body.locator,
      },
    );

    const bookPayload = { title: book.title, slug: book.slug };
    if (!previous) {
      await ctx.activity.record(user.id, ACTIVITY_TYPES.BOOK_READING_STARTED, {
        subjectType: "book",
        subjectId: book.id,
        payload: bookPayload,
      });
    }

    const finished =
      (body.locator.totalProgression ?? body.locator.progression ?? 0) >= 0.99;
    if (finished) {
      await ctx.activity.record(user.id, ACTIVITY_TYPES.BOOK_READING_FINISHED, {
        subjectType: "book",
        subjectId: book.id,
        payload: bookPayload,
      });
    } else {
      await ctx.activity.record(user.id, ACTIVITY_TYPES.BOOK_PROGRESS_UPDATED, {
        subjectType: "book",
        subjectId: book.id,
        payload: { ...bookPayload, locator: body.locator },
      });
    }

    return { data: { ok: true } };
  });

  app.get("/api/v1/books/:slug/history", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const rows = await ctx.userState.listHistory(user.id, "book", book.id);
    return {
      data: rows.map((r) => ({
        id: r.id,
        eventType: r.eventType,
        payload: r.payload,
        occurredAt: r.occurredAt.toISOString(),
      })),
    };
  });

  app.get("/api/v1/books/:slug/bookmarks", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const bookmarks = await ctx.userState.listBookmarks(
      user.id,
      "book",
      book.id,
    );
    return { data: bookmarks };
  });

  app.post("/api/v1/books/:slug/bookmarks", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = bookmarkCreateSchema.parse(request.body);
    const bookmark = await ctx.userState.createBookmark(
      user.id,
      "book",
      book.id,
      body,
    );
    reply.status(201);
    return { data: bookmark };
  });

  app.delete("/api/v1/books/:slug/bookmarks/:bookmarkId", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug, bookmarkId } = request.params as {
      slug: string;
      bookmarkId: string;
    };
    await bookFromSlug(user.id, slug);
    await ctx.userState.deleteBookmark(user.id, bookmarkId);
    return { data: { ok: true } };
  });

  app.get("/api/v1/books/:slug/annotations", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const annotations = await ctx.userState.listAnnotations(
      user.id,
      "book",
      book.id,
    );
    return { data: annotations };
  });

  app.post("/api/v1/books/:slug/annotations", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const body = annotationCreateSchema.parse(request.body);
    const annotation = await ctx.userState.createAnnotation(
      user.id,
      "book",
      book.id,
      body,
    );
    reply.status(201);
    return { data: annotation };
  });

  app.patch(
    "/api/v1/books/:slug/annotations/:annotationId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
      const { slug, annotationId } = request.params as {
        slug: string;
        annotationId: string;
      };
      await bookFromSlug(user.id, slug);
      const body = annotationUpdateSchema.parse(request.body);
      const annotation = await ctx.userState.updateAnnotation(
        user.id,
        annotationId,
        body,
      );
      return { data: annotation };
    },
  );

  app.delete(
    "/api/v1/books/:slug/annotations/:annotationId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
      const { slug, annotationId } = request.params as {
        slug: string;
        annotationId: string;
      };
      await bookFromSlug(user.id, slug);
      await ctx.userState.deleteAnnotation(user.id, annotationId);
      return { data: { ok: true } };
    },
  );

  app.get("/api/v1/universes", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const query = universeDirectoryQuerySchema.parse(request.query);
    return { data: await ctx.shelves.listUniverseDirectory(user, query) };
  });

  app.get("/api/v1/shelves/subject", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const query = shelfSubjectDiscoveryQuerySchema.parse(request.query);
    const permissionByType: Record<string, Permission> = {
      book: PERMISSIONS.BOOKS_READ,
      audiobook: PERMISSIONS.AUDIOBOOKS_READ,
      movie: PERMISSIONS.MOVIES_READ,
      album: PERMISSIONS.MUSIC_READ,
      track: PERMISSIONS.MUSIC_READ,
      artist: PERMISSIONS.MUSIC_READ,
      show: PERMISSIONS.TV_READ,
      tv_episode: PERMISSIONS.TV_READ,
      podcast: PERMISSIONS.AUDIOBOOKS_READ,
      podcast_episode: PERMISSIONS.AUDIOBOOKS_READ,
    };
    const permission = permissionByType[query.subjectType];
    if (!permission)
      throw new ValidationError("Unsupported Shelf discovery subject");
    ctx.authz.require(user, permission);
    const scope =
      query.scope && isShelfScopeId(query.scope) ? query.scope : undefined;
    if (query.scope && !scope)
      throw new ValidationError("Invalid Shelf discovery scope");
    const shelves = await ctx.shelves.discoverShelvesForSubject(
      user,
      query.subjectType,
      query.subjectId,
      scope,
    );
    const orders = await ctx.orders.listContextualSubjectEntries(
      query.subjectType,
      query.subjectId,
      shelves.map((item) => item.shelf.id),
    );
    return {
      data: {
        shelves,
        orders: orders.map((entry) => ({
          orderId: entry.order_id,
          orderName: entry.order_name,
          shelfId: entry.shelf_id,
          shelfName: entry.shelf_name,
          shelfKind: entry.shelf_kind,
          position: entry.position,
          entryTitle: entry.entry_title,
        })),
      },
    };
  });

  app.get("/api/v1/books/:slug/shelves", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const { slug } = request.params as { slug: string };
    const book = await bookFromSlug(user.id, slug);
    const shelves = await ctx.shelves.listShelvesForSubject(
      user,
      "book",
      book.id,
      "books",
    );
    return { data: shelves };
  });

  app.get("/api/v1/audiobooks", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const query = audiobookListQuerySchema.parse(request.query);
    const result = await ctx.audiobooks.listAudiobooksForUser(user.id, query);
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor ?? null, prevCursor: null },
    };
  });

  app.post("/api/v1/audiobooks", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const body = createAudiobookSchema.parse(request.body);
    const id = await ctx.audiobooks.createAudiobook(body);
    await ctx.libraryMembership.ensureWorkMembership(user.id, "audiobook", id);
    const audiobook = await ctx.audiobooks.getAudiobook(id);
    reply.status(201);
    return { data: audiobook };
  });

  app.get("/api/v1/audiobooks/authors", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const authors = await ctx.audiobooks.listAuthorsForUser(user.id);
    return { data: authors };
  });

  app.get("/api/v1/audiobooks/narrators", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const narrators = await ctx.audiobooks.listNarratorsForUser(user.id);
    return { data: narrators };
  });

  app.get("/api/v1/audiobooks/series", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const series = await ctx.audiobooks.listSeries();
    return { data: series };
  });

  app.post("/api/v1/audiobooks/import", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const body = audiobookImportSchema.parse(request.body);
    const libraryId =
      body.targetLibraryId ??
      (await ctx.libraries.getDefaultAudiobookLibrary())?.id;
    if (!libraryId)
      throw new ValidationError(
        "Select an enabled audiobooks destination library",
      );
    const items = await ctx.intake.importIndexedFileIds(
      user.id,
      libraryId,
      body.fileIds,
    );
    reply.status(200);
    return { data: { items } };
  });

  app.get("/api/v1/audiobooks/:slug", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const detail = await ctx.audiobooks.getAudiobookDetail(
      audiobook.id,
      user.id,
    );
    const related = await ctx.relationships.getRelated(
      user.id,
      { type: "audiobook", id: audiobook.id },
      ["semantic"],
      { limit: 50, cursor: 0 },
    );
    const semantic = related.semantic as {
      items: Array<{
        relationshipId: string;
        relationshipType: string;
        type: string;
        id: string;
        title: string;
        slug: string;
        href: string;
      }>;
    };
    const relationships = semantic.items.map((item) => ({
      id: item.relationshipId,
      targetType: item.type,
      targetId: item.id,
      relationshipType: item.relationshipType,
      targetTitle: item.title,
      targetSlug: item.slug,
      targetHref: item.href,
    }));
    return { data: { ...detail, relationships } };
  });

  app.patch("/api/v1/audiobooks/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const body = updateAudiobookSchema.parse(request.body);
    await ctx.audiobooks.updateAudiobook(audiobook.id, body);
    if (body.authors)
      await ctx.audiobooks.setAuthors(audiobook.id, body.authors);
    if (body.narrators) {
      await ctx.audiobooks.setNarrators(audiobook.id, body.narrators);
    }
    if (body.genres) await ctx.audiobooks.setGenres(audiobook.id, body.genres);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/audiobooks/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    await ctx.audiobooks.deleteAudiobook(audiobook.id);
    return { data: { ok: true } };
  });

  app.post("/api/v1/audiobooks/:slug/membership", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const audiobook = await ctx.audiobooks.getAudiobookByRef(slug);
    await ctx.libraryMembership.ensureWorkMembership(
      user.id,
      "audiobook",
      audiobook.id,
    );
    reply.status(201);
    return { data: { ok: true } };
  });

  app.put("/api/v1/audiobooks/:slug/authors", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const body = setAudiobookAuthorsSchema.parse(request.body);
    await ctx.audiobooks.setAuthors(audiobook.id, body.authors);
    return { data: { ok: true } };
  });

  app.put("/api/v1/audiobooks/:slug/narrators", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const body = setNarratorsSchema.parse(request.body);
    await ctx.audiobooks.setNarrators(audiobook.id, body.narrators);
    return { data: { ok: true } };
  });

  app.put("/api/v1/audiobooks/:slug/genres", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const body = setAudiobookGenresSchema.parse(request.body);
    await ctx.audiobooks.setGenres(audiobook.id, body.genres);
    return { data: { ok: true } };
  });

  app.put("/api/v1/audiobooks/:slug/series", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const body = setAudiobookSeriesSchema.parse(request.body);
    await ctx.audiobooks.setSeries(audiobook.id, body.seriesId, body.position);
    return { data: { ok: true } };
  });

  app.patch("/api/v1/audiobooks/:slug/metadata", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const body = fieldOverrideSchema.parse(request.body);
    await ctx.metadata.setOverride({
      subjectType: "audiobook",
      subjectId: audiobook.id,
      field: body.field,
      value: body.value,
      userId: user.id,
    });
    return { data: { ok: true } };
  });

  app.get("/api/v1/audiobooks/:slug/relationships", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const related = await ctx.relationships.getRelated(
      user.id,
      { type: "audiobook", id: audiobook.id },
      ["semantic"],
      { limit: 50, cursor: 0 },
    );
    const semantic = related.semantic as {
      items: Array<{
        relationshipId: string;
        relationshipType: string;
        type: string;
        id: string;
        title: string;
        slug: string;
        href: string;
        coverFileId: string | null;
        connectionKind: "direct" | "derived_via_source";
      }>;
    };
    return {
      data: semantic.items
        .filter((item) => item.connectionKind === "direct")
        .map((item) => ({
          id: item.relationshipId,
          sourceType: "audiobook",
          sourceId: audiobook.id,
          targetType: item.type,
          targetId: item.id,
          relationshipType: item.relationshipType,
          targetTitle: item.title,
          targetSlug: item.slug,
          targetHref: item.href,
          targetCoverFileId: item.coverFileId,
        })),
    };
  });

  app.get("/api/v1/audiobooks/:slug/related", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const query = relatedGroupsQuerySchema.parse(request.query);
    const data = await ctx.relationships.getRelated(
      user.id,
      { type: "audiobook", id: audiobook.id },
      query.groups,
      { limit: query.limit, cursor: query.cursor },
    );
    return { data };
  });

  app.post("/api/v1/audiobooks/:slug/relationships", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const body = sharedRelationshipCreateSchema.parse(request.body);
    await ensureRelationshipTargetAccess(user, body.targetType, body.targetId);
    const relId = await ctx.relationships.create({
      sourceType: "audiobook",
      sourceId: audiobook.id,
      ...body,
    });
    reply.status(201);
    return { data: { id: relId } };
  });

  app.patch(
    "/api/v1/audiobooks/:slug/relationships/:relId",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
      const { slug } = request.params as { slug: string };
      const audiobook = await audiobookFromSlug(user.id, slug);
      const { relId } = request.params as { relId: string };
      const body = sharedRelationshipUpdateSchema.parse(request.body);
      await ctx.relationships.update(relId, body.relationshipType, {
        type: "audiobook",
        id: audiobook.id,
      });
      return { data: { ok: true } };
    },
  );

  app.delete(
    "/api/v1/audiobooks/:slug/relationships/:relId",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
      const { slug } = request.params as { slug: string };
      const audiobook = await audiobookFromSlug(user.id, slug);
      const { relId } = request.params as { relId: string };
      await ctx.relationships.remove(relId, {
        type: "audiobook",
        id: audiobook.id,
      });
      return { data: { ok: true } };
    },
  );

  app.get("/api/v1/audiobooks/:slug/favorite", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const favorite = await ctx.userState.getFavorite(
      user.id,
      "audiobook",
      audiobook.id,
    );
    return { data: { favorite } };
  });

  app.put("/api/v1/audiobooks/:slug/favorite", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const body = audiobookFavoriteUpdateSchema.parse(request.body);
    await ctx.userState.setFavorite(
      user.id,
      "audiobook",
      audiobook.id,
      body.favorite,
    );
    await ctx.activity.record(
      user.id,
      body.favorite
        ? ACTIVITY_TYPES.AUDIOBOOK_FAVORITED
        : ACTIVITY_TYPES.AUDIOBOOK_UNFAVORITED,
      {
        subjectType: "audiobook",
        subjectId: audiobook.id,
        payload: { title: audiobook.title, slug: audiobook.slug },
      },
    );
    return { data: { favorite: body.favorite } };
  });

  app.get("/api/v1/audiobooks/:slug/rating", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const rating = await ctx.userState.getRating(
      user.id,
      "audiobook",
      audiobook.id,
    );
    return { data: { rating } };
  });

  app.put("/api/v1/audiobooks/:slug/rating", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_WRITE);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const body = audiobookRatingUpdateSchema.parse(request.body);
    await ctx.userState.setRating(
      user.id,
      "audiobook",
      audiobook.id,
      body.rating,
    );
    await ctx.activity.record(
      user.id,
      body.rating === null
        ? ACTIVITY_TYPES.AUDIOBOOK_RATING_CLEARED
        : ACTIVITY_TYPES.AUDIOBOOK_RATED,
      {
        subjectType: "audiobook",
        subjectId: audiobook.id,
        payload: {
          title: audiobook.title,
          slug: audiobook.slug,
          rating: body.rating,
        },
      },
    );
    return { data: { rating: body.rating } };
  });

  app.get("/api/v1/audiobooks/:slug/history", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const { slug } = request.params as { slug: string };
    const audiobook = await audiobookFromSlug(user.id, slug);
    const rows = await ctx.userState.listHistory(
      user.id,
      "audiobook",
      audiobook.id,
    );
    return {
      data: rows.map((r) => ({
        id: r.id,
        eventType: r.eventType,
        payload: r.payload,
        occurredAt: r.occurredAt.toISOString(),
      })),
    };
  });

  app.get("/api/v1/music/albums", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const query = albumListQuerySchema.parse(request.query);
    const result = await ctx.music.listAlbumsForUser(user.id, query);
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor ?? null, prevCursor: null },
    };
  });

  app.post("/api/v1/music/albums", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const body = createAlbumSchema.parse(request.body);
    const id = await ctx.music.createAlbum(body);
    await ctx.libraryMembership.ensureWorkMembership(user.id, "album", id);
    const album = await ctx.music.getAlbum(id);
    reply.status(201);
    return { data: album };
  });

  app.get("/api/v1/music/artists", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const query = artistListQuerySchema.parse(request.query);
    const result = await ctx.music.listArtistsForUser(user.id, query);
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor ?? null },
    };
  });

  app.get("/api/v1/music/genres", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const genres = await ctx.music.listGenresForUser(user.id);
    return { data: genres };
  });

  app.post("/api/v1/music/albums/import", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const body = musicImportSchema.parse(request.body);
    const libraryId =
      body.targetLibraryId ??
      (await ctx.libraries.getDefaultMusicLibrary())?.id;
    if (!libraryId)
      throw new ValidationError("Select an enabled music destination library");
    const items = await ctx.intake.importIndexedFileIds(
      user.id,
      libraryId,
      body.fileIds,
    );
    reply.status(200);
    return { data: { items } };
  });

  // Save opaque IDs only. Restoring still requests an authorized manifest for every track.
  app.get("/api/v1/music/queue", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const prefs = await ctx.db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, user.id),
      columns: { settingsJson: true },
    });
    return {
      data:
        savedQueueSchema.safeParse(prefs?.settingsJson?.musicQueue).data ??
        null,
    };
  });
  app.put("/api/v1/music/queue", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { queue } = z
      .object({ queue: savedQueueSchema.nullable() })
      .strict()
      .parse(request.body);
    await ctx.db.$client.query(
      `INSERT INTO user_preferences(user_id,settings_json) VALUES ($1,$2::jsonb)
      ON CONFLICT (user_id) DO UPDATE SET settings_json=(coalesce(user_preferences.settings_json,'{}'::jsonb)-'musicQueue')||excluded.settings_json`,
      [user.id, JSON.stringify(queue ? { musicQueue: queue } : {})],
    );
    return { data: queue };
  });

  app.get("/api/v1/music/playlists", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const playlists = await ctx.music.listPlaylistsForUser(user.id);
    return { data: playlists };
  });

  app.post("/api/v1/music/playlists", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const body = createPlaylistSchema.parse(request.body);
    const id = await ctx.music.createPlaylist(user.id, body);
    const playlists = await ctx.music.listPlaylistsForUser(user.id);
    const playlist = playlists.find((p) => p.id === id);
    reply.status(201);
    return { data: playlist };
  });

  app.get("/api/v1/music/playlists/:slug", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { slug } = request.params as { slug: string };
    const detail = await ctx.music.getPlaylistDetail(user.id, slug);
    return { data: detail };
  });

  app.patch("/api/v1/music/playlists/:slug", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { slug } = request.params as { slug: string };
    const body = updatePlaylistSchema.parse(request.body);
    await ctx.music.updatePlaylist(user.id, slug, body);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/music/playlists/:slug", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { slug } = request.params as { slug: string };
    await ctx.music.deletePlaylist(user.id, slug);
    return { data: { ok: true } };
  });

  app.post("/api/v1/music/playlists/:slug/tracks", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { slug } = request.params as { slug: string };
    const body = playlistTrackMutationSchema.parse(request.body);
    await ctx.music.addTrackToPlaylist(user.id, slug, body.trackId);
    reply.status(201);
    return { data: { ok: true } };
  });

  app.delete(
    "/api/v1/music/playlists/:slug/tracks/:trackId",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
      const { slug, trackId } = request.params as {
        slug: string;
        trackId: string;
      };
      await ctx.music.removeTrackFromPlaylist(user.id, slug, trackId);
      return { data: { ok: true } };
    },
  );

  app.put("/api/v1/music/playlists/:slug/reorder", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { slug } = request.params as { slug: string };
    const body = playlistReorderSchema.parse(request.body);
    if (body.entryIds?.length) {
      await ctx.music.reorderPlaylistEntries(user.id, slug, body.entryIds);
    } else if (body.trackIds?.length) {
      await ctx.music.reorderPlaylistTracks(user.id, slug, body.trackIds);
    }
    return { data: { ok: true } };
  });

  app.get("/api/v1/music/artists/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { slug } = request.params as { slug: string };
    const artist = await artistFromSlug(user.id, slug);
    const detail = await ctx.music.getArtistDetail(artist.id, user.id);
    return { data: detail };
  });

  app.get("/api/v1/music/tracks/:trackId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { trackId } = request.params as { trackId: string };
    const detail = await ctx.music.getTrackDetail(trackId, user.id);
    return { data: detail };
  });

  app.get("/api/v1/music/albums/:slug", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { slug } = request.params as { slug: string };
    const album = await albumFromSlug(user.id, slug);
    const detail = await ctx.music.getAlbumDetail(album.id, user.id);
    return { data: detail };
  });

  app.patch("/api/v1/music/albums/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { slug } = request.params as { slug: string };
    const album = await albumFromSlug(user.id, slug);
    const body = updateAlbumSchema.parse(request.body);
    await ctx.music.updateAlbum(album.id, body);
    if (body.artistIds)
      await ctx.music.setAlbumArtists(album.id, body.artistIds);
    if (body.artistNames) {
      const artistIds: string[] = [];
      for (const name of body.artistNames) {
        artistIds.push(await ctx.music.findOrCreateArtistByName(name));
      }
      await ctx.music.setAlbumArtists(album.id, artistIds);
    }
    if (body.genres) await ctx.music.setAlbumGenres(album.id, body.genres);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/music/albums/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { slug } = request.params as { slug: string };
    const album = await albumFromSlug(user.id, slug);
    await ctx.music.deleteAlbum(album.id);
    return { data: { ok: true } };
  });

  app.post("/api/v1/music/albums/:slug/membership", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { slug } = request.params as { slug: string };
    const album = await ctx.music.getAlbumByRef(slug);
    await ctx.libraryMembership.ensureWorkMembership(
      user.id,
      "album",
      album.id,
    );
    reply.status(201);
    return { data: { ok: true } };
  });

  app.put("/api/v1/music/albums/:slug/artists", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { slug } = request.params as { slug: string };
    const album = await albumFromSlug(user.id, slug);
    const body = setAlbumArtistsSchema.parse(request.body);
    await ctx.music.setAlbumArtists(album.id, body.artistIds);
    return { data: { ok: true } };
  });

  app.put("/api/v1/music/albums/:slug/genres", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { slug } = request.params as { slug: string };
    const album = await albumFromSlug(user.id, slug);
    const body = setAlbumGenresSchema.parse(request.body);
    await ctx.music.setAlbumGenres(album.id, body.genres);
    return { data: { ok: true } };
  });

  app.patch("/api/v1/music/albums/:slug/metadata", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { slug } = request.params as { slug: string };
    const album = await albumFromSlug(user.id, slug);
    const body = fieldOverrideSchema.parse(request.body);
    await ctx.metadata.setOverride({
      subjectType: "album",
      subjectId: album.id,
      field: body.field,
      value: body.value,
      userId: user.id,
    });
    return { data: { ok: true } };
  });

  app.get("/api/v1/music/albums/:slug/favorite", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { slug } = request.params as { slug: string };
    const album = await albumFromSlug(user.id, slug);
    const favorite = await ctx.userState.getFavorite(
      user.id,
      "album",
      album.id,
    );
    return { data: { favorite } };
  });

  app.put("/api/v1/music/albums/:slug/favorite", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { slug } = request.params as { slug: string };
    const album = await albumFromSlug(user.id, slug);
    const body = musicFavoriteUpdateSchema.parse(request.body);
    await ctx.userState.setFavorite(user.id, "album", album.id, body.favorite);
    return { data: { favorite: body.favorite } };
  });

  app.get("/api/v1/music/albums/:slug/history", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { slug } = request.params as { slug: string };
    const album = await albumFromSlug(user.id, slug);
    const rows = await ctx.userState.listHistory(user.id, "album", album.id);
    return {
      data: rows.map((r) => ({
        id: r.id,
        eventType: r.eventType,
        payload: r.payload,
        occurredAt: r.occurredAt.toISOString(),
      })),
    };
  });

  app.get("/api/v1/music/albums/:slug/playback", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { slug } = request.params as { slug: string };
    const album = await albumFromSlug(user.id, slug);
    const manifests = await ctx.music.getPlaybackManifestsForAlbum(
      album.id,
      user.id,
    );
    return { data: manifests };
  });

  app.get("/api/v1/music/albums/:slug/tracks", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const { slug } = request.params as { slug: string };
    const album = await albumFromSlug(user.id, slug);
    const detail = await ctx.music.getAlbumDetail(album.id, user.id);
    return { data: detail.tracks };
  });

  app.post("/api/v1/music/albums/:slug/tracks", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
    const { slug } = request.params as { slug: string };
    const album = await albumFromSlug(user.id, slug);
    const body = z
      .object({
        title: z.string().min(1),
        discNumber: z.number().int().optional(),
        trackNumber: z.number().int().optional(),
        durationSeconds: z.number().int().optional(),
        artistNames: z.array(z.string().min(1)).optional(),
      })
      .parse(request.body);
    const trackId = await ctx.music.createTrackForAlbum(album.id, body);
    reply.status(201);
    return { data: { id: trackId } };
  });

  app.delete(
    "/api/v1/music/albums/:slug/tracks/:trackSlug",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.MUSIC_WRITE);
      const { slug, trackSlug } = request.params as {
        slug: string;
        trackSlug: string;
      };
      const album = await albumFromSlug(user.id, slug);
      const tracks = await ctx.music.listTracksForAlbum(album.id);
      const track = tracks.find((t) => t.slug === trackSlug);
      if (!track) throw new NotFoundError("Track not found");
      await ctx.music.deleteTrack(track.id);
      return { data: { ok: true } };
    },
  );

  app.get("/api/v1/movies", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    const query = movieListQuerySchema.parse(request.query);
    const result = await ctx.movies.listMoviesForUser(user.id, query);
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor ?? null, prevCursor: null },
    };
  });

  app.post("/api/v1/movies", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const body = createMovieSchema.parse(request.body);
    const id = await ctx.movies.createMovie(body);
    await ctx.libraryMembership.ensureWorkMembership(user.id, "movie", id);
    const movie = await ctx.movies.getMovie(id);
    reply.status(201);
    return { data: movie };
  });

  app.get("/api/v1/movies/genres", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    const memberships = await ctx.libraryMembership.listForUser(
      user.id,
      "movie",
    );
    if (memberships.length === 0) return { data: [] };
    const movieIds = memberships.map((m) => m.targetId);
    const rows = await ctx.db
      .select({ name: schema.movieGenres.name })
      .from(schema.movieGenres)
      .where(inArray(schema.movieGenres.movieId, movieIds));
    return {
      data: [...new Set(rows.map((r) => r.name))].sort((a, b) =>
        a.localeCompare(b),
      ),
    };
  });

  app.get("/api/v1/movies/collections", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    const collections = await ctx.movies.listCollections();
    return { data: collections };
  });

  app.post("/api/v1/movies/collections", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const body = createMovieCollectionSchema.parse(request.body);
    const id = await ctx.movies.createCollection(body);
    const collections = await ctx.movies.listCollections();
    const collection = collections.find((c) => c.id === id);
    reply.status(201);
    return { data: collection };
  });

  app.get("/api/v1/movies/collections/:slug", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    const { slug } = request.params as { slug: string };
    const detail = await ctx.movies.getCollectionDetail(slug, user.id);
    return { data: detail };
  });

  app.patch("/api/v1/movies/collections/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { slug } = request.params as { slug: string };
    const body = updateMovieCollectionSchema.parse(request.body);
    const collection = await ctx.movies.getCollectionBySlug(slug);
    await ctx.movies.updateCollection(collection.id, body);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/movies/collections/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { slug } = request.params as { slug: string };
    const collection = await ctx.movies.getCollectionBySlug(slug);
    await ctx.movies.deleteCollection(collection.id);
    return { data: { ok: true } };
  });

  app.post(
    "/api/v1/movies/collections/:slug/movies",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
      const { slug } = request.params as { slug: string };
      const body = movieCollectionMembershipSchema.parse(request.body);
      const collection = await ctx.movies.getCollectionBySlug(slug);
      await ctx.movies.ensureUserAccess(user.id, body.movieId);
      await ctx.movies.addMovieToCollection(collection.id, body.movieId);
      reply.status(201);
      return { data: { ok: true } };
    },
  );

  app.delete(
    "/api/v1/movies/collections/:slug/movies/:movieId",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
      const { slug, movieId } = request.params as {
        slug: string;
        movieId: string;
      };
      const collection = await ctx.movies.getCollectionBySlug(slug);
      await ctx.movies.ensureUserAccess(user.id, movieId);
      await ctx.movies.removeMovieFromCollection(collection.id, movieId);
      return { data: { ok: true } };
    },
  );

  app.put("/api/v1/movies/collections/:slug/reorder", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { slug } = request.params as { slug: string };
    const body = movieCollectionReorderSchema.parse(request.body);
    const collection = await ctx.movies.getCollectionBySlug(slug);
    await ctx.movies.reorderCollectionMovies(collection.id, body.movieIds);
    return { data: { ok: true } };
  });

  app.post("/api/v1/movies/import", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const body = movieImportSchema.parse(request.body);
    const items = await ctx.intake.importIndexedFileIds(
      user.id,
      body.targetLibraryId,
      body.fileIds,
    );
    reply.status(200);
    return { data: { items } };
  });

  app.get("/api/v1/movies/people/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    const { slug } = request.params as { slug: string };
    const person = await ctx.db.query.people.findFirst({
      where: eq(schema.people.slug, slug),
    });
    if (!person) throw new NotFoundError("Person not found");

    const memberships = await ctx.libraryMembership.listForUser(
      user.id,
      "movie",
    );
    const accessibleMovieIds = memberships.map((m) => m.targetId);
    if (accessibleMovieIds.length === 0) {
      throw new ForbiddenError("Person not in your library");
    }

    const creditRows = await ctx.db
      .select({
        movieId: schema.personCredits.targetId,
        movieSlug: schema.movies.slug,
        movieTitle: schema.movies.title,
        role: schema.personCredits.role,
        character: schema.personCredits.character,
        sortOrder: schema.personCredits.sortOrder,
      })
      .from(schema.personCredits)
      .innerJoin(
        schema.movies,
        eq(schema.personCredits.targetId, schema.movies.id),
      )
      .where(
        and(
          eq(schema.personCredits.targetType, "movie"),
          eq(schema.personCredits.peopleId, person.id),
          inArray(schema.personCredits.targetId, accessibleMovieIds),
        ),
      )
      .orderBy(asc(schema.personCredits.sortOrder));

    if (creditRows.length === 0) {
      throw new ForbiddenError("Person not in your library");
    }

    return {
      data: {
        id: person.id,
        slug: person.slug,
        slugStatus: "canonical" as const,
        name: person.name,
        sortName: person.sortName,
        credits: creditRows.map((row) => ({
          movieId: row.movieId,
          movieSlug: row.movieSlug,
          movieTitle: row.movieTitle,
          role: row.role,
          character: row.character,
          sortOrder: row.sortOrder,
        })),
      },
    };
  });

  app.get("/api/v1/movies/:slug", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    const { slug } = request.params as { slug: string };
    const movie = await movieFromSlug(user.id, slug);
    const detail = await ctx.movies.getMovieDetail(movie.id, user.id);
    return { data: detail };
  });

  app.patch("/api/v1/movies/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { slug } = request.params as { slug: string };
    const movie = await movieFromSlug(user.id, slug);
    const body = updateMovieSchema.parse(request.body);
    await ctx.movies.updateMovie(movie.id, body);
    if (body.genres) await ctx.movies.setGenres(movie.id, body.genres);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/movies/:slug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { slug } = request.params as { slug: string };
    const movie = await movieFromSlug(user.id, slug);
    await ctx.movies.deleteMovie(movie.id);
    return { data: { ok: true } };
  });

  app.post("/api/v1/movies/:slug/membership", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { slug } = request.params as { slug: string };
    const movie = await ctx.movies.getMovieByRef(slug);
    await ctx.libraryMembership.ensureWorkMembership(
      user.id,
      "movie",
      movie.id,
    );
    reply.status(201);
    return { data: { ok: true } };
  });

  app.put("/api/v1/movies/:slug/genres", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { slug } = request.params as { slug: string };
    const movie = await movieFromSlug(user.id, slug);
    const body = setMovieGenresSchema.parse(request.body);
    await ctx.movies.setGenres(movie.id, body.genres);
    return { data: { ok: true } };
  });

  app.put("/api/v1/movies/:slug/credits", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { slug } = request.params as { slug: string };
    const movie = await movieFromSlug(user.id, slug);
    const body = setMovieCreditsSchema.parse(request.body);
    await ctx.movies.setCredits(movie.id, body.credits);
    return { data: { ok: true } };
  });

  app.patch("/api/v1/movies/:slug/metadata", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { slug } = request.params as { slug: string };
    const movie = await movieFromSlug(user.id, slug);
    const body = fieldOverrideSchema.parse(request.body);
    await ctx.metadata.setOverride({
      subjectType: "movie",
      subjectId: movie.id,
      field: body.field,
      value: body.value,
      userId: user.id,
    });
    return { data: { ok: true } };
  });

  app.get("/api/v1/movies/:slug/favorite", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    const { slug } = request.params as { slug: string };
    const movie = await movieFromSlug(user.id, slug);
    const favorite = await ctx.userState.getFavorite(
      user.id,
      "movie",
      movie.id,
    );
    return { data: { favorite } };
  });

  app.get("/api/v1/movies/:slug/shelves", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    const { slug } = request.params as { slug: string };
    const movie = await movieFromSlug(user.id, slug);
    const shelves = await ctx.shelves.listShelvesForSubject(
      user,
      "movie",
      movie.id,
      "movies",
    );
    return { data: shelves };
  });

  app.put("/api/v1/movies/:slug/favorite", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { slug } = request.params as { slug: string };
    const movie = await movieFromSlug(user.id, slug);
    const body = movieFavoriteUpdateSchema.parse(request.body);
    await ctx.userState.setFavorite(user.id, "movie", movie.id, body.favorite);
    return { data: { favorite: body.favorite } };
  });

  app.get("/api/v1/movies/:slug/rating", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    const { slug } = request.params as { slug: string };
    const movie = await movieFromSlug(user.id, slug);
    const rating = await ctx.userState.getRating(user.id, "movie", movie.id);
    return { data: { rating } };
  });

  app.put("/api/v1/movies/:slug/rating", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.MOVIES_WRITE);
    const { slug } = request.params as { slug: string };
    const movie = await movieFromSlug(user.id, slug);
    const body = movieRatingUpdateSchema.parse(request.body);
    await ctx.userState.setRating(user.id, "movie", movie.id, body.rating);
    return { data: { rating: body.rating } };
  });

  registerEntityRelationshipRoutes(app, ctx, {
    prefix: "/api/v1/movies/:slug",
    entityType: "movie",
    readPermission: PERMISSIONS.MOVIES_READ,
    writePermission: PERMISSIONS.MOVIES_WRITE,
    resolveEntityId: async (userId, request) => {
      const { slug } = request.params as { slug: string };
      const movie = await movieFromSlug(userId, slug);
      return movie.id;
    },
  });

  app.get("/api/v1/movies/:slug/playback", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    const { slug } = request.params as { slug: string };
    const movie = await movieFromSlug(user.id, slug);
    const representationId = await ctx.movies.getPrimaryRepresentationId(
      movie.id,
      user.id,
    );
    if (!representationId) {
      throw new NotFoundError("No playback representation");
    }
    const manifest = await ctx.playback.getPlaybackManifest(
      user.id,
      representationId,
    );
    return { data: manifest };
  });

  app.get("/api/v1/podcasts", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const query = podcastListQuerySchema.parse(request.query);
    const result = await ctx.podcasts.listSubscribedShows(user.id, query);
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor ?? null },
    };
  });

  app.get("/api/v1/podcasts/discover", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const query = podcastListQuerySchema.parse(request.query);
    const result = await ctx.podcasts.listDiscoverShows(user.id, query);
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor ?? null },
    };
  });

  app.get("/api/v1/podcasts/continue-listening", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const query = podcastListQuerySchema.parse(request.query);
    const result = await ctx.podcasts.listContinueListening(
      user.id,
      query.limit ?? 20,
    );
    return { data: result.items };
  });

  app.post("/api/v1/podcasts/import", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_WRITE);
    ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
    const body = podcastImportSchema.parse(request.body);
    const items = await ctx.intake.importIndexedFileIds(
      user.id,
      body.targetLibraryId,
      body.fileIds,
    );
    reply.status(200);
    return { data: { items } };
  });

  app.post(
    "/api/v1/podcasts/subscribe",
    { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.PODCASTS_WRITE);
      ctx.authz.require(user, PERMISSIONS.INGEST_WRITE);
      const body = subscribePodcastSchema.parse(request.body);
      const show = await ctx.podcasts.subscribe(user.id, body.feedUrl);
      reply.status(201);
      return { data: show };
    },
  );

  app.post("/api/v1/podcasts/:slug/subscribe", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_WRITE);
    const { slug } = z
      .object({ slug: z.string().min(1).max(250) })
      .parse(request.params);
    const show = await ctx.podcasts.followExistingShow(user.id, slug);
    return reply.status(200).send({ data: show });
  });

  app.delete("/api/v1/podcasts/:slug/subscribe", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_WRITE);
    const { slug } = request.params as { slug: string };
    await ctx.podcasts.unsubscribe(user.id, slug);
    return { data: { ok: true } };
  });

  app.get("/api/v1/podcasts/:slug", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { slug } = request.params as { slug: string };
    const detail = await ctx.podcasts.getShowDetail(user.id, slug);
    return { data: detail };
  });

  app.get("/api/v1/podcasts/:slug/episodes", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { slug } = request.params as { slug: string };
    const query = podcastEpisodeListQuerySchema.parse(request.query);
    const result = await ctx.podcasts.listEpisodes(slug, query, user.id);
    return {
      data: result.items,
      page: { nextCursor: result.nextCursor ?? null },
    };
  });

  app.get("/api/v1/podcasts/:slug/episodes/:episodeSlug", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const { slug, episodeSlug } = request.params as {
      slug: string;
      episodeSlug: string;
    };
    const detail = await ctx.podcasts.getEpisodeDetail(
      slug,
      episodeSlug,
      user.id,
    );
    return { data: detail };
  });

  app.post(
    "/api/v1/podcasts/:slug/episodes/:episodeSlug/prepare",
    async (request) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
      const { slug, episodeSlug } = request.params as {
        slug: string;
        episodeSlug: string;
      };
      const show = await ctx.podcasts.getShowByRef(slug, user.id);
      const episode = await ctx.podcasts.getEpisode(show.id, episodeSlug);
      const result = await ctx.podcasts.ensureEpisodePrepared(
        episode.id,
        user.id,
      );
      return { data: result };
    },
  );

  app.get("/api/v1/representations/:id/playback", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
    const { id } = request.params as { id: string };
    const manifest = await ctx.playback.getPlaybackManifest(user.id, id);
    return { data: manifest };
  });

  app.get("/api/v1/playback/progress", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
    const query = playbackProgressQuerySchema.parse(request.query);
    const progress = await ctx.playback.getPlaybackProgress(
      user.id,
      query.subjectType,
      query.subjectId,
    );
    return { data: progress, supportsReconciliation: true };
  });

  // A dedicated route fails closed on an older API, even when a newer
  // instance answered the initial GET. Preserve the original PUT for clients.
  app.put("/api/v1/playback/progress", async (request) =>
    writeProgress(request, false),
  );
  app.put("/api/v1/playback/progress/reconcile", async (request) =>
    writeProgress(request, true),
  );
  async function writeProgress(
    request: FastifyRequest,
    requireRevision: boolean,
  ) {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
    const body = playbackProgressUpdateSchema.parse(request.body);
    if (requireRevision && !body.reconcile)
      throw new ValidationError("A reviewed download position is required");
    if (body.reconcile) {
      ctx.authz.require(user, PERMISSIONS.DOWNLOADS_MANAGE);
      const download = await ctx.downloads.getById(
        body.reconcile.downloadId,
        user.id,
      );
      if (
        !body.representationId ||
        download.status !== "available" ||
        download.preparePayload?.representationId !== body.representationId
      ) {
        throw new ValidationError(
          "Download does not match this representation",
        );
      }
      if (
        !(await ctx.settings.getPlaybackSettings(user.id)).progressSyncEnabled
      )
        throw new ForbiddenError("Progress sync is disabled");
      const manifest = await ctx.playback.getPlaybackManifest(
        user.id,
        body.representationId,
      );
      if (
        manifest.subject.type !== body.subjectType ||
        manifest.subject.id !== body.subjectId ||
        !manifest.sources.some((source) => source.fileId === download.fileId) ||
        (body.locator.trackIndex ?? 0) >= manifest.sources.length
      )
        throw new ValidationError("Position does not match this download");
    }
    const result = await ctx.playback.setPlaybackProgress(
      user.id,
      body.subjectType,
      body.subjectId,
      body.locator,
      body.representationId,
      body.reconcile?.expectedRevision,
    );
    return requireRevision
      ? { data: result, reconciled: true }
      : { data: result };
  }

  app.get("/api/v1/playback/recent", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
    const { domain, offset } = playbackRecentQuery.parse(request.query);
    ctx.authz.require(
      user,
      {
        audiobooks: PERMISSIONS.AUDIOBOOKS_READ,
        podcasts: PERMISSIONS.PODCASTS_READ,
        music: PERMISSIONS.MUSIC_READ,
        movies: PERMISSIONS.MOVIES_READ,
        tv: PERMISSIONS.TV_READ,
      }[domain],
    );
    return { data: await recentPlayback(ctx.db, user.id, domain, offset) };
  });

  app.get("/api/v1/playback/history", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
    const query = playbackHistoryQuerySchema.parse(request.query);
    const history = await ctx.playback.listPlaybackHistory(
      user.id,
      query.limit,
    );
    return { data: history };
  });

  app.get(
    "/api/v1/representations/:id/publication/manifest",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
      const { id } = request.params as { id: string };
      await ctx.books.ensureRepresentationAccess(user.id, id);
      const rep = await ctx.representations.get(id);
      if (rep.format !== "epub") {
        throw new NotFoundError("Not an EPUB representation");
      }
      const fileLinks =
        await ctx.representations.listFilesForRepresentation(id);
      const contentFile =
        fileLinks.find((f) => f.role === "content") ?? fileLinks[0];
      if (!contentFile) throw new NotFoundError("No file for representation");
      const baseUrl = `/api/v1/representations/${id}/publication/resource`;
      const { manifest } = await ctx.epubPublication.buildManifest(
        contentFile.fileId,
        baseUrl,
      );
      return { data: manifest };
    },
  );

  app.get(
    "/api/v1/representations/:id/publication/resource",
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
      const { id } = request.params as { id: string };
      await ctx.books.ensureRepresentationAccess(user.id, id);
      const { path: resourcePath } = z
        .object({ path: z.string() })
        .parse(request.query);
      const fileLinks =
        await ctx.representations.listFilesForRepresentation(id);
      const contentFile =
        fileLinks.find((f) => f.role === "content") ?? fileLinks[0];
      if (!contentFile) throw new NotFoundError("No file for representation");
      const { data, mediaType } = await ctx.epubPublication.readResource(
        contentFile.fileId,
        resourcePath,
      );
      reply.header("Content-Type", mediaType);
      return reply.send(data);
    },
  );

  app.get("/api/v1/files/unassociated", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.STORAGE_READ);
    const linked = await ctx.db
      .select({ fileId: schema.representationFiles.fileId })
      .from(schema.representationFiles);
    const linkedIds = new Set(linked.map((r) => r.fileId));
    const allFiles = await ctx.db.select().from(schema.files).limit(200);
    const unassociated = allFiles.filter((f) => !linkedIds.has(f.id));
    return {
      data: unassociated.map((f) => ctx.files.toStoragePublic(f)),
    };
  });

  app.get("/api/v1/files/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.FILES_READ);
    const { id } = request.params as { id: string };
    const canReadStorage = ctx.authz.can(user, PERMISSIONS.STORAGE_READ);
    await ctx.shelves.requireUploadedArtworkAccess(user, id);
    await ctx.files.requireLibraryAccess(user.id, id, {
      allowStorageRead: canReadStorage,
    });
    const file = await ctx.files.getFile(id);
    return {
      data: canReadStorage
        ? ctx.files.toStoragePublic(file)
        : ctx.files.toPublic(file),
    };
  });

  app.get("/api/v1/files/:id/custom-fields", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.FILES_READ);
    const { id } = request.params as { id: string };
    const canReadStorage = ctx.authz.can(user, PERMISSIONS.STORAGE_READ);
    await ctx.shelves.requireUploadedArtworkAccess(user, id);
    await ctx.files.requireLibraryAccess(user.id, id, {
      allowStorageRead: canReadStorage,
    });
    await ctx.files.getFile(id);
    const values = await ctx.customFields.getValuesForSubject(
      "books",
      "file",
      id,
    );
    return { data: values };
  });

  app.patch("/api/v1/files/:id/custom-fields", async (request) => {
    const user = requireAuth(request);
    const canWriteStorage = ctx.authz.can(user, PERMISSIONS.STORAGE_WRITE);
    if (!canWriteStorage) {
      ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    }
    const { id } = request.params as { id: string };
    await ctx.shelves.requireUploadedArtworkAccess(user, id);
    await ctx.files.requireLibraryAccess(user.id, id, {
      allowStorageRead: canWriteStorage,
    });
    await ctx.files.getFile(id);
    const body = setCustomFieldValuesSchema.parse(request.body);
    const values = await ctx.customFields.patchValues(
      "books",
      "file",
      id,
      body.values,
      user.id,
    );
    return { data: values };
  });

  app.head("/api/v1/files/:id/content", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
    const { id } = request.params as { id: string };
    await ctx.shelves.requireUploadedArtworkAccess(user, id);
    await ctx.files.requireLibraryAccess(user.id, id, {
      allowStorageRead: ctx.authz.can(user, PERMISSIONS.STORAGE_READ),
    });
    const file = await ctx.files.getFile(id);
    const etag = `"${file.checksum ?? file.id}"`;
    reply.header("Accept-Ranges", "bytes");
    reply.header("Content-Type", file.mediaType ?? "application/octet-stream");
    reply.header("Content-Length", file.size);
    reply.header("ETag", etag);
    reply.header("Cache-Control", "private, max-age=3600, must-revalidate");
    return reply.send();
  });

  app.get("/api/v1/files/:id/content", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
    const { id } = request.params as { id: string };
    await ctx.shelves.requireUploadedArtworkAccess(user, id);
    await ctx.files.requireLibraryAccess(user.id, id, {
      allowStorageRead: ctx.authz.can(user, PERMISSIONS.STORAGE_READ),
    });
    const file = await ctx.files.getFile(id);
    const etag = `"${file.checksum ?? file.id}"`;

    reply.header("Accept-Ranges", "bytes");
    reply.header("Content-Type", file.mediaType ?? "application/octet-stream");
    reply.header("ETag", etag);
    reply.header("Cache-Control", "private, max-age=3600, must-revalidate");

    const rangeHeader = request.headers.range;
    if (!rangeHeader && request.headers["if-none-match"] === etag) {
      return reply.status(304).send();
    }

    if (rangeHeader) {
      const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
      if (!match) {
        return reply.status(416).send({
          error: { code: "RANGE_NOT_SATISFIABLE", message: "Invalid range" },
        });
      }
      const start = parseInt(match[1], 10);
      const end = match[2] ? parseInt(match[2], 10) : file.size - 1;
      if (start >= file.size || end >= file.size || start > end) {
        reply.header("Content-Range", `bytes */${file.size}`);
        return reply.status(416).send({
          error: {
            code: "RANGE_NOT_SATISFIABLE",
            message: "Range not satisfiable",
          },
        });
      }
      const { stream } = await ctx.files.getStream(id, { start, end });
      reply.status(206);
      reply.header("Content-Range", `bytes ${start}-${end}/${file.size}`);
      reply.header("Content-Length", end - start + 1);
      return reply.send(stream);
    }

    const { stream } = await ctx.files.getStream(id);
    reply.header("Content-Length", file.size);
    return reply.send(stream);
  });

  function toJobState(
    job: NonNullable<Awaited<ReturnType<typeof ctx.jobs.getJob>>>,
  ) {
    const importSummary = parseTaskImportResultSummary(job.logExcerpt);
    return {
      id: job.id,
      type: job.type,
      taskKey: job.taskKey,
      status: job.status,
      attempts: job.attempts,
      executionId: job.executionId,
      attemptCount: job.attemptCount,
      correlationId: job.correlationId,
      outcome: job.outcome,
      resource: job.resource,
      priority: job.priority,
      cancelRequestedAt: job.cancelRequestedAt,
      progress: job.progress,
      error: safeReason(job.error),
      logExcerpt: importSummary
        ? formatTaskImportResultSummary(importSummary)
        : null,
      createdAt: job.createdAt,
      completedAt: job.completedAt,
      updatedAt: job.updatedAt,
    };
  }

  // A completed dispatcher may still have queued or running association batches.
  // Report those separately from the recorded execution outcome.
  async function jobStates(jobs: Parameters<typeof toJobState>[0][]) {
    const ids = jobs
      .filter(
        (j) =>
          j.type === JOB_TYPES.LIBRARY_ASSOCIATE && j.status === "completed",
      )
      .map((j) => j.id);
    if (!ids.length) return jobs.map(toJobState);
    const { rows } = await ctx.db.$client.query<{
      root: string;
      pending: boolean;
      failed: boolean;
      cancelled: boolean;
    }>(
      `WITH RECURSIVE batches AS (
       SELECT parent_run_id AS root,id,status FROM job_runs
       WHERE parent_run_id=ANY($1::uuid[]) AND type=$2
       UNION ALL SELECT b.root,c.id,c.status FROM batches b
       JOIN job_runs c ON c.parent_run_id=b.id WHERE c.type=$2
      ) SELECT root,bool_or(status IN ('queued','running')) AS pending,
          bool_or(status='failed') AS failed,bool_or(status='cancelled') AS cancelled
          FROM batches GROUP BY root`,
      [ids, JOB_TYPES.LIBRARY_ASSOCIATE],
    );
    const batches = new Map(rows.map((r) => [r.root, r]));
    return jobs.map((job) => {
      const state = toJobState(job);
      const batch = batches.get(job.id);
      if (!batch) return state;
      const status = batch.pending
        ? "running"
        : batch.failed
          ? "failed"
          : batch.cancelled
            ? "cancelled"
            : "completed";
      return {
        ...state,
        dispatchStatus: job.status,
        status,
        outcome: batch.pending
          ? null
          : batch.failed
            ? "permanent"
            : batch.cancelled
              ? "cancelled"
              : state.outcome,
        completedAt: batch.pending ? null : state.completedAt,
        ...(batch.pending ? { batchesPending: true } : {}),
        ...(batch.failed ? { error: "association_batch_failed" } : {}),
      };
    });
  }

  app.get("/api/v1/jobs", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.JOBS_READ);
    const query = z
      .object({
        type: z.string().optional(),
        status: z.enum(schema.jobStatusEnum.enumValues).optional(),
        taskKey: z.string().optional(),
        limit: z.coerce.number().min(1).max(100).optional(),
        cursor: z.string().uuid().optional(),
      })
      .parse(request.query);
    if (query.taskKey && !query.type) {
      throw new ValidationError("type is required when filtering by taskKey");
    }
    const result = await ctx.jobs.list(query);
    return {
      data: await jobStates(result.data),
      page: { nextCursor: result.nextCursor },
    };
  });

  app.get("/api/v1/jobs/tasks", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.JOBS_READ);
    const query = z
      .object({
        type: z.string().optional(),
        status: z.enum(schema.jobStatusEnum.enumValues).optional(),
        failuresOnly: z
          .enum(["true", "false"])
          .optional()
          .transform((v) => v === "true"),
        limit: z.coerce.number().min(1).max(100).optional(),
        cursor: z.string().uuid().optional(),
      })
      .parse(request.query);
    const result = await ctx.jobs.listTasks(query);
    return {
      data: result.data,
      page: { nextCursor: result.nextCursor },
      summary: result.summary,
    };
  });

  app.post("/api/v1/jobs", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.JOBS_ENQUEUE);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const body = z
      .object({
        type: z.string(),
        payload: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);
    const definition = ctx.jobs.execution.registry.find(body.type);
    if (!definition?.manualPermission)
      throw new ValidationError("Task is unavailable for manual dispatch");
    ctx.authz.require(user, definition.manualPermission);
    const id = await ctx.jobs.enqueue(body.type, body.payload ?? {}, {
      trigger: "manual",
      actorUserId: user.id,
    });
    reply.status(202);
    return { data: { id } };
  });

  app.get("/api/v1/jobs/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const job = await ctx.jobs.getJob(id);
    if (!job) throw new NotFoundError("Job not found");

    const payloadUserId = job.payload?.userId;
    const isOwner =
      typeof payloadUserId === "string" && payloadUserId === user.id;
    if (!ctx.authz.can(user, PERMISSIONS.JOBS_READ) && !isOwner) {
      throw new ForbiddenError();
    }

    return { data: (await jobStates([job]))[0] };
  });

  app.get("/api/v1/jobs/:id/attempts", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.JOBS_READ);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return { data: await ctx.jobs.recentAttempts(id) };
  });

  app.post("/api/v1/jobs/:id/cancel", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.JOBS_CANCEL);
    const { id } = request.params as { id: string };
    const run = await ctx.jobs.getJob(id);
    const cancelled =
      run?.type === JOB_TYPES.LIBRARY_ASSOCIATE
        ? (await new TaskOperations(ctx.db, ctx.jobs).control(id, "cancel"))
            .accepted
        : await ctx.jobs.cancel(id);
    const definition = run
      ? ctx.jobs.execution.registry.find(run.type)
      : undefined;
    return {
      data: {
        cancelled,
        reason: cancelled
          ? "cancellation_requested"
          : run?.status === "running" && definition?.cancellation === "queued"
            ? "queued_cancellation_only"
            : "not_cancellable",
      },
    };
  });

  app.post("/api/v1/jobs/:id/retry", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.JOBS_ENQUEUE);
    ctx.authz.require(user, PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const { id } = request.params as { id: string };
    const job = await ctx.jobs.getJob(id);
    if (!job) throw new NotFoundError("Job not found");
    if (job.status !== "failed" && job.status !== "cancelled") {
      throw new ValidationError("Only failed or cancelled jobs can be retried");
    }
    const definition = ctx.jobs.execution.registry.find(job.type);
    if (!definition?.manualPermission)
      throw new ValidationError("Use the owning domain's retry operation");
    ctx.authz.require(user, definition.manualPermission);
    const newId = await ctx.jobs.retry(id, user.id);
    if (!newId) throw new ValidationError("Job cannot be retried");
    reply.status(202);
    return { data: { id: newId } };
  });

  app.get("/api/v1/shelves/previews", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_READ);
    const query = z
      .object({
        scope: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(24).default(6),
      })
      .parse(request.query);
    const scope =
      query.scope && isShelfScopeId(query.scope) ? query.scope : undefined;
    return {
      data: await ctx.shelves.listShelfPreviews(user, {
        scope,
        limit: query.limit,
      }),
    };
  });

  app.get("/api/v1/shelves", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_READ);
    const rawQuery = request.query as Record<string, unknown>;
    if (
      rawQuery.limit !== undefined ||
      rawQuery.cursor !== undefined ||
      rawQuery.q !== undefined ||
      rawQuery.visibility !== undefined ||
      rawQuery.ownedOnly !== undefined ||
      rawQuery.hasRules !== undefined ||
      rawQuery.mirrorOnly !== undefined ||
      rawQuery.sort !== undefined
    ) {
      const parsed = shelfDirectoryQuerySchema.parse(request.query);
      const result = await ctx.shelves.listAccessibleDirectory(user, parsed);
      return {
        data: result.items,
        page: {
          total: result.total,
          ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
        },
      };
    }
    const { scope, kind } = request.query as {
      scope?: string;
      kind?: string;
    };
    if (kind && !(SHELF_KINDS as readonly string[]).includes(kind)) {
      throw new ValidationError("Invalid shelf kind");
    }
    const contextScope = scope && isShelfScopeId(scope) ? scope : undefined;
    const shelves = await ctx.shelves.listAccessible(user, contextScope);
    const filteredShelves = kind
      ? shelves.filter((shelf) => shelf.kind === kind)
      : shelves;
    const publicShelves = await ctx.shelves.toPublicMany(user, filteredShelves);
    return {
      data: publicShelves,
    };
  });

  app.post("/api/v1/shelves", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const body = createShelfSchema.parse(request.body);
    const id = await ctx.shelves.create(user, body);
    return { data: { id } };
  });

  app.post("/api/v1/shelves/view-preview", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const body = saveLibraryViewSchema.parse(request.body);
    const preview = await ctx.shelves.previewLibraryView(
      user,
      body.scope,
      body.expression,
    );
    return { data: preview };
  });

  app.post("/api/v1/shelves/from-view", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const body = saveLibraryViewSchema.parse(request.body);
    const id = await ctx.shelves.createFromLibraryView(user, body);
    reply.status(201);
    return { data: { id } };
  });

  app.get("/api/v1/shelves/:id/artwork/candidates", async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    return { data: await ctx.shelves.artworkCandidates(user, id) };
  });

  app.patch("/api/v1/shelves/:id/artwork", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const input = shelfArtworkSelectionSchema.parse(request.body);
    await ctx.shelves.setArtwork(user, id, input);
    return { data: { ok: true } };
  });

  app.post("/api/v1/shelves/:id/artwork", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const part = await request.file({
      limits: { fileSize: MAX_SHELF_ARTWORK_BYTES, files: 1 },
    });
    if (!part) throw new ValidationError("Choose an image to upload");
    const data = await part.toBuffer();
    const image = validateShelfArtwork(data, part.mimetype);
    await ctx.shelves.uploadArtwork(
      user,
      id,
      data,
      image.mediaType,
      image.extension,
    );
    return { data: { ok: true } };
  });

  app.patch("/api/v1/shelves/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const body = updateShelfSchema.parse(request.body);
    await ctx.shelves.update(user, id, body);
    return { data: { ok: true } };
  });

  app.get("/api/v1/shelves/:id/scope-preview", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const { scope } = request.query as { scope?: string };
    if (!scope || !isShelfScopeId(scope)) {
      throw new ValidationError("scope query parameter required");
    }
    await ctx.shelves.requireView(user, id);
    const incompatible = await ctx.shelves.previewScopeChange(id, scope);
    return { data: { incompatibleItems: incompatible } };
  });

  app.post("/api/v1/shelves/:id/clone/preview", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const options = shelfCloneOptionsSchema.parse(request.body ?? {});
    return { data: await ctx.shelves.previewClone(user, id, options) };
  });

  app.post("/api/v1/shelves/:id/clone", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const options = shelfCloneOptionsSchema.parse(request.body ?? {});
    const clone = await ctx.shelves.clone(user, id, options);
    reply.status(201);
    return { data: clone };
  });

  app.post("/api/v1/shelves/:id/mirror", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const mirror = await ctx.shelves.createMirror(user, id, request.body ?? {});
    reply.status(201);
    return { data: mirror };
  });

  app.post(
    "/api/v1/shelves/:id/mirror/convert-to-clone",
    async (request, reply) => {
      const user = requireAuth(request);
      requireExpectedAccountMatch(request, user.id);
      ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
      const { id } = request.params as { id: string };
      const cloned = await ctx.shelves.convertMirrorToClone(
        user,
        id,
        request.body ?? {},
      );
      reply.status(201);
      return { data: cloned };
    },
  );

  app.delete("/api/v1/shelves/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    await ctx.shelves.delete(user, id);
    return { data: { ok: true } };
  });

  app.get("/api/v1/shelves/:id", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_READ);
    const { id } = request.params as { id: string };
    const { source, cursor, limit } = request.query as {
      source?: string;
      cursor?: string;
      limit?: string;
    };
    const sourceFilter =
      source === "manual" ||
      source === "rule" ||
      source === "inherited" ||
      source === "direct" ||
      source === "all"
        ? source
        : undefined;
    const detail = await ctx.shelves.getShelfDetailForUser(
      user,
      id,
      sourceFilter,
      cursor !== undefined || limit !== undefined
        ? {
            ...shelfItemsPageQuerySchema.parse({ cursor, limit: limit ?? 50 }),
            limit: Number(limit ?? 50),
          }
        : undefined,
    );
    return { data: detail };
  });

  app.get("/api/v1/shelves/:id/items", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_READ);
    const { id } = request.params as { id: string };
    const { source, cursor, limit } = request.query as {
      source?: string;
      cursor?: string;
      limit?: string;
    };
    const sourceFilter =
      source === "manual" ||
      source === "rule" ||
      source === "inherited" ||
      source === "direct" ||
      source === "all"
        ? source
        : undefined;
    if (cursor !== undefined || limit !== undefined) {
      const pagination = shelfItemsPageQuerySchema.parse({ cursor, limit });
      const page = await ctx.shelves.listItemsPage(
        user,
        id,
        pagination,
        sourceFilter,
      );
      return { data: page };
    }
    const items = await ctx.shelves.listItems(user, id, sourceFilter);
    return {
      data: items.map((i) => ctx.shelves.toItemRef(i)),
    };
  });

  app.get("/api/v1/shelves/:id/hierarchy", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_READ);
    const { id } = request.params as { id: string };
    return { data: await ctx.shelves.listHierarchy(user, id) };
  });

  app.get("/api/v1/shelves/:id/hierarchy/candidates", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_READ);
    const { id } = request.params as { id: string };
    return { data: await ctx.shelves.listHierarchyCandidates(user, id) };
  });

  app.post("/api/v1/shelves/:id/children", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const body = shelfAttachChildSchema.parse(request.body);
    await ctx.shelves.attachChild(user, id, body.childShelfId);
    reply.status(201);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/shelves/:id/children/:childId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id, childId } = request.params as { id: string; childId: string };
    await ctx.shelves.detachChild(user, id, childId);
    return { data: { ok: true } };
  });

  app.post("/api/v1/shelves/:id/children/:childId/move", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id, childId } = request.params as { id: string; childId: string };
    const body = shelfMoveChildSchema.parse(request.body);
    await ctx.shelves.moveChild(user, id, childId, body.targetParentShelfId);
    return { data: { ok: true } };
  });

  app.patch("/api/v1/shelves/:id/children/order", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const body = shelfChildOrderSchema.parse(request.body);
    await ctx.shelves.reorderChildren(user, id, body.children);
    return { data: { ok: true } };
  });

  app.post("/api/v1/shelves/:id/items", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const body = shelfItemRefSchema.parse(request.body);
    await ctx.shelves.addItem(user, id, body.subjectType, body.subjectId);
    reply.status(201);
    return { data: { ok: true } };
  });

  app.post("/api/v1/shelves/:id/items/bulk", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const body = shelfBulkItemsSchema.parse(request.body);
    await ctx.shelves.mutateItemsBulk(user, id, body.action, body.items);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/shelves/:id/items", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const body = shelfItemRefSchema.parse(request.body);
    await ctx.shelves.removeItem(user, id, body.subjectType, body.subjectId);
    return { data: { ok: true } };
  });

  app.patch("/api/v1/shelves/:id/items/order", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const body = shelfItemOrderSchema.parse(request.body);
    await ctx.shelves.reorderItems(user, id, body.items);
    return { data: { ok: true } };
  });

  app.get("/api/v1/shelves/:id/grants", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.SHELVES_READ);
    const { id } = request.params as { id: string };
    const editors = await ctx.shelves.getEditors(user, id);
    return { data: editors };
  });

  app.get("/api/v1/goals", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.GOALS_READ);
    const { include } = z
      .object({ include: z.string().optional() })
      .parse(request.query);
    return {
      data:
        include === "progress"
          ? await ctx.goals.listAccessibleWithProgress(user)
          : await ctx.goals.listAccessible(user),
    };
  });

  app.get("/api/v1/goals/capabilities", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.GOALS_READ);
    const capabilities = listGoalCapabilities();
    const domains = [
      ...new Set(
        capabilities.flatMap((capability) => capability.supportedDomains),
      ),
    ];
    const combinations = capabilities.flatMap((capability) =>
      (capability.supportedActivities ?? ["completed"]).flatMap((activity) =>
        capability.supportedDomains.map((domain) => ({
          capabilityId: capability.id,
          domain,
          activity,
        })),
      ),
    );
    return {
      data: {
        domains,
        activities: ["completed", "consumed"],
        metrics: capabilities.filter(
          (capability) => capability.aggregation !== "count_distinct",
        ),
        dimensions: capabilities.filter(
          (capability) => capability.aggregation === "count_distinct",
        ),
        ruleFields: GOAL_RULE_FIELDS,
        operators: ["eq", "neq", "contains", "in", "gt", "gte", "lt", "lte"],
        combinations,
      },
    };
  });

  app.post("/api/v1/goals", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.GOALS_WRITE);
    const body = goalCreateSchema.parse(request.body);
    const goal = await ctx.goals.create(user, body);
    return { data: goal };
  });

  app.post("/api/v1/goals/preview", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.GOALS_WRITE);
    return { data: await ctx.goals.preview(user, request.body) };
  });

  app.get("/api/v1/goals/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.GOALS_READ);
    const { id } = request.params as { id: string };
    const goal = await ctx.goals.requireView(user, id);
    return { data: ctx.goals.toPublic(goal) };
  });

  app.get("/api/v1/goals/:id/progress", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.GOALS_READ);
    const { id } = request.params as { id: string };
    const goal = await ctx.goals.requireView(user, id);
    return { data: await ctx.goals.evaluateProgress(ctx.goals.toPublic(goal)) };
  });

  app.get("/api/v1/goals/:id/candidates", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.GOALS_READ);
    const { id } = request.params as { id: string };
    return { data: await ctx.goals.listEvaluatedCandidates(user, id) };
  });

  app.get("/api/v1/goals/:id/history", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.GOALS_READ);
    const { id } = request.params as { id: string };
    const { limit } = z
      .object({ limit: z.coerce.number().int().min(1).max(24).optional() })
      .parse(request.query);
    return { data: await ctx.goals.getGoalHistory(user, id, limit ?? 6) };
  });

  app.post("/api/v1/goals/:id/join", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.GOALS_READ);
    const { id } = request.params as { id: string };
    return { data: await ctx.goals.joinGoal(user, id) };
  });

  app.post("/api/v1/goals/:id/leave", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.GOALS_READ);
    const { id } = request.params as { id: string };
    await ctx.goals.leaveGoal(user, id);
    return { data: { ok: true } };
  });

  app.patch("/api/v1/goals/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.GOALS_WRITE);
    const { id } = request.params as { id: string };
    const body = goalUpdateSchema.parse(request.body);
    const goal = await ctx.goals.update(user, id, body);
    return { data: goal };
  });

  app.delete("/api/v1/goals/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.GOALS_WRITE);
    const { id } = request.params as { id: string };
    await ctx.goals.delete(user, id);
    return { data: { ok: true } };
  });

  app.put("/api/v1/shelves/:id/grants", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const body = shelfEditorsSchema.parse(request.body);
    await ctx.shelves.setEditors(user, id, body.userIds);
    return { data: { ok: true } };
  });

  app.post("/api/v1/shelves/:id/grants", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id } = request.params as { id: string };
    const body = z.object({ userId: z.string().uuid() }).parse(request.body);
    await ctx.shelves.addEditor(user, id, body.userId);
    reply.status(201);
    return { data: { ok: true } };
  });

  app.delete("/api/v1/shelves/:id/grants/:userId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.SHELVES_WRITE);
    const { id, userId } = request.params as { id: string; userId: string };
    await ctx.shelves.removeEditor(user, id, userId);
    return { data: { ok: true } };
  });

  app.get("/api/v1/downloads", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.DOWNLOADS_MANAGE);
    const rows = await ctx.downloads.listForUser(user.id);
    const data = await Promise.all(
      rows.map(async (d) => {
        const enrichment = await ctx.downloads.resolveEnrichment(d.fileId);
        return ctx.downloads.toPublic(d, enrichment);
      }),
    );
    return { data };
  });

  app.get("/api/v1/downloads/:id", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.DOWNLOADS_MANAGE);
    const { id } = request.params as { id: string };
    const download = await ctx.downloads.getById(id, user.id);
    const enrichment = await ctx.downloads.resolveEnrichment(download.fileId);
    return { data: ctx.downloads.toPublic(download, enrichment) };
  });

  app.post("/api/v1/downloads", async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.DOWNLOADS_MANAGE);
    const body = z
      .object({
        fileId: z.string().uuid(),
        deviceId: z.string().uuid().optional(),
        representationId: z.string().uuid().optional(),
      })
      .parse(request.body);

    const file = await ctx.files.getFile(body.fileId);
    if (file.missingAt) {
      throw new NotFoundError("File is missing from storage");
    }

    if (body.representationId) {
      const rep = await ctx.representations.get(body.representationId);
      if (rep.domainModule === "books")
        await ctx.books.ensureRepresentationAccess(user.id, rep.id);
      else if (rep.domainModule === "comics") {
        ctx.authz.require(user, PERMISSIONS.COMICS_READ);
        await ctx.comics.ensureRepresentationAccess(user.id, rep.id);
      } else await ctx.playback.ensureRepresentationAccess(user.id, rep.id);
      const fileLinks = await ctx.representations.listFilesForRepresentation(
        body.representationId,
      );
      if (!fileLinks.some((l) => l.fileId === body.fileId)) {
        throw new NotFoundError("File is not linked to the representation");
      }
    } else {
      const reps = await ctx.representations.findByFileId(body.fileId);
      const bookRep = reps.find((r) => r.domainModule === "books") ?? reps[0];
      if (bookRep) {
        if (bookRep.domainModule === "books")
          await ctx.books.ensureRepresentationAccess(user.id, bookRep.id);
        else if (bookRep.domainModule === "comics") {
          ctx.authz.require(user, PERMISSIONS.COMICS_READ);
          await ctx.comics.ensureRepresentationAccess(user.id, bookRep.id);
        } else
          await ctx.playback.ensureRepresentationAccess(user.id, bookRep.id);
      } else {
        ctx.authz.require(user, PERMISSIONS.FILES_STREAM);
        await ctx.shelves.requireUploadedArtworkAccess(user, body.fileId);
        await ctx.files.requireLibraryAccess(user.id, body.fileId, {
          allowStorageRead: ctx.authz.can(user, PERMISSIONS.STORAGE_READ),
        });
      }
    }

    const id = await ctx.downloads.create(user.id, body.fileId, body.deviceId);
    const jobId = await ctx.jobs.enqueue("download.prepare", {
      downloadId: id,
      fileId: body.fileId,
      userId: user.id,
      representationId: body.representationId,
    });
    await ctx.activity.record(user.id, ACTIVITY_TYPES.DOWNLOAD_REQUESTED, {
      subjectType: "download",
      subjectId: id,
      payload: { fileId: body.fileId },
    });
    reply.status(201);
    return { data: { id, jobId } };
  });

  app.patch("/api/v1/downloads/:id", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.DOWNLOADS_MANAGE);
    const { id } = request.params as { id: string };
    const body = z
      .object({
        bytesDownloaded: z.number().int().nonnegative().optional(),
        status: z.literal("available").optional(),
      })
      .parse(request.body);
    const updated = await ctx.downloads.patchForUser(id, user.id, body);
    const enrichment = await ctx.downloads.resolveEnrichment(updated.fileId);
    return { data: ctx.downloads.toPublic(updated, enrichment) };
  });

  app.delete("/api/v1/downloads/:id", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.DOWNLOADS_MANAGE);
    const { id } = request.params as { id: string };
    await ctx.downloads.remove(id, user.id);
    await ctx.activity.record(user.id, ACTIVITY_TYPES.DOWNLOAD_REMOVED, {
      subjectType: "download",
      subjectId: id,
    });
    return { data: { ok: true } };
  });

  app.get("/api/v1/devices", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.DEVICES_MANAGE);
    const rows = await ctx.devices.listForUser(user.id);
    return { data: rows.map((d) => ctx.devices.toPublicSummary(d)) };
  });

  app.get("/api/v1/devices/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.DEVICES_MANAGE);
    const { id } = request.params as { id: string };
    const device = await ctx.devices.getForUser(id, user.id);
    return { data: ctx.devices.toPublic(device) };
  });

  app.post("/api/v1/devices", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.DEVICES_MANAGE);
    const body = z.object({ name: z.string().min(1) }).parse(request.body);
    const id = await ctx.devices.register(
      user.id,
      body.name,
      request.headers["user-agent"],
    );
    reply.status(201);
    return { data: { id } };
  });

  app.patch("/api/v1/devices/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.DEVICES_MANAGE);
    const { id } = request.params as { id: string };
    const body = z
      .object({
        name: z.string().min(1).optional(),
        settingsJson: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);
    const device = await ctx.devices.update(id, user.id, body);
    return { data: ctx.devices.toPublic(device) };
  });

  app.put("/api/v1/devices/:id/state", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.DEVICES_MANAGE);
    const { id } = request.params as { id: string };
    const body = z
      .object({ stateJson: z.record(z.string(), z.unknown()) })
      .parse(request.body);
    const device = await ctx.devices.updateState(id, user.id, body.stateJson);
    return { data: ctx.devices.toPublic(device) };
  });

  app.delete("/api/v1/devices/:id", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.DEVICES_MANAGE);
    const { id } = request.params as { id: string };
    await ctx.devices.revoke(id, user.id);
    return { data: { ok: true } };
  });

  const PERSONAL_TAG_READ_PERMISSIONS: Permission[] = [
    PERMISSIONS.FILES_READ,
    PERMISSIONS.BOOKS_READ,
    PERMISSIONS.AUDIOBOOKS_READ,
    PERMISSIONS.PODCASTS_READ,
    PERMISSIONS.MUSIC_READ,
    PERMISSIONS.MOVIES_READ,
    PERMISSIONS.TV_READ,
    PERMISSIONS.COMICS_READ,
  ];
  const PERSONAL_TAG_SUBJECT_PERMISSIONS: Record<string, Permission> = {
    book: PERMISSIONS.BOOKS_READ,
    audiobook: PERMISSIONS.AUDIOBOOKS_READ,
    podcast: PERMISSIONS.PODCASTS_READ,
    album: PERMISSIONS.MUSIC_READ,
    track: PERMISSIONS.MUSIC_READ,
    movie: PERMISSIONS.MOVIES_READ,
    show: PERMISSIONS.TV_READ,
    episode: PERMISSIONS.TV_READ,
    comic: PERMISSIONS.COMICS_READ,
  };
  const requirePersonalTagsAccess = (
    user: Parameters<typeof ctx.authz.require>[0],
    subjectType?: string,
  ) => {
    if (ctx.authz.can(user, PERMISSIONS.FILES_READ)) return;
    if (subjectType && PERSONAL_TAG_SUBJECT_PERMISSIONS[subjectType]) {
      ctx.authz.require(user, PERSONAL_TAG_SUBJECT_PERMISSIONS[subjectType]);
      return;
    }
    if (PERSONAL_TAG_READ_PERMISSIONS.some((p) => ctx.authz.can(user, p))) {
      return;
    }
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
  };

  app.get("/api/v1/search/tags", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const query = z
      .union([
        z
          .object({
            type: z.string().min(1).max(40),
            id: z.string().min(1).max(100),
          })
          .strict(),
        z
          .object({ q: z.string().normalize().trim().max(64).default("") })
          .strict(),
      ])
      .parse(request.query);
    requirePersonalTagsAccess(user, "type" in query ? query.type : undefined);
    return {
      data:
        "type" in query
          ? await ctx.search.itemTags(user.id, query.type, query.id)
          : await ctx.search.listTags(user.id, query.q),
    };
  });

  const personalTag = z
    .string()
    .normalize()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^,\p{Cc}]+$/u);
  app.patch("/api/v1/search/tags", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = z
      .union([
        z
          .object({
            action: z.literal("rename"),
            name: personalTag,
            replacement: personalTag,
          })
          .strict(),
        z.object({ action: z.literal("delete"), name: personalTag }).strict(),
        z
          .object({
            action: z.enum(["add", "remove"]),
            name: personalTag,
            items: z
              .array(
                z.object({
                  type: z.string().min(1).max(40),
                  id: z.string().min(1).max(100),
                }),
              )
              .min(1)
              .max(100),
          })
          .strict(),
      ])
      .parse(request.body);
    if ("items" in body) {
      for (const item of body.items) {
        requirePersonalTagsAccess(user, item.type);
      }
    } else {
      requirePersonalTagsAccess(user);
    }
    return { data: await ctx.search.changePersonalTags(user.id, body) };
  });

  app.put("/api/v1/search/tags", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = z
      .object({
        type: z.string().min(1).max(40),
        id: z.string().min(1).max(100),
        tags: z.array(personalTag).max(32),
      })
      .parse(request.body);
    requirePersonalTagsAccess(user, body.type);
    const tags = await ctx.search.setPersonalTags(
      user.id,
      body.type,
      body.id,
      body.tags,
    );
    return { data: { tags } };
  });

  app.get("/api/v1/search", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, PERMISSIONS.FILES_READ);
    const query = z
      .object({
        q: z.string().default(""),
        types: z.string().optional(),
        cursor: z.string().optional(),
      })
      .parse(request.query);
    const types = query.types ? query.types.split(",") : undefined;
    const enabledModules = new Set(
      await ctx.systemSettings.getEnabledModules(),
    );
    const searchTypeAllowed = (type: string) => {
      if (type === "book" || type === "author" || type === "series") {
        return enabledModules.has("books");
      }
      if (
        type === "audiobook" ||
        type === "narrator" ||
        type === "podcast" ||
        type === "podcast_episode"
      ) {
        return enabledModules.has("audiobooks");
      }
      if (type === "artist" || type === "album" || type === "track") {
        return enabledModules.has("music");
      }
      if (type === "movie" || type === "show" || type === "episode") {
        return enabledModules.has("video");
      }
      if (type === "comic") {
        return (
          enabledModules.has("comics") &&
          ctx.authz.can(user, PERMISSIONS.COMICS_READ)
        );
      }
      if (type === "person") {
        return true;
      }
      return true;
    };
    const filteredTypes = types ? types.filter(searchTypeAllowed) : undefined;
    if (types && filteredTypes && filteredTypes.length === 0) {
      return { data: [], page: { nextCursor: null, prevCursor: null } };
    }
    const rawResult = await ctx.search.query({
      userId: user.id,
      q: query.q,
      types: filteredTypes,
      cursor: query.cursor,
    });
    const result = {
      ...rawResult,
      results: rawResult.results.filter((r) => searchTypeAllowed(r.type)),
    };

    const bookIds = result.results
      .filter((r) => r.type === "book")
      .map((r) => r.id);
    const audiobookIds = result.results
      .filter((r) => r.type === "audiobook")
      .map((r) => r.id);
    const podcastIds = result.results
      .filter((r) => r.type === "podcast")
      .map((r) => r.id);
    const podcastEpisodeIds = result.results
      .filter((r) => r.type === "podcast_episode")
      .map((r) => r.id);
    const albumIds = result.results
      .filter((r) => r.type === "album")
      .map((r) => r.id);
    const artistIds = result.results
      .filter((r) => r.type === "artist")
      .map((r) => r.id);
    const movieIds = result.results
      .filter((r) => r.type === "movie")
      .map((r) => r.id);
    const comicIds = result.results
      .filter((r) => r.type === "comic")
      .map((r) => r.id);
    const personIds = result.results
      .filter((r) => r.type === "person")
      .map((r) => r.id);
    const slugByBookId = new Map<string, string>();
    const slugByAudiobookId = new Map<string, string>();
    const slugByPodcastId = new Map<string, string>();
    const slugByAlbumId = new Map<string, string>();
    const slugByArtistId = new Map<string, string>();
    const slugByMovieId = new Map<string, string>();
    const slugByComicId = new Map<string, string>();
    const slugByPersonId = new Map<string, string>();
    const hrefByPodcastEpisodeId = new Map<string, string>();
    if (personIds.length > 0) {
      const personRows = await ctx.db
        .select({ id: schema.people.id, slug: schema.people.slug })
        .from(schema.people)
        .where(inArray(schema.people.id, personIds));
      for (const row of personRows) {
        slugByPersonId.set(row.id, row.slug);
      }
    }
    if (bookIds.length > 0) {
      const bookRows = await ctx.db
        .select({ id: schema.books.id, slug: schema.books.slug })
        .from(schema.books)
        .where(inArray(schema.books.id, bookIds));
      for (const row of bookRows) {
        slugByBookId.set(row.id, row.slug);
      }
    }
    if (audiobookIds.length > 0) {
      const audiobookRows = await ctx.db
        .select({ id: schema.audiobooks.id, slug: schema.audiobooks.slug })
        .from(schema.audiobooks)
        .where(inArray(schema.audiobooks.id, audiobookIds));
      for (const row of audiobookRows) {
        slugByAudiobookId.set(row.id, row.slug);
      }
    }
    if (podcastIds.length > 0) {
      const podcastRows = await ctx.db
        .select({ id: schema.podcastShows.id, slug: schema.podcastShows.slug })
        .from(schema.podcastShows)
        .where(inArray(schema.podcastShows.id, podcastIds));
      for (const row of podcastRows) {
        slugByPodcastId.set(row.id, row.slug);
      }
    }
    if (podcastEpisodeIds.length > 0) {
      const episodeRows = await ctx.db
        .select({
          id: schema.podcastEpisodes.id,
          episodeSlug: schema.podcastEpisodes.slug,
          showSlug: schema.podcastShows.slug,
        })
        .from(schema.podcastEpisodes)
        .innerJoin(
          schema.podcastShows,
          eq(schema.podcastShows.id, schema.podcastEpisodes.showId),
        )
        .where(inArray(schema.podcastEpisodes.id, podcastEpisodeIds));
      for (const row of episodeRows) {
        hrefByPodcastEpisodeId.set(
          row.id,
          `/audiobooks/podcasts/${row.showSlug}/${row.episodeSlug}`,
        );
      }
    }
    if (albumIds.length > 0) {
      const albumRows = await ctx.db
        .select({ id: schema.albums.id, slug: schema.albums.slug })
        .from(schema.albums)
        .where(inArray(schema.albums.id, albumIds));
      for (const row of albumRows) {
        slugByAlbumId.set(row.id, row.slug);
      }
    }
    if (artistIds.length > 0) {
      const artistRows = await ctx.db
        .select({ id: schema.musicArtists.id, slug: schema.musicArtists.slug })
        .from(schema.musicArtists)
        .where(inArray(schema.musicArtists.id, artistIds));
      for (const row of artistRows) {
        slugByArtistId.set(row.id, row.slug);
      }
    }
    if (movieIds.length > 0) {
      const movieRows = await ctx.db
        .select({ id: schema.movies.id, slug: schema.movies.slug })
        .from(schema.movies)
        .where(inArray(schema.movies.id, movieIds));
      for (const row of movieRows) {
        slugByMovieId.set(row.id, row.slug);
      }
    }
    if (comicIds.length > 0) {
      const comicRows = await ctx.db
        .select({ id: schema.comics.id, slug: schema.comics.slug })
        .from(schema.comics)
        .innerJoin(
          schema.libraryMemberships,
          and(
            eq(schema.libraryMemberships.targetType, "comic"),
            eq(schema.libraryMemberships.targetId, schema.comics.id),
            eq(schema.libraryMemberships.userId, user.id),
          ),
        )
        .where(inArray(schema.comics.id, comicIds));
      for (const row of comicRows) slugByComicId.set(row.id, row.slug);
    }

    const enriched = result.results.map((r) => {
      if (r.type === "book") {
        const slug = slugByBookId.get(r.id);
        return {
          ...r,
          slug,
          href: slug ? `/books/${slug}` : undefined,
        };
      }
      if (r.type === "audiobook") {
        const slug = slugByAudiobookId.get(r.id);
        return {
          ...r,
          slug,
          href: slug ? `/audiobooks/${slug}` : undefined,
        };
      }
      if (r.type === "podcast") {
        const slug = slugByPodcastId.get(r.id);
        return {
          ...r,
          slug,
          href: slug ? `/audiobooks/podcasts/${slug}` : undefined,
        };
      }
      if (r.type === "podcast_episode") {
        return {
          ...r,
          href: hrefByPodcastEpisodeId.get(r.id),
        };
      }
      if (r.type === "album") {
        const slug = slugByAlbumId.get(r.id);
        return {
          ...r,
          slug,
          href: slug ? `/music/albums/${slug}` : undefined,
        };
      }
      if (r.type === "artist") {
        const slug = slugByArtistId.get(r.id);
        return {
          ...r,
          slug,
          href: slug ? `/music/artists/${slug}` : undefined,
        };
      }
      if (r.type === "person") {
        const slug = slugByPersonId.get(r.id);
        return {
          ...r,
          slug,
          href: slug ? `/people/${slug}` : undefined,
        };
      }
      if (r.type === "track") {
        return {
          ...r,
          href: `/music/tracks/${r.id}`,
        };
      }
      if (r.type === "movie") {
        const slug = slugByMovieId.get(r.id);
        return {
          ...r,
          slug,
          href: slug ? `/movies/${slug}` : undefined,
        };
      }
      if (r.type === "comic") {
        const slug = slugByComicId.get(r.id);
        return { ...r, slug, href: slug ? `/comics/${slug}` : undefined };
      }
      return r;
    });

    return {
      data: enriched,
      page: { nextCursor: result.nextCursor ?? null, prevCursor: null },
    };
  });

  app.get("/api/v1/home", async (request) => {
    const user = requireAuth(request);
    const enabledModules = await ctx.systemSettings.getEnabledModules();
    const data = await ctx.home.getHome(user, enabledModules);
    return { data };
  });

  app.get("/api/v1/home/layout", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    return { data: await ctx.home.getHomeLayout(user.id) };
  });

  app.put("/api/v1/home/layout", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const body = z
      .object({
        layout: feyloreSurfaceLayoutSchema,
        mode: z.enum(["replace", "create-only"]).optional(),
      })
      .parse(request.body);
    if (body.mode === "create-only") {
      const result = await ctx.home.createHomeLayoutIfAbsent(
        user.id,
        body.layout,
      );
      return {
        data: {
          layout: result.layout,
          source: result.source,
          storage: result.storage,
          created: result.created,
        },
      };
    }
    const layout = await ctx.home.saveHomeLayout(user.id, body.layout);
    return {
      data: {
        layout,
        source: "server" as const,
        storage: "valid" as const,
        created: true as const,
      },
    };
  });

  app.delete("/api/v1/home/layout", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const layout = await ctx.home.resetHomeLayout(user.id);
    return {
      data: {
        layout,
        source: "default" as const,
        storage: "absent" as const,
      },
    };
  });

  app.get("/api/v1/activity", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.ACTIVITY_READ_OWN);
    const query = z
      .object({
        cursor: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      })
      .parse(request.query);
    const result = await ctx.activity.listForUser(user.id, {
      cursor: query.cursor,
      limit: query.limit,
    });
    return {
      data: result.events,
      page: { nextCursor: result.nextCursor ?? null, prevCursor: null },
    };
  });

  app.get("/api/v1/audit", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIT_READ);
    return ctx.audit.page(request.query);
  });

  app.get("/api/v1/metadata/providers", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_READ);
    const query = request.query as { mediaModule?: string };
    const mediaModule = query.mediaModule;
    const moduleFilter =
      mediaModule && isMediaModuleId(mediaModule) ? mediaModule : undefined;
    const providers =
      await ctx.metadata.listProvidersWithDescriptors(moduleFilter);
    return { data: providers };
  });

  app.patch("/api/v1/metadata/providers/:key", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
    const { key } = request.params as { key: string };
    const descriptor = ctx.metadataRegistry.getDescriptor(key);
    if (!descriptor) throw new NotFoundError("Provider not found");
    const body = providerConfigPatchSchema.parse(request.body);
    if (body.retrievalPolicy)
      await ctx.metadataRegistry.datasets!.setRetrievalPolicy(
        key,
        body.retrievalPolicy,
      );
    if (body.infrastructure) {
      const provider = ctx.metadataRegistry.get(key)!;
      await ctx.metadataRegistry.infrastructure!.configure(
        provider,
        body.infrastructure,
      );
    }
    let configEncrypted: string | undefined;
    if (body.config) {
      const existing = await ctx.metadata.getProviderRow(key);
      const prev = ctx.metadata.decryptProviderConfig(
        existing?.configEncrypted,
      );
      const merged = { ...prev, ...body.config };
      configEncrypted = ctx.metadata.encryptProviderConfig(merged);
    }
    await ctx.metadata.upsertProvider({
      key,
      contractVersion: METADATA_PROVIDER_CONTRACT,
      enabled: body.enabled,
      configEncrypted,
    });
    return { data: { ok: true } };
  });

  app.get("/api/v1/metadata/providers/:key/infrastructure", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_READ);
    const provider = ctx.metadataRegistry.get(
      (request.params as { key: string }).key,
    );
    if (!provider) throw new NotFoundError("Provider not found");
    const infrastructure = ctx.metadataRegistry.infrastructure!;
    return {
      data: {
        policy: await infrastructure.policy(provider),
        state: await infrastructure.availability(provider),
        usage: await infrastructure.cacheStatus(
          provider,
          ctx.metadata.decryptProviderConfig(
            (await ctx.metadata.getProviderRow(provider.key))?.configEncrypted,
          ) ?? {},
        ),
      },
    };
  });

  app.post("/api/v1/metadata/providers/:key/test", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
    const { key } = request.params as { key: string };
    if (!ctx.metadataRegistry.getDescriptor(key)) {
      throw new NotFoundError("Provider not found");
    }
    const body = providerConfigTestSchema.parse(request.body ?? {});
    const result = await ctx.metadata.testProviderConnection(key, body.config);
    return { data: result };
  });

  app.get("/api/v1/metadata/enabled-modules", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_READ);
    const enabledModules = await ctx.systemSettings.getEnabledModules();
    return { data: { enabledModules } };
  });

  app.get("/api/v1/metadata/settings", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_READ);
    const enabledModules = await ctx.systemSettings.getEnabledModules();
    const persistenceByModule = await ctx.metadataPersistence.getAll();
    const modules = [];
    for (const moduleId of enabledModules) {
      const fieldTiers = await ctx.metadataPolicy.getFieldPolicyTiers(moduleId);
      const priorities: Array<{
        fieldId: string;
        label: string;
        group: string;
        providerSourceOrder: string[];
        unorderedEligibleProviders: string[];
      }> = [];
      for (const field of getCanonicalFieldsForModule(moduleId)) {
        const tiers = fieldTiers.get(field.id) ?? {
          providerSourceOrder: [],
          importSourceOrder: [],
        };
        priorities.push({
          fieldId: field.id,
          label: field.label,
          group: FIELD_GROUP_LABELS[field.group],
          providerSourceOrder: tiers.providerSourceOrder,
          unorderedEligibleProviders:
            ctx.metadataPolicy.getUnorderedEligibleSources(
              moduleId,
              field.id,
              tiers.providerSourceOrder,
              "provider",
            ),
        });
      }
      priorities.sort((a, b) => {
        const ga = FIELD_GROUP_ORDER.indexOf(
          getCanonicalFieldsForModule(moduleId).find((f) => f.id === a.fieldId)!
            .group,
        );
        const gb = FIELD_GROUP_ORDER.indexOf(
          getCanonicalFieldsForModule(moduleId).find((f) => f.id === b.fieldId)!
            .group,
        );
        return ga - gb;
      });
      modules.push({
        moduleId,
        metadataPersistence: persistenceByModule[moduleId] ?? "neither",
        providers: (
          await ctx.metadata.listProvidersWithDescriptors(moduleId)
        ).filter((p) => p.sourceCategory === "provider"),
        fieldPriorities: priorities,
        matchingRules: await ctx.metadataPolicy.getMatchingRules(moduleId),
      });
    }
    return { data: { enabledModules, modules } };
  });

  app.patch(
    "/api/v1/metadata/settings/:moduleId/metadata-persistence",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
      const { moduleId } = request.params as { moduleId: string };
      if (!isMediaModuleId(moduleId))
        throw new NotFoundError("Module not found");
      const body = updateMetadataPersistenceSchema.parse(request.body);
      const persistence = await ctx.metadataPersistence.setForModule(
        moduleId,
        body.persistence,
      );
      return { data: { metadataPersistence: persistence } };
    },
  );

  app.patch(
    "/api/v1/metadata/settings/:moduleId/priorities",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
      const { moduleId } = request.params as { moduleId: string };
      if (!isMediaModuleId(moduleId))
        throw new NotFoundError("Module not found");
      const body = updateFieldPrioritiesSchema.parse(request.body);
      await ctx.metadataPolicy.setFieldPriorities(moduleId, body.priorities);
      return { data: { ok: true } };
    },
  );

  app.patch("/api/v1/metadata/settings/:moduleId/matching", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
    const { moduleId } = request.params as { moduleId: string };
    if (!isMediaModuleId(moduleId)) throw new NotFoundError("Module not found");
    const body = updateMatchingRulesSchema.parse(request.body);
    const rules = await ctx.metadataPolicy.setMatchingRules(moduleId, body);
    return { data: rules };
  });

  app.post("/api/v1/metadata/reconciliation/preview", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_READ);
    const body = reconciliationPreviewSchema.parse(request.body);
    const type = body.subjectType;
    const subject =
      type === "book"
        ? await ctx.books.getBookByRef(body.subjectRef)
        : type === "audiobook"
          ? await ctx.audiobooks.getAudiobookByRef(body.subjectRef)
          : type === "album"
            ? await ctx.music.getAlbumByRef(body.subjectRef)
            : await ctx.movies.getMovieByRef(body.subjectRef);
    if (type === "book") await ctx.books.ensureUserAccess(user.id, subject.id);
    else if (type === "audiobook")
      await ctx.audiobooks.ensureUserAccess(user.id, subject.id);
    else if (type === "album")
      await ctx.music.ensureUserAccess(user.id, subject.id);
    else await ctx.movies.ensureUserAccess(user.id, subject.id);
    const moduleId =
      type === "book"
        ? "books"
        : type === "audiobook"
          ? "audiobooks"
          : type === "album"
            ? "music"
            : "video";
    const enrichmentModule =
      type === "movie" ? "movies" : moduleId === "video" ? "movies" : moduleId;
    const editions = await ctx.db
      .select({ id: schema.creativeWorkManifestations.id })
      .from(schema.creativeWorkManifestations)
      .innerJoin(
        schema.creativeWorkExpressions,
        eq(
          schema.creativeWorkExpressions.id,
          schema.creativeWorkManifestations.expressionId,
        ),
      )
      .where(
        and(
          eq(schema.creativeWorkExpressions.workType, type),
          eq(schema.creativeWorkExpressions.workId, subject.id),
        ),
      );
    if (
      body.manifestationId &&
      !editions.some((edition) => edition.id === body.manifestationId)
    )
      throw new NotFoundError("Edition not found for this book");
    if (!body.manifestationId && editions.length > 1)
      throw new ValidationError(
        "Select an edition ID for a book with multiple editions",
      );
    const manifestationId = body.manifestationId ?? editions[0]?.id;
    const subjectIdentifiers = manifestationId
      ? await ctx.metadata.getEditionIdentifiers(manifestationId)
      : {};
    const records = await ctx.db
      .select()
      .from(schema.metadataRecords)
      .where(
        and(
          eq(schema.metadataRecords.subjectType, type),
          eq(schema.metadataRecords.subjectId, subject.id),
        ),
      );
    const sourcePayloads = new Map(
      records
        .filter((r) => !r.providerKey.startsWith("feylore."))
        .map((r) => [
          r.providerKey,
          r.providerKey === "embedded.epub.opf"
            ? opfToPayload(r.payload as Parameters<typeof opfToPayload>[0])
            : (r.payload as Record<string, unknown>),
        ]),
    );
    const matchingRules = await ctx.metadataPolicy.getMatchingRules(moduleId);
    const raw = new Map(
      records
        .filter((record) => !record.providerKey.startsWith("feylore."))
        .map((record) => [record.providerKey, record.payload]),
    );
    let outcomes;
    if (body.remoteComparison) {
      ctx.authz.require(user, PERMISSIONS.METADATA_PROVIDERS_WRITE);
      const policy = (await ctx.metadata.enrichment!.settings()).modules[
        enrichmentModule
      ];
      const retrievalPolicy =
        policy.mode === "remote" || policy.mode === "deferred-remote"
          ? "local-cache-remote"
          : policy.mode;
      outcomes = await ctx.metadata.collectCandidates(moduleId, {
        userId: user.id,
        subjectType: type,
        priority: "interactive",
        hints: { title: subject.title, ...subjectIdentifiers },
        matchingRules,
        retrievalPolicy,
      });
      for (const outcome of outcomes)
        if (outcome.result) {
          sourcePayloads.set(outcome.providerKey, outcome.result.payload);
          raw.set(outcome.providerKey, outcome.result.payload);
        }
    }
    const fieldPolicies =
      await ctx.metadataPolicy.getIngestFieldPriorities(moduleId);
    const result = await ctx.metadata.reconcileFields(
      {
        fieldPolicies,
        sourcePayloads,
        overriddenFields: new Set(),
        matchingRules,
        subjectIdentifiers,
      },
      { type, id: subject.id },
      true,
    );
    const secrets: string[] = [];
    for (const [key, config] of await ctx.metadata.loadProviderConfigs())
      for (const field of ctx.metadataRegistry.getDescriptor(key)
        ?.configSchema ?? [])
        if (field.type === "secret" && typeof config[field.key] === "string")
          secrets.push(config[field.key] as string);
    return {
      data: redactMetadataDiagnostic(
        {
          ...result,
          raw: Object.fromEntries(raw),
          matchingRules,
          outcomes,
          tieRule:
            "Existing canonical value, then configured source order, then normalized lexical order",
          writes: false,
          remoteRequests: body.remoteComparison
            ? "authorized-provider-comparison"
            : false,
        },
        secrets,
      ),
    };
  });

  app.get("/api/v1/integrations", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.INTEGRATIONS_READ);
    const rows = await ctx.db
      .select({
        id: schema.integrations.id,
        key: schema.integrations.key,
        enabled: schema.integrations.enabled,
        configured: schema.integrations.configEncrypted,
      })
      .from(schema.integrations);
    return {
      data: rows.map((r) => ({
        id: r.id,
        key: r.key,
        enabled: r.enabled,
        configured: !!r.configured,
      })),
    };
  });

  await registerIntakeRoutes(app, ctx);
  await registerMediaProcessingRoutes(app, ctx);
  registerTaskPlatformRoutes(app, ctx);
  registerSecurityAdministrationRoutes(app, ctx);
  registerPluginAdministrationRoutes(app, ctx);
  await registerFormattingRoutes(app, ctx);
  await registerTvRoutes(app, ctx);
  await registerChannelsRoutes(app, ctx);
  await registerClubsRoutes(app, ctx);
  await registerOrdersRoutes(app, ctx);
  await registerUniversesRoutes(app, ctx);
  await registerCalendarRoutes(app, ctx);
  await registerFollowingRoutes(app, ctx);
  await registerWishlistRoutes(app, ctx);
  await registerApplicationConfigRoutes(app, ctx);
  await registerReadingProgressRoutes(app, ctx);
  await registerReadingHistoryRoutes(app, ctx);
  await registerReadingActivityRoutes(app, ctx);
  await registerReadingSessionRoutes(app, ctx);
  await registerRatingsRoutes(app, ctx);
  await registerRatingConfigRoutes(app, ctx);
  registerPresenceRoutes(app, ctx);
  registerMentionsRoutes(app, ctx);
  registerUserBlocksRoutes(app, ctx);
  registerSocialRoutes(app, ctx);
  registerMessagingRoutes(app, ctx);
  registerPlaybackPartyRoutes(app, ctx);
  await registerNotificationsRoutes(app, ctx);
  await registerAchievementsRoutes(app, ctx);
  await registerChallengesRoutes(app, ctx);

  // --- People: Creative Identity Graph ---

  const PEOPLE_READ_PERMISSIONS = [
    PERMISSIONS.BOOKS_READ,
    PERMISSIONS.COMICS_READ,
    PERMISSIONS.AUDIOBOOKS_READ,
    PERMISSIONS.PODCASTS_READ,
    PERMISSIONS.MUSIC_READ,
    PERMISSIONS.MOVIES_READ,
    PERMISSIONS.TV_READ,
    PERMISSIONS.PEOPLE_WRITE,
  ];

  const requirePeopleRead = (request: FastifyRequest) => {
    const user = requireAuth(request);
    if (!PEOPLE_READ_PERMISSIONS.some((p) => user.permissions.has(p))) {
      throw new ForbiddenError();
    }
    return user;
  };

  app.get("/api/v1/people/preferences", async (request) => {
    const user = requirePeopleRead(request);
    const stored = await readUserPreferenceJsonKey(
      ctx.db,
      user.id,
      PEOPLE_DIRECTORY_PREFERENCES_KEY,
    );
    const parsed = peopleDirectoryPreferencesSchema.safeParse(stored ?? {});
    return {
      data: parsed.success
        ? parsed.data
        : peopleDirectoryPreferencesSchema.parse({}),
    };
  });

  app.put("/api/v1/people/preferences", async (request) => {
    const user = requirePeopleRead(request);
    const body = peopleDirectoryPreferencesSchema.parse(request.body);
    await setUserPreferenceJsonKey(
      ctx.db,
      user.id,
      PEOPLE_DIRECTORY_PREFERENCES_KEY,
      body,
    );
    return { data: body };
  });

  app.get("/api/v1/people", async (request) => {
    const user = requirePeopleRead(request);
    const query = peopleListQuerySchema.parse(request.query);
    const enabledModules = await ctx.systemSettings.getEnabledModules();
    const result = await ctx.people.listPeople(query, {
      user,
      enabledModules,
    });
    return { data: result };
  });

  app.get("/api/v1/people/:slug", async (request) => {
    const user = requirePeopleRead(request);
    const enabledModules = await ctx.systemSettings.getEnabledModules();
    const { slug } = request.params as { slug: string };
    const profile = await ctx.people.getProfile(slug, user, enabledModules);
    if (!profile) throw new NotFoundError("People entity not found");
    const allowedDomains = new Set(
      getViewerAllowedTargetTypes(user, enabledModules),
    );
    const activitySvc = new PersonActivityService(ctx.db);
    const enrichmentSvc = new PersonEnrichmentService(ctx.db, {
      events: ctx.domainEvents,
    });
    const [favorite, followPreferences, activity, enrichment] =
      await Promise.all([
        ctx.userState.getFavorite(user.id, "person", profile.id),
        ctx.releaseTracks.getFollowPreferences(user.id, "person", profile.id),
        activitySvc.listPersonActivity(profile.id, user.id, allowedDomains),
        enrichmentSvc.getSummary(profile.id),
      ]);
    // Cache-first on-open: enqueue bounded background refresh without blocking response
    void enrichmentSvc
      .checkAndEnqueueStaleRefresh(profile.id, ctx.jobs)
      .catch(() => {});
    return {
      data: {
        ...profile,
        upcoming: activity.upcoming,
        recentActivity: activity.recentActivity,
        enrichment,
        favorite,
        tracked: followPreferences.tracked,
        followPreferences: {
          mediaDomains: followPreferences.mediaDomains,
          roleCategories: followPreferences.roleCategories,
          showInCalendar: followPreferences.showInCalendar,
          notifyReleases: followPreferences.notifyReleases,
          notifyEvents: followPreferences.notifyEvents,
        },
      },
    };
  });

  app.get("/api/v1/people/:slug/activity", async (request) => {
    const user = requirePeopleRead(request);
    const enabledModules = await ctx.systemSettings.getEnabledModules();
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const allowedDomains = new Set(
      getViewerAllowedTargetTypes(user, enabledModules),
    );
    const activitySvc = new PersonActivityService(ctx.db);
    const enrichmentSvc = new PersonEnrichmentService(ctx.db, {
      events: ctx.domainEvents,
    });
    const [activity, enrichment] = await Promise.all([
      activitySvc.listPersonActivity(person.id, user.id, allowedDomains),
      enrichmentSvc.getSummary(person.id),
    ]);
    return { data: { ...activity, enrichment } };
  });

  app.post("/api/v1/people/:slug/activity/refresh", async (request, reply) => {
    const user = requirePeopleRead(request);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const enrichmentSvc = new PersonEnrichmentService(ctx.db, {
      events: ctx.domainEvents,
    });
    const isAdmin = user.permissions.has(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
    const res = await enrichmentSvc.requestManualRefresh(
      person.id,
      ctx.jobs,
      isAdmin,
    );
    reply.status(res.throttled ? 200 : 202);
    return { data: res };
  });

  app.post("/api/v1/people/:slug/activity", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = z
      .object({
        activityType: z.enum([
          "publication",
          "screen_release",
          "music_release",
          "podcast_appearance",
          "public_appearance",
          "performance",
          "announcement",
          "official_news",
        ]),
        mediaDomain: z.string().max(40).nullable().optional(),
        title: z.string().trim().min(1).max(300),
        summary: z.string().trim().max(2000).nullable().optional(),
        url: z.string().trim().url().max(2048).nullable().optional(),
        location: z.string().trim().max(300).nullable().optional(),
        rawDate: z.string().trim().max(80).nullable().optional(),
        startsAt: z.string().trim().max(80).nullable().optional(),
        status: z
          .enum([
            "confirmed",
            "tentative",
            "changed",
            "postponed",
            "cancelled",
            "completed",
          ])
          .optional(),
      })
      .parse(request.body);
    const id = await new PersonActivityService(ctx.db).createManualActivityItem(
      person.id,
      body,
    );
    reply.status(201);
    return { data: { id } };
  });

  app.put("/api/v1/people/:slug/activity/:itemId/state", async (request) => {
    const user = requirePeopleRead(request);
    const { itemId } = request.params as { slug: string; itemId: string };
    const body = z
      .object({
        addedToCalendar: z.boolean().optional(),
        dismissed: z.boolean().optional(),
      })
      .parse(request.body);
    const state = await new PersonActivityService(
      ctx.db,
    ).updateActivityItemState(user.id, itemId, body);
    return { data: state };
  });

  app.put(
    "/api/v1/people/:slug/releases/:releaseId/wishlist",
    async (request) => {
      const user = requirePeopleRead(request);
      const { releaseId } = request.params as {
        slug: string;
        releaseId: string;
      };
      const body = z.object({ wishlisted: z.boolean() }).parse(request.body);
      const wishlisted = await new PersonActivityService(
        ctx.db,
      ).setExternalReleaseWishlist(user.id, releaseId, body.wishlisted);
      return { data: { wishlisted } };
    },
  );

  app.post("/api/v1/people/:slug/sources", async (request, reply) => {
    const user = requirePeopleRead(request);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = z
      .object({
        sourceKind: z.enum([
          "rss",
          "atom",
          "website",
          "substack",
          "youtube_rss",
          "bluesky_rss",
          "mastodon_rss",
          "eventbrite_link",
          "ticketmaster_link",
          "manual",
        ]),
        label: z.string().trim().max(200).nullable().optional(),
        url: z.string().trim().url().max(2048),
        feedUrl: z.string().trim().url().max(2048).nullable().optional(),
      })
      .parse(request.body);
    const source = await new PersonActivityService(ctx.db).addActivitySource(
      person.id,
      user.id,
      body,
    );
    reply.status(201);
    return { data: { source } };
  });

  app.delete("/api/v1/people/:slug/sources/:sourceId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug, sourceId } = request.params as {
      slug: string;
      sourceId: string;
    };
    const person = await getPeopleBySlug(ctx.db, slug);
    await new PersonActivityService(ctx.db).deleteActivitySource(
      person.id,
      sourceId,
    );
    return { data: { ok: true } };
  });

  app.get("/api/v1/people/:slug/follow", async (request) => {
    const user = requirePeopleRead(request);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const prefs = await ctx.releaseTracks.getFollowPreferences(
      user.id,
      "person",
      person.id,
    );
    return { data: prefs };
  });

  app.put("/api/v1/people/:slug/follow", async (request) => {
    const user = requirePeopleRead(request);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = personFollowPreferencesSchema.parse(request.body);
    const prefs = await ctx.releaseTracks.updateFollowPreferences(
      user.id,
      "person",
      person.id,
      body,
    );
    return { data: prefs };
  });

  app.put("/api/v1/people/:slug/favorite", async (request) => {
    const user = requirePeopleRead(request);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = favoriteUpdateSchema.parse(request.body);
    await ctx.userState.setFavorite(
      user.id,
      "person",
      person.id,
      body.favorite,
    );
    return { data: { favorite: body.favorite } };
  });

  app.put("/api/v1/people/:slug/track", async (request) => {
    const user = requirePeopleRead(request);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = trackUpdateSchema.parse(request.body);
    const tracked = await ctx.releaseTracks.setTracked(
      user.id,
      "person",
      person.id,
      body.tracked,
    );
    return { data: { tracked } };
  });

  app.get("/api/v1/people/:slug/metadata/editor", async (request) => {
    requirePeopleRead(request);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const editor = await buildPersonMetadataEditor(
      ctx.db,
      ctx.metadata,
      ctx.metadataPolicy,
      ctx.metadataProvenance,
      ctx.metadataRegistry,
      ctx.people,
      person.id,
    );
    return { data: editor };
  });

  app.patch("/api/v1/people/:slug/metadata", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = fieldOverrideSchema.parse(request.body);
    if (
      !getCanonicalFieldsForModule("people").some((f) => f.id === body.field)
    ) {
      throw new ValidationError("Unknown canonical metadata field");
    }
    if (!isPersonUserFacingField(body.field as CanonicalFieldId)) {
      throw new ValidationError("This metadata field is not user-editable");
    }
    if (body.field === "photo") {
      throw new ValidationError("Use the photo endpoint to adopt a portrait");
    }
    await ctx.personCanonical.setPersonField({
      personId: person.id,
      field: body.field as CanonicalFieldId,
      value: body.value,
      userId: user.id,
      provenance: {
        sourceKey: body.sourceKey ?? "feylore",
        sourceCategory: body.sourceKey
          ? resolveAdoptSourceCategory(body.sourceKey, ctx.metadataRegistry)
          : "canonical",
        origin: body.sourceKey ? "adopt" : "edit",
      },
      lock: true,
    });
    return { data: { ok: true } };
  });

  app.patch("/api/v1/people/:slug/metadata/fields", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = setPersonMetadataFieldsSchema.parse(request.body);
    await ctx.personCanonical.setPersonFieldsFromEdit(
      person.id,
      user.id,
      body.fields,
    );
    return { data: { ok: true } };
  });

  app.patch("/api/v1/people/:slug/metadata/lock", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = setPersonFieldLockSchema.parse(request.body);
    if (
      !getCanonicalFieldsForModule("people").some((f) => f.id === body.fieldId)
    ) {
      throw new ValidationError("Unknown canonical metadata field");
    }
    await ctx.personCanonical.setPersonFieldLock(
      person.id,
      user.id,
      body.fieldId as CanonicalFieldId,
      body.lock,
    );
    return { data: { ok: true } };
  });

  app.delete("/api/v1/people/:slug/metadata/:field", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug, field } = request.params as { slug: string; field: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    if (!getCanonicalFieldsForModule("people").some((f) => f.id === field)) {
      throw new ValidationError("Unknown canonical metadata field");
    }
    await ctx.metadata.clearOverride("person", person.id, field);
    await ctx.metadataProvenance.deleteProvenance("person", person.id, field);
    return { data: { ok: true } };
  });

  app.post("/api/v1/people/:slug/metadata/fetch", async (request, reply) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const existingJobId = await ctx.jobs.findActiveMetadataFetchJobForPerson(
      person.id,
    );
    const jobId =
      existingJobId ??
      (await ctx.jobs.enqueue(
        JOB_TYPES.PERSON_METADATA_FETCH,
        {
          personId: person.id,
          userId: user.id,
        },
        { singletonKey: `person-metadata-fetch:${person.id}` },
      ));
    reply.status(202);
    return { data: { jobId } };
  });

  app.post("/api/v1/people/:slug/photos/adopt", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = z
      .object({
        url: z.string().trim().url().min(1).max(2048),
        sourceKey: z.string().trim().max(100).optional(),
      })
      .parse(request.body);
    const result = await adoptPersonPhoto(
      ctx.people,
      ctx.files,
      ctx.metadataProvenance,
      {
        personId: person.id,
        url: body.url,
        sourceKey: body.sourceKey ?? "feylore",
        userId: user.id,
      },
    );
    return { data: { ok: true, fileId: result.fileId } };
  });

  app.delete("/api/v1/people/:slug/photos", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    await ctx.people.updatePersonFields(person.id, { photoFileId: null });
    await ctx.metadata.clearOverride("person", person.id, "photo");
    await ctx.metadataProvenance.deleteProvenance("person", person.id, "photo");
    return { data: { ok: true } };
  });

  app.patch("/api/v1/people/:slug/identity", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = updatePersonIdentitySchema.parse(request.body);
    const patch: Partial<{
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
    }> = {};
    if (body.name !== undefined) patch.name = body.name;
    if (body.sortName !== undefined) patch.sortName = body.sortName;
    if (body.alternateNames !== undefined) {
      patch.alternateNames = body.alternateNames;
    }
    if (body.bio !== undefined) patch.bio = body.bio ?? null;
    if (body.pronouns !== undefined) patch.pronouns = body.pronouns ?? null;
    if (body.personalUrl !== undefined) {
      patch.personalUrl = body.personalUrl ? body.personalUrl : null;
    }
    if (body.birthDate !== undefined) {
      patch.birthDate = body.birthDate ? body.birthDate : null;
    }
    if (body.deathDate !== undefined) {
      patch.deathDate = body.deathDate ? body.deathDate : null;
    }
    if (body.birthPlace !== undefined)
      patch.birthPlace = body.birthPlace ?? null;
    if (body.deathPlace !== undefined)
      patch.deathPlace = body.deathPlace ?? null;
    await ctx.people.updatePersonFields(person.id, patch);
    return { data: { ok: true } };
  });

  app.get("/api/v1/people/:slug/links", async (request) => {
    requirePeopleRead(request);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    return { data: { links: await ctx.people.listPersonLinks(person.id) } };
  });

  app.post("/api/v1/people/:slug/links", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = personLinkInputSchema.parse(request.body);
    const link = await ctx.people.createPersonLink(person.id, {
      kind: body.kind,
      label: body.label ?? null,
      url: body.url,
      sortOrder: body.sortOrder,
    });
    return { data: { link } };
  });

  app.patch("/api/v1/people/:slug/links/:linkId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug, linkId } = request.params as { slug: string; linkId: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = personLinkInputSchema.partial().parse(request.body);
    const link = await ctx.people.updatePersonLink(linkId, person.id, {
      kind: body.kind,
      label: body.label,
      url: body.url,
      sortOrder: body.sortOrder,
    });
    return { data: { link } };
  });

  app.delete("/api/v1/people/:slug/links/:linkId", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug, linkId } = request.params as { slug: string; linkId: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    await ctx.people.deletePersonLink(linkId, person.id);
    return { data: { ok: true } };
  });

  app.post("/api/v1/people/:slug/identifiers", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = personProviderIdentifierSchema.parse(request.body);
    await ctx.people.setPersonProviderIdentifier(person.id, {
      provider: body.provider,
      identifier: body.identifier,
    });
    return { data: { ok: true } };
  });

  app.delete("/api/v1/people/:slug/identifiers/:provider", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug, provider } = request.params as {
      slug: string;
      provider: string;
    };
    const person = await getPeopleBySlug(ctx.db, slug);
    await ctx.people.deletePersonProviderIdentifier(person.id, provider);
    return { data: { ok: true } };
  });

  app.get("/api/v1/people/:slug/duplicates", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    return {
      data: { candidates: await ctx.people.listDuplicateCandidates(person.id) },
    };
  });

  app.post("/api/v1/people/:slug/merge", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
    const { slug } = request.params as { slug: string };
    const person = await getPeopleBySlug(ctx.db, slug);
    const body = mergePeopleSchema.parse(request.body);
    const result = await ctx.people.mergePersonInto(
      person.id,
      body.duplicatePeopleId,
    );
    return { data: { ok: true, movedCredits: result.movedCredits } };
  });

  app.delete(
    "/api/v1/people/:slug/credits/:targetType/:targetId",
    async (request) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.PEOPLE_WRITE);
      const { slug, targetType, targetId } = request.params as {
        slug: string;
        targetType: string;
        targetId: string;
      };
      const person = await getPeopleBySlug(ctx.db, slug);
      const query = z
        .object({ role: z.string().optional() })
        .parse(request.query);
      await ctx.people.removeCredit(
        person.id,
        targetType,
        targetId,
        query.role,
      );
      return { data: { ok: true } };
    },
  );

  app.get("/api/v1/books/authors/people", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    const query = z
      .object({
        q: z.string().optional(),
        page: z.coerce.number().min(1).default(1),
        size: z.coerce.number().min(1).max(100).default(42),
        sort: z.enum(["az", "za"]).default("az"),
        letter: z.string().length(1).optional(),
        entityType: z.enum(["person", "group", "organization"]).optional(),
      })
      .parse(request.query);
    const result = await ctx.people.listPeopleByMediaType(
      "book",
      query,
      "author",
      user.id,
    );
    return { data: result };
  });

  app.get("/api/v1/audiobooks/authors/people", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const query = z
      .object({
        page: z.coerce.number().min(1).default(1),
        size: z.coerce.number().min(1).max(100).default(42),
        sort: z.enum(["az", "za"]).default("az"),
        letter: z.string().length(1).optional(),
        entityType: z.enum(["person", "group", "organization"]).optional(),
      })
      .parse(request.query);
    const result = await ctx.people.listPeopleByMediaType(
      "audiobook",
      query,
      "author",
    );
    return { data: result };
  });

  app.get("/api/v1/audiobooks/narrators/people", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.AUDIOBOOKS_READ);
    const query = z
      .object({
        page: z.coerce.number().min(1).default(1),
        size: z.coerce.number().min(1).max(100).default(42),
        sort: z.enum(["az", "za"]).default("az"),
        letter: z.string().length(1).optional(),
        entityType: z.enum(["person", "group", "organization"]).optional(),
      })
      .parse(request.query);
    const result = await ctx.people.listPeopleByMediaType(
      "audiobook",
      query,
      "narrator",
    );
    return { data: result };
  });

  app.get("/api/v1/music/artists/people", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MUSIC_READ);
    const query = z
      .object({
        page: z.coerce.number().min(1).default(1),
        size: z.coerce.number().min(1).max(100).default(42),
        sort: z.enum(["az", "za"]).default("az"),
        letter: z.string().length(1).optional(),
        q: z.string().trim().max(200).optional(),
        entityType: z.enum(["person", "group", "organization"]).optional(),
      })
      .parse(request.query);
    const result = await ctx.people.listPeopleByMediaType(
      "album",
      query,
      "artist",
    );
    return { data: result };
  });

  app.get("/api/v1/movies/people/list", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.MOVIES_READ);
    const query = z
      .object({
        page: z.coerce.number().min(1).default(1),
        size: z.coerce.number().min(1).max(100).default(42),
        sort: z.enum(["az", "za"]).default("az"),
        letter: z.string().length(1).optional(),
        entityType: z.enum(["person", "group", "organization"]).optional(),
      })
      .parse(request.query);
    const result = await ctx.people.listPeopleByMediaType("movie", query);
    return { data: result };
  });

  app.get("/api/v1/comics/creators/people", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.COMICS_READ);
    const query = z
      .object({
        page: z.coerce.number().min(1).default(1),
        size: z.coerce.number().min(1).max(100).default(42),
        sort: z.enum(["az", "za"]).default("az"),
        letter: z.string().length(1).optional(),
        entityType: z.enum(["person", "group", "organization"]).optional(),
      })
      .parse(request.query);
    const result = await ctx.people.listPeopleByMediaType(
      "comic",
      query,
      undefined,
      user.id,
    );
    return { data: result };
  });

  app.get("/api/v1/tv/people/list", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.TV_READ);
    const query = z
      .object({
        page: z.coerce.number().min(1).default(1),
        size: z.coerce.number().min(1).max(100).default(42),
        sort: z.enum(["az", "za"]).default("az"),
        letter: z.string().length(1).optional(),
        entityType: z.enum(["person", "group", "organization"]).optional(),
      })
      .parse(request.query);
    const result = await ctx.people.listPeopleByMediaType("tvShow", query);
    return { data: result };
  });

  app.get("/api/v1/podcasts/hosts/people", async (request) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.PODCASTS_READ);
    const query = z
      .object({
        page: z.coerce.number().min(1).default(1),
        size: z.coerce.number().min(1).max(100).default(42),
        sort: z.enum(["az", "za"]).default("az"),
        letter: z.string().length(1).optional(),
        entityType: z.enum(["person", "group", "organization"]).optional(),
      })
      .parse(request.query);
    const result = await ctx.people.listPeopleByMediaType("podcast", query);
    return { data: result };
  });
}

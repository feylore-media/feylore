import type {
  CandidateSnapshot,
  MediaLocation,
} from "../../shared/club-reads.js";
import type {
  GoodreadsImportOptions,
  GoodreadsImportRecord,
} from "../../shared/goodreads-import.js";
import type { ProfileCosmetics } from "../../shared/profile-cosmetics.js";
import { DEFAULT_PROFILE_COSMETICS } from "../../shared/profile-cosmetics.js";
import { sql, isNull } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  char,
  varchar,
  timestamp,
  boolean,
  bigint,
  integer,
  jsonb,
  date,
  doublePrecision,
  real,
  uniqueIndex,
  unique,
  index,
  pgEnum,
  primaryKey,
  check,
  type AnyPgColumn,
  type PgTableExtraConfigValue,
  foreignKey,
} from "drizzle-orm/pg-core";

export const metadataDatasets = pgTable(
  "metadata_datasets",
  {
    id: text("id").primaryKey(),
    providerKey: text("provider_key").notNull(),
    datasetKey: text("dataset_key").notNull(),
    configuration: jsonb("configuration").notNull().default({}),
    activeVersion: uuid("active_version"),
    available: jsonb("available"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
  },
  (t): PgTableExtraConfigValue[] => [
    unique("metadata_datasets_provider_key_dataset_key_key").on(
      t.providerKey,
      t.datasetKey,
    ),
    foreignKey({
      name: "metadata_datasets_active_version_fk",
      columns: [t.activeVersion],
      foreignColumns: [metadataDatasetVersions.id as AnyPgColumn],
    }),
  ],
);
export const metadataDatasetVersions = pgTable(
  "metadata_dataset_versions",
  {
    id: uuid("id").primaryKey(),
    datasetId: text("dataset_id").notNull(),
    version: text("version").notNull(),
    implementationVersion: text("implementation_version").notNull(),
    status: text("status").notNull().default("queued"),
    source: jsonb("source").notNull(),
    claimToken: uuid("claim_token"),
    artifact: text("artifact"),
    bytes: bigint("bytes", { mode: "number" }).notNull().default(0),
    records: bigint("records", { mode: "number" }).notNull().default(0),
    indexBytes: bigint("index_bytes", { mode: "number" }).notNull().default(0),
    checkpoint: bigint("checkpoint", { mode: "number" }).notNull().default(0),
    verification: jsonb("verification"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "metadata_dataset_versions_dataset_id_fkey",
      columns: [t.datasetId],
      foreignColumns: [metadataDatasets.id],
    }),
    uniqueIndex("metadata_dataset_versions_active")
      .on(t.datasetId)
      .where(sql`${t.status}='active'`),
    uniqueIndex("metadata_dataset_versions_pending")
      .on(t.datasetId)
      .where(sql`${t.status} IN ('queued','downloading','indexing')`),
    index("metadata_dataset_versions_status").on(t.status, t.updatedAt),
    check(
      "metadata_dataset_versions_status_check",
      sql`${t.status} IN ('queued','downloading','indexing','active','superseded','failed','cancelled','removed')`,
    ),
  ],
);
export const metadataDatasetRecords = pgTable(
  "metadata_dataset_records",
  {
    versionId: uuid("version_id").notNull(),
    entityId: text("entity_id").notNull(),
    kind: text("kind").notNull(),
    document: jsonb("document").notNull(),
  },
  (t) => [
    primaryKey({
      name: "metadata_dataset_records_pkey",
      columns: [t.versionId, t.entityId],
    }),
    foreignKey({
      name: "metadata_dataset_records_version_id_fkey",
      columns: [t.versionId],
      foreignColumns: [metadataDatasetVersions.id],
    }).onDelete("cascade"),
  ],
);
export const metadataDatasetKeys = pgTable(
  "metadata_dataset_keys",
  {
    versionId: uuid("version_id").notNull(),
    lookupKey: text("lookup_key").notNull(),
    entityId: text("entity_id").notNull(),
  },
  (t) => [
    primaryKey({
      name: "metadata_dataset_keys_pkey",
      columns: [t.versionId, t.lookupKey, t.entityId],
    }),
    index("metadata_dataset_keys_entity").on(t.versionId, t.entityId),
    foreignKey({
      name: "metadata_dataset_keys_version_id_entity_id_fkey",
      columns: [t.versionId, t.entityId],
      foreignColumns: [
        metadataDatasetRecords.versionId,
        metadataDatasetRecords.entityId,
      ],
    }).onDelete("cascade"),
  ],
);

export const storageKindEnum = pgEnum("storage_kind", [
  "managed",
  "external",
  "read_only",
]);
export const shelfKindEnum = pgEnum("shelf_kind", [
  "basic",
  "rules",
  "universe",
]);
export const shelfVisibilityEnum = pgEnum("shelf_visibility", [
  "private",
  "shared",
  "collaborative",
  "club",
]);
export const clubVisibilityEnum = pgEnum("club_visibility", [
  "private",
  "public",
]);
export const clubContextEnum = pgEnum("club_context", [
  "general",
  "book",
  "audiobook",
  "video",
  "music",
  "podcast",
  "ttrpg",
  "comics",
]);
export const clubMemberRoleEnum = pgEnum("club_member_role", [
  "owner",
  "moderator",
  "member",
]);
export const mediaOrderTypeEnum = pgEnum("media_order_type", [
  "publication",
  "release",
  "chronological",
  "recommended",
  "completionist",
  "custom",
]);
export const mediaOrderResolutionEnum = pgEnum("media_order_resolution", [
  "resolved",
  "ambiguous",
  "unresolved",
  "unavailable",
]);
export const clubInviteStatusEnum = pgEnum("club_invite_status", [
  "pending",
  "accepted",
  "revoked",
  "expired",
]);
export const clubTopicKindEnum = pgEnum("club_topic_kind", [
  "discussion",
  "announcement",
]);
export const clubPostReactionEnum = pgEnum("club_post_reaction", ["like"]);
export const clubPostBodyFormatEnum = pgEnum("club_post_body_format", [
  "plain",
  "structured",
]);
export const clubPollStatusEnum = pgEnum("club_poll_status", [
  "draft",
  "active",
  "closed",
  "applied",
]);
export const clubPollDiscoverySourceEnum = pgEnum(
  "club_poll_discovery_source",
  ["tbr", "club_queued", "manual", "library"],
);
export const clubWorkStatusEnum = pgEnum("club_work_status", [
  "current",
  "queued",
  "completed",
  "associated",
]);
export const clubScheduleFrequencyEnum = pgEnum("club_schedule_frequency", [
  "once",
  "daily",
  "weekly",
  "monthly",
]);
export const clubScheduleTopicTimingEnum = pgEnum(
  "club_schedule_topic_timing",
  ["at_scheduled_time", "immediate", "hours_before"],
);
export const clubScheduleStatusEnum = pgEnum("club_schedule_status", [
  "active",
  "paused",
  "completed",
]);
export const clubScheduleOccurrenceStatusEnum = pgEnum(
  "club_schedule_occurrence_status",
  ["upcoming", "open", "completed", "skipped"],
);
export const downloadStatusEnum = pgEnum("download_status", [
  "queued",
  "in_progress",
  "available",
  "failed",
  "removed",
]);
export const jobStatusEnum = pgEnum("job_status", [
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
]);

export const libraryContentTypeEnum = pgEnum("library_content_type", [
  "book",
  "comics",
  "audiobook",
  "music",
  "movies",
  "tv",
]);

export const organizationPolicyModeEnum = pgEnum("organization_policy_mode", [
  "in_place",
  "managed",
]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey(),
    email: text("email").notNull().unique(),
    displayName: text("display_name").notNull(),
    displayNameNormalized: text("display_name_normalized").notNull(),
    discriminator: char("discriminator", { length: 4 }).notNull(),
    profileHandle: text("profile_handle").notNull(),
    passwordHash: text("password_hash"),
    locale: text("locale").notNull().default("en"),
    theme: text("theme").notNull().default("system"),
    bio: text("bio"),
    avatarFileId: uuid("avatar_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    profileVisibility: text("profile_visibility").notNull().default("app"),
    socialVisibility: text("social_visibility").notNull().default("local"),
    federationEnabled: boolean("federation_enabled").notNull().default(false),
    federationAuthzRevision: integer("federation_authz_revision")
      .notNull()
      .default(1),
    profileJson: jsonb("profile_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    disabledByUserId: uuid("disabled_by_user_id").references(
      (): AnyPgColumn => users.id,
      {
        onDelete: "set null",
      },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("users_display_name_discriminator_uidx").on(
      t.displayNameNormalized,
      t.discriminator,
    ),
    uniqueIndex("users_profile_handle_uidx").on(t.profileHandle),
  ],
);

export const profileHandleClaims = pgTable(
  "profile_handle_claims",
  {
    handle: text("handle").primaryKey(),
    claimantUserId: uuid("claimant_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    isActive: boolean("is_active").notNull().default(true),
    claimedAt: timestamp("claimed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
  },
  (t) => [index("profile_handle_claims_claimant_idx").on(t.claimantUserId)],
);

export const userOidcIdentities = pgTable(
  "user_oidc_identities",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    providerKey: text("provider_key").notNull().default("default"),
    issuer: text("issuer").notNull(),
    subject: text("subject").notNull(),
    email: text("email"),
    displayName: text("display_name"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("user_oidc_identities_provider_issuer_subject_idx").on(
      t.providerKey,
      t.issuer,
      t.subject,
    ),
    uniqueIndex("user_oidc_identities_user_provider_idx").on(
      t.userId,
      t.providerKey,
    ),
    index("user_oidc_identities_user_id_idx").on(t.userId),
  ],
);

export const oidcAuthStates = pgTable(
  "oidc_auth_states",
  {
    id: uuid("id").primaryKey(),
    state: text("state").notNull().unique(),
    nonce: text("nonce").notNull(),
    codeVerifier: text("code_verifier").notNull(),
    mode: text("mode").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    returnTo: text("return_to"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("oidc_auth_states_state_idx").on(t.state),
    index("oidc_auth_states_expires_idx").on(t.expiresAt),
  ],
);

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("password_reset_tokens_expires_idx").on(t.expiresAt)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    userAgent: text("user_agent"),
    ipAddress: text("ip_address"),
    deviceId: uuid("device_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("sessions_token_hash_idx").on(t.tokenHash),
    index("sessions_expires_idx").on(t.expiresAt),
  ],
);

export const roles = pgTable("roles", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const permissions = pgTable("permissions", {
  id: uuid("id").primaryKey(),
  key: text("key").notNull().unique(),
  description: text("description"),
});

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permissionId: uuid("permission_id")
      .notNull()
      .references(() => permissions.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("role_permission_unique").on(t.roleId, t.permissionId)],
);

export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("user_role_unique").on(t.userId, t.roleId)],
);

export const userPreferences = pgTable("user_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  progressSyncEnabled: boolean("progress_sync_enabled").notNull().default(true),
  notificationsPaused: boolean("notifications_paused").notNull().default(false),
  libraryView: text("library_view").default("grid"),
  librarySort: text("library_sort").default("title"),
  privacyActivity: text("privacy_activity").default("private"),
  settingsJson: jsonb("settings_json")
    .$type<Record<string, unknown>>()
    .default({}),
  timezone: text("timezone").notNull().default("UTC"),
  sessionRecordingEnabled: boolean("session_recording_enabled")
    .notNull()
    .default(true),
  defaultVisibilityJson: jsonb("default_visibility_json")
    .$type<Record<string, string>>()
    .default({
      note: "private",
      bookmark: "private",
      highlight: "private",
      annotation: "private",
      quote: "private",
      rating: "app",
      review: "app",
      history: "private",
    }),
});

export const devices = pgTable("devices", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  userAgent: text("user_agent"),
  settingsJson: jsonb("settings_json")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  stateJson: jsonb("state_json")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type OrganizationPolicy = {
  derivativeStorageLocationId?: string;
  mode: "in_place" | "managed";
  template?: string;
};

export type NormalizationPolicy = {
  epub?: { enabled: boolean; target: "epub-3.3" };
};

export type LibraryStatsCached = {
  fileCount?: number;
  totalBytes?: number;
  lastScanAt?: string;
};

export const libraries = pgTable("libraries", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  intendedDomain: text("intended_domain"),
  contentType: libraryContentTypeEnum("content_type").default("book"),
  enabled: boolean("enabled").notNull().default(true),
  storageLocationId: uuid("storage_location_id").references(
    () => storageLocations.id,
    { onDelete: "set null" },
  ),
  organizationPolicy: jsonb("organization_policy")
    .$type<OrganizationPolicy>()
    .default({ mode: "managed", template: "{author}/{series}/{title}" }),
  normalizationPolicy: jsonb("normalization_policy")
    .$type<NormalizationPolicy>()
    .default({ epub: { enabled: true, target: "epub-3.3" } }),
  supportedFormats: text("supported_formats")
    .array()
    .default(sql`ARRAY['epub','pdf','mobi','azw3','cbz']::text[]`),
  statsCached: jsonb("stats_cached").$type<LibraryStatsCached>(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const libraryWatchRoots = pgTable(
  "library_watch_roots",
  {
    id: uuid("id").primaryKey(),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    storageLocationId: uuid("storage_location_id")
      .notNull()
      .references(() => storageLocations.id, { onDelete: "cascade" }),
    targetLibraryId: uuid("target_library_id")
      .notNull()
      .references(() => libraries.id, { onDelete: "cascade" }),
    relativePath: text("relative_path").notNull().default(""),
    mode: text("mode").notNull().default("watch"),
    enabled: boolean("enabled").notNull().default(true),
    presetId: text("preset_id"),
    options: jsonb("options").$type<Record<string, unknown>>(),
    lastScannedAt: timestamp("last_scanned_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("library_watch_roots_owner_idx").on(t.ownerUserId),
    index("library_watch_roots_storage_idx").on(t.storageLocationId),
    check(
      "library_watch_roots_mode_check",
      sql`${t.mode} IN ('scan', 'watch')`,
    ),
  ],
);

export const importActivity = pgTable(
  "import_activity",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    sourceKind: text("source_kind").notNull(),
    filename: text("filename").notNull(),
    module: text("module"),
    outcome: text("outcome").notNull(),
    workType: text("work_type"),
    workId: text("work_id"),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    title: text("title"),
    reason: text("reason"),
    processingStatus: text("processing_status").notNull().default("none"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("import_activity_user_created_idx").on(t.userId, t.createdAt.desc()),
    index("import_activity_created_idx").on(t.createdAt.desc()),
    check(
      "import_activity_source_kind_check",
      sql`${t.sourceKind} IN ('upload', 'scan', 'watch', 'indexed')`,
    ),
    check(
      "import_activity_outcome_check",
      sql`${t.outcome} IN ('registered', 'duplicate', 'skipped', 'attention', 'failed')`,
    ),
    check(
      "import_activity_processing_status_check",
      sql`${t.processingStatus} IN ('none', 'queued', 'running', 'completed', 'failed')`,
    ),
  ],
);

export const storageLocations = pgTable(
  "storage_locations",
  {
    processingEnabled: boolean("processing_enabled").notNull().default(true),
    externalManager: text("external_manager"),
    revision: integer("revision").notNull().default(0),
    id: uuid("id").primaryKey(),
    name: text("name").notNull(),
    kind: storageKindEnum("kind").notNull().default("managed"),
    rootPath: text("root_path").notNull(),
    watchEnabled: boolean("watch_enabled").notNull().default(false),
    hashEnabled: boolean("hash_enabled").notNull().default(true),
    operations: jsonb("operations")
      .$type<import("../../shared/storage-policy.js").MountOperations>()
      .notNull()
      .default({ write: true, move: true, delete: true, hardlink: false }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "storage_managed_hash_required",
      sql`${t.kind} <> 'managed' OR ${t.hashEnabled}`,
    ),
  ],
);

export const libraryStorageLocations = pgTable(
  "library_storage_locations",
  {
    libraryId: uuid("library_id")
      .notNull()
      .references(() => libraries.id, { onDelete: "cascade" }),
    storageLocationId: uuid("storage_location_id")
      .notNull()
      .references(() => storageLocations.id, { onDelete: "cascade" }),
  },
  (t) => [
    uniqueIndex("library_storage_unique").on(t.libraryId, t.storageLocationId),
  ],
);

export const files = pgTable(
  "files",
  {
    id: uuid("id").primaryKey(),
    storageLocationId: uuid("storage_location_id")
      .notNull()
      .references(() => storageLocations.id, { onDelete: "cascade" }),
    relativePath: text("relative_path").notNull(),
    size: bigint("size", { mode: "number" }).notNull().default(0),
    mediaType: text("media_type"),
    checksum: text("checksum"),
    mtime: timestamp("mtime", { withTimezone: true }),
    missingAt: timestamp("missing_at", { withTimezone: true }),
    sourceEvidence: jsonb("source_evidence").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("file_location_path_unique").on(
      t.storageLocationId,
      t.relativePath,
    ),
    index("files_checksum_idx").on(t.checksum),
    index("files_missing_idx").on(t.missingAt),
    index("files_external_identity_idx")
      .on(
        t.storageLocationId,
        sql`(${t.sourceEvidence}->'identity'->>'dev')`,
        sql`(${t.sourceEvidence}->'identity'->>'ino')`,
      )
      .where(sql`${t.sourceEvidence} IS NOT NULL`),
  ],
);

export const fileTechnicalMetadata = pgTable("file_technical_metadata", {
  id: uuid("id").primaryKey(),
  fileId: uuid("file_id")
    .notNull()
    .references(() => files.id, { onDelete: "cascade" }),
  extractor: text("extractor").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  extractedAt: timestamp("extracted_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const metadataProviders = pgTable("metadata_providers", {
  id: uuid("id").primaryKey(),
  key: text("key").notNull().unique(),
  contractVersion: text("contract_version").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  configEncrypted: text("config_encrypted"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const metadataRecords = pgTable("metadata_records", {
  id: uuid("id").primaryKey(),
  providerKey: text("provider_key").notNull(),
  externalId: text("external_id"),
  subjectType: text("subject_type"),
  subjectId: text("subject_id"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const goodreadsImportStaging = pgTable(
  "goodreads_import_staging",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    options: jsonb("options").$type<GoodreadsImportOptions>().notNull(),
    records: jsonb("records").$type<GoodreadsImportRecord[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("goodreads_import_staging_created_at_idx").on(t.createdAt)],
);

export const metadataProviderCache = pgTable(
  "metadata_provider_cache",
  {
    cacheKey: text("cache_key").primaryKey(),
    providerKey: text("provider_key").notNull(),
    upstreamId: text("upstream_id").notNull(),
    state: text("state").notNull(),
    candidate: jsonb("candidate").$type<Record<string, unknown> | null>(),
    bytes: integer("bytes").notNull().default(0),
    claimId: uuid("claim_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    retryAt: timestamp("retry_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("metadata_provider_cache_retention_idx").on(
      t.upstreamId,
      t.updatedAt,
    ),
    index("metadata_provider_cache_expiry_idx").on(t.expiresAt),
    check(
      "metadata_provider_cache_state_check",
      sql`${t.state} IN ('pending','positive','negative','failed')`,
    ),
    check("metadata_provider_cache_bytes_check", sql`${t.bytes}>=0`),
    check(
      "metadata_provider_cache_claim_check",
      sql`(${t.state}='pending')=(${t.claimId} IS NOT NULL AND ${t.leaseUntil} IS NOT NULL)`,
    ),
  ],
);
export const metadataProviderControl = pgTable(
  "metadata_provider_control",
  {
    upstreamId: text("upstream_id").primaryKey(),
    windowStartedAt: timestamp("window_started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    dayStartedAt: timestamp("day_started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    windowRequests: integer("window_requests").notNull().default(0),
    dayRequests: integer("day_requests").notNull().default(0),
    failures: integer("failures").notNull().default(0),
    nextRequestAt: timestamp("next_request_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    retryAt: timestamp("retry_at", { withTimezone: true }),
    circuitUntil: timestamp("circuit_until", { withTimezone: true }),
  },
  (t) => [
    check(
      "metadata_provider_control_counts_check",
      sql`${t.windowRequests}>=0 AND ${t.dayRequests}>=0 AND ${t.failures}>=0`,
    ),
  ],
);
export const metadataProviderRequests = pgTable(
  "metadata_provider_requests",
  {
    id: uuid("id").primaryKey(),
    upstreamId: text("upstream_id")
      .notNull()
      .references(() => metadataProviderControl.upstreamId),
    priority: text("priority").notNull(),
    state: text("state").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("metadata_provider_requests_admission_idx").on(
      t.upstreamId,
      t.state,
      t.priority,
      t.createdAt,
    ),
    index("metadata_provider_requests_lease_idx").on(t.leaseUntil),
    check(
      "metadata_provider_requests_state_check",
      sql`${t.state} IN ('waiting','active')`,
    ),
    check(
      "metadata_provider_requests_priority_check",
      sql`${t.priority} IN ('interactive','bulk')`,
    ),
  ],
);

export const metadataPolicies = pgTable(
  "metadata_policies",
  {
    mediaModule: text("media_module").notNull(),
    fieldId: text("field_id").notNull(),
    providerSourceOrder: jsonb("provider_source_order")
      .$type<string[]>()
      .notNull(),
    importSourceOrder: jsonb("import_source_order").$type<string[]>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.mediaModule, t.fieldId] })],
);

export const metadataFieldProvenance = pgTable(
  "metadata_field_provenance",
  {
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    field: text("field").notNull(),
    sourceKey: text("source_key").notNull(),
    sourceCategory: text("source_category").notNull(),
    origin: text("origin").notNull(),
    updatedByUserId: uuid("updated_by_user_id").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.subjectType, t.subjectId, t.field] })],
);

export const metadataMatchingRules = pgTable("metadata_matching_rules", {
  mediaModule: text("media_module").primaryKey(),
  rules: jsonb("rules").$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const metadataCustomFields = pgTable(
  "metadata_custom_fields",
  {
    id: uuid("id").primaryKey(),
    mediaModule: text("media_module").notNull(),
    entityType: text("entity_type").notNull(),
    fieldKey: text("field_key").notNull(),
    displayName: text("display_name").notNull(),
    fieldType: text("field_type").notNull(),
    description: text("description"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("metadata_custom_fields_scope_key_unique").on(
      t.mediaModule,
      t.entityType,
      t.fieldKey,
    ),
    index("metadata_custom_fields_scope_idx").on(t.mediaModule, t.entityType),
  ],
);

export const metadataCustomFieldOptions = pgTable(
  "metadata_custom_field_options",
  {
    id: uuid("id").primaryKey(),
    fieldId: uuid("field_id")
      .notNull()
      .references(() => metadataCustomFields.id, { onDelete: "cascade" }),
    optionKey: text("option_key").notNull(),
    label: text("label").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    uniqueIndex("metadata_custom_field_options_field_key_unique").on(
      t.fieldId,
      t.optionKey,
    ),
  ],
);

export const customFieldValues = pgTable(
  "custom_field_values",
  {
    id: uuid("id").primaryKey(),
    fieldId: uuid("field_id")
      .notNull()
      .references(() => metadataCustomFields.id, { onDelete: "cascade" }),
    subjectId: text("subject_id").notNull(),
    value: jsonb("value").notNull(),
    setByUserId: uuid("set_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("custom_field_values_field_subject_unique").on(
      t.fieldId,
      t.subjectId,
    ),
    index("custom_field_values_subject_idx").on(t.subjectId),
  ],
);

export const fieldOverrides = pgTable(
  "field_overrides",
  {
    id: uuid("id").primaryKey(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    field: text("field").notNull(),
    value: jsonb("value").notNull(),
    setByUserId: uuid("set_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("override_unique").on(t.subjectType, t.subjectId, t.field),
  ],
);

export const userRatings = pgTable(
  "user_ratings",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    rating: doublePrecision("rating").notNull(),
    canonicalScore: doublePrecision("canonical_score"),
    sourceScale: text("source_scale").notNull().default("5_star_half"),
    sourceValue: doublePrecision("source_value"),
    externalProvenanceJson: jsonb("external_provenance_json").$type<Record<
      string,
      unknown
    > | null>(),
    visibility: text("visibility").notNull().default("app"),
    federateEnabled: boolean("federate_enabled").notNull().default(false),
    workSnapshotJson: jsonb("work_snapshot_json").$type<Record<
      string,
      unknown
    > | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_rating_unique").on(t.userId, t.subjectType, t.subjectId),
    index("user_ratings_subject_idx").on(t.subjectType, t.subjectId),
    index("user_ratings_user_updated_idx").on(t.userId, t.updatedAt),
  ],
);

export const ratingTemplates = pgTable(
  "rating_templates",
  {
    id: uuid("id").primaryKey(),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    moduleId: text("module_id").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    isDefault: boolean("is_default").notNull().default(false),
    currentRevisionId: uuid("current_revision_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("rating_templates_owner_module_idx").on(t.ownerUserId, t.moduleId),
  ],
);

export const ratingTemplateRevisions = pgTable(
  "rating_template_revisions",
  {
    id: uuid("id").primaryKey(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => ratingTemplates.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    criteriaJson: jsonb("criteria_json")
      .$type<
        Array<{
          key: string;
          name: string;
          description?: string | null;
          weight: number;
          minScore: number;
          maxScore: number;
          displayOrder: number;
        }>
      >()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("rating_template_revision_version_unique").on(
      t.templateId,
      t.versionNumber,
    ),
  ],
);

export const userAdvancedRatings = pgTable(
  "user_advanced_ratings",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => ratingTemplates.id, { onDelete: "restrict" }),
    templateRevisionId: uuid("template_revision_id")
      .notNull()
      .references(() => ratingTemplateRevisions.id, { onDelete: "restrict" }),
    criteriaScoresJson: jsonb("criteria_scores_json")
      .$type<Record<string, number>>()
      .notNull(),
    calculatedCanonicalScore: doublePrecision(
      "calculated_canonical_score",
    ).notNull(),
    manualOverrideCanonicalScore: doublePrecision(
      "manual_override_canonical_score",
    ),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_advanced_rating_unique").on(
      t.userId,
      t.subjectType,
      t.subjectId,
    ),
    index("user_advanced_ratings_subject_idx").on(t.subjectType, t.subjectId),
  ],
);

export const userRatingEvents = pgTable(
  "user_rating_events",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    eventType: text("event_type").notNull(),
    rating: doublePrecision("rating"),
    canonicalScore: doublePrecision("canonical_score"),
    sourceScale: text("source_scale"),
    sourceValue: doublePrecision("source_value"),
    templateId: uuid("template_id"),
    templateRevisionId: uuid("template_revision_id"),
    criteriaScoresJson: jsonb("criteria_scores_json").$type<Record<
      string,
      number
    > | null>(),
    occurrenceId: uuid("occurrence_id").references(
      () => consumptionOccurrences.id,
      { onDelete: "set null" },
    ),
    note: text("note"),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("user_rating_events_subject_idx").on(
      t.userId,
      t.subjectType,
      t.subjectId,
      t.recordedAt,
    ),
    index("user_rating_events_user_recorded_idx").on(t.userId, t.recordedAt),
  ],
);

export const userExperienceAttributes = pgTable(
  "user_experience_attributes",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    attributeKey: text("attribute_key").notNull(),
    attributeLabel: text("attribute_label").notNull(),
    valueNumber: doublePrecision("value_number"),
    valueText: text("value_text"),
    scaleMax: integer("scale_max"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_experience_attr_unique").on(
      t.userId,
      t.subjectType,
      t.subjectId,
      t.attributeKey,
    ),
    index("user_experience_attr_user_idx").on(t.userId, t.subjectType),
  ],
);

export const jobRuns = pgTable(
  "job_runs",
  {
    id: uuid("id").primaryKey(),
    bossJobId: text("boss_job_id"),
    definitionVersion: integer("definition_version").notNull().default(1),
    conflictScopes: text("conflict_scopes")
      .array()
      .notNull()
      .default(sql`'{}'`),
    parentRunId: uuid("parent_run_id").references(
      (): AnyPgColumn => jobRuns.id,
      { onDelete: "set null" },
    ),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    configurationSnapshot: jsonb("configuration_snapshot")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    definitionSnapshot: jsonb("definition_snapshot")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    triggerKind: text("trigger_kind").notNull().default("event"),
    controlState: text("control_state").notNull().default("active"),
    blockedReason: text("blocked_reason"),
    processorId: text("processor_id"),
    operationKey: text("operation_key"),
    singletonKey: text("singleton_key"),
    correlationId: uuid("correlation_id").notNull().defaultRandom(),
    resource: text("resource").notNull().default("general"),
    priority: text("priority").notNull().default("bulk"),
    attemptCount: integer("attempt_count").notNull().default(0),
    executionId: uuid("execution_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
    eligibleAt: timestamp("eligible_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    outcome: text("outcome"),
    type: text("type").notNull(),
    taskKey: text("task_key").notNull(),
    status: jobStatusEnum("status").notNull().default("queued"),
    attempts: bigint("attempts", { mode: "number" }).notNull().default(1),
    progress: bigint("progress", { mode: "number" }),
    error: text("error"),
    logExcerpt: text("log_excerpt"),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("job_operation_key").on(t.type, t.operationKey),
    uniqueIndex("job_active_singleton")
      .on(t.type, t.singletonKey)
      .where(sql`${t.status} IN ('queued','running')`),
    index("job_dispatch_ready")
      .on(t.eligibleAt, t.createdAt)
      .where(sql`${t.status} = 'queued'`),
    index("job_running_lease")
      .on(t.leaseUntil)
      .where(sql`${t.status} = 'running'`),
    index("job_runs_type_task_key_created_idx").on(
      t.type,
      t.taskKey,
      t.createdAt,
    ),
    index("job_children_page").on(
      t.parentRunId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
  ],
);

export const taskSchedules = pgTable("task_schedules", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  task: text("task").notNull(),
  definitionVersion: integer("definition_version").notNull(),
  triggerKind: text("trigger_kind").notNull(),
  cron: text("cron"),
  intervalMinutes: integer("interval_minutes"),
  timezone: text("timezone").notNull(),
  enabled: boolean("enabled").notNull(),
  missed: text("missed").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  configuration: jsonb("configuration")
    .$type<Record<string, unknown>>()
    .notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id),
  revision: integer("revision").notNull().default(0),
  nextRun: timestamp("next_run", { withTimezone: true }).notNull(),
  lastRun: timestamp("last_run", { withTimezone: true }),
  reason: text("reason"),
  presetKey: text("preset_key").unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const taskScheduleOccurrences = pgTable(
  "task_schedule_occurrences",
  {
    scheduleId: uuid("schedule_id")
      .notNull()
      .references(() => taskSchedules.id, { onDelete: "cascade" }),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    runId: uuid("run_id").references(() => jobRuns.id, {
      onDelete: "set null",
    }),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.scheduleId, t.scheduledAt] })],
);
export const taskWorkers = pgTable("task_workers", {
  id: uuid("id").primaryKey(),
  heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }).notNull(),
  handlers: jsonb("handlers").$type<string[]>().notNull(),
  draining: boolean("draining").notNull().default(false),
});

export const jobExecutionAttempts = pgTable(
  "job_execution_attempts",
  {
    id: uuid("id").primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => jobRuns.id, { onDelete: "cascade" }),
    workerId: uuid("worker_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    outcome: text("outcome"),
    reason: text("reason"),
  },
  (t) => [
    index("job_execution_history").on(t.runId, t.startedAt),
    index("job_attempt_observation").on(t.startedAt.desc(), t.id.desc()),
    index("job_attempt_retention")
      .on(t.finishedAt)
      .where(sql`${t.outcome}='success'`),
  ],
);

export const downloads = pgTable("downloads", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  deviceId: uuid("device_id").references(() => devices.id, {
    onDelete: "set null",
  }),
  fileId: uuid("file_id")
    .notNull()
    .references(() => files.id, { onDelete: "cascade" }),
  status: downloadStatusEnum("status").notNull().default("queued"),
  bytesTotal: bigint("bytes_total", { mode: "number" }),
  bytesDownloaded: bigint("bytes_downloaded", { mode: "number" }).default(0),
  preparePayload: jsonb("prepare_payload").$type<{
    representationId?: string;
    urls: string[];
  }>(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const activityEvents = pgTable("activity_events", {
  id: uuid("id").primaryKey(),
  actorUserId: uuid("actor_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  subjectType: text("subject_type"),
  subjectId: text("subject_id"),
  visibility: text("visibility").notNull().default("private"),
  payload: jsonb("payload").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const auditEvents = pgTable(
  "audit_events",
  {
    outcome: text("outcome").notNull().default("recorded"),
    id: uuid("id").primaryKey(),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    type: text("type").notNull(),
    resourceType: text("resource_type"),
    resourceId: text("resource_id"),
    ipAddress: text("ip_address"),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "audit_events_outcome_check",
      sql`${t.outcome} IN ('recorded','success','denied','failure')`,
    ),
    index("audit_events_page").on(t.createdAt.desc(), t.id.desc()),
    index("audit_events_actor_page").on(
      t.actorUserId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
  ],
);

export const goals = pgTable(
  "goals",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    icon: text("icon"),
    visibility: text("visibility").notNull().default("private"),
    metric: text("metric").notNull(),
    aggregation: jsonb("aggregation")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({ kind: "count" }),
    target: integer("target").notNull(),
    activity: text("activity").notNull().default("finish"),
    basis: text("basis").notNull().default("completed"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    recurrenceKind: text("recurrence_kind").notNull().default("none"),
    recurrenceInterval: integer("recurrence_interval"),
    timezone: text("timezone").notNull().default("UTC"),
    countMode: text("count_mode").notNull().default("distinct_works"),
    goalMode: text("goal_mode").notNull().default("personal"),
    federateEnabled: boolean("federate_enabled").notNull().default(false),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    domains: jsonb("domains").$type<string[]>().notNull().default([]),
    rule: jsonb("rule").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("goals_user_archived_idx").on(t.userId, t.archivedAt)],
);

export const goalParticipants = pgTable(
  "goal_participants",
  {
    id: uuid("id").primaryKey(),
    goalId: uuid("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("participant"),
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("goal_participants_goal_user_idx").on(t.goalId, t.userId),
    index("goal_participants_user_idx").on(t.userId),
  ],
);

export const goalMilestoneEvents = pgTable(
  "goal_milestone_events",
  {
    id: uuid("id").primaryKey(),
    goalId: uuid("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    periodKey: text("period_key").notNull(),
    milestone: integer("milestone").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("goal_milestone_events_unique_idx").on(
      t.goalId,
      t.userId,
      t.periodKey,
      t.milestone,
    ),
  ],
);

export const achievementDefinitions = pgTable(
  "achievement_definitions",
  {
    id: uuid("id").primaryKey(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    icon: text("icon"),
    presentation: jsonb("presentation").$type<Record<string, unknown>>(),
    sourceType: text("source_type").notNull(),
    sourceId: text("source_id").notNull(),
    sourceLabel: text("source_label"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    state: text("state").notNull().default("active"),
    revision: integer("revision").notNull().default(1),
    tierMode: text("tier_mode").notNull().default("single"),
    tiersJson: jsonb("tiers_json").$type<
      Array<{
        tier: number;
        key: string;
        name: string;
        threshold: number;
        icon?: string;
        emblemColor?: string;
      }>
    >(),
    repeatable: boolean("repeatable").notNull().default(false),
    hidden: boolean("hidden").notNull().default(false),
    seasonalStartsAt: timestamp("seasonal_starts_at", { withTimezone: true }),
    seasonalEndsAt: timestamp("seasonal_ends_at", { withTimezone: true }),
    collectionKey: text("collection_key"),
    ruleJson: jsonb("rule_json").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("achievement_definition_source_key_unique").on(
      t.sourceType,
      t.sourceId,
      t.key,
    ),
    index("achievement_definition_source_idx").on(t.sourceType, t.sourceId),
    index("achievement_definition_state_idx").on(t.state),
  ],
);

export const userAchievements = pgTable(
  "user_achievements",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    achievementDefinitionId: uuid("achievement_definition_id")
      .notNull()
      .references(() => achievementDefinitions.id, { onDelete: "restrict" }),
    earnedAt: timestamp("earned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sourceType: text("source_type").notNull(),
    sourceId: text("source_id").notNull(),
    sourceLabel: text("source_label"),
    reasonType: text("reason_type"),
    reasonId: text("reason_id"),
    reasonLabel: text("reason_label"),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    definitionRevision: integer("definition_revision").notNull().default(1),
    tier: integer("tier").notNull().default(1),
    repeatIndex: integer("repeat_index").notNull().default(1),
    status: text("status").notNull().default("earned"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
    hiddenByUser: boolean("hidden_by_user").notNull().default(false),
    showcased: boolean("showcased").notNull().default(false),
    showcaseOrder: integer("showcase_order"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_achievement_grant_unique").on(
      t.userId,
      t.achievementDefinitionId,
      t.tier,
      t.repeatIndex,
    ),
    index("user_achievement_showcase_idx")
      .on(t.userId, t.showcased, t.showcaseOrder)
      .where(
        sql`${t.showcased} = true AND ${t.status} = 'earned' AND ${t.hiddenByUser} = false`,
      ),
    index("user_achievement_user_earned_idx").on(t.userId, t.earnedAt),
    index("user_achievement_definition_idx").on(t.achievementDefinitionId),
    index("user_achievement_source_idx").on(t.sourceType, t.sourceId),
  ],
);

export const shelves = pgTable(
  "shelves",
  {
    id: uuid("id").primaryKey(),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    kind: shelfKindEnum("kind").notNull().default("basic"),
    scope: text("scope").notNull().default("global"),
    icon: text("icon").notNull().default("books"),
    artworkMode: text("artwork_mode").notNull().default("icon"),
    artworkFileId: uuid("artwork_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    artworkSubjectType: text("artwork_subject_type"),
    artworkSubjectId: text("artwork_subject_id"),
    visibility: shelfVisibilityEnum("visibility").notNull().default("private"),
    clubId: uuid("club_id").references(() => clubs.id, {
      onDelete: "set null",
    }),
    rules: jsonb("rules").$type<Record<string, unknown>>(),
    membershipExpression: jsonb("membership_expression").$type<
      Record<string, unknown>
    >(),
    sortLevels: jsonb("sort_levels")
      .$type<Array<{ field: string; order: "asc" | "desc" }>>()
      .notNull()
      .default([]),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("shelves_owner_idx").on(t.ownerUserId),
    index("shelves_visibility_idx").on(t.visibility),
    index("shelves_kind_name_id_idx").on(t.kind, sql`lower(${t.name})`, t.id),
    index("shelves_club_visibility_idx").on(t.clubId, t.visibility),
    index("shelves_artwork_file_idx").on(t.artworkFileId),
    check(
      "shelves_artwork_contract_check",
      sql`(
        (${t.artworkMode} IN ('icon','automatic') AND ${t.artworkFileId} IS NULL AND ${t.artworkSubjectType} IS NULL AND ${t.artworkSubjectId} IS NULL)
        OR (${t.artworkMode} = 'upload' AND ${t.artworkSubjectType} IS NULL AND ${t.artworkSubjectId} IS NULL)
        OR (${t.artworkMode} = 'media' AND ${t.artworkFileId} IS NULL AND ${t.artworkSubjectType} IS NOT NULL AND ${t.artworkSubjectId} IS NOT NULL)
      )`,
    ),
    check(
      "shelves_artwork_mode_check",
      sql`${t.artworkMode} IN ('icon','upload','media','automatic')`,
    ),
  ],
);

export const shelfItems = pgTable(
  "shelf_items",
  {
    shelfId: uuid("shelf_id")
      .notNull()
      .references(() => shelves.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("shelf_items_shelf_sort_idx").on(t.shelfId, t.sortOrder),
    index("shelf_items_subject_shelf_idx").on(
      t.subjectType,
      t.subjectId,
      t.shelfId,
    ),
    uniqueIndex("shelf_item_unique").on(t.shelfId, t.subjectType, t.subjectId),
  ],
);

export const shelfRelationships = pgTable(
  "shelf_relationships",
  {
    parentShelfId: uuid("parent_shelf_id")
      .notNull()
      .references(() => shelves.id, { onDelete: "cascade" }),
    childShelfId: uuid("child_shelf_id")
      .notNull()
      .references(() => shelves.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({
      name: "shelf_relationships_pkey",
      columns: [t.parentShelfId, t.childShelfId],
    }),
    index("shelf_relationships_parent_order_idx").on(
      t.parentShelfId,
      t.sortOrder,
      t.childShelfId,
    ),
    index("shelf_relationships_child_idx").on(t.childShelfId),
    check(
      "shelf_relationships_not_self_check",
      sql`${t.parentShelfId} <> ${t.childShelfId}`,
    ),
  ],
);

export const shelfGrants = pgTable(
  "shelf_grants",
  {
    shelfId: uuid("shelf_id")
      .notNull()
      .references(() => shelves.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    canEdit: boolean("can_edit").notNull().default(false),
  },
  (t) => [uniqueIndex("shelf_grant_unique").on(t.shelfId, t.userId)],
);

export const shelfExcludedItems = pgTable(
  "shelf_excluded_items",
  {
    shelfId: uuid("shelf_id")
      .notNull()
      .references(() => shelves.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    excludedAt: timestamp("excluded_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("shelf_excluded_item_unique").on(
      t.shelfId,
      t.subjectType,
      t.subjectId,
    ),
  ],
);

export const shelfMirrors = pgTable(
  "shelf_mirrors",
  {
    shelfId: uuid("shelf_id")
      .primaryKey()
      .references(() => shelves.id, { onDelete: "cascade" }),
    sourceShelfId: uuid("source_shelf_id").references(() => shelves.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("shelf_mirrors_source_idx").on(t.sourceShelfId),
    check(
      "shelf_mirrors_not_self_check",
      sql`${t.shelfId} <> ${t.sourceShelfId}`,
    ),
  ],
);

export const clubs = pgTable("clubs", {
  id: uuid("id").primaryKey(),
  ownerUserId: uuid("owner_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  coverFileId: uuid("cover_file_id").references(() => files.id, {
    onDelete: "set null",
  }),
  visibility: clubVisibilityEnum("visibility").notNull().default("private"),
  context: clubContextEnum("context").notNull().default("general"),
  federationEnabled: boolean("federation_enabled").notNull().default(false),
  federationAuthzRevision: integer("federation_authz_revision")
    .notNull()
    .default(1),
  selectionDefaults: jsonb("selection_defaults")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  readDefaults: jsonb("read_defaults")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const clubMembers = pgTable(
  "club_members",
  {
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: clubMemberRoleEnum("role").notNull().default("member"),
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastVisitedAt: timestamp("last_visited_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.clubId, t.userId] }),
    index("club_members_user_idx").on(t.userId),
  ],
);

export const mediaOrders = pgTable(
  "media_orders",
  {
    id: uuid("id").primaryKey(),
    portableId: text("portable_id").notNull(),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    currentRevisionNumber: integer("current_revision_number")
      .notNull()
      .default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("media_orders_portable_id_unique").on(t.portableId),
    index("media_orders_owner_idx").on(t.ownerUserId, t.archivedAt),
  ],
);

export const orderEntryUserStates = pgTable(
  "order_entry_user_states",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => mediaOrders.id, { onDelete: "cascade" }),
    entryId: text("entry_id").notNull(),
    state: text("state").$type<"completed" | "skipped">().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.orderId, t.entryId] }),
    index("order_entry_user_states_order_user_idx").on(t.orderId, t.userId),
  ],
);

export const mediaOrderRevisions = pgTable(
  "media_order_revisions",
  {
    id: uuid("id").primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => mediaOrders.id, { onDelete: "cascade" }),
    revisionNumber: integer("revision_number").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    type: mediaOrderTypeEnum("type").notNull().default("custom"),
    source: jsonb("source").$type<{ name: string; url?: string } | null>(),
    continuity: text("continuity"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("media_order_revision_number_unique").on(
      t.orderId,
      t.revisionNumber,
    ),
    index("media_order_revisions_order_idx").on(t.orderId, t.revisionNumber),
  ],
);

export const mediaOrderEntries = pgTable(
  "media_order_entries",
  {
    id: uuid("id").primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => mediaOrders.id, { onDelete: "cascade" }),
    stableId: text("stable_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("media_order_entry_stable_id_unique").on(t.orderId, t.stableId),
    index("media_order_entries_order_idx").on(t.orderId),
  ],
);

export const mediaOrderRevisionEntries = pgTable(
  "media_order_revision_entries",
  {
    id: uuid("id").primaryKey(),
    revisionId: uuid("revision_id")
      .notNull()
      .references(() => mediaOrderRevisions.id, { onDelete: "cascade" }),
    orderEntryId: uuid("order_entry_id")
      .notNull()
      .references(() => mediaOrderEntries.id, { onDelete: "restrict" }),
    position: integer("position").notNull(),
    content: jsonb("content").$type<Record<string, unknown>>().notNull(),
    resolution: mediaOrderResolutionEnum("resolution")
      .notNull()
      .default("unresolved"),
    resolvedSubjectType: text("resolved_subject_type"),
    resolvedSubjectId: text("resolved_subject_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("media_order_revision_entry_position_unique").on(
      t.revisionId,
      t.position,
    ),
    uniqueIndex("media_order_revision_entry_unique").on(
      t.revisionId,
      t.orderEntryId,
    ),
    index("media_order_revision_entries_entry_idx").on(t.orderEntryId),
    index("media_order_revision_entries_subject_idx")
      .on(t.resolvedSubjectType, t.resolvedSubjectId, t.revisionId, t.position)
      .where(sql`${t.resolution} = 'resolved'`),
  ],
);

export const mediaOrderGrants = pgTable(
  "media_order_grants",
  {
    orderId: uuid("order_id")
      .notNull()
      .references(() => mediaOrders.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    canEdit: boolean("can_edit").notNull().default(true),
  },
  (t) => [
    primaryKey({ columns: [t.orderId, t.userId] }),
    index("media_order_grants_user_idx").on(t.userId),
  ],
);

export const shelfOrders = pgTable(
  "shelf_orders",
  {
    shelfId: uuid("shelf_id")
      .notNull()
      .references(() => shelves.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => mediaOrders.id, { onDelete: "cascade" }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.shelfId, t.orderId] }),
    index("shelf_orders_order_idx").on(t.orderId),
  ],
);

export const universeProfiles = pgTable(
  "universe_profiles",
  {
    shelfId: uuid("shelf_id")
      .primaryKey()
      .references(() => shelves.id, { onDelete: "cascade" }),
    portableId: text("portable_id"),
    tagline: text("tagline"),
    alternateNames: jsonb("alternate_names")
      .$type<string[]>()
      .notNull()
      .default([]),
    heroFileId: uuid("hero_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    heroSourceUrl: text("hero_source_url"),
    heroAttribution: text("hero_attribution"),
    emblemFileId: uuid("emblem_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    emblemSourceUrl: text("emblem_source_url"),
    emblemAttribution: text("emblem_attribution"),
    accentColor: text("accent_color"),
    defaultTab: text("default_tab").notNull().default("overview"),
    defaultOrderId: uuid("default_order_id").references(() => mediaOrders.id, {
      onDelete: "set null",
    }),
    navigationConfig: jsonb("navigation_config")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    overviewConfig: jsonb("overview_config")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    featuredItems: jsonb("featured_items")
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    featuredShelfIds: jsonb("featured_shelf_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    featuredPlaylists: jsonb("featured_playlists")
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("universe_profiles_portable_id_idx").on(t.portableId),
    index("universe_profiles_hero_file_idx").on(t.heroFileId),
    index("universe_profiles_emblem_file_idx").on(t.emblemFileId),
    check(
      "universe_profiles_accent_check",
      sql`${t.accentColor} IS NULL OR ${t.accentColor} ~ '^#[0-9A-Fa-f]{6}$'`,
    ),
    check(
      "universe_profiles_default_tab_check",
      sql`${t.defaultTab} IN ('overview', 'collection', 'orders', 'world', 'community')`,
    ),
  ],
);

export const universeMaps = pgTable(
  "universe_maps",
  {
    id: uuid("id").primaryKey(),
    shelfId: uuid("shelf_id")
      .notNull()
      .references(() => shelves.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    mapType: text("map_type").notNull().default("world"),
    region: text("region"),
    continuity: text("continuity"),
    fileId: uuid("file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    sourceUrl: text("source_url"),
    attribution: text("attribution"),
    spoilerNote: text("spoiler_note"),
    isFeatured: boolean("is_featured").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("universe_maps_shelf_sort_idx").on(t.shelfId, t.sortOrder, t.id),
    index("universe_maps_file_idx").on(t.fileId),
    check(
      "universe_maps_type_check",
      sql`${t.mapType} IN ('world', 'regional', 'city', 'star_chart', 'schematic', 'other')`,
    ),
  ],
);

export const universeResources = pgTable(
  "universe_resources",
  {
    id: uuid("id").primaryKey(),
    shelfId: uuid("shelf_id")
      .notNull()
      .references(() => shelves.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    resourceType: text("resource_type").notNull().default("wiki"),
    url: text("url").notNull(),
    attribution: text("attribution"),
    isFeatured: boolean("is_featured").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("universe_resources_shelf_sort_idx").on(t.shelfId, t.sortOrder, t.id),
    check(
      "universe_resources_type_check",
      sql`${t.resourceType} IN ('official', 'wiki', 'lore', 'guide', 'companion', 'soundtrack', 'other')`,
    ),
  ],
);

export const universeContributions = pgTable(
  "universe_contributions",
  {
    id: uuid("id").primaryKey(),
    shelfId: uuid("shelf_id")
      .notNull()
      .references(() => shelves.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    title: text("title"),
    body: text("body").notNull(),
    subjectType: text("subject_type"),
    subjectId: text("subject_id"),
    externalTitle: text("external_title"),
    externalUrl: text("external_url"),
    locatorLabel: text("locator_label"),
    spoilerSubjectType: text("spoiler_subject_type"),
    spoilerSubjectId: text("spoiler_subject_id"),
    spoilerWarning: text("spoiler_warning"),
    isFeatured: boolean("is_featured").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("universe_contributions_shelf_idx").on(
      t.shelfId,
      t.isFeatured,
      t.createdAt,
      t.id,
    ),
    index("universe_contributions_user_idx").on(t.userId, t.createdAt),
    check(
      "universe_contributions_kind_check",
      sql`${t.kind} IN ('recommendation', 'suggested_addition', 'quote', 'highlight', 'bookmark', 'video_moment')`,
    ),
  ],
);

export const clubOrders = pgTable(
  "club_orders",
  {
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => mediaOrders.id, { onDelete: "cascade" }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.clubId, t.orderId] }),
    index("club_orders_order_idx").on(t.orderId),
  ],
);

// Club references organize an independently governed Shelf in Club context;
// this relation never grants Shelf visibility or edit rights.
export const clubShelves = pgTable(
  "club_shelves",
  {
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    shelfId: uuid("shelf_id")
      .notNull()
      .references(() => shelves.id, { onDelete: "cascade" }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.clubId, t.shelfId] }),
    index("club_shelves_shelf_idx").on(t.shelfId),
  ],
);

export const clubInvites = pgTable(
  "club_invites",
  {
    id: uuid("id").primaryKey(),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    inviterUserId: uuid("inviter_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    inviteeUserId: uuid("invitee_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    status: clubInviteStatusEnum("status").notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("club_invites_club_idx").on(t.clubId),
    index("club_invites_invitee_idx").on(t.inviteeUserId),
  ],
);

export const clubWorks = pgTable(
  "club_works",
  {
    id: uuid("id").primaryKey(),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    workSubjectType: text("work_subject_type").notNull(),
    workSubjectId: text("work_subject_id").notNull(),
    status: clubWorkStatusEnum("status").notNull().default("associated"),
    sortOrder: integer("sort_order").notNull().default(0),
    addedByUserId: uuid("added_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("club_work_unique").on(
      t.clubId,
      t.workSubjectType,
      t.workSubjectId,
    ),
    index("club_works_club_status_idx").on(t.clubId, t.status),
    uniqueIndex("club_works_one_current")
      .on(t.clubId)
      .where(sql`${t.status} = 'current'`),
  ],
);

export const clubReadStatusEnum = pgEnum("club_read_status", [
  "scheduled",
  "active",
  "completed",
  "cancelled",
]);
export const clubSelectionPhaseEnum = pgEnum("club_selection_phase", [
  "draft",
  "nominations_open",
  "nominations_closed",
  "voting_open",
  "completed",
  "cancelled",
]);
export const clubSelectionMethodEnum = pgEnum("club_selection_method", [
  "simple_poll",
  "ranked_choice",
  "random_draw",
]);

export const clubSelectionRounds = pgTable(
  "club_selection_rounds",
  {
    id: uuid("id").primaryKey(),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    phase: clubSelectionPhaseEnum("phase").notNull().default("draft"),
    method: clubSelectionMethodEnum("method").notNull().default("simple_poll"),
    nominationStartsAt: timestamp("nomination_starts_at", {
      withTimezone: true,
    }),
    nominationEndsAt: timestamp("nomination_ends_at", { withTimezone: true }),
    votingStartsAt: timestamp("voting_starts_at", { withTimezone: true }),
    votingEndsAt: timestamp("voting_ends_at", { withTimezone: true }),
    nextReadStartsAt: timestamp("next_read_starts_at", { withTimezone: true }),
    nominationLimit: integer("nomination_limit").notNull().default(2),
    configuration: jsonb("configuration")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    result: jsonb("result").$type<Record<string, unknown>>(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    legacyPollId: uuid("legacy_poll_id").unique(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("club_selection_rounds_club_idx").on(t.clubId, t.createdAt),
    check("club_selection_nomination_limit", sql`${t.nominationLimit} > 0`),
  ],
);

export const clubSelectionCandidates = pgTable(
  "club_selection_candidates",
  {
    id: uuid("id").primaryKey(),
    roundId: uuid("round_id")
      .notNull()
      .references(() => clubSelectionRounds.id, { onDelete: "cascade" }),
    workSubjectType: text("work_subject_type").notNull(),
    workSubjectId: text("work_subject_id"),
    snapshot: jsonb("snapshot").$type<CandidateSnapshot>().notNull(),
    eligible: boolean("eligible").notNull().default(true),
    legacyOptionId: uuid("legacy_option_id").unique(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("club_selection_candidates_round_idx").on(t.roundId),
    index("club_selection_candidates_page_idx").on(t.roundId, t.id),
  ],
);

export const clubSelectionNominations = pgTable(
  "club_selection_nominations",
  {
    id: uuid("id").primaryKey(),
    roundId: uuid("round_id")
      .notNull()
      .references(() => clubSelectionRounds.id, { onDelete: "cascade" }),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => clubSelectionCandidates.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("club_selection_nomination_unique").on(
      t.roundId,
      t.candidateId,
      t.userId,
    ),
    index("club_selection_nominations_user_idx").on(t.roundId, t.userId),
    index("club_selection_nominations_candidate_created_idx").on(
      t.candidateId,
      t.createdAt,
      t.id,
    ),
  ],
);

export const clubSelectionBallots = pgTable(
  "club_selection_ballots",
  {
    roundId: uuid("round_id")
      .notNull()
      .references(() => clubSelectionRounds.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ranking: jsonb("ranking").$type<string[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.roundId, t.userId] })],
);

export const clubReads = pgTable(
  "club_reads",
  {
    id: uuid("id").primaryKey(),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    workSubjectType: text("work_subject_type").notNull(),
    workSubjectId: text("work_subject_id"),
    candidateSnapshot: jsonb("candidate_snapshot").$type<CandidateSnapshot>(),
    status: clubReadStatusEnum("status").notNull().default("scheduled"),
    startDate: timestamp("start_date", { withTimezone: true }),
    targetEndDate: timestamp("target_end_date", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    selectionRoundId: uuid("selection_round_id").references(
      () => clubSelectionRounds.id,
      { onDelete: "set null" },
    ),
    legacyClubWorkId: uuid("legacy_club_work_id").references(
      () => clubWorks.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("club_reads_club_date_idx").on(t.clubId, t.createdAt),
    index("club_reads_completed_history_idx")
      .on(
        t.clubId,
        sql`COALESCE(${t.completedAt},${t.targetEndDate},${t.startDate},'-infinity'::timestamptz) DESC`,
        t.id.desc(),
      )
      .where(sql`${t.status}='completed'`),
    uniqueIndex("club_reads_one_active")
      .on(t.clubId)
      .where(sql`${t.status} = 'active'`),
    uniqueIndex("club_reads_one_scheduled")
      .on(t.clubId)
      .where(sql`${t.status} = 'scheduled'`),
    check(
      "club_reads_content_reference",
      sql`${t.workSubjectId} IS NOT NULL OR ${t.candidateSnapshot} IS NOT NULL`,
    ),
    check(
      "club_reads_date_order",
      sql`${t.targetEndDate} IS NULL OR ${t.startDate} IS NULL OR ${t.targetEndDate} >= ${t.startDate}`,
    ),
  ],
);

export const clubSchedules = pgTable(
  "club_schedules",
  {
    id: uuid("id").primaryKey(),
    mediaOrderId: uuid("media_order_id").references(() => mediaOrders.id, {
      onDelete: "restrict",
    }),
    mediaOrderRevisionNumber: integer("media_order_revision_number"),
    clubReadId: uuid("club_read_id").references(() => clubReads.id, {
      onDelete: "restrict",
    }),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    clubWorkId: uuid("club_work_id").references(() => clubWorks.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    eventKind: text("event_kind")
      .$type<"checkin" | "final_discussion">()
      .notNull()
      .default("checkin"),
    frequency: clubScheduleFrequencyEnum("frequency").notNull(),
    interval: integer("interval").notNull().default(1),
    dayOfWeek: integer("day_of_week"),
    dayOfMonth: integer("day_of_month"),
    timeOfDay: text("time_of_day").notNull().default("19:00"),
    timezone: text("timezone").notNull().default("UTC"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    maxOccurrences: integer("max_occurrences"),
    consumption: jsonb("consumption")
      .$type<Record<string, unknown>>()
      .notNull(),
    topicTitleTemplate: text("topic_title_template")
      .notNull()
      .default("{{date}} — {{consumptionLabel}}"),
    topicBodyTemplate: text("topic_body_template")
      .notNull()
      .default("Discussion for {{consumptionLabel}}."),
    topicTiming: clubScheduleTopicTimingEnum("topic_timing")
      .notNull()
      .default("at_scheduled_time"),
    hoursBefore: integer("hours_before"),
    autoCreateTopic: boolean("auto_create_topic").notNull().default(true),
    status: clubScheduleStatusEnum("status").notNull().default("active"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("club_schedules_club_status_idx").on(t.clubId, t.status),
    index("club_schedules_read_idx").on(t.clubReadId),
    index("club_schedules_order_idx").on(
      t.mediaOrderId,
      t.mediaOrderRevisionNumber,
    ),
    check(
      "club_schedules_order_revision_pair",
      sql`(${t.mediaOrderId} IS NULL) = (${t.mediaOrderRevisionNumber} IS NULL)`,
    ),
  ],
);

export const clubScheduleOccurrences = pgTable(
  "club_schedule_occurrences",
  {
    id: uuid("id").primaryKey(),
    scheduleId: uuid("schedule_id").references(() => clubSchedules.id, {
      onDelete: "cascade",
    }),
    mediaOrderEntryId: uuid("media_order_entry_id").references(
      () => mediaOrderEntries.id,
      { onDelete: "restrict" },
    ),
    mediaOrderRevisionNumber: integer("media_order_revision_number"),
    clubReadId: uuid("club_read_id").references(() => clubReads.id, {
      onDelete: "restrict",
    }),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    workSubjectType: text("work_subject_type"),
    workSubjectId: text("work_subject_id"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    opensAt: timestamp("opens_at", { withTimezone: true }).notNull(),
    consumption: jsonb("consumption")
      .$type<Record<string, unknown>>()
      .notNull(),
    title: text("title").notNull(),
    topicId: uuid("topic_id"),
    status: clubScheduleOccurrenceStatusEnum("status")
      .notNull()
      .default("upcoming"),
    sequenceNumber: integer("sequence_number").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("club_schedule_occurrences_club_scheduled_idx").on(
      t.clubId,
      t.scheduledAt,
    ),
    index("club_schedule_occurrences_schedule_idx").on(
      t.scheduleId,
      t.sequenceNumber,
    ),
    index("club_schedule_occurrences_order_entry_idx").on(
      t.mediaOrderEntryId,
      t.mediaOrderRevisionNumber,
    ),
    check(
      "club_schedule_occurrences_order_revision_pair",
      sql`(${t.mediaOrderEntryId} IS NULL) = (${t.mediaOrderRevisionNumber} IS NULL)`,
    ),
    index("club_schedule_occurrences_opens_idx").on(t.opensAt, t.status),
    index("club_schedule_occurrences_read_idx").on(t.clubReadId),
  ],
);

export const clubTopicReadState = pgTable(
  "club_topic_read_state",
  {
    topicId: uuid("topic_id")
      .notNull()
      .references(() => clubTopics.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.topicId, t.userId] }),
    index("club_topic_read_state_user_idx").on(t.userId),
  ],
);

export const clubTopics = pgTable(
  "club_topics",
  {
    sharedQuoteId: uuid("shared_quote_id").references(() => clubQuotes.id, {
      onDelete: "set null",
    }),
    id: uuid("id").primaryKey(),
    mediaLocation: jsonb("media_location").$type<MediaLocation>(),
    spoilerBoundary: jsonb("spoiler_boundary").$type<MediaLocation>(),
    clubReadId: uuid("club_read_id").references(() => clubReads.id, {
      onDelete: "restrict",
    }),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: clubTopicKindEnum("kind").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    bodyFormat: clubPostBodyFormatEnum("body_format")
      .notNull()
      .default("plain"),
    workSubjectType: text("work_subject_type"),
    workSubjectId: text("work_subject_id"),
    scheduleOccurrenceId: uuid("schedule_occurrence_id").references(
      () => clubScheduleOccurrences.id,
      { onDelete: "set null" },
    ),
    pinned: boolean("pinned").notNull().default(false),
    closed: boolean("closed").notNull().default(false),
    replyCount: integer("reply_count").notNull().default(0),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("club_topics_club_activity_idx").on(
      t.clubId,
      t.pinned,
      t.lastActivityAt,
    ),
    index("club_topics_read_idx").on(t.clubReadId),
    index("club_topics_read_activity_idx").on(
      t.clubReadId,
      t.lastActivityAt.desc(),
      t.id.desc(),
    ),
  ],
);

export const clubPosts = pgTable(
  "club_posts",
  {
    id: uuid("id").primaryKey(),
    topicId: uuid("topic_id")
      .notNull()
      .references(() => clubTopics.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    bodyFormat: clubPostBodyFormatEnum("body_format")
      .notNull()
      .default("plain"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedByUserId: uuid("deleted_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("club_posts_topic_created_idx").on(t.topicId, t.createdAt)],
);

export const clubPostReactions = pgTable(
  "club_post_reactions",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => clubPosts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reaction: clubPostReactionEnum("reaction").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.postId, t.userId] }),
    index("club_post_reactions_post_idx").on(t.postId),
  ],
);

export const userBlocks = pgTable(
  "user_blocks",
  {
    blockerUserId: uuid("blocker_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockedUserId: uuid("blocked_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.blockerUserId, t.blockedUserId] }),
    index("user_blocks_blocked_idx").on(t.blockedUserId),
    check(
      "user_blocks_not_self_check",
      sql`${t.blockerUserId} <> ${t.blockedUserId}`,
    ),
  ],
);

export const userMentions = pgTable(
  "user_mentions",
  {
    id: uuid("id").primaryKey(),
    sourceType: text("source_type").notNull(),
    sourceId: uuid("source_id").notNull(),
    contextType: text("context_type").notNull(),
    contextId: uuid("context_id").notNull(),
    authorUserId: uuid("author_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mentionedUserId: uuid("mentioned_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    rawHandle: text("raw_handle").notNull(),
    startOffset: integer("start_offset").notNull().default(0),
    endOffset: integer("end_offset").notNull().default(0),
    remoteInstance: text("remote_instance"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("user_mentions_source_idx").on(
      t.sourceType,
      t.sourceId,
      t.startOffset,
    ),
    index("user_mentions_mentioned_idx").on(t.mentionedUserId, t.createdAt),
    index("user_mentions_context_idx").on(t.contextType, t.contextId),
  ],
);

export const playbackParties = pgTable(
  "playback_parties",
  {
    id: uuid("id").primaryKey(),
    hostUserId: uuid("host_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clubId: uuid("club_id").references(() => clubs.id, { onDelete: "cascade" }),
    clubReadId: uuid("club_read_id").references(() => clubReads.id, {
      onDelete: "set null",
    }),
    clubOccurrenceId: uuid("club_occurrence_id").references(
      () => clubScheduleOccurrences.id,
      { onDelete: "set null" },
    ),
    mediaKind: text("media_kind").$type<"video" | "audio">().notNull(),
    workSubjectType: text("work_subject_type").notNull(),
    workSubjectId: text("work_subject_id").notNull(),
    title: text("title").notNull(),
    status: text("status")
      .$type<"scheduled" | "active" | "ended" | "cancelled">()
      .notNull()
      .default("scheduled"),
    scheduledStartAt: timestamp("scheduled_start_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    playbackState: text("playback_state")
      .$type<"playing" | "paused">()
      .notNull()
      .default("paused"),
    positionSeconds: doublePrecision("position_seconds").notNull().default(0),
    playbackRate: doublePrecision("playback_rate").notNull().default(1),
    stateUpdatedAt: timestamp("state_updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    syncRevision: integer("sync_revision").notNull().default(1),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("playback_parties_club_status_idx").on(
      t.clubId,
      t.status,
      t.scheduledStartAt,
    ),
    index("playback_parties_host_status_idx").on(t.hostUserId, t.status),
  ],
);

export const playbackPartyParticipants = pgTable(
  "playback_party_participants",
  {
    partyId: uuid("party_id")
      .notNull()
      .references(() => playbackParties.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role")
      .$type<"host" | "cohost" | "participant">()
      .notNull()
      .default("participant"),
    rsvpStatus: text("rsvp_status")
      .$type<"invited" | "going" | "maybe" | "declined">()
      .notNull()
      .default("invited"),
    joinedAt: timestamp("joined_at", { withTimezone: true }),
    leftAt: timestamp("left_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.partyId, t.userId] }),
    index("playback_party_participants_user_idx").on(t.userId, t.rsvpStatus),
  ],
);

export const playbackPartyMessages = pgTable(
  "playback_party_messages",
  {
    id: uuid("id").primaryKey(),
    partyId: uuid("party_id")
      .notNull()
      .references(() => playbackParties.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("playback_party_messages_party_idx").on(t.partyId, t.createdAt, t.id),
  ],
);

export const clubOccurrenceCheckIns = pgTable(
  "club_occurrence_check_ins",
  {
    id: uuid("id").primaryKey(),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    occurrenceId: uuid("occurrence_id")
      .notNull()
      .references(() => clubScheduleOccurrences.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    checkedInAt: timestamp("checked_in_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("club_occurrence_check_ins_occurrence_user_unique").on(
      t.occurrenceId,
      t.userId,
    ),
    index("club_occurrence_check_ins_club_idx").on(t.clubId),
    index("club_occurrence_check_ins_occurrence_idx").on(t.occurrenceId),
  ],
);

export const clubPolls = pgTable(
  "club_polls",
  {
    id: uuid("id").primaryKey(),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    status: clubPollStatusEnum("status").notNull().default("draft"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    winningOptionId: uuid("winning_option_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("club_polls_club_status_idx").on(t.clubId, t.status)],
);

export const clubPollOptions = pgTable(
  "club_poll_options",
  {
    id: uuid("id").primaryKey(),
    pollId: uuid("poll_id")
      .notNull()
      .references(() => clubPolls.id, { onDelete: "cascade" }),
    workSubjectType: text("work_subject_type").notNull(),
    workSubjectId: text("work_subject_id").notNull(),
    discoverySource: clubPollDiscoverySourceEnum("discovery_source")
      .notNull()
      .default("manual"),
    tbrMemberCount: integer("tbr_member_count"),
    sortOrder: integer("sort_order").notNull().default(0),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("club_poll_options_poll_idx").on(t.pollId, t.sortOrder)],
);

export const clubPollVotes = pgTable(
  "club_poll_votes",
  {
    pollId: uuid("poll_id")
      .notNull()
      .references(() => clubPolls.id, { onDelete: "cascade" }),
    optionId: uuid("option_id")
      .notNull()
      .references(() => clubPollOptions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.pollId, t.userId] }),
    index("club_poll_votes_option_idx").on(t.optionId),
  ],
);

export const clubQuotes = pgTable(
  "club_quotes",
  {
    id: uuid("id").primaryKey(),
    mediaLocation: jsonb("media_location").$type<MediaLocation>(),
    spoilerBoundary: jsonb("spoiler_boundary").$type<MediaLocation>(),
    clubReadId: uuid("club_read_id").references(() => clubReads.id, {
      onDelete: "restrict",
    }),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workSubjectType: text("work_subject_type").notNull(),
    workSubjectId: text("work_subject_id").notNull(),
    text: text("text").notNull(),
    sourceAnnotationId: uuid("source_annotation_id").references(
      () => userAnnotations.id,
      { onDelete: "set null" },
    ),
    locatorJson: jsonb("locator_json").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("club_quotes_club_created_idx").on(t.clubId, t.createdAt),
    index("club_quotes_read_idx").on(t.clubReadId),
    index("club_quotes_read_created_idx").on(
      t.clubReadId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    uniqueIndex("club_quotes_club_annotation_unique")
      .on(t.clubId, t.sourceAnnotationId)
      .where(sql`${t.sourceAnnotationId} IS NOT NULL`),
  ],
);

export const integrations = pgTable("integrations", {
  id: uuid("id").primaryKey(),
  key: text("key").notNull().unique(),
  enabled: boolean("enabled").notNull().default(false),
  configEncrypted: text("config_encrypted"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const searchDocuments = pgTable(
  "search_documents",
  {
    indexedAt: timestamp("indexed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    id: uuid("id").primaryKey(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    tsv: text("tsv"),
  },
  (t) => [uniqueIndex("search_doc_unique").on(t.entityType, t.entityId)],
);

export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// --- Bibliographic identity layer (WEM) + application layer ---

export const creativeWorkExpressions = pgTable(
  "creative_work_expressions",
  {
    id: uuid("id").primaryKey(),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    label: text("label"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("expressions_work_idx").on(t.workType, t.workId)],
);

export interface RepresentationHistoricalSnapshot {
  format: string;
  manifestationId: string | null;
  displayName?: string | null;
  mediaType?: string | null;
  size?: number | null;
  checksum?: string | null;
  retiredAt: string;
  reason: "removed" | "replaced";
}

export const creativeWorkManifestations = pgTable(
  "creative_work_manifestations",
  {
    id: uuid("id").primaryKey(),
    expressionId: uuid("expression_id")
      .notNull()
      .references(() => creativeWorkExpressions.id, { onDelete: "cascade" }),
    label: text("label"),
    externalIdType: text("external_id_type"),
    externalId: text("external_id"),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("manifestations_expression_idx").on(t.expressionId),
    index("manifestations_external_idx").on(t.externalIdType, t.externalId),
    index("manifestations_cover_file_idx").on(t.coverFileId),
  ],
);

export const creativeWorkIdentifiers = pgTable(
  "creative_work_identifiers",
  {
    id: uuid("id").primaryKey(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    identifierType: text("identifier_type").notNull(),
    value: text("value").notNull(),
    source: text("source").notNull().default("manual"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("creative_work_identifiers_unique").on(
      t.subjectType,
      t.subjectId,
      t.identifierType,
      t.value,
    ),
    index("creative_work_identifiers_subject_idx").on(
      t.subjectType,
      t.subjectId,
    ),
    index("creative_work_identifiers_lookup_idx").on(t.identifierType, t.value),
  ],
);

export const representations = pgTable(
  "representations",
  {
    id: uuid("id").primaryKey(),
    manifestationId: uuid("manifestation_id").references(
      () => creativeWorkManifestations.id,
      { onDelete: "set null" },
    ),
    format: text("format").notNull(),
    domainModule: text("domain_module").notNull(),
    status: text("status").notNull().default("active"),
    unavailableAt: timestamp("unavailable_at", { withTimezone: true }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    replacedByRepresentationId: uuid("replaced_by_representation_id"),
    historicalSnapshotJson: jsonb(
      "historical_snapshot_json",
    ).$type<RepresentationHistoricalSnapshot | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("representations_manifestation_idx").on(t.manifestationId),
    index("representations_domain_idx").on(t.domainModule),
    index("representations_status_idx").on(t.domainModule, t.status),
    check(
      "representations_status_check",
      sql`${t.status} IN ('active', 'superseded', 'removed')`,
    ),
  ],
);

export const representationFiles = pgTable(
  "representation_files",
  {
    representationId: uuid("representation_id")
      .notNull()
      .references(() => representations.id, { onDelete: "cascade" }),
    fileId: uuid("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    role: text("role"),
    sortOrder: integer("sort_order").notNull().default(0),
    linkedAt: timestamp("linked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("representation_file_unique").on(t.representationId, t.fileId),
    index("representation_files_file_idx").on(t.fileId),
    index("representation_files_sort_idx").on(t.representationId, t.sortOrder),
  ],
);

export const libraryMemberships = pgTable(
  "library_memberships",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("library_membership_unique").on(
      t.userId,
      t.targetType,
      t.targetId,
    ),
    index("library_memberships_target_idx").on(t.targetType, t.targetId),
    index("library_memberships_user_type_added_idx").on(
      t.userId,
      t.targetType,
      t.addedAt,
      t.targetId,
    ),
  ],
);

// --- Physical holdings (user-scoped physical book ownership) ---
//
// A holding records that a user owns a physical copy of a Work. A null
// manifestationId means "physical copy owned, edition unknown". Ownership is
// user-specific; Works and manifestations remain shared library entities. No
// Representation/file rows are created for physical copies.
//
// One holding per (user, work) groups one or more personal physical copies.

export const physicalHoldings = pgTable(
  "physical_holdings",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workType: text("work_type").notNull().default("book"),
    workId: varchar("work_id", { length: 6 }).notNull(),
    manifestationId: uuid("manifestation_id").references(
      () => creativeWorkManifestations.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("physical_holding_user_work_unique").on(
      t.userId,
      t.workType,
      t.workId,
    ),
    index("physical_holdings_user_idx").on(t.userId, t.workType, t.workId),
    index("physical_holdings_work_idx").on(t.workType, t.workId),
    index("physical_holdings_manifestation_idx").on(t.manifestationId),
    check(
      "physical_holdings_work_type_check",
      sql`${t.workType} IN ('book', 'audiobook', 'comic', 'comic_series', 'movie', 'show', 'movie_collection', 'album', 'release_group')`,
    ),
  ],
);

// --- Physical copies (individual physical book copies with location, condition, etc.) ---
//
// Each physical copy belongs to a holding and tracks individual details:
// location, condition, binding, signed status, copy number, and personal notes.
// Multiple copies of the same work can be owned by one user.

export const physicalCopies = pgTable(
  "physical_copies",
  {
    id: uuid("id").primaryKey(),
    holdingId: uuid("holding_id")
      .notNull()
      .references(() => physicalHoldings.id, { onDelete: "cascade" }),
    manifestationId: uuid("manifestation_id").references(
      () => creativeWorkManifestations.id,
      { onDelete: "set null" },
    ),
    format: text("format"),
    edition: text("edition"),
    location: text("location"),
    condition: text("condition"),
    regionCode: text("region_code"),
    upcEan: text("upc_ean"),
    boxSetTitle: text("box_set_title"),
    catalogNumber: text("catalog_number"),
    matrixRunout: text("matrix_runout"),
    pressingCountry: text("pressing_country"),
    pressingYear: integer("pressing_year"),
    rpm: text("rpm"),
    colorVariant: text("color_variant"),
    printing: text("printing"),
    variantDescription: text("variant_description"),
    gradingAuthority: text("grading_authority"),
    grade: text("grade"),
    slabCertNumber: text("slab_cert_number"),
    acquiredFrom: text("acquired_from"),
    acquiredAt: timestamp("acquired_at", { withTimezone: true }),
    purchasePriceCents: integer("purchase_price_cents"),
    isSigned: boolean("is_signed").notNull().default(false),
    signer: text("signer"),
    copyNumber: integer("copy_number"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("physical_copies_holding_idx").on(t.holdingId),
    index("physical_copies_edition_idx").on(t.edition),
  ],
);

// --- Physical copy loans (lending history and active loans) ---
//
// Records borrower name, date lent, expected return date, actual return date, and notes.
// A null returned_at indicates an active loan. Historical loans are retained after return.
// Multiple loans per copy are supported (lending history). Database enforces one active
// loan per copy via application logic.

export const physicalCopyLoans = pgTable(
  "physical_copy_loans",
  {
    id: uuid("id").primaryKey(),
    copyId: uuid("copy_id")
      .notNull()
      .references(() => physicalCopies.id, { onDelete: "cascade" }),
    borrowerName: text("borrower_name").notNull(),
    borrowerUserId: uuid("borrower_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    lentAt: timestamp("lent_at", { withTimezone: true }).notNull(),
    expectedReturnAt: timestamp("expected_return_at", { withTimezone: true }),
    returnedAt: timestamp("returned_at", { withTimezone: true }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("physical_copy_loans_copy_idx").on(t.copyId),
    index("physical_copy_loans_active_idx")
      .on(t.copyId)
      .where(isNull(t.returnedAt)),
    // Partial unique index: only one active (unreturned) loan per copy
    uniqueIndex("physical_copy_loans_active_loan_unique_idx")
      .on(t.copyId)
      .where(isNull(t.returnedAt)),
    index("physical_copy_loans_borrower_idx").on(t.borrowerUserId),
  ],
);

// --- Books domain (Work) ---

export const books = pgTable(
  "books",
  {
    id: varchar("id", { length: 6 }).primaryKey(),
    slug: text("slug").notNull().unique(),
    slugStatus: text("slug_status").notNull(),
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    description: text("description"),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("books_id_format", sql`${t.id} ~ '^[a-z0-9]{6}$'`),
    check(
      "books_slug_status_check",
      sql`${t.slugStatus} IN ('pending', 'canonical')`,
    ),
    index("books_lower_title_id_idx").on(sql`lower(${t.title})`, t.id),
    index("books_updated_id_idx").on(t.updatedAt, t.id),
  ],
);

// --- Comics domain (canonical publication Works and publication runs) ---

export const comicSeries = pgTable(
  "comic_series",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    sortTitle: text("sort_title").notNull(),
    publisher: text("publisher"),
    imprint: text("imprint"),
    startYear: integer("start_year"),
    endYear: integer("end_year"),
    status: text("status").notNull().default("unknown"),
    publicationTradition: text("publication_tradition")
      .notNull()
      .default("western"),
    defaultReadingDirection: text("default_reading_direction")
      .notNull()
      .default("ltr"),
    expectedIssueCount: integer("expected_issue_count"),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    ageRating: text("age_rating"),
    language: text("language"),
    description: text("description"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "comic_series_status_check",
      sql`${t.status} IN ('ongoing', 'completed', 'hiatus', 'discontinued', 'unknown')`,
    ),
    check(
      "comic_series_tradition_check",
      sql`${t.publicationTradition} IN ('western', 'manga', 'european', 'indie', 'webcomic', 'graphic_novel')`,
    ),
    check(
      "comic_series_direction_check",
      sql`${t.defaultReadingDirection} IN ('ltr', 'rtl')`,
    ),
    index("comic_series_sort_title_idx").on(t.sortTitle, t.id),
  ],
);

type ComicCandidate = import("../../shared/comic-discovery.js").Candidate;
export const comicSeriesIdentifiers = pgTable(
  "comic_series_identifiers",
  {
    provider: text("provider").notNull(),
    identifier: text("identifier").notNull(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => comicSeries.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.identifier] }),
    index("comic_series_identifiers_series_idx").on(t.seriesId),
  ],
);
export const comicDiscoveryWishes = pgTable(
  "comic_discovery_wishes",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    identifier: text("identifier").notNull(),
    candidate: jsonb("candidate").$type<ComicCandidate>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.provider, t.identifier] })],
);
export const comics = pgTable(
  "comics",
  {
    id: varchar("id", { length: 6 }).primaryKey(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    sortTitle: text("sort_title").notNull(),
    description: text("description"),
    seriesId: uuid("series_id").references(() => comicSeries.id, {
      onDelete: "set null",
    }),
    publicationKind: text("publication_kind").notNull().default("issue"),
    issueNumberText: text("issue_number_text"),
    issueSortKey: text("issue_sort_key"),
    volumeNumber: text("volume_number"),
    manualOrderIndex: integer("manual_order_index"),
    coverDate: date("cover_date"),
    releaseDate: date("release_date"),
    readingDirection: text("reading_direction").notNull().default("inherit"),
    isCollectedEdition: boolean("is_collected_edition")
      .notNull()
      .default(false),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    publisher: text("publisher"),
    imprint: text("imprint"),
    ageRating: text("age_rating"),
    language: text("language"),
    providerEvidence: jsonb("provider_evidence").$type<{
      sources: Record<string, ComicCandidate>;
      manual: string[];
      selected: Record<string, string>;
    }>(),
    comicInfoJson: jsonb("comic_info_json").$type<Record<
      string,
      unknown
    > | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("comics_id_format", sql`${t.id} ~ '^[a-z0-9]{6}$'`),
    check(
      "comics_publication_kind_check",
      sql`${t.publicationKind} IN ('issue', 'annual', 'special', 'one_shot', 'graphic_novel', 'trade_paperback', 'hardcover', 'omnibus', 'tankobon', 'volume', 'chapter')`,
    ),
    check(
      "comics_reading_direction_check",
      sql`${t.readingDirection} IN ('inherit', 'ltr', 'rtl')`,
    ),
    index("comics_series_order_idx").on(t.seriesId, t.issueSortKey, t.id),
    index("comics_lower_title_id_idx").on(sql`lower(${t.title})`, t.id),
  ],
);

export const comicRepresentationDetails = pgTable(
  "comic_representation_details",
  {
    representationId: uuid("representation_id")
      .primaryKey()
      .references(() => representations.id, { onDelete: "cascade" }),
    pageCount: integer("page_count"),
    excludedPageIndices: jsonb("excluded_page_indices")
      .$type<number[]>()
      .notNull()
      .default([]),
    pageHintsJson: jsonb("page_hints_json")
      .$type<
        Array<{
          image?: number;
          imageSize?: number;
          imageWidth?: number;
          imageHeight?: number;
          type?: string;
          bookmark?: string;
        }>
      >()
      .notNull()
      .default([]),
    layout:
      jsonb("page_layout").$type<
        import("../../shared/comics.js").ComicLayout
      >(),
    archive: jsonb("archive_state").$type<{
      backups?: string[];
      source?: string;
      converted?: string;
      operation?: string;
      pending?: { token: string; location: string };
      revision?: string;
    }>(),
    manualCoverPageIndex: integer("manual_cover_page_index"),
    contentRevision: text("content_revision"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "comic_representation_page_count_check",
      sql`${t.pageCount} IS NULL OR ${t.pageCount} >= 0`,
    ),
    check(
      "comic_representation_cover_index_check",
      sql`${t.manualCoverPageIndex} IS NULL OR ${t.manualCoverPageIndex} >= 0`,
    ),
  ],
);

export const comicExternalSources = pgTable(
  "comic_external_sources",
  {
    id: uuid("id").primaryKey(),
    comicId: varchar("comic_id", { length: 6 })
      .notNull()
      .references(() => comics.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    externalId: text("external_id"),
    url: text("url").notNull(),
    language: text("language"),
    translationGroup: text("translation_group"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("comic_external_source_identity_unique").on(
      t.provider,
      t.externalId,
    ),
    index("comic_external_source_comic_idx").on(t.comicId),
  ],
);

export const comicCollectionEntries = pgTable(
  "comic_collection_entries",
  {
    id: uuid("id").primaryKey(),
    collectionComicId: varchar("collection_comic_id", { length: 6 })
      .notNull()
      .references(() => comics.id, { onDelete: "cascade" }),
    collectedComicId: varchar("collected_comic_id", { length: 6 }).references(
      () => comics.id,
      { onDelete: "cascade" },
    ),
    seriesTitle: text("series_title"),
    issueNumberText: text("issue_number_text"),
    coverageType: text("coverage_type").notNull().default("full"),
    pageStart: integer("page_start"),
    pageEnd: integer("page_end"),
    notes: text("notes"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "comic_collection_entry_target_check",
      sql`(${t.collectedComicId} IS NOT NULL) OR (${t.seriesTitle} IS NOT NULL AND ${t.issueNumberText} IS NOT NULL)`,
    ),
    check(
      "comic_collection_entry_coverage_check",
      sql`${t.coverageType} IN ('full', 'partial', 'excerpt')`,
    ),
    check(
      "comic_collection_entry_page_range_check",
      sql`(${t.pageStart} IS NULL AND ${t.pageEnd} IS NULL) OR (${t.pageStart} IS NOT NULL AND ${t.pageEnd} IS NOT NULL AND ${t.pageStart} >= 0 AND ${t.pageEnd} >= ${t.pageStart})`,
    ),
    uniqueIndex("comic_collection_entry_resolved_unique")
      .on(t.collectionComicId, t.collectedComicId)
      .where(sql`${t.collectedComicId} IS NOT NULL`),
    index("comic_collection_entries_order_idx").on(
      t.collectionComicId,
      t.sortOrder,
    ),
    index("comic_collection_entries_member_idx").on(t.collectedComicId),
  ],
);

export const comicStoryArcs = pgTable(
  "comic_story_arcs",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description"),
    startDate: date("start_date"),
    endDate: date("end_date"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("comic_story_arcs_sort_title_idx").on(t.title, t.id)],
);

export const comicStoryArcMembers = pgTable(
  "comic_story_arc_members",
  {
    storyArcId: uuid("story_arc_id")
      .notNull()
      .references(() => comicStoryArcs.id, { onDelete: "cascade" }),
    comicId: varchar("comic_id", { length: 6 })
      .notNull()
      .references(() => comics.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    notes: text("notes"),
  },
  (t) => [
    primaryKey({ columns: [t.storyArcId, t.comicId] }),
    index("comic_story_arc_members_comic_idx").on(t.comicId),
    index("comic_story_arc_members_order_idx").on(t.storyArcId, t.sortOrder),
  ],
);

export const comicSeriesRelationships = pgTable(
  "comic_series_relationships",
  {
    id: uuid("id").primaryKey(),
    sourceSeriesId: uuid("source_series_id")
      .notNull()
      .references(() => comicSeries.id, { onDelete: "cascade" }),
    targetSeriesId: uuid("target_series_id")
      .notNull()
      .references(() => comicSeries.id, { onDelete: "cascade" }),
    relationshipType: text("relationship_type").notNull(),
    contentEquivalence: text("content_equivalence"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "comic_series_relationship_type_check",
      sql`${t.relationshipType} IN ('relaunch', 'sequel', 'spin_off', 'companion')`,
    ),
    check(
      "comic_series_relationship_self_check",
      sql`${t.sourceSeriesId} <> ${t.targetSeriesId}`,
    ),
    uniqueIndex("comic_series_relationship_unique").on(
      t.sourceSeriesId,
      t.targetSeriesId,
      t.relationshipType,
    ),
    index("comic_series_relationship_target_idx").on(t.targetSeriesId),
  ],
);

export const comicSeriesFollows = pgTable(
  "comic_series_follows",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => comicSeries.id, { onDelete: "cascade" }),
    notificationsEnabled: boolean("notifications_enabled")
      .notNull()
      .default(true),
    languageFilter: text("language_filter"),
    translationGroupFilter: text("translation_group_filter"),
    followedAt: timestamp("followed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.seriesId] }),
    index("comic_series_follows_user_followed_idx").on(t.userId, t.followedAt),
    index("comic_series_follows_series_idx").on(t.seriesId),
  ],
);

export const comicMissingIssues = pgTable(
  "comic_missing_issues",
  {
    id: uuid("id").primaryKey(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => comicSeries.id, { onDelete: "cascade" }),
    issueNumberText: text("issue_number_text").notNull(),
    issueSortKey: text("issue_sort_key").notNull(),
    publicationKind: text("publication_kind").notNull().default("issue"),
    releaseDate: date("release_date"),
    source: text("source").notNull().default("manual"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("comic_missing_issue_series_number_unique").on(
      t.seriesId,
      t.issueSortKey,
    ),
    index("comic_missing_issue_series_order_idx").on(
      t.seriesId,
      t.issueSortKey,
    ),
  ],
);

export const comicGenres = pgTable(
  "comic_genres",
  {
    comicId: varchar("comic_id", { length: 6 })
      .notNull()
      .references(() => comics.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.comicId, t.name] }),
    index("comic_genres_name_idx").on(t.name),
  ],
);

export const comicMetadataTags = pgTable(
  "comic_metadata_tags",
  {
    comicId: varchar("comic_id", { length: 6 })
      .notNull()
      .references(() => comics.id, { onDelete: "cascade" }),
    tagType: text("tag_type").notNull(),
    name: text("name").notNull(),
    provenance: text("provenance").notNull().default("user"),
  },
  (t) => [
    primaryKey({ columns: [t.comicId, t.tagType, t.name] }),
    check(
      "comic_metadata_tags_type_check",
      sql`${t.tagType} IN ('character', 'team', 'location', 'tag')`,
    ),
    index("comic_metadata_tags_type_name_idx").on(t.tagType, t.name),
  ],
);

export const bookAuthors = pgTable(
  "book_authors",
  {
    id: uuid("id").primaryKey(),
    bookId: varchar("book_id", { length: 6 })
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    peopleId: varchar("people_id", { length: 6 }).references(() => people.id, {
      onDelete: "set null",
    }),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    index("book_authors_book_idx").on(t.bookId),
    index("book_authors_people_idx").on(t.peopleId),
    index("book_authors_book_sort_idx").on(t.bookId, t.sortOrder),
  ],
);

export const bookSeries = pgTable("book_series", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const bookSeriesMembers = pgTable(
  "book_series_members",
  {
    id: uuid("id").primaryKey(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => bookSeries.id, { onDelete: "cascade" }),
    bookId: varchar("book_id", { length: 6 })
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    position: bigint("position", { mode: "number" }),
  },
  (t) => [
    uniqueIndex("book_series_member_unique").on(t.seriesId, t.bookId),
    index("book_series_members_book_idx").on(t.bookId),
    index("book_series_members_series_pos_idx").on(
      t.seriesId,
      t.position,
      t.bookId,
    ),
  ],
);

export const bookGenres = pgTable(
  "book_genres",
  {
    id: uuid("id").primaryKey(),
    bookId: varchar("book_id", { length: 6 })
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
  },
  (t) => [
    uniqueIndex("book_genre_unique").on(t.bookId, t.name),
    index("book_genres_book_idx").on(t.bookId),
    index("book_genres_lower_name_book_idx").on(
      sql`lower(${t.name})`,
      t.bookId,
    ),
  ],
);

export const bookContributors = pgTable(
  "book_contributors",
  {
    id: uuid("id").primaryKey(),
    bookId: varchar("book_id", { length: 6 })
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull().default(0),
  },
  (t) => [index("book_contributors_book_idx").on(t.bookId)],
);

export const bookTags = pgTable(
  "book_tags",
  {
    id: uuid("id").primaryKey(),
    bookId: varchar("book_id", { length: 6 })
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
  },
  (t) => [
    uniqueIndex("book_tag_unique").on(t.bookId, t.name),
    index("book_tags_book_idx").on(t.bookId),
  ],
);

// --- Audiobooks domain (Work) ---

export const audiobooks = pgTable(
  "audiobooks",
  {
    id: varchar("id", { length: 6 }).primaryKey(),
    slug: text("slug").notNull().unique(),
    slugStatus: text("slug_status").notNull(),
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    description: text("description"),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("audiobooks_id_format", sql`${t.id} ~ '^[a-z0-9]{6}$'`),
    check(
      "audiobooks_slug_status_check",
      sql`${t.slugStatus} IN ('pending', 'canonical')`,
    ),
  ],
);

export const audiobookAuthors = pgTable(
  "audiobook_authors",
  {
    id: uuid("id").primaryKey(),
    audiobookId: varchar("audiobook_id", { length: 6 })
      .notNull()
      .references(() => audiobooks.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    peopleId: varchar("people_id", { length: 6 }).references(() => people.id, {
      onDelete: "set null",
    }),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    index("audiobook_authors_audiobook_idx").on(t.audiobookId),
    index("audiobook_authors_people_idx").on(t.peopleId),
  ],
);

export const audiobookNarrators = pgTable(
  "audiobook_narrators",
  {
    id: uuid("id").primaryKey(),
    audiobookId: varchar("audiobook_id", { length: 6 })
      .notNull()
      .references(() => audiobooks.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    peopleId: varchar("people_id", { length: 6 }).references(() => people.id, {
      onDelete: "set null",
    }),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    index("audiobook_narrators_audiobook_idx").on(t.audiobookId),
    index("audiobook_narrators_people_idx").on(t.peopleId),
  ],
);

export const audiobookSeries = pgTable("audiobook_series", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const audiobookSeriesMembers = pgTable(
  "audiobook_series_members",
  {
    id: uuid("id").primaryKey(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => audiobookSeries.id, { onDelete: "cascade" }),
    audiobookId: varchar("audiobook_id", { length: 6 })
      .notNull()
      .references(() => audiobooks.id, { onDelete: "cascade" }),
    position: bigint("position", { mode: "number" }),
  },
  (t) => [
    uniqueIndex("audiobook_series_member_unique").on(t.seriesId, t.audiobookId),
    index("audiobook_series_members_audiobook_idx").on(t.audiobookId),
  ],
);

export const audiobookGenres = pgTable(
  "audiobook_genres",
  {
    id: uuid("id").primaryKey(),
    audiobookId: varchar("audiobook_id", { length: 6 })
      .notNull()
      .references(() => audiobooks.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
  },
  (t) => [
    uniqueIndex("audiobook_genre_unique").on(t.audiobookId, t.name),
    index("audiobook_genres_audiobook_idx").on(t.audiobookId),
  ],
);

// --- Podcasts domain ---

export const podcastShows = pgTable(
  "podcast_shows",
  {
    id: varchar("id", { length: 6 }).primaryKey(),
    slug: text("slug").notNull().unique(),
    slugStatus: text("slug_status").notNull(),
    localOwnerId: uuid("local_owner_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    podcastGuid: text("podcast_guid"),
    title: text("title").notNull(),
    description: text("description"),
    author: text("author"),
    showType: text("show_type").notNull().default("episodic"),
    language: text("language"),
    explicit: boolean("explicit").notNull().default(false),
    categoriesJson: jsonb("categories_json")
      .$type<string[]>()
      .notNull()
      .default([]),
    fundingJson: jsonb("funding_json")
      .$type<Array<{ url: string; label: string }>>()
      .notNull()
      .default([]),
    personsJson: jsonb("persons_json")
      .$type<
        Array<{
          name: string;
          role?: string;
          group?: string;
          img?: string;
          href?: string;
        }>
      >()
      .notNull()
      .default([]),
    websiteUrl: text("website_url"),
    isPrivate: boolean("is_private").notNull().default(false),
    isArchived: boolean("is_archived").notNull().default(false),
    extensionsJson: jsonb("extensions_json").$type<Record<string, unknown>>(),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("podcast_shows_id_format", sql`${t.id} ~ '^[a-z0-9]{6}$'`),
    index("podcast_local_owner")
      .on(t.localOwnerId, t.id)
      .where(sql`${t.localOwnerId} IS NOT NULL`),
    check(
      "podcast_shows_slug_status_check",
      sql`${t.slugStatus} IN ('pending', 'canonical')`,
    ),
  ],
);

export const publicationSources = pgTable(
  "podcast_feeds",
  {
    id: uuid("id").primaryKey(),
    showId: varchar("show_id", { length: 6 }).references(
      () => podcastShows.id,
      { onDelete: "cascade" },
    ),
    comicSeriesId: uuid("comic_series_id").references(() => comicSeries.id, {
      onDelete: "cascade",
    }),
    publicationKind: text("publication_kind").$type<"issue" | "chapter">(),
    feedTitle: text("feed_title"),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    feedUrl: text("feed_url").notNull(),
    authType: text("auth_type").notNull().default("none"),
    encryptedAuthSecret: text("encrypted_auth_secret"),
    etag: text("etag"),
    lastModified: text("last_modified"),
    lastFetchedAt: timestamp("last_fetched_at", { withTimezone: true }),
    lastError: text("last_error"),
    lastHttpStatus: integer("last_http_status"),
    refreshIntervalMinutes: integer("refresh_interval_minutes")
      .notNull()
      .default(360),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    nextFetchAt: timestamp("next_fetch_at", { withTimezone: true }),
    locked: boolean("locked").notNull().default(false),
    syncInProgress: boolean("sync_in_progress").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "publication_source_binding",
      sql`(${t.showId} is not null and ${t.comicSeriesId} is null and ${t.publicationKind} is null) or (${t.showId} is null and ${t.comicSeriesId} is not null and ${t.publicationKind} is not null and ${t.publicationKind} in ('issue','chapter'))`,
    ),
    index("podcast_feeds_show_idx").on(t.showId),
    uniqueIndex("podcast_feeds_public_url_unique")
      .on(t.feedUrl)
      .where(sql`${t.ownerUserId} IS NULL`),
    uniqueIndex("podcast_feeds_private_owner_url_unique")
      .on(t.ownerUserId, t.feedUrl)
      .where(sql`${t.ownerUserId} IS NOT NULL`),
    index("podcast_feeds_due_idx")
      .on(t.nextFetchAt)
      .where(sql`${t.syncInProgress} = false`),
  ],
);

export const podcastFeeds = publicationSources;

export const publicationFollows = pgTable(
  "publication_follows",
  {
    feedId: uuid("feed_id")
      .notNull()
      .references(() => publicationSources.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    notifyReleases: boolean("notify_releases").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.feedId, t.userId] })],
);

export const publicationReleases = pgTable(
  "publication_releases",
  {
    chapterDetails:
      jsonb("chapter_details").$type<
        import("../../shared/comic-discovery.js").Chapter
      >(),
    id: uuid("id").primaryKey(),
    feedId: uuid("feed_id")
      .notNull()
      .references(() => publicationSources.id, { onDelete: "cascade" }),
    releaseKey: text("release_key").notNull(),
    title: text("title").notNull(),
    destination: text("destination").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    discoveredAt: timestamp("discovered_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("publication_releases_feed_id_release_key_key").on(
      t.feedId,
      t.releaseKey,
    ),
    index("publication_history_idx").on(
      t.feedId,
      t.publishedAt.desc(),
      t.discoveredAt.desc(),
    ),
  ],
);

export const podcastEpisodes = pgTable(
  "podcast_episodes",
  {
    id: uuid("id").primaryKey(),
    showId: varchar("show_id", { length: 6 })
      .notNull()
      .references(() => podcastShows.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    guid: text("guid").notNull(),
    episodeType: text("episode_type").notNull().default("full"),
    mediaStorageKind: text("media_storage_kind").notNull().default("remote"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    durationSeconds: integer("duration_seconds"),
    episodeNumber: integer("episode_number"),
    seasonNumber: integer("season_number"),
    enclosureUrl: text("enclosure_url"),
    enclosureMime: text("enclosure_mime"),
    enclosureBytes: bigint("enclosure_bytes", { mode: "number" }),
    chaptersUrl: text("chapters_url"),
    chaptersJson: jsonb("chapters_json").$type<
      Array<{
        startTime: number;
        endTime?: number;
        title: string;
        img?: string;
        url?: string;
        toc?: boolean;
      }>
    >(),
    transcriptsJson: jsonb("transcripts_json")
      .$type<
        Array<{ url: string; type: string; language?: string; rel?: string }>
      >()
      .notNull()
      .default([]),
    transcriptCuesJson: jsonb("transcript_cues_json").$type<
      Array<{
        startSeconds: number;
        endSeconds?: number;
        speaker?: string;
        text: string;
      }>
    >(),
    transcriptText: text("transcript_text"),
    personsJson: jsonb("persons_json")
      .$type<
        Array<{
          name: string;
          role?: string;
          group?: string;
          img?: string;
          href?: string;
        }>
      >()
      .notNull()
      .default([]),
    alternateEnclosuresJson: jsonb("alternate_enclosures_json")
      .$type<
        Array<{
          type: string;
          url: string;
          length?: number;
          bitrate?: number;
          title?: string;
          isDefault?: boolean;
        }>
      >()
      .notNull()
      .default([]),
    fundingJson: jsonb("funding_json")
      .$type<Array<{ url: string; label: string }>>()
      .notNull()
      .default([]),
    soundbitesJson: jsonb("soundbites_json")
      .$type<Array<{ startTime: number; duration: number; title?: string }>>()
      .notNull()
      .default([]),
    liveStatus: text("live_status").notNull().default("none"),
    liveStartAt: timestamp("live_start_at", { withTimezone: true }),
    liveEndAt: timestamp("live_end_at", { withTimezone: true }),
    extensionsJson: jsonb("extensions_json").$type<Record<string, unknown>>(),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    prepareStatus: text("prepare_status").notNull().default("none"),
    prepareError: text("prepare_error"),
    unavailableAt: timestamp("unavailable_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("podcast_episodes_show_guid_unique").on(t.showId, t.guid),
    uniqueIndex("podcast_episodes_show_slug_unique").on(t.showId, t.slug),
    index("podcast_episodes_show_idx").on(t.showId),
    index("podcast_episodes_published_idx").on(t.showId, t.publishedAt),
    check(
      "podcast_episodes_prepare_status_check",
      sql`${t.prepareStatus} IN ('none', 'pending', 'ready', 'failed')`,
    ),
  ],
);

export const podcastSubscriptions = pgTable(
  "podcast_subscriptions",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    showId: varchar("show_id", { length: 6 })
      .notNull()
      .references(() => podcastShows.id, { onDelete: "cascade" }),
    notifyReleases: boolean("notify_releases").notNull().default(false),
    autoDownloadMode: text("auto_download_mode").notNull().default("off"),
    keepLatestCount: integer("keep_latest_count").notNull().default(3),
    deleteAfterPlayed: boolean("delete_after_played").notNull().default(true),
    autoQueue: boolean("auto_queue").notNull().default(false),
    playbackSpeedOverride: real("playback_speed_override"),
    customSortOrder: text("custom_sort_order"),
    subscribedAt: timestamp("subscribed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("podcast_subscriptions_pkey").on(t.userId, t.showId),
    index("podcast_subscriptions_show_idx").on(t.showId),
  ],
);

export const podcastEpisodeUserState = pgTable(
  "podcast_episode_user_state",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => podcastEpisodes.id, { onDelete: "cascade" }),
    inboxStatus: text("inbox_status").notNull().default("new"),
    saved: boolean("saved").notNull().default(false),
    manualCompletedAt: timestamp("manual_completed_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    playCount: integer("play_count").notNull().default(0),
    lastPlayedAt: timestamp("last_played_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.episodeId] }),
    index("podcast_episode_user_state_user_status_idx").on(
      t.userId,
      t.inboxStatus,
    ),
    check(
      "podcast_episode_user_state_status_check",
      sql`${t.inboxStatus} IN ('new', 'in_progress', 'played', 'archived')`,
    ),
  ],
);

export const podcastQueueItems = pgTable(
  "podcast_queue_items",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id")
      .notNull()
      .references(() => podcastEpisodes.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("podcast_queue_items_user_pos_idx").on(t.userId, t.position),
    uniqueIndex("podcast_queue_items_user_ep_unique").on(t.userId, t.episodeId),
  ],
);

// --- Music domain ---

export const musicReleaseGroups = pgTable(
  "music_release_groups",
  {
    id: varchar("id", { length: 6 }).primaryKey(),
    slug: text("slug").notNull().unique(),
    slugStatus: text("slug_status").notNull().default("canonical"),
    title: text("title").notNull(),
    primaryType: text("primary_type").notNull().default("album"),
    secondaryTypesJson: jsonb("secondary_types_json")
      .$type<string[]>()
      .notNull()
      .default([]),
    firstReleaseDate: text("first_release_date"),
    description: text("description"),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    musicbrainzReleaseGroupId: text("musicbrainz_release_group_id").unique(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("music_release_groups_id_format", sql`${t.id} ~ '^[a-z0-9]{6}$'`),
    check(
      "music_release_groups_slug_status_check",
      sql`${t.slugStatus} IN ('pending', 'canonical')`,
    ),
    check(
      "music_release_groups_primary_type_check",
      sql`${t.primaryType} IN ('album', 'ep', 'single', 'broadcast', 'other')`,
    ),
  ],
);

export const albums = pgTable(
  "albums",
  {
    id: varchar("id", { length: 6 }).primaryKey(),
    slug: text("slug").notNull().unique(),
    slugStatus: text("slug_status").notNull(),
    releaseGroupId: varchar("release_group_id", { length: 6 }).references(
      () => musicReleaseGroups.id,
      { onDelete: "set null" },
    ),
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    description: text("description"),
    releaseDate: text("release_date"),
    releaseType: text("release_type").notNull().default("album"),
    secondaryTypesJson: jsonb("secondary_types_json")
      .$type<string[]>()
      .notNull()
      .default([]),
    editionLabel: text("edition_label"),
    releaseCountry: text("release_country"),
    recordLabel: text("record_label"),
    catalogNumber: text("catalog_number"),
    barcode: text("barcode"),
    mediaFormat: text("media_format"),
    packaging: text("packaging"),
    isCompilation: boolean("is_compilation").notNull().default(false),
    isVariousArtists: boolean("is_various_artists").notNull().default(false),
    totalDiscs: integer("total_discs").notNull().default(1),
    musicbrainzReleaseId: text("musicbrainz_release_id"),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("albums_id_format", sql`${t.id} ~ '^[a-z0-9]{6}$'`),
    check(
      "albums_slug_status_check",
      sql`${t.slugStatus} IN ('pending', 'canonical')`,
    ),
    index("albums_release_group_idx").on(t.releaseGroupId),
    index("albums_release_type_idx").on(t.releaseType),
    index("albums_mb_release_idx").on(t.musicbrainzReleaseId),
  ],
);

export const musicArtists = pgTable(
  "music_artists",
  {
    id: varchar("id", { length: 6 }).primaryKey(),
    slug: text("slug").notNull().unique(),
    slugStatus: text("slug_status").notNull(),
    name: text("name").notNull(),
    sortName: text("sort_name"),
    bio: text("bio"),
    country: text("country"),
    beginYear: integer("begin_year"),
    endYear: integer("end_year"),
    artistType: text("artist_type"),
    musicbrainzArtistId: text("musicbrainz_artist_id"),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    peopleId: varchar("people_id", { length: 6 }).references(() => people.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("music_artists_id_format", sql`${t.id} ~ '^[a-z0-9]{6}$'`),
    check(
      "music_artists_slug_status_check",
      sql`${t.slugStatus} IN ('pending', 'canonical')`,
    ),
    index("music_artists_people_idx").on(t.peopleId),
    index("music_artists_mb_idx").on(t.musicbrainzArtistId),
  ],
);

export const albumArtists = pgTable(
  "album_artists",
  {
    id: uuid("id").primaryKey(),
    albumId: varchar("album_id", { length: 6 })
      .notNull()
      .references(() => albums.id, { onDelete: "cascade" }),
    artistId: varchar("artist_id", { length: 6 })
      .notNull()
      .references(() => musicArtists.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("primary"),
    creditName: text("credit_name"),
    joinPhrase: text("join_phrase"),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    uniqueIndex("album_artist_unique").on(t.albumId, t.artistId, t.role),
    index("album_artists_album_idx").on(t.albumId),
    index("album_artists_artist_idx").on(t.artistId),
  ],
);

export const albumGenres = pgTable(
  "album_genres",
  {
    id: uuid("id").primaryKey(),
    albumId: varchar("album_id", { length: 6 })
      .notNull()
      .references(() => albums.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
  },
  (t) => [
    uniqueIndex("album_genre_unique").on(t.albumId, t.name),
    index("album_genres_album_idx").on(t.albumId),
  ],
);

export const musicDiscs = pgTable(
  "music_discs",
  {
    id: uuid("id").primaryKey(),
    albumId: varchar("album_id", { length: 6 })
      .notNull()
      .references(() => albums.id, { onDelete: "cascade" }),
    discNumber: integer("disc_number").notNull(),
    title: text("title"),
    format: text("format"),
    trackCount: integer("track_count"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("music_discs_album_disc_unique").on(t.albumId, t.discNumber),
  ],
);

export const musicRecordings = pgTable(
  "music_recordings",
  {
    id: uuid("id").primaryKey(),
    title: text("title").notNull(),
    disambiguation: text("disambiguation"),
    isrc: text("isrc"),
    durationSeconds: integer("duration_seconds"),
    musicbrainzRecordingId: text("musicbrainz_recording_id").unique(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("music_recordings_isrc_idx").on(t.isrc)],
);

export const musicTracks = pgTable(
  "music_tracks",
  {
    id: uuid("id").primaryKey(),
    albumId: varchar("album_id", { length: 6 })
      .notNull()
      .references(() => albums.id, { onDelete: "cascade" }),
    discId: uuid("disc_id").references(() => musicDiscs.id, {
      onDelete: "set null",
    }),
    recordingId: uuid("recording_id").references(() => musicRecordings.id, {
      onDelete: "set null",
    }),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    artistCreditText: text("artist_credit_text"),
    discNumber: integer("disc_number"),
    trackNumber: integer("track_number"),
    durationSeconds: integer("duration_seconds"),
    isrc: text("isrc"),
    musicbrainzRecordingId: text("musicbrainz_recording_id"),
    replaygainTrackGainDb: doublePrecision("replaygain_track_gain_db"),
    replaygainTrackPeak: doublePrecision("replaygain_track_peak"),
    replaygainAlbumGainDb: doublePrecision("replaygain_album_gain_db"),
    replaygainAlbumPeak: doublePrecision("replaygain_album_peak"),
    lyrics: text("lyrics"),
    lyricsSynced: boolean("lyrics_synced").notNull().default(false),
    codec: text("codec"),
    lossless: boolean("lossless"),
    sampleRate: integer("sample_rate"),
    bitDepth: integer("bit_depth"),
    bitrateKbps: integer("bitrate_kbps"),
    channels: integer("channels"),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("music_tracks_album_slug_unique").on(t.albumId, t.slug),
    index("music_tracks_album_idx").on(t.albumId),
    index("music_tracks_album_order_idx").on(
      t.albumId,
      t.discNumber,
      t.trackNumber,
    ),
    index("music_tracks_recording_idx").on(t.recordingId),
    index("music_tracks_mb_recording_idx").on(t.musicbrainzRecordingId),
  ],
);

export const trackArtists = pgTable(
  "track_artists",
  {
    id: uuid("id").primaryKey(),
    trackId: uuid("track_id")
      .notNull()
      .references(() => musicTracks.id, { onDelete: "cascade" }),
    artistId: varchar("artist_id", { length: 6 })
      .notNull()
      .references(() => musicArtists.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("primary"),
    creditName: text("credit_name"),
    joinPhrase: text("join_phrase"),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    uniqueIndex("track_artist_unique").on(t.trackId, t.artistId, t.role),
    index("track_artists_track_idx").on(t.trackId),
  ],
);

export const musicPlaylists = pgTable(
  "music_playlists",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    visibility: text("visibility").notNull().default("private"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("music_playlists_user_slug_unique").on(t.userId, t.slug),
    index("music_playlists_user_idx").on(t.userId),
  ],
);

export const musicPlaylistCollaborators = pgTable(
  "music_playlist_collaborators",
  {
    playlistId: uuid("playlist_id")
      .notNull()
      .references(() => musicPlaylists.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    canEdit: boolean("can_edit").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.playlistId, t.userId] })],
);

export const musicPlaylistTracks = pgTable(
  "music_playlist_tracks",
  {
    id: uuid("id").primaryKey(),
    playlistId: uuid("playlist_id")
      .notNull()
      .references(() => musicPlaylists.id, { onDelete: "cascade" }),
    trackId: uuid("track_id")
      .notNull()
      .references(() => musicTracks.id, { onDelete: "cascade" }),
    position: bigint("position", { mode: "number" }).notNull().default(0),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("music_playlist_tracks_playlist_idx").on(t.playlistId),
    index("music_playlist_tracks_position_idx").on(t.playlistId, t.position),
  ],
);

export const clientAppCredentials = pgTable(
  "client_app_credentials",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientType: text("client_type").notNull().default("opensubsonic"),
    label: text("label").notNull(),
    clientLogin: text("client_login").notNull(),
    encryptedSecret: text("encrypted_secret").notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("client_app_credentials_user_idx").on(t.userId),
    index("client_app_credentials_type_login_idx").on(
      t.clientType,
      t.clientLogin,
    ),
  ],
);

// --- Movies domain ---

export const movies = pgTable(
  "movies",
  {
    id: varchar("id", { length: 6 }).primaryKey(),
    slug: text("slug").notNull().unique(),
    slugStatus: text("slug_status").notNull(),
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    tagline: text("tagline"),
    originalTitle: text("original_title"),
    originalLanguage: text("original_language"),
    status: text("status"),
    description: text("description"),
    releaseDate: text("release_date"),
    runtimeSeconds: integer("runtime_seconds"),
    studio: text("studio"),
    contentRating: text("content_rating"),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    backdropFileId: uuid("backdrop_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("movies_id_format", sql`${t.id} ~ '^[a-z0-9]{6}$'`),
    check(
      "movies_slug_status_check",
      sql`${t.slugStatus} IN ('pending', 'canonical')`,
    ),
  ],
);

export const movieGenres = pgTable(
  "movie_genres",
  {
    id: uuid("id").primaryKey(),
    movieId: varchar("movie_id", { length: 6 })
      .notNull()
      .references(() => movies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
  },
  (t) => [
    uniqueIndex("movie_genre_unique").on(t.movieId, t.name),
    index("movie_genres_movie_idx").on(t.movieId),
  ],
);

export const movieCollections = pgTable(
  "movie_collections",
  {
    id: varchar("id", { length: 6 }).primaryKey(),
    slug: text("slug").notNull().unique(),
    slugStatus: text("slug_status").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("movie_collections_id_format", sql`${t.id} ~ '^[a-z0-9]{6}$'`),
    check(
      "movie_collections_slug_status_check",
      sql`${t.slugStatus} IN ('pending', 'canonical')`,
    ),
  ],
);

export const movieCollectionItems = pgTable(
  "movie_collection_items",
  {
    id: uuid("id").primaryKey(),
    collectionId: varchar("collection_id", { length: 6 })
      .notNull()
      .references(() => movieCollections.id, { onDelete: "cascade" }),
    movieId: varchar("movie_id", { length: 6 })
      .notNull()
      .references(() => movies.id, { onDelete: "cascade" }),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull().default(0),
  },
  (t) => [
    uniqueIndex("movie_collection_item_unique").on(t.collectionId, t.movieId),
    index("movie_collection_items_collection_idx").on(t.collectionId),
    index("movie_collection_items_movie_idx").on(t.movieId),
  ],
);

// --- TV domain ---

export const tvShows = pgTable(
  "tv_shows",
  {
    id: varchar("id", { length: 6 }).primaryKey(),
    slug: text("slug").notNull().unique(),
    slugStatus: text("slug_status").notNull(),
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    description: text("description"),
    premiereDate: text("premiere_date"),
    status: text("status"),
    network: text("network"),
    airDayOfWeek: text("air_day_of_week"),
    airTime: text("air_time"),
    runtimeMinutes: integer("runtime_minutes"),
    studio: text("studio"),
    contentRating: text("content_rating"),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    backdropFileId: uuid("backdrop_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("tv_shows_id_format", sql`${t.id} ~ '^[a-z0-9]{6}$'`),
    check(
      "tv_shows_slug_status_check",
      sql`${t.slugStatus} IN ('pending', 'canonical')`,
    ),
  ],
);

export const tvSeasons = pgTable(
  "tv_seasons",
  {
    id: uuid("id").primaryKey(),
    showId: varchar("show_id", { length: 6 })
      .notNull()
      .references(() => tvShows.id, { onDelete: "cascade" }),
    seasonNumber: integer("season_number").notNull(),
    title: text("title"),
    description: text("description"),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("tv_season_unique").on(t.showId, t.seasonNumber),
    index("tv_seasons_show_idx").on(t.showId),
  ],
);

export const tvEpisodes = pgTable(
  "tv_episodes",
  {
    id: varchar("id", { length: 6 }).primaryKey(),
    showId: varchar("show_id", { length: 6 })
      .notNull()
      .references(() => tvShows.id, { onDelete: "cascade" }),
    seasonId: uuid("season_id")
      .notNull()
      .references(() => tvSeasons.id, { onDelete: "cascade" }),
    episodeNumber: integer("episode_number").notNull(),
    endEpisodeNumber: integer("end_episode_number"),
    partNumber: integer("part_number"),
    partCount: integer("part_count"),
    episodeType: text("episode_type").notNull().default("standard"),
    airsBeforeSeason: integer("airs_before_season"),
    airsBeforeEpisode: integer("airs_before_episode"),
    airsAfterSeason: integer("airs_after_season"),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull().default(0),
    title: text("title").notNull(),
    description: text("description"),
    airDate: text("air_date"),
    runtimeSeconds: integer("runtime_seconds"),
    coverFileId: uuid("cover_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("tv_episodes_id_format", sql`${t.id} ~ '^[a-z0-9]{6}$'`),
    uniqueIndex("tv_episode_order_unique").on(
      t.seasonId,
      t.episodeNumber,
      t.sortOrder,
    ),
    index("tv_episodes_show_idx").on(t.showId),
    index("tv_episodes_season_idx").on(t.seasonId),
    index("tv_episodes_season_order_idx").on(
      t.seasonId,
      t.episodeNumber,
      t.sortOrder,
    ),
  ],
);

export const tvGenres = pgTable(
  "tv_genres",
  {
    id: uuid("id").primaryKey(),
    showId: varchar("show_id", { length: 6 })
      .notNull()
      .references(() => tvShows.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
  },
  (t) => [
    uniqueIndex("tv_genre_unique").on(t.showId, t.name),
    index("tv_genres_show_idx").on(t.showId),
  ],
);

// --- Video Creative Editions, Supplementary Content, Alternate TV Orders, Watch History & Markers ---

/**
 * Creative version / cut (e.g. Theatrical Cut, Director's Cut, Extended Edition).
 * Distinct from technical video representations (4K HDR REMUX, 1080p encode, etc.).
 */
export const videoEditions = pgTable(
  "video_editions",
  {
    id: uuid("id").primaryKey(),
    workType: text("work_type").notNull(),
    workId: varchar("work_id", { length: 6 }).notNull(),
    expressionId: uuid("expression_id")
      .notNull()
      .references(() => creativeWorkExpressions.id, { onDelete: "cascade" }),
    editionKind: text("edition_kind").notNull().default("theatrical"),
    title: text("title").notNull(),
    runtimeSeconds: integer("runtime_seconds"),
    releaseYear: integer("release_year"),
    notes: text("notes"),
    isDefault: boolean("is_default").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("video_editions_work_idx").on(t.workType, t.workId),
    uniqueIndex("video_editions_expression_unique").on(t.expressionId),
    check(
      "video_editions_work_type_check",
      sql`${t.workType} IN ('movie', 'tv_episode')`,
    ),
  ],
);

/**
 * Supplementary content: trailers, teasers, deleted scenes, featurettes, commentary, bloopers.
 */
export const videoExtras = pgTable(
  "video_extras",
  {
    id: uuid("id").primaryKey(),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    editionId: uuid("edition_id").references(() => videoEditions.id, {
      onDelete: "set null",
    }),
    extraKind: text("extra_kind").notNull().default("featurette"),
    title: text("title").notNull(),
    description: text("description"),
    runtimeSeconds: integer("runtime_seconds"),
    fileId: uuid("file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    externalUrl: text("external_url"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("video_extras_work_idx").on(t.workType, t.workId),
    index("video_extras_edition_idx").on(t.editionId),
    check(
      "video_extras_work_type_check",
      sql`${t.workType} IN ('movie', 'show', 'tv_season', 'tv_episode')`,
    ),
  ],
);

/**
 * Named and provider-defined alternate episode orders for TV shows.
 * Stable episode identity (tv_episodes.id) is preserved independently of order selection.
 */
export const tvEpisodeOrders = pgTable(
  "tv_episode_orders",
  {
    id: uuid("id").primaryKey(),
    showId: varchar("show_id", { length: 6 })
      .notNull()
      .references(() => tvShows.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    orderKind: text("order_kind").notNull().default("custom"),
    provider: text("provider"),
    externalOrderId: text("external_order_id"),
    description: text("description"),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("tv_episode_orders_show_slug_unique").on(t.showId, t.slug),
    index("tv_episode_orders_show_idx").on(t.showId),
  ],
);

export const tvEpisodeOrderEntries = pgTable(
  "tv_episode_order_entries",
  {
    id: uuid("id").primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => tvEpisodeOrders.id, { onDelete: "cascade" }),
    episodeId: varchar("episode_id", { length: 6 })
      .notNull()
      .references(() => tvEpisodes.id, { onDelete: "cascade" }),
    groupNumber: integer("group_number").notNull().default(1),
    groupTitle: text("group_title"),
    position: integer("position").notNull(),
    absolutePosition: integer("absolute_position"),
  },
  (t) => [
    uniqueIndex("tv_episode_order_entry_unique").on(t.orderId, t.episodeId),
    index("tv_episode_order_entries_order_idx").on(
      t.orderId,
      t.groupNumber,
      t.position,
    ),
  ],
);

/**
 * Shared planned-consumption (Watchlist / TBR) and acquisition wishlist table.
 * Explicitly distinguishes planned consumption from acquisition wishlist, ownership,
 * favorites, playback progress, and watch history. Works with or without local files.
 */
export const userPlannedItems = pgTable(
  "user_planned_items",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    intent: text("intent").notNull().default("planned"),
    priority: integer("priority"),
    notes: text("notes"),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_planned_item_unique").on(
      t.userId,
      t.subjectType,
      t.subjectId,
      t.intent,
    ),
    index("user_planned_items_user_intent_idx").on(
      t.userId,
      t.intent,
      t.addedAt,
    ),
    check(
      "user_planned_items_intent_check",
      sql`${t.intent} IN ('planned', 'acquisition_wishlist')`,
    ),
  ],
);

/**
 * Video markers for intro, recap, credits, post-credits, and chapter skip points.
 */
export const videoMarkers = pgTable(
  "video_markers",
  {
    id: uuid("id").primaryKey(),
    subjectType: text("subject_type").notNull(),
    subjectId: varchar("subject_id", { length: 6 }).notNull(),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "cascade" },
    ),
    markerType: text("marker_type").notNull(),
    label: text("label"),
    startSeconds: real("start_seconds").notNull(),
    endSeconds: real("end_seconds").notNull(),
    source: text("source").notNull().default("manual"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("video_markers_subject_idx").on(t.subjectType, t.subjectId),
    index("video_markers_rep_idx").on(t.representationId),
    check(
      "video_markers_subject_type_check",
      sql`${t.subjectType} IN ('movie', 'tv_episode')`,
    ),
    check(
      "video_markers_type_check",
      sql`${t.markerType} IN ('intro', 'recap', 'credits', 'post_credits', 'chapter')`,
    ),
    check(
      "video_markers_range_check",
      sql`${t.startSeconds} >= 0 AND ${t.endSeconds} > ${t.startSeconds}`,
    ),
  ],
);

/**
 * User-scoped Personal Connected Accounts (cross-module: Movies, TV, Books, Music, etc.).
 * Strictly separated from instance-level metadata_providers credentials.
 */
export const connectedAccounts = pgTable(
  "connected_accounts",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    providerKey: text("provider_key").notNull(),
    externalAccountId: text("external_account_id"),
    externalUsername: text("external_username"),
    encryptedCredentials: text("encrypted_credentials").notNull(),
    syncPreferencesJson: jsonb("sync_preferences_json")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    socialPublishEnabled: boolean("social_publish_enabled")
      .notNull()
      .default(false),
    syncCursorsJson: jsonb("sync_cursors_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: text("status").notNull().default("active"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("connected_accounts_user_provider_unique").on(
      t.userId,
      t.providerKey,
    ),
    index("connected_accounts_user_idx").on(t.userId),
    check(
      "connected_accounts_status_check",
      sql`${t.status} IN ('active', 'paused', 'revoked', 'error')`,
    ),
  ],
);

export const liveTvPlaylists = pgTable(
  "live_tv_playlists",
  {
    id: uuid("id").primaryKey(),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    visibility: text("visibility").notNull().default("instance"),
    name: text("name").notNull(),
    sourceKind: text("source_kind").notNull(),
    sourceUrl: text("source_url"),
    epgUrl: text("epg_url"),
    autoDiscoveredEpgUrl: text("auto_discovered_epg_url"),
    authType: text("auth_type").notNull().default("none"),
    maxConnections: integer("max_connections").notNull().default(2),
    refreshIntervalMinutes: integer("refresh_interval_minutes")
      .notNull()
      .default(360),
    sourceConfig: jsonb("source_config").$type<Record<string, unknown>>(),
    credentialsEncrypted: text("credentials_encrypted"),
    etag: text("etag"),
    lastModified: text("last_modified"),
    epgEtag: text("epg_etag"),
    epgLastModified: text("epg_last_modified"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    lastHttpStatus: integer("last_http_status"),
    nextFetchAt: timestamp("next_fetch_at", { withTimezone: true }),
    syncInProgress: boolean("sync_in_progress").notNull().default(false),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "live_tv_playlists_source_kind_check",
      sql`${t.sourceKind} IN ('m3u', 'manual')`,
    ),
    check(
      "live_tv_playlists_visibility_check",
      sql`${t.visibility} IN ('instance', 'personal')`,
    ),
    check(
      "live_tv_playlists_auth_type_check",
      sql`${t.authType} IN ('none', 'basic', 'bearer', 'header')`,
    ),
    index("live_tv_playlists_owner_idx").on(t.ownerUserId),
    index("live_tv_playlists_due_idx").on(t.nextFetchAt),
  ],
);

export const liveTvChannels = pgTable(
  "live_tv_channels",
  {
    id: uuid("id").primaryKey(),
    playlistId: uuid("playlist_id")
      .notNull()
      .references(() => liveTvPlaylists.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    channelNumber: integer("channel_number"),
    tvgName: text("tvg_name"),
    groupTitle: text("group_title"),
    logoUrl: text("logo_url"),
    streamUrl: text("stream_url").notNull(),
    mediaKind: text("media_kind").notNull().default("video"),
    streamFormat: text("stream_format").notNull().default("unknown"),
    catchupMode: text("catchup_mode"),
    catchupDays: integer("catchup_days"),
    catchupSource: text("catchup_source"),
    tvgId: text("tvg_id"),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull().default(0),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "live_tv_channels_media_kind_check",
      sql`${t.mediaKind} IN ('video', 'audio')`,
    ),
    index("live_tv_channels_playlist_idx").on(t.playlistId),
    index("live_tv_channels_playlist_sort_idx").on(t.playlistId, t.sortOrder),
    index("live_tv_channels_group_idx").on(t.playlistId, t.groupTitle),
    index("live_tv_channels_media_kind_idx").on(t.mediaKind),
  ],
);

export const liveTvPrograms = pgTable(
  "live_tv_programs",
  {
    id: uuid("id").primaryKey(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => liveTvChannels.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    category: text("category"),
    episodeNum: text("episode_num"),
    iconUrl: text("icon_url"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    programKey: text("program_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("live_tv_programs_channel_idx").on(t.channelId),
    index("live_tv_programs_channel_starts_idx").on(t.channelId, t.startsAt),
    index("live_tv_programs_ends_idx").on(t.endsAt),
    index("live_tv_programs_window_idx").on(t.channelId, t.startsAt, t.endsAt),
  ],
);

export const feyloreChannels = pgTable(
  "feylore_channels",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clubId: uuid("club_id").references(() => clubs.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    callsign: text("callsign"),
    channelNumber: integer("channel_number"),
    description: text("description"),
    visibility: text("visibility").notNull().default("private"),
    channelKind: text("channel_kind").notNull().default("video"),
    timezone: text("timezone").notNull().default("UTC"),
    epochAt: timestamp("epoch_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    currentRevision: integer("current_revision").notNull().default(1),
    enabled: boolean("enabled").notNull().default(true),
    brandingJson: jsonb("branding_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    chatSettingsJson: jsonb("chat_settings_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    manualOverrideJson: jsonb("manual_override_json").$type<Record<
      string,
      unknown
    > | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "feylore_channels_visibility_check",
      sql`${t.visibility} IN ('private', 'shared', 'club', 'instance')`,
    ),
    check(
      "feylore_channels_kind_check",
      sql`${t.channelKind} IN ('video', 'audio', 'mixed')`,
    ),
    index("feylore_channels_owner_idx").on(t.ownerUserId),
    index("feylore_channels_visibility_idx").on(t.visibility),
    index("feylore_channels_club_idx").on(t.clubId),
  ],
);

export const feyloreChannelBlocks = pgTable(
  "feylore_channel_blocks",
  {
    id: uuid("id").primaryKey(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => feyloreChannels.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    name: text("name").notNull(),
    blockKind: text("block_kind").notNull().default("rotation"),
    playbackOrder: text("playback_order").notNull().default("sequential"),
    repeatAvoidanceWindow: integer("repeat_avoidance_window")
      .notNull()
      .default(2),
    sourceKind: text("source_kind").notNull().default("manual_items"),
    sourceId: text("source_id"),
    manualItemsJson: jsonb("manual_items_json")
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    scheduleRuleJson: jsonb("schedule_rule_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    weight: integer("weight").notNull().default(1),
    isIntermission: boolean("is_intermission").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "feylore_channel_blocks_kind_check",
      sql`${t.blockKind} IN ('rotation', 'fixed_event', 'recurring_slot', 'time_of_day', 'filler')`,
    ),
    check(
      "feylore_channel_blocks_order_check",
      sql`${t.playbackOrder} IN ('sequential', 'seeded_shuffle', 'weighted')`,
    ),
    check(
      "feylore_channel_blocks_source_check",
      sql`${t.sourceKind} IN ('manual_items', 'shelf', 'order', 'playlist', 'show', 'album')`,
    ),
    index("feylore_channel_blocks_channel_sort_idx").on(
      t.channelId,
      t.sortOrder,
    ),
  ],
);

export const feyloreChannelScheduleRevisions = pgTable(
  "feylore_channel_schedule_revisions",
  {
    id: uuid("id").primaryKey(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => feyloreChannels.id, { onDelete: "cascade" }),
    revisionNumber: integer("revision_number").notNull(),
    effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
    epochAt: timestamp("epoch_at", { withTimezone: true }).notNull(),
    timezone: text("timezone").notNull(),
    seed: text("seed").notNull(),
    sourceSyncedAt: timestamp("source_synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    snapshotJson: jsonb("snapshot_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    accessibilityWarningsJson: jsonb("accessibility_warnings_json")
      .$type<string[]>()
      .notNull()
      .default([]),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("feylore_channel_revisions_unique_idx").on(
      t.channelId,
      t.revisionNumber,
    ),
    index("feylore_channel_revisions_effective_idx").on(
      t.channelId,
      t.effectiveAt,
    ),
  ],
);

export const feyloreChannelMembers = pgTable(
  "feylore_channel_members",
  {
    channelId: uuid("channel_id")
      .notNull()
      .references(() => feyloreChannels.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("viewer"),
    mutedUntil: timestamp("muted_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.channelId, t.userId] }),
    check(
      "feylore_channel_members_role_check",
      sql`${t.role} IN ('viewer', 'moderator')`,
    ),
    index("feylore_channel_members_user_idx").on(t.userId),
  ],
);

export const feyloreChannelFollowers = pgTable(
  "feylore_channel_followers",
  {
    channelId: uuid("channel_id")
      .notNull()
      .references(() => feyloreChannels.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.channelId, t.userId] }),
    index("feylore_channel_followers_user_idx").on(t.userId),
  ],
);

export const feyloreChannelAnnouncements = pgTable(
  "feylore_channel_announcements",
  {
    id: uuid("id").primaryKey(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => feyloreChannels.id, { onDelete: "cascade" }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    kind: text("kind").notNull().default("pinned"),
    message: text("message").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    repeatIntervalMinutes: integer("repeat_interval_minutes"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "feylore_channel_announcements_kind_check",
      sql`${t.kind} IN ('pinned', 'scheduled', 'repeating', 'ticker')`,
    ),
    index("feylore_channel_announcements_channel_idx").on(
      t.channelId,
      t.active,
    ),
  ],
);

export const feyloreChannelMessages = pgTable(
  "feylore_channel_messages",
  {
    id: uuid("id").primaryKey(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => feyloreChannels.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedByUserId: uuid("deleted_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("feylore_channel_messages_channel_created_idx").on(
      t.channelId,
      t.createdAt,
    ),
  ],
);

export const creativeWorkRelationships = pgTable(
  "creative_work_relationships",
  {
    id: uuid("id").primaryKey(),
    sourceType: text("source_type").notNull(),
    sourceId: text("source_id").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    relationshipType: text("relationship_type").notNull(),
    contentEquivalence: text("content_equivalence"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("creative_work_rel_unique").on(
      t.sourceType,
      t.sourceId,
      t.targetType,
      t.targetId,
      t.relationshipType,
    ),
    index("creative_work_rel_source_idx").on(t.sourceType, t.sourceId),
    index("creative_work_rel_target_idx").on(t.targetType, t.targetId),
  ],
);

// --- User state ---

export const personalTags = pgTable(
  "personal_tags",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    tags: text("tags").array().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.subjectType, t.subjectId] }),
    check(
      "personal_tags_tags_check",
      sql`cardinality(${t.tags}) BETWEEN 1 AND 32`,
    ),
  ],
);

export const userFavorites = pgTable(
  "user_favorites",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_favorite_unique").on(
      t.userId,
      t.subjectType,
      t.subjectId,
    ),
    index("user_favorites_user_type_created_idx").on(
      t.userId,
      t.subjectType,
      t.createdAt,
    ),
  ],
);

/**
 * Independent user-scoped release tracking for canonical People and Series.
 * Separate from user_favorites — favoriting never auto-subscribes to release tracking.
 */
export const userReleaseTracks = pgTable(
  "user_release_tracks",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    mediaDomains: text("media_domains").array(),
    roleCategories: text("role_categories").array(),
    showInCalendar: boolean("show_in_calendar").notNull().default(true),
    showInUpcoming: boolean("show_in_upcoming").notNull().default(true),
    releaseTypes: text("release_types").array(),
    filtersJson: jsonb("filters_json").$type<Record<string, unknown>>(),
    defaultReminderOffsetMinutes: integer("default_reminder_offset_minutes"),
    notifyReleases: boolean("notify_releases").notNull().default(true),
    notifyEvents: boolean("notify_events").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_release_track_unique").on(
      t.userId,
      t.subjectType,
      t.subjectId,
    ),
    index("user_release_tracks_subject_idx").on(t.subjectType, t.subjectId),
    index("user_release_tracks_user_type_created_idx").on(
      t.userId,
      t.subjectType,
      t.createdAt,
    ),
    check(
      "user_release_tracks_subject_type_check",
      sql`${t.subjectType} IN ('person', 'book_series', 'audiobook_series', 'comic_series', 'tv_show', 'music_artist', 'podcast_show', 'work', 'universe', 'shelf', 'live_tv_channel', 'feylore_channel', 'club')`,
    ),
  ],
);

export const userBookmarks = pgTable(
  "user_bookmarks",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    label: text("label"),
    locatorJson: jsonb("locator_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    occurrenceId: uuid("occurrence_id").references(
      () => consumptionOccurrences.id,
      { onDelete: "set null" },
    ),
    visibility: text("visibility").notNull().default("private"),
    federateEnabled: boolean("federate_enabled").notNull().default(false),
    spoilerProtected: boolean("spoiler_protected").notNull().default(false),
    workSnapshotJson: jsonb("work_snapshot_json").$type<Record<
      string,
      unknown
    > | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("user_bookmarks_user_idx").on(t.userId, t.subjectType, t.subjectId),
  ],
);

export const userAnnotations = pgTable(
  "user_annotations",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    locatorJson: jsonb("locator_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    highlightText: text("highlight_text"),
    note: text("note"),
    color: text("color"),
    occurrenceId: uuid("occurrence_id").references(
      () => consumptionOccurrences.id,
      { onDelete: "set null" },
    ),
    visibility: text("visibility").notNull().default("private"),
    federateEnabled: boolean("federate_enabled").notNull().default(false),
    spoilerProtected: boolean("spoiler_protected").notNull().default(false),
    workSnapshotJson: jsonb("work_snapshot_json").$type<Record<
      string,
      unknown
    > | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("user_annotations_user_idx").on(t.userId, t.subjectType, t.subjectId),
  ],
);

// --- Metadata formatting (vocabulary normalization) ---

export const metadataVocabularyTerms = pgTable(
  "metadata_vocabulary_terms",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    slug: text("slug").notNull(),
    parentId: uuid("parent_id").references(
      (): AnyPgColumn => metadataVocabularyTerms.id,
      {
        onDelete: "restrict",
      },
    ),
    mediaTypes: jsonb("media_types").$type<string[]>().notNull().default([]),
    enabled: boolean("enabled").notNull().default(true),
    sortOrder: bigint("sort_order", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "metadata_vocabulary_terms_kind_check",
      sql`${t.kind} IN ('genre', 'tag', 'mood', 'theme')`,
    ),
    index("metadata_vocabulary_terms_kind_parent_idx").on(t.kind, t.parentId),
    uniqueIndex("metadata_vocabulary_terms_unique_name").on(
      t.kind,
      sql`COALESCE(${t.parentId}::text, '')`,
      t.normalizedName,
    ),
    uniqueIndex("metadata_vocabulary_terms_kind_slug_unique").on(
      t.kind,
      t.slug,
    ),
  ],
);

export const subjectTaxonomyTerms = pgTable(
  "subject_taxonomy_terms",
  {
    id: uuid("id").primaryKey(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    termId: uuid("term_id")
      .notNull()
      .references(() => metadataVocabularyTerms.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    provenance: text("provenance").notNull().default("provider"),
    sourceProvider: text("source_provider"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "subject_taxonomy_terms_kind_check",
      sql`${t.kind} IN ('genre', 'tag', 'mood', 'theme')`,
    ),
    uniqueIndex("subject_taxonomy_terms_unique").on(
      t.subjectType,
      t.subjectId,
      t.termId,
    ),
    index("subject_taxonomy_terms_subject_idx").on(
      t.subjectType,
      t.subjectId,
      t.kind,
    ),
    index("subject_taxonomy_terms_term_idx").on(t.termId),
  ],
);

export const subjectCountries = pgTable(
  "subject_countries",
  {
    id: uuid("id").primaryKey(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    countryCode: text("country_code").notNull(),
    countryName: text("country_name").notNull(),
    provenance: text("provenance").notNull().default("provider"),
    sourceProvider: text("source_provider"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("subject_countries_unique").on(
      t.subjectType,
      t.subjectId,
      t.countryCode,
    ),
    index("subject_countries_subject_idx").on(t.subjectType, t.subjectId),
  ],
);

export const metadataVocabularyAliases = pgTable(
  "metadata_vocabulary_aliases",
  {
    id: uuid("id").primaryKey(),
    termId: uuid("term_id")
      .notNull()
      .references(() => metadataVocabularyTerms.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    alias: text("alias").notNull(),
    normalizedAlias: text("normalized_alias").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "metadata_vocabulary_aliases_kind_check",
      sql`${t.kind} IN ('genre', 'tag')`,
    ),
    uniqueIndex("metadata_vocabulary_aliases_kind_normalized").on(
      t.kind,
      t.normalizedAlias,
    ),
    index("metadata_vocabulary_aliases_term_idx").on(t.termId),
  ],
);

export const metadataFormattingSuggestions = pgTable(
  "metadata_formatting_suggestions",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull(),
    rawValue: text("raw_value").notNull(),
    normalizedValue: text("normalized_value").notNull(),
    status: text("status").notNull().default("open"),
    suggestedTermId: uuid("suggested_term_id").references(
      () => metadataVocabularyTerms.id,
      { onDelete: "set null" },
    ),
    suggestionType: text("suggestion_type").notNull(),
    context: jsonb("context").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "metadata_formatting_suggestions_kind_check",
      sql`${t.kind} IN ('genre', 'tag')`,
    ),
    check(
      "metadata_formatting_suggestions_status_check",
      sql`${t.status} IN ('open', 'resolved', 'ignored')`,
    ),
    check(
      "metadata_formatting_suggestions_type_check",
      sql`${t.suggestionType} IN ('similar_name', 'suggest_alias', 'placement')`,
    ),
    index("metadata_formatting_suggestions_kind_status_idx").on(
      t.kind,
      t.status,
    ),
    uniqueIndex("metadata_formatting_suggestions_open_unique")
      .on(t.kind, t.normalizedValue)
      .where(sql`${t.status} = 'open'`),
  ],
);

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subjectType: text("subject_type"),
    subjectId: text("subject_id"),
    kind: text("kind").notNull(),
    title: text("title"),
    content: text("content").notNull(),
    note: text("note"),
    editionLabel: text("edition_label"),
    occurrenceId: uuid("occurrence_id").references(
      () => consumptionOccurrences.id,
      { onDelete: "set null" },
    ),
    manifestationId: uuid("manifestation_id").references(
      () => creativeWorkManifestations.id,
      { onDelete: "set null" },
    ),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    locationJson: jsonb("location_json").$type<Record<
      string,
      unknown
    > | null>(),
    nativeProvenanceJson: jsonb("native_provenance_json").$type<Record<
      string,
      unknown
    > | null>(),
    mappingQuality: text("mapping_quality").notNull().default("independent"),
    sourceType: text("source_type").notNull().default("feylore"),
    sourceApp: text("source_app"),
    sourceRecordId: text("source_record_id"),
    deviceId: uuid("device_id").references(() => devices.id, {
      onDelete: "set null",
    }),
    clientId: text("client_id"),
    language: text("language"),
    visibility: text("visibility").notNull().default("private"),
    federateEnabled: boolean("federate_enabled").notNull().default(false),
    spoilerProtected: boolean("spoiler_protected").notNull().default(false),
    spoilerBoundaryJson: jsonb("spoiler_boundary_json").$type<Record<
      string,
      unknown
    > | null>(),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    provenance: text("provenance").notNull().default("manual"),
    workSnapshotJson: jsonb("work_snapshot_json").$type<Record<
      string,
      unknown
    > | null>(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "journal_entry_kind_check",
      sql`${t.kind} IN ('note', 'quote', 'highlight')`,
    ),
    check(
      "journal_entry_mapping_quality_check",
      sql`${t.mappingQuality} IN ('exact', 'mapped', 'approximate', 'independent')`,
    ),
    uniqueIndex("journal_entry_source_record_unique")
      .on(t.userId, t.sourceType, t.sourceRecordId)
      .where(sql`${t.sourceRecordId} IS NOT NULL`),
    index("journal_entry_user_subject_created_idx").on(
      t.userId,
      t.subjectType,
      t.subjectId,
      t.createdAt,
    ),
  ],
);

export const representationSyncIdentifiers = pgTable(
  "representation_sync_identifiers",
  {
    id: uuid("id").primaryKey(),
    representationId: uuid("representation_id")
      .notNull()
      .references(() => representations.id, { onDelete: "cascade" }),
    scheme: text("scheme").notNull(),
    identifier: text("identifier").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("representation_sync_identifiers_scheme_id_unique").on(
      t.scheme,
      t.identifier,
    ),
    index("representation_sync_identifiers_rep_idx").on(t.representationId),
  ],
);

// --- People: Creative Identity Graph ---

export const peopleEntityTypeEnum = pgEnum("people_entity_type", [
  "person",
  "group",
  "organization",
]);

export const people = pgTable(
  "people",
  {
    id: varchar("id", { length: 6 }).primaryKey(),
    slug: text("slug").notNull().unique(),
    entityType: peopleEntityTypeEnum("entity_type").notNull().default("person"),
    name: text("name").notNull(),
    sortName: text("sort_name").notNull(),
    alternateNames: text("alternate_names")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    searchNames: text("search_names").notNull().default(""),
    bio: text("bio"),
    pronouns: text("pronouns"),
    personalUrl: text("personal_url"),
    birthDate: date("birth_date"),
    deathDate: date("death_date"),
    birthPlace: text("birth_place"),
    deathPlace: text("death_place"),
    photoFileId: uuid("photo_file_id").references(() => files.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("people_id_format", sql`${t.id} ~ '^[a-z0-9]{6}$'`),
    index("people_sort_name_idx").on(t.sortName),
    index("people_entity_type_idx").on(t.entityType),
    index("people_type_sort_idx").on(t.entityType, t.sortName),
    index("people_created_at_idx").on(t.createdAt),
    index("people_name_lower_idx").on(sql`lower(${t.name})`),
  ],
);

export const personCredits = pgTable(
  "person_credits",
  {
    id: uuid("id").primaryKey(),
    peopleId: varchar("people_id", { length: 6 })
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    role: text("role").notNull(),
    roleCategory: text("role_category").notNull().default("contributor"),
    creditGroup: text("credit_group"),
    department: text("department"),
    isPrincipal: boolean("is_principal").notNull().default(false),
    character: text("character"),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull().default(0),
    creditProvenance:
      jsonb("credit_provenance").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("person_credits_people_idx").on(t.peopleId),
    index("person_credits_target_idx").on(t.targetType, t.targetId),
    index("person_credits_target_type_idx").on(t.targetType),
    uniqueIndex("person_credit_unique").on(
      t.peopleId,
      t.targetType,
      t.targetId,
      t.role,
    ),
    index("person_credits_target_sort_idx").on(
      t.targetType,
      t.targetId,
      t.sortOrder,
    ),
    index("person_credits_type_group_people_idx").on(
      t.targetType,
      t.creditGroup,
      t.peopleId,
    ),
    index("person_credits_type_role_cat_people_idx").on(
      t.targetType,
      t.roleCategory,
      t.peopleId,
    ),
    index("person_credits_people_type_principal_idx").on(
      t.peopleId,
      t.targetType,
      t.isPrincipal,
    ),
  ],
);

export const personProviderIdentifiers = pgTable(
  "person_provider_identifiers",
  {
    id: uuid("id").primaryKey(),
    peopleId: varchar("people_id", { length: 6 })
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    identifier: text("identifier").notNull(),
    provenance: jsonb("provenance").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("person_provider_identifier_unique").on(
      t.provider,
      t.identifier,
    ),
    index("person_provider_people_idx").on(t.peopleId),
  ],
);

export const personLinks = pgTable(
  "person_links",
  {
    id: uuid("id").primaryKey(),
    peopleId: varchar("people_id", { length: 6 })
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    label: text("label"),
    url: text("url").notNull(),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull().default(0),
    provenance: jsonb("provenance").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("person_links_people_idx").on(t.peopleId),
    index("person_links_kind_idx").on(t.kind),
  ],
);

export const personRelationships = pgTable(
  "person_relationships",
  {
    id: uuid("id").primaryKey(),
    peopleId: varchar("people_id", { length: 6 })
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    relatedPeopleId: varchar("related_people_id", { length: 6 })
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    relationshipType: text("relationship_type").notNull(),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("person_rel_people_idx").on(t.peopleId),
    index("person_rel_related_idx").on(t.relatedPeopleId),
    uniqueIndex("person_rel_unique").on(
      t.peopleId,
      t.relatedPeopleId,
      t.relationshipType,
    ),
  ],
);

/**
 * Deduplicated external upcoming/recent releases keyed by authoritative external
 * identifiers (e.g. tmdb:movie:123, openlibrary:OL123W, musicbrainz:rg:...).
 * Never creates empty library Works; reconciles to library items when acquired.
 */
export const externalReleases = pgTable(
  "external_releases",
  {
    id: uuid("id").primaryKey(),
    identityNamespace: text("identity_namespace").notNull(),
    identityKey: text("identity_key").notNull(),
    mediaDomain: text("media_domain").notNull(),
    title: text("title").notNull(),
    summary: text("summary"),
    url: text("url"),
    sourceKey: text("source_key").notNull(),
    datePrecision: text("date_precision").notNull().default("unknown"),
    releaseDate: text("release_date"),
    releaseBucket: text("release_bucket"),
    releaseWindowLabel: text("release_window_label"),
    releaseType: text("release_type").notNull().default("primary"),
    region: text("region"),
    previousReleaseDate: text("previous_release_date"),
    previousReleaseBucket: text("previous_release_bucket"),
    providerPayloadUpdatedAt: timestamp("provider_payload_updated_at", {
      withTimezone: true,
    }),
    status: text("status").notNull().default("tentative"),
    linkedWorkType: text("linked_work_type"),
    linkedWorkId: text("linked_work_id"),
    provenance: jsonb("provenance").$type<Record<string, unknown>>(),
    verifiedAt: timestamp("verified_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("external_release_identity_unique").on(
      t.identityNamespace,
      t.identityKey,
    ),
    index("external_releases_domain_bucket_idx").on(
      t.mediaDomain,
      t.releaseBucket,
    ),
    index("external_releases_linked_work_idx").on(
      t.linkedWorkType,
      t.linkedWorkId,
    ),
  ],
);

export const externalReleaseCredits = pgTable(
  "external_release_credits",
  {
    id: uuid("id").primaryKey(),
    externalReleaseId: uuid("external_release_id")
      .notNull()
      .references(() => externalReleases.id, { onDelete: "cascade" }),
    peopleId: varchar("people_id", { length: 6 })
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    roleCategory: text("role_category").notNull().default("contributor"),
    creditGroup: text("credit_group"),
    character: text("character"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("external_release_credit_unique").on(
      t.externalReleaseId,
      t.peopleId,
      t.role,
    ),
    index("external_release_credits_people_idx").on(t.peopleId),
    index("external_release_credits_release_idx").on(t.externalReleaseId),
  ],
);

export const personActivitySources = pgTable(
  "person_activity_sources",
  {
    id: uuid("id").primaryKey(),
    peopleId: varchar("people_id", { length: 6 })
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    sourceKind: text("source_kind").notNull(),
    label: text("label"),
    url: text("url").notNull(),
    feedUrl: text("feed_url"),
    etag: text("etag"),
    lastModified: text("last_modified"),
    refreshIntervalMinutes: integer("refresh_interval_minutes")
      .notNull()
      .default(360),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastSucceededAt: timestamp("last_succeeded_at", { withTimezone: true }),
    nextEligibleAt: timestamp("next_eligible_at", { withTimezone: true }),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    lastError: text("last_error"),
    enabled: boolean("enabled").notNull().default(true),
    provenance: jsonb("provenance").$type<Record<string, unknown>>(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("person_activity_sources_people_idx").on(t.peopleId),
    uniqueIndex("person_activity_sources_url_unique").on(t.peopleId, t.url),
  ],
);

export const personActivityItems = pgTable(
  "person_activity_items",
  {
    id: uuid("id").primaryKey(),
    peopleId: varchar("people_id", { length: 6 })
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => personActivitySources.id, {
      onDelete: "set null",
    }),
    activityType: text("activity_type").notNull(),
    mediaDomain: text("media_domain"),
    sourceKey: text("source_key").notNull(),
    externalId: text("external_id"),
    dedupeKey: text("dedupe_key").notNull(),
    title: text("title").notNull(),
    summary: text("summary"),
    url: text("url"),
    location: text("location"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    datePrecision: text("date_precision").notNull().default("unknown"),
    releaseDate: text("release_date"),
    releaseBucket: text("release_bucket"),
    releaseWindowLabel: text("release_window_label"),
    timezone: text("timezone"),
    status: text("status").notNull().default("confirmed"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    verifiedAt: timestamp("verified_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("person_activity_item_dedupe_unique").on(
      t.peopleId,
      t.sourceKey,
      t.dedupeKey,
    ),
    index("person_activity_items_people_bucket_idx").on(
      t.peopleId,
      t.activityType,
      t.releaseBucket,
    ),
    index("person_activity_items_people_pub_idx").on(t.peopleId, t.publishedAt),
  ],
);

export const personEnrichmentState = pgTable(
  "person_enrichment_state",
  {
    id: uuid("id").primaryKey(),
    peopleId: varchar("people_id", { length: 6 })
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastSucceededAt: timestamp("last_succeeded_at", { withTimezone: true }),
    staleAfterAt: timestamp("stale_after_at", { withTimezone: true }),
    lastManualRefreshAt: timestamp("last_manual_refresh_at", {
      withTimezone: true,
    }),
    lastStatus: text("last_status").notNull().default("idle"),
    lastError: text("last_error"),
  },
  (t) => [
    uniqueIndex("person_enrichment_state_unique").on(t.peopleId, t.category),
    index("person_enrichment_state_stale_idx").on(t.staleAfterAt),
  ],
);

export const userPersonActivityState = pgTable(
  "user_person_activity_state",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activityItemId: uuid("activity_item_id")
      .notNull()
      .references(() => personActivityItems.id, { onDelete: "cascade" }),
    addedToCalendar: boolean("added_to_calendar").notNull().default(false),
    dismissed: boolean("dismissed").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_person_activity_state_unique").on(
      t.userId,
      t.activityItemId,
    ),
    index("user_person_activity_state_user_cal_idx").on(
      t.userId,
      t.addedToCalendar,
    ),
  ],
);

// --- Ratings & Reviews (user-scoped) ---
//
// Rating system configuration lives in `system_settings` under the "ratings"
// key. These tables persist the rating *definitions* (dimensions the user can
// rate against) and the user's own rating/review records. All review data is
// user scoped; nothing here describes the shared book record itself.

export const bookRatingScopeEnum = pgEnum("book_rating_scope", [
  "core",
  "genre",
]);

export const bookRatingRecommendationEnum = pgEnum(
  "book_rating_recommendation",
  ["yes", "no"],
);

export const bookReviewStatusEnum = pgEnum("book_review_status", [
  "draft",
  "completed",
]);

export const bookRatingGenreDefinitions = pgTable(
  "book_rating_genre_definitions",
  {
    id: uuid("id").primaryKey(),
    genreTermId: uuid("genre_term_id")
      .notNull()
      .references(() => metadataVocabularyTerms.id, { onDelete: "restrict" }),
    mediaType: text("media_type").notNull().default("books"),
    inheritanceMode: text("inheritance_mode").notNull().default("custom"),
    enabled: boolean("enabled").notNull().default(true),
    displayOrder: bigint("display_order", { mode: "number" })
      .notNull()
      .default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("book_rating_genre_definitions_term_idx").on(t.genreTermId),
    uniqueIndex("book_rating_genre_definitions_term_media_unique").on(
      t.genreTermId,
      t.mediaType,
    ),
    check(
      "book_rating_genre_definitions_inheritance_check",
      sql`${t.inheritanceMode} IN ('inherit', 'custom')`,
    ),
  ],
);

export const bookRatingDimensions = pgTable(
  "book_rating_dimensions",
  {
    id: uuid("id").primaryKey(),
    key: text("key").notNull(),
    scope: bookRatingScopeEnum("scope").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    enabled: boolean("enabled").notNull().default(true),
    displayOrder: bigint("display_order", { mode: "number" })
      .notNull()
      .default(0),
    required: boolean("required").notNull().default(false),
    contributesToRating: boolean("contributes_to_rating")
      .notNull()
      .default(true),
    weight: doublePrecision("weight").notNull().default(1),
    genreDefinitionId: uuid("genre_definition_id").references(
      () => bookRatingGenreDefinitions.id,
      { onDelete: "cascade" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("book_rating_core_dimension_key_unique")
      .on(t.key)
      .where(sql`${t.scope} = 'core'`),
    uniqueIndex("book_rating_genre_dimension_key_unique")
      .on(t.genreDefinitionId, t.key)
      .where(sql`${t.scope} = 'genre'`),
    index("book_rating_dimensions_genre_def_idx").on(t.genreDefinitionId),
    check(
      "book_rating_dimensions_scope_def_check",
      sql`(${t.scope} = 'core' AND ${t.genreDefinitionId} IS NULL) OR (${t.scope} = 'genre' AND ${t.genreDefinitionId} IS NOT NULL)`,
    ),
  ],
);

export const userExternalPostCredentials = pgTable(
  "user_external_post_credentials",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    providerKey: text("provider_key").notNull(),
    tokenEncrypted: text("token_encrypted").notNull(),
    status: text("status").notNull().default("authorized"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_external_post_credentials_user_provider_unique").on(
      t.userId,
      t.providerKey,
    ),
    index("user_external_post_credentials_provider_idx").on(t.providerKey),
  ],
);

export const userProfiles = pgTable("user_profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  pronouns: text("pronouns"),
  bannerFileId: uuid("banner_file_id").references(() => files.id, {
    onDelete: "set null",
  }),
  accent: text("accent"),
  cardStyle: text("card_style"),
  heroTreatment: text("hero_treatment"),
  surfaceTreatment: text("surface_treatment"),
  cosmetics: jsonb("cosmetics")
    .$type<ProfileCosmetics>()
    .notNull()
    .default(DEFAULT_PROFILE_COSMETICS),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const userProfileLinks = pgTable(
  "user_profile_links",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    url: text("url").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("user_profile_links_user_sort_idx").on(t.userId, t.sortOrder),
    index("user_profile_links_user_idx").on(t.userId),
  ],
);

export const userFollows = pgTable(
  "user_follows",
  {
    followerUserId: uuid("follower_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    followedUserId: uuid("followed_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.followerUserId, t.followedUserId] }),
    index("user_follows_followed_idx").on(t.followedUserId),
  ],
);

export const userMutes = pgTable(
  "user_mutes",
  {
    muterUserId: uuid("muter_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mutedUserId: uuid("muted_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    muteActivity: boolean("mute_activity").notNull().default(true),
    mutePresence: boolean("mute_presence").notNull().default(true),
    muteNotifications: boolean("mute_notifications").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.muterUserId, t.mutedUserId] }),
    index("user_mutes_muted_idx").on(t.mutedUserId),
  ],
);

export const socialActivitySubscriptions = pgTable(
  "social_activity_subscriptions",
  {
    subscriberUserId: uuid("subscriber_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetUserId: uuid("target_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mediaDomains: text("media_domains")
      .array()
      .notNull()
      .default(
        sql`ARRAY['books','comics','audiobooks','podcasts','music','movies','tv']::text[]`,
      ),
    activityTypes: text("activity_types")
      .array()
      .notNull()
      .default(
        sql`ARRAY['review','rating','quote','completion','shelf','recommendation','club','goal','achievement']::text[]`,
      ),
    notifyEnabled: boolean("notify_enabled").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.subscriberUserId, t.targetUserId] })],
);

export const profileObsessions = pgTable(
  "profile_obsessions",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    note: text("note"),
    sortOrder: integer("sort_order").notNull().default(0),
    pinnedAt: timestamp("pinned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("profile_obsessions_user_sort_idx").on(t.userId, t.sortOrder),
    index("profile_obsessions_user_idx").on(t.userId),
  ],
);

export const userProfileArtifacts = pgTable(
  "user_profile_artifacts",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    artifactType: text("artifact_type").notNull(),
    config: jsonb("config")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    sortOrder: integer("sort_order").notNull().default(0),
    size: text("size").notNull().default("medium"),
    isVisible: boolean("is_visible").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("user_profile_artifacts_user_sort_idx").on(t.userId, t.sortOrder),
    index("user_profile_artifacts_user_idx").on(t.userId),
  ],
);

// --- Presence 1.0 (native reader/player liveness) ---
//
// Presence sessions are domain primitives, distinct from activity history and
// reading_status. A user may hold multiple live/recent sessions; the Presence
// resolver selects the single displayed presence. Work title/cover are never
// duplicated here — the view layer resolves them from the library.

export const presenceKindEnum = pgEnum("presence_kind", [
  "reading",
  "listening",
  "watching",
]);

export const presenceSourceEnum = pgEnum("presence_source", [
  "feylore-reader",
  "feylore-player",
  "integration",
]);

export const presenceSessions = pgTable(
  "presence_sessions",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: presenceKindEnum("kind").notNull(),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    expressionId: uuid("expression_id").references(
      () => creativeWorkExpressions.id,
      { onDelete: "set null" },
    ),
    manifestationId: uuid("manifestation_id").references(
      () => creativeWorkManifestations.id,
      { onDelete: "set null" },
    ),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    source: presenceSourceEnum("source").notNull(),
    sourceInstance: text("source_instance"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastEngagedAt: timestamp("last_engaged_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("presence_sessions_user_idx").on(t.userId, t.lastEngagedAt),
    index("presence_sessions_user_kind_idx").on(t.userId, t.kind),
    index("presence_sessions_user_work_idx").on(t.userId, t.workType, t.workId),
    index("presence_sessions_source_idx").on(t.source, t.sourceInstance),
    index("presence_sessions_expires_idx").on(t.endedAt, t.expiresAt),
    uniqueIndex("presence_sessions_active_source_uidx")
      .on(t.userId, t.source, t.sourceInstance)
      .where(sql`${t.endedAt} IS NULL AND ${t.sourceInstance} IS NOT NULL`),
    check(
      "presence_sessions_kind_check",
      sql`${t.workType} <> '' AND ${t.workId} <> ''`,
    ),
  ],
);

export const userPresenceState = pgTable("user_presence_state", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  availabilityMode: text("availability_mode").notNull().default("auto"),
  customStatusText: text("custom_status_text"),
  customStatusEmoji: text("custom_status_emoji"),
  customStatusExpiresAt: timestamp("custom_status_expires_at", {
    withTimezone: true,
  }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const notificationTypes = pgTable("notification_types", {
  key: text("key").primaryKey(),
  labelKey: text("label_key").notNull(),
  description: text("description").notNull(),
  category: text("category").notNull(),
  defaultEnabled: boolean("default_enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const userNotificationPreferences = pgTable(
  "user_notification_preferences",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    typeKey: text("type_key")
      .notNull()
      .references(() => notificationTypes.key, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    emailEnabled: boolean("email_enabled").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.typeKey] })],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey(),
    recipientUserId: uuid("recipient_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type")
      .notNull()
      .references(() => notificationTypes.key, { onDelete: "restrict" }),
    title: text("title").notNull(),
    body: text("body"),
    href: text("href"),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    subjectType: text("subject_type"),
    subjectId: text("subject_id"),
    payload: jsonb("payload")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    dedupeKey: text("dedupe_key"),
    aggregateKey: text("aggregate_key"),
    aggregatedCount: integer("aggregated_count").notNull().default(1),
    readAt: timestamp("read_at", { withTimezone: true }),
    seenAt: timestamp("seen_at", { withTimezone: true }),
    hidden: boolean("hidden").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("notifications_recipient_dedupe_idx").on(
      t.recipientUserId,
      t.dedupeKey,
    ),
    index("notifications_recipient_created_idx").on(
      t.recipientUserId,
      t.createdAt,
    ),
    index("notifications_recipient_unread_idx")
      .on(t.recipientUserId)
      .where(isNull(t.readAt)),
  ],
);

// --- Challenges 1.0 (Foundation + Simple) ---
//
// Core challenge/objective tables are format-agnostic: many objectives per
// challenge are permitted at the database level so Bingo squares and Quest
// nodes can compose rule-backed objectives later. Simple enforces exactly
// one objective at the service layer, not here.

export const challengeFormatEnum = pgEnum("challenge_format", [
  "simple",
  "bingo",
  "quest",
]);

export const challengeVisibilityEnum = pgEnum("challenge_visibility", [
  "public",
  "private",
  "club",
]);

export const challengeJoinPolicyEnum = pgEnum("challenge_join_policy", [
  "open",
  "invite_only",
  "club_members",
]);

export const challengeStateEnum = pgEnum("challenge_state", [
  "draft",
  "upcoming",
  "active",
  "completed",
  "ended",
  "cancelled",
]);

export const challengeParticipantStateEnum = pgEnum(
  "challenge_participant_state",
  ["joined", "left", "completed"],
);

export const challengeTemplates = pgTable(
  "challenge_templates",
  {
    id: uuid("id").primaryKey(),
    creatorUserId: uuid("creator_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description"),
    format: challengeFormatEnum("format").notNull().default("simple"),
    visibility: text("visibility").notNull().default("private"),
    currentRevision: integer("current_revision").notNull().default(1),
    definitionJson: jsonb("definition_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "challenge_templates_visibility_check",
      sql`${t.visibility} IN ('private', 'app', 'public')`,
    ),
    index("challenge_templates_creator_idx").on(t.creatorUserId),
    index("challenge_templates_visibility_idx").on(t.visibility),
  ],
);

export const challengeTemplateRevisions = pgTable(
  "challenge_template_revisions",
  {
    id: uuid("id").primaryKey(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => challengeTemplates.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    changelog: text("changelog"),
    definitionJson: jsonb("definition_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("challenge_template_revisions_unique").on(
      t.templateId,
      t.revision,
    ),
  ],
);

export const challenges = pgTable(
  "challenges",
  {
    id: uuid("id").primaryKey(),
    title: text("title").notNull(),
    description: text("description"),
    format: challengeFormatEnum("format").notNull().default("simple"),
    creatorUserId: uuid("creator_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    clubId: uuid("club_id").references(() => clubs.id, {
      onDelete: "cascade",
    }),
    visibility: challengeVisibilityEnum("visibility")
      .notNull()
      .default("public"),
    joinPolicy: challengeJoinPolicyEnum("join_policy")
      .notNull()
      .default("open"),
    participationMode: text("participation_mode")
      .notNull()
      .default("shared_individual"),
    exclusivityMode: text("exclusivity_mode").notNull().default("allow_reuse"),
    competitionEnabled: boolean("competition_enabled").notNull().default(false),
    templateId: uuid("template_id").references(() => challengeTemplates.id, {
      onDelete: "set null",
    }),
    templateRevision: integer("template_revision"),
    sourceOrderId: uuid("source_order_id").references(() => mediaOrders.id, {
      onDelete: "set null",
    }),
    sourceScopeType: text("source_scope_type"),
    sourceScopeId: text("source_scope_id"),
    state: challengeStateEnum("state").notNull().default("draft"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("challenges_creator_idx").on(t.creatorUserId),
    index("challenges_club_idx").on(t.clubId),
    index("challenges_state_idx").on(t.state),
    index("challenges_state_ends_idx").on(t.state, t.endsAt),
    index("challenges_visibility_idx").on(t.visibility),
    check("challenges_date_order", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

export const challengeObjectives = pgTable(
  "challenge_objectives",
  {
    id: uuid("id").primaryKey(),
    challengeId: uuid("challenge_id")
      .notNull()
      .references(() => challenges.id, { onDelete: "cascade" }),
    metric: text("metric").notNull(),
    aggregation: jsonb("aggregation")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({ kind: "count" }),
    target: integer("target").notNull(),
    activity: text("activity").notNull().default("finish"),
    basis: text("basis").notNull().default("completed"),
    domains: jsonb("domains").$type<string[]>().notNull().default([]),
    rule: jsonb("rule").$type<Record<string, unknown>>(),
    allowManualVerification: boolean("allow_manual_verification")
      .notNull()
      .default(false),
    requireOrganizerVerification: boolean("require_organizer_verification")
      .notNull()
      .default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("challenge_objectives_challenge_idx").on(t.challengeId),
    check("challenge_objectives_target", sql`${t.target} > 0`),
  ],
);

export const challengeParticipants = pgTable(
  "challenge_participants",
  {
    challengeId: uuid("challenge_id")
      .notNull()
      .references(() => challenges.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    state: challengeParticipantStateEnum("state").notNull().default("joined"),
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    leftAt: timestamp("left_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    leaderboardOptIn: boolean("leaderboard_opt_in").notNull().default(false),
    teamName: text("team_name"),
  },
  (t) => [
    primaryKey({ columns: [t.challengeId, t.userId] }),
    index("challenge_participants_user_idx").on(t.userId),
    index("challenge_participants_user_state_idx").on(t.userId, t.state),
    index("challenge_participants_challenge_state_idx").on(
      t.challengeId,
      t.state,
    ),
  ],
);

export const challengeObjectiveAssignments = pgTable(
  "challenge_objective_assignments",
  {
    id: uuid("id").primaryKey(),
    challengeId: uuid("challenge_id")
      .notNull()
      .references(() => challenges.id, { onDelete: "cascade" }),
    objectiveId: uuid("objective_id")
      .notNull()
      .references(() => challengeObjectives.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    occurrenceId: uuid("occurrence_id").references(
      () => consumptionOccurrences.id,
      { onDelete: "set null" },
    ),
    pinned: boolean("pinned").notNull().default(false),
    verificationStatus: text("verification_status")
      .notNull()
      .default("auto_verified"),
    verifiedByUserId: uuid("verified_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    provenanceNote: text("provenance_note"),
    assignedAt: timestamp("assigned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "challenge_obj_assign_verif_check",
      sql`${t.verificationStatus} IN ('auto_verified', 'user_reported', 'organizer_verified', 'pending_review')`,
    ),
    uniqueIndex("challenge_obj_assign_unique").on(
      t.challengeId,
      t.userId,
      t.objectiveId,
      t.workType,
      t.workId,
    ),
    index("challenge_obj_assign_user_idx").on(t.challengeId, t.userId),
  ],
);

// --- Bingo 1.1 (board layer referencing objectives) ---
//
// One board per Bingo challenge, identical for every participant.
// Normal squares reference challenge_objectives rows; free spaces are a
// square type with a null objective — never fake auto-completed objectives.

export const bingoBoards = pgTable(
  "bingo_boards",
  {
    id: uuid("id").primaryKey(),
    challengeId: uuid("challenge_id")
      .notNull()
      .unique()
      .references(() => challenges.id, { onDelete: "cascade" }),
    size: integer("size").notNull(),
    victory: text("victory").notNull().default("line"),
    victoryLines: integer("victory_lines"),
    styleKey: text("style_key").notNull().default("default"),
    presentation: jsonb("presentation").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("bingo_boards_challenge_idx").on(t.challengeId),
    check("bingo_boards_size", sql`${t.size} IN (3, 4, 5)`),
    check(
      "bingo_boards_victory",
      sql`${t.victory} IN ('line', 'n_lines', 'blackout')`,
    ),
  ],
);

export const bingoSquares = pgTable(
  "bingo_squares",
  {
    id: uuid("id").primaryKey(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => bingoBoards.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    objectiveId: uuid("objective_id").references(() => challengeObjectives.id, {
      onDelete: "cascade",
    }),
    freeSpace: boolean("free_space").notNull().default(false),
    label: text("label").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("bingo_squares_board_position_unique").on(
      t.boardId,
      t.position,
    ),
    uniqueIndex("bingo_squares_board_objective_unique")
      .on(t.boardId, t.objectiveId)
      .where(sql`${t.objectiveId} IS NOT NULL`),
    index("bingo_squares_board_idx").on(t.boardId),
    check(
      "bingo_squares_position",
      sql`${t.position} >= 0 AND ${t.position} < 25`,
    ),
  ],
);

// --- Quest 1.2 (graph layer referencing objectives) ---
//
// One graph per Quest challenge, identical for every participant.
// Objective nodes reference challenge_objectives rows; start / junction /
// finish nodes carry a null objective. Edges are prerequisite
// relationships inside one graph. Node position (x/y) is presentation
// only and never participates in progression rules.

export const questGraphs = pgTable(
  "quest_graphs",
  {
    id: uuid("id").primaryKey(),
    challengeId: uuid("challenge_id")
      .notNull()
      .unique()
      .references(() => challenges.id, { onDelete: "cascade" }),
    styleKey: text("style_key").notNull().default("default"),
    presentation: jsonb("presentation").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("quest_graphs_challenge_idx").on(t.challengeId)],
);

export const questNodes = pgTable(
  "quest_nodes",
  {
    id: uuid("id").primaryKey(),
    graphId: uuid("graph_id")
      .notNull()
      .references(() => questGraphs.id, { onDelete: "cascade" }),
    key: text("node_key").notNull(),
    kind: text("kind").notNull().default("objective"),
    label: text("label").notNull(),
    optional: boolean("optional").notNull().default(false),
    join: text("join").notNull().default("any"),
    posX: doublePrecision("pos_x").notNull().default(0),
    posY: doublePrecision("pos_y").notNull().default(0),
    objectiveId: uuid("objective_id").references(() => challengeObjectives.id, {
      onDelete: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("quest_nodes_graph_key_unique").on(t.graphId, t.key),
    uniqueIndex("quest_nodes_graph_objective_unique")
      .on(t.graphId, t.objectiveId)
      .where(sql`${t.objectiveId} IS NOT NULL`),
    index("quest_nodes_graph_idx").on(t.graphId),
    check(
      "quest_nodes_kind",
      sql`${t.kind} IN ('start', 'objective', 'junction', 'finish')`,
    ),
    check("quest_nodes_join", sql`${t.join} IN ('any', 'all')`),
  ],
);

export const questEdges = pgTable(
  "quest_edges",
  {
    id: uuid("id").primaryKey(),
    graphId: uuid("graph_id")
      .notNull()
      .references(() => questGraphs.id, { onDelete: "cascade" }),
    fromNodeId: uuid("from_node_id")
      .notNull()
      .references(() => questNodes.id, { onDelete: "cascade" }),
    toNodeId: uuid("to_node_id")
      .notNull()
      .references(() => questNodes.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("quest_edges_graph_pair_unique").on(
      t.graphId,
      t.fromNodeId,
      t.toNodeId,
    ),
    index("quest_edges_graph_idx").on(t.graphId),
    index("quest_edges_from_idx").on(t.fromNodeId),
    index("quest_edges_to_idx").on(t.toNodeId),
    check("quest_edges_no_self", sql`${t.fromNodeId} <> ${t.toNodeId}`),
  ],
);

// --- Challenges 1.3 (invites) ---
//
// Challenge creators can invite specific users. Invite-only challenges
// gain an accept/decline flow; invited users can view and join. One row
// per (challenge, invitee) — a declined invite returns to pending when
// re-invited rather than manufacturing history.

export const challengeInvites = pgTable(
  "challenge_invites",
  {
    id: uuid("id").primaryKey(),
    challengeId: uuid("challenge_id")
      .notNull()
      .references(() => challenges.id, { onDelete: "cascade" }),
    inviterUserId: uuid("inviter_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    inviteeUserId: uuid("invitee_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    state: text("state").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("challenge_invites_challenge_invitee_unique").on(
      t.challengeId,
      t.inviteeUserId,
    ),
    index("challenge_invites_invitee_idx").on(t.inviteeUserId),
    index("challenge_invites_challenge_idx").on(t.challengeId),
    check(
      "challenge_invites_state",
      sql`${t.state} IN ('pending', 'accepted', 'declined')`,
    ),
    check(
      "challenge_invites_no_self",
      sql`${t.inviterUserId} <> ${t.inviteeUserId}`,
    ),
  ],
);

// Library classification and user metadata on existing Book identities; not a new Work type.
export const ttrpgPublicationContexts = pgTable(
  "ttrpg_publication_contexts",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bookId: varchar("book_id", { length: 6 })
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    libraryId: uuid("library_id")
      .notNull()
      .references(() => libraries.id, { onDelete: "cascade" }),
    resourceType: text("resource_type").notNull().default("publication"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.bookId, t.libraryId] }),
    index("ttrpg_context_library").on(
      t.userId,
      t.libraryId,
      t.resourceType,
      t.bookId,
    ),
    check(
      "ttrpg_publication_contexts_resource_type_check",
      sql`${t.resourceType} IN ('core-rulebook','adventure','supplement','setting','bestiary','map','handout','publication')`,
    ),
    check(
      "ttrpg_publication_contexts_metadata_check",
      sql`jsonb_typeof(${t.metadata})='object'`,
    ),
  ],
);

export const metadataEnrichmentSubjects = pgTable(
  "metadata_enrichment_subjects",
  {
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    module: text("module").notNull(),
    requestedBy: uuid("requested_by"),
    state: text("state").notNull(),
    policy: jsonb("policy").notNull(),
    embedded: jsonb("embedded").notNull().default({}),
    evidence: jsonb("evidence").notNull().default({}),
    needsApply: boolean("needs_apply").notNull().default(false),
    attempts: integer("attempts").notNull().default(0),
    eligibleAt: timestamp("eligible_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    runId: uuid("run_id"),
    executionId: uuid("execution_id"),
    reason: text("reason"),
    outcomes: jsonb("outcomes").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({
      name: "metadata_enrichment_subjects_pkey",
      columns: [t.subjectType, t.subjectId],
    }),
    foreignKey({
      name: "metadata_enrichment_subjects_requested_by_fkey",
      columns: [t.requestedBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    foreignKey({
      name: "metadata_enrichment_subjects_run_id_fkey",
      columns: [t.runId],
      foreignColumns: [jobRuns.id],
    }).onDelete("set null"),
    index("metadata_enrichment_subjects_eligible").on(
      t.state,
      t.module,
      t.eligibleAt,
      t.createdAt,
    ),
    index("metadata_enrichment_subjects_run")
      .on(t.runId)
      .where(sql`${t.state}='processing'`),
    check(
      "metadata_enrichment_subjects_state_check",
      sql`${t.state} IN ('not_required','pending','processing','completed','failed','disabled')`,
    ),
  ],
);
export const metadataEnrichmentControl = pgTable(
  "metadata_enrichment_control",
  {
    id: boolean("id").primaryKey().default(true),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    runId: uuid("run_id"),
    lastStartedAt: timestamp("last_started_at", { withTimezone: true }),
    lastCompletedAt: timestamp("last_completed_at", { withTimezone: true }),
    lastOutcomes: jsonb("last_outcomes").notNull().default({}),
  },
  (t) => [
    check("metadata_enrichment_control_id_check", sql`${t.id}`),
    foreignKey({
      name: "metadata_enrichment_control_run_id_fkey",
      columns: [t.runId],
      foreignColumns: [jobRuns.id],
    }).onDelete("set null"),
  ],
);

export const maintenanceReports = pgTable("maintenance_reports", {
  runId: uuid("run_id")
    .primaryKey()
    .references(() => jobRuns.id),
  scope: jsonb("scope").$type<Record<string, unknown>>().notNull(),
  checkpoint: jsonb("checkpoint")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  examined: bigint("examined", { mode: "number" }).notNull().default(0),
  updated: bigint("updated", { mode: "number" }).notNull().default(0),
  skipped: bigint("skipped", { mode: "number" }).notNull().default(0),
  unresolved: bigint("unresolved", { mode: "number" }).notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const maintenanceFindings = pgTable(
  "maintenance_findings",
  {
    id: uuid("id").primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => maintenanceReports.runId),
    findingKey: text("finding_key").notNull(),
    reason: text("reason").notNull(),
    subjectType: text("subject_type"),
    subjectId: text("subject_id"),
  },
  (t) => [
    unique().on(t.runId, t.findingKey, t.reason),
    index("maintenance_findings_page").on(t.runId, t.id),
  ],
);
export const maintenanceDirectories = pgTable(
  "maintenance_directories",
  {
    runId: uuid("run_id")
      .notNull()
      .references(() => maintenanceReports.runId),
    storageId: uuid("storage_id")
      .notNull()
      .references(() => storageLocations.id),
    relativePath: text("relative_path").notNull(),
    complete: boolean("complete").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.runId, t.storageId, t.relativePath] })],
);
export const maintenanceScanEntries = pgTable(
  "maintenance_scan_entries",
  {
    runId: uuid("run_id")
      .notNull()
      .references(() => maintenanceReports.runId),
    storageId: uuid("storage_id")
      .notNull()
      .references(() => storageLocations.id),
    relativePath: text("relative_path").notNull(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.storageId, t.relativePath] })],
);
export const databaseBackups = pgTable(
  "database_backups",
  {
    id: uuid("id").primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => jobRuns.id),
    storageId: uuid("storage_id")
      .notNull()
      .references(() => storageLocations.id),
    relativePath: text("relative_path").notNull(),
    state: text("state").notNull(),
    evidence: jsonb("evidence")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    checksum: text("checksum"),
    size: bigint("size", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verificationRunId: uuid("verification_run_id").references(() => jobRuns.id),
    reason: text("reason"),
  },
  (t) => [
    index("database_backups_retention").on(t.storageId, t.state, t.createdAt),
  ],
);
export const metadataDatasetActivationWork = pgTable(
  "metadata_dataset_activation_work",
  {
    versionId: uuid("version_id")
      .primaryKey()
      .references(() => metadataDatasetVersions.id, { onDelete: "cascade" }),
    providerKey: text("provider_key").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    cursorType: text("cursor_type"),
    cursorId: text("cursor_id"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
);

export const maintenanceAlertStates = pgTable(
  "maintenance_alert_states",
  {
    task: text("task").notNull(),
    scopeKey: text("scope_key").notNull(),
    signature: text("signature").notNull(),
    generation: bigint("generation", { mode: "number" }).notNull().default(0),
    active: boolean("active").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.task, t.scopeKey] })],
);

export const operationalLogs = pgTable(
  "operational_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    observedAt: timestamp("observed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    severity: text("severity").notNull(),
    component: text("component").notNull(),
    event: text("event").notNull(),
    repetitions: integer("repetitions").notNull().default(1),
    context: jsonb("context").notNull().default({}),
  },
  (t) => [
    index("operational_logs_page").on(t.observedAt.desc(), t.id.desc()),
    index("operational_logs_run").on(
      sql`(${t.context}->>'runId')`,
      t.observedAt.desc(),
    ),
    check(
      "operational_logs_severity_check",
      sql`${t.severity} IN ('info','warn','error')`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------------

export const fontFamilySourceEnum = pgEnum("font_family_source", [
  "built_in",
  "uploaded",
]);

export const fontFamilyStatusEnum = pgEnum("font_family_status", [
  "active",
  "disabled",
]);

/**
 * A named font family (e.g. "Source Sans 3").  Built-in families ship with
 * the application; uploaded families are contributed by users.
 */
export const fontFamilies = pgTable(
  "font_families",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** URL-safe slug, unique across all families. */
    slug: text("slug").notNull().unique(),
    /** Internal identifier used in code (never changes after creation). */
    internalName: text("internal_name").notNull(),
    /** Human-readable label shown in the UI. */
    displayLabel: text("display_label").notNull(),
    /** Broad typographic category. */
    category: text("category").notNull(),
    source: fontFamilySourceEnum("source").notNull(),
    status: fontFamilyStatusEnum("status").notNull().default("active"),
    /** CSS font-family value used in @font-face declarations. */
    cssFamily: text("css_family").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("font_families_source_status").on(t.source, t.status),
    check(
      "font_families_category_check",
      sql`${t.category} IN ('serif','sans-serif','monospace','display','handwriting','other')`,
    ),
  ],
);

export type FontFamily = typeof fontFamilies.$inferSelect;
export type NewFontFamily = typeof fontFamilies.$inferInsert;

/**
 * A single font binary.  Deduplicated by checksum.  Built-in font files use
 * `builtinAssetKey` instead of `fileId`; exactly one of these must be set.
 */
export const fontFiles = pgTable(
  "font_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** SHA-256 hex checksum of the original file bytes. */
    checksum: text("checksum").notNull().unique(),
    /**
     * Reference to the application file record for uploaded fonts.
     * Null for built-in fonts (use builtinAssetKey instead).
     * onDelete: restrict — do not allow deleting a file that backs a font.
     */
    fileId: uuid("file_id").references(() => files.id, {
      onDelete: "restrict",
    }),
    /**
     * Asset key (relative path under assets/fonts/) for built-in fonts.
     * Null for uploaded fonts.
     */
    builtinAssetKey: text("builtin_asset_key").unique(),
    format: text("format").notNull(),
    byteSize: bigint("byte_size", { mode: "number" }).notNull(),
    /** JSONB blob from fontkit metadata extraction. Null until extraction completes. */
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "font_files_format_check",
      sql`${t.format} IN ('woff2','woff','ttf','otf')`,
    ),
    check(
      "font_files_source_check",
      sql`(${t.fileId} IS NOT NULL AND ${t.builtinAssetKey} IS NULL) OR (${t.fileId} IS NULL AND ${t.builtinAssetKey} IS NOT NULL)`,
    ),
  ],
);

export type FontFile = typeof fontFiles.$inferSelect;
export type NewFontFile = typeof fontFiles.$inferInsert;

/**
 * One face within a font family (e.g. weight 400 normal of Source Sans 3).
 * Variable fonts may have weightMin !== weightMax.
 */
export const fontFaces = pgTable(
  "font_faces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    familyId: uuid("family_id")
      .notNull()
      .references(() => fontFamilies.id, { onDelete: "cascade" }),
    fontFileId: uuid("font_file_id")
      .notNull()
      .references(() => fontFiles.id, { onDelete: "restrict" }),
    weightMin: integer("weight_min").notNull(),
    weightMax: integer("weight_max").notNull(),
    style: text("style").notNull().default("normal"),
    /** stretch percentage; 100 = normal. */
    stretch: integer("stretch").notNull().default(100),
    isVariable: boolean("is_variable").notNull().default(false),
    /** Variable font axis descriptors as JSONB. */
    axes: jsonb("axes").$type<Record<string, unknown>>(),
    postscriptName: text("postscript_name"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("font_faces_family_weight_style_key").on(
      t.familyId,
      t.weightMin,
      t.weightMax,
      t.style,
    ),
    index("font_faces_family_idx").on(t.familyId),
    check(
      "font_faces_style_check",
      sql`${t.style} IN ('normal','italic','oblique')`,
    ),
    check(
      "font_faces_weight_check",
      sql`${t.weightMin} >= 1 AND ${t.weightMax} <= 1000 AND ${t.weightMin} <= ${t.weightMax}`,
    ),
  ],
);

export type FontFace = typeof fontFaces.$inferSelect;
export type NewFontFace = typeof fontFaces.$inferInsert;

/**
 * Records who contributed a font face (administrator import or user upload).
 * contributorUserId is nullable so rows survive user deletion.
 */
export const fontContributions = pgTable(
  "font_contributions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    faceId: uuid("face_id")
      .notNull()
      .references(() => fontFaces.id, { onDelete: "cascade" }),
    contributorUserId: uuid("contributor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    kind: text("kind").notNull(),
    batchId: uuid("batch_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("font_contributions_face_idx").on(t.faceId),
    index("font_contributions_batch_idx").on(t.batchId),
    check(
      "font_contributions_kind_check",
      sql`${t.kind} IN ('administrator','user')`,
    ),
  ],
);

export type FontContribution = typeof fontContributions.$inferSelect;
export type NewFontContribution = typeof fontContributions.$inferInsert;

/**
 * Per-user global reader typography preferences.
 * The `typography` JSONB blob is versioned (v field); see shared/fonts.ts.
 */
export const userReaderPreferences = pgTable("user_reader_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  typography: jsonb("typography").$type<Record<string, unknown>>(),
  revision: integer("revision").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type UserReaderPreferences = typeof userReaderPreferences.$inferSelect;
export type NewUserReaderPreferences =
  typeof userReaderPreferences.$inferInsert;

/**
 * Per-user, per-work reader preference overrides.
 * workType + workId identify the domain entity (e.g. "book" + book.id).
 * The preferences JSONB blob is versioned; see shared/fonts.ts.
 */
export const userWorkReaderPreferences = pgTable(
  "user_work_reader_preferences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    preferences: jsonb("preferences")
      .notNull()
      .$type<Record<string, unknown>>()
      .default({}),
    revision: integer("revision").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("user_work_reader_prefs_unique").on(t.userId, t.workType, t.workId),
    index("user_work_reader_prefs_user_idx").on(t.userId),
  ],
);

export type UserWorkReaderPreferences =
  typeof userWorkReaderPreferences.$inferSelect;
export type NewUserWorkReaderPreferences =
  typeof userWorkReaderPreferences.$inferInsert;

export const campaignResources = pgTable(
  "campaign_resources",
  {
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    bookId: varchar("book_id", { length: 6 })
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    section: text("section").notNull().default(""),
    sortOrder: integer("sort_order").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.clubId, t.bookId] }),
    index("campaign_resources_order").on(t.clubId, t.sortOrder),
    index("campaign_resources_book").on(t.bookId),
    check("campaign_section_length", sql`char_length(${t.section}) <= 100`),
  ],
);

// ---------------------------------------------------------------------------
// Module 14 — Canonical Progress, Occurrences & Consumption Sessions
// ---------------------------------------------------------------------------

export const consumptionOccurrences = pgTable(
  "consumption_occurrences",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    occurrenceNumber: integer("occurrence_number").notNull().default(1),
    isRepeat: boolean("is_repeat").notNull().default(false),
    status: text("status").notNull().default("in_progress"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    manifestationId: uuid("manifestation_id").references(
      () => creativeWorkManifestations.id,
      { onDelete: "set null" },
    ),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    editionId: uuid("edition_id").references(() => videoEditions.id, {
      onDelete: "set null",
    }),
    editionLabel: text("edition_label"),
    provenance: text("provenance").notNull().default("observed"),
    sourceType: text("source_type").notNull().default("feylore"),
    connectionId: uuid("connection_id"),
    sourceRecordId: text("source_record_id"),
    notes: text("notes"),
    originalValuesJson: jsonb("original_values_json").$type<Record<
      string,
      unknown
    > | null>(),
    workSnapshotJson: jsonb("work_snapshot_json").$type<Record<
      string,
      unknown
    > | null>(),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("consumption_occurrences_user_work_idx").on(
      t.userId,
      t.workType,
      t.workId,
      t.createdAt,
    ),
    check(
      "consumption_occurrences_status_check",
      sql`${t.status} IN ('in_progress', 'paused', 'completed', 'abandoned')`,
    ),
    check(
      "consumption_occurrences_provenance_check",
      sql`${t.provenance} IN ('observed', 'imported', 'manual', 'corrected')`,
    ),
  ],
);

export const occurrenceWorkLinks = pgTable(
  "occurrence_work_links",
  {
    occurrenceId: uuid("occurrence_id")
      .notNull()
      .references(() => consumptionOccurrences.id, { onDelete: "cascade" }),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    role: text("role").notNull().default("primary"),
    linkedAt: timestamp("linked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.occurrenceId, t.workType, t.workId] }),
    index("occurrence_work_links_work_idx").on(t.workType, t.workId),
    check(
      "occurrence_work_links_role_check",
      sql`${t.role} IN ('primary', 'equivalent')`,
    ),
  ],
);

export const workConsumptionRecords = pgTable(
  "work_consumption_records",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    status: text("status").notNull().default("planned"),
    currentOccurrenceId: uuid("current_occurrence_id").references(
      () => consumptionOccurrences.id,
      { onDelete: "set null" },
    ),
    continueDismissedAt: timestamp("continue_dismissed_at", {
      withTimezone: true,
    }),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
    workSnapshotJson: jsonb("work_snapshot_json").$type<Record<
      string,
      unknown
    > | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("work_consumption_records_user_work_unique").on(
      t.userId,
      t.workType,
      t.workId,
    ),
    index("work_consumption_records_user_status_idx").on(
      t.userId,
      t.status,
      t.lastActivityAt,
    ),
    check(
      "work_consumption_records_status_check",
      sql`${t.status} IN ('planned', 'in_progress', 'paused', 'completed', 'abandoned')`,
    ),
  ],
);

export const representationProgress = pgTable(
  "representation_progress",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    isFilelessManual: boolean("is_fileless_manual").notNull().default(false),
    occurrenceId: uuid("occurrence_id").references(
      () => consumptionOccurrences.id,
      { onDelete: "set null" },
    ),
    locatorJson: jsonb("locator_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    nativeProvenanceJson: jsonb("native_provenance_json").$type<Record<
      string,
      unknown
    > | null>(),
    mappingQuality: text("mapping_quality").notNull().default("exact"),
    contentRevision: text("content_revision"),
    version: integer("version").notNull().default(1),
    clientUpdatedAt: timestamp("client_updated_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    sourceType: text("source_type").notNull().default("feylore"),
    sourceApp: text("source_app"),
    connectionId: uuid("connection_id"),
    deviceId: uuid("device_id").references(() => devices.id, {
      onDelete: "set null",
    }),
    clientId: text("client_id"),
    lastIdempotencyKey: text("last_idempotency_key"),
    workSnapshotJson: jsonb("work_snapshot_json").$type<Record<
      string,
      unknown
    > | null>(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("representation_progress_user_work_idx").on(
      t.userId,
      t.workType,
      t.workId,
    ),
    index("representation_progress_user_updated_idx").on(t.userId, t.updatedAt),
  ],
);

export const occurrencePositions = pgTable(
  "occurrence_positions",
  {
    id: uuid("id").primaryKey(),
    occurrenceId: uuid("occurrence_id")
      .notNull()
      .references(() => consumptionOccurrences.id, { onDelete: "cascade" }),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    sourceType: text("source_type").notNull(),
    connectionId: uuid("connection_id"),
    sourceKey: text("source_key").notNull(),
    locatorJson: jsonb("locator_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    nativeProvenanceJson: jsonb("native_provenance_json").$type<Record<
      string,
      unknown
    > | null>(),
    mappingQuality: text("mapping_quality").notNull().default("exact"),
    manifestationId: uuid("manifestation_id").references(
      () => creativeWorkManifestations.id,
      { onDelete: "set null" },
    ),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    observedAt: timestamp("observed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("occurrence_positions_occurrence_observed_idx").on(
      t.occurrenceId,
      t.observedAt,
    ),
  ],
);

export const progressObservations = pgTable(
  "progress_observations",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    isFilelessManual: boolean("is_fileless_manual").notNull().default(false),
    occurrenceId: uuid("occurrence_id").references(
      () => consumptionOccurrences.id,
      { onDelete: "set null" },
    ),
    sourceType: text("source_type").notNull(),
    sourceApp: text("source_app"),
    connectionId: uuid("connection_id"),
    deviceId: uuid("device_id").references(() => devices.id, {
      onDelete: "set null",
    }),
    clientId: text("client_id"),
    externalEventId: text("external_event_id"),
    idempotencyKey: text("idempotency_key"),
    locatorJson: jsonb("locator_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    nativeProvenanceJson: jsonb("native_provenance_json").$type<Record<
      string,
      unknown
    > | null>(),
    mappingQuality: text("mapping_quality").notNull().default("exact"),
    clientObservedAt: timestamp("client_observed_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    outcome: text("outcome").notNull(),
    conflictId: uuid("conflict_id"),
  },
  (t) => [
    index("progress_observations_user_work_idx").on(
      t.userId,
      t.workType,
      t.workId,
      t.receivedAt,
    ),
  ],
);

export const consumptionSessions = pgTable(
  "consumption_sessions",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mediaType: text("media_type").notNull(),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    occurrenceId: uuid("occurrence_id").references(
      () => consumptionOccurrences.id,
      { onDelete: "set null" },
    ),
    manifestationId: uuid("manifestation_id").references(
      () => creativeWorkManifestations.id,
      { onDelete: "set null" },
    ),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    editionId: uuid("edition_id").references(() => videoEditions.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("ended"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    elapsedSeconds: integer("elapsed_seconds"),
    activeDurationSeconds: integer("active_duration_seconds"),
    contentDurationConsumedSeconds: integer(
      "content_duration_consumed_seconds",
    ),
    uniqueContentSeconds: integer("unique_content_seconds"),
    intervalPrecision: text("interval_precision").notNull().default("unknown"),
    startingLocatorJson: jsonb("starting_locator_json").$type<Record<
      string,
      unknown
    > | null>(),
    endingLocatorJson: jsonb("ending_locator_json").$type<Record<
      string,
      unknown
    > | null>(),
    startingProgress: doublePrecision("starting_progress"),
    endingProgress: doublePrecision("ending_progress"),
    progressDelta: doublePrecision("progress_delta"),
    completedDuringSession: boolean("completed_during_session")
      .notNull()
      .default(false),
    sourceType: text("source_type").notNull().default("feylore"),
    sourceApp: text("source_app"),
    connectionId: uuid("connection_id"),
    deviceId: uuid("device_id").references(() => devices.id, {
      onDelete: "set null",
    }),
    clientId: text("client_id"),
    externalRecordId: text("external_record_id"),
    scrobbleStateJson: jsonb("scrobble_state_json").$type<Record<
      string,
      unknown
    > | null>(),
    provenance: text("provenance").notNull().default("observed"),
    originalValuesJson: jsonb("original_values_json").$type<Record<
      string,
      unknown
    > | null>(),
    domainMetadataJson: jsonb("domain_metadata_json").$type<Record<
      string,
      unknown
    > | null>(),
    notes: text("notes"),
    visibility: text("visibility").notNull().default("private"),
    federateEnabled: boolean("federate_enabled").notNull().default(false),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    dismissedReason: text("dismissed_reason"),
    mergedIntoSessionId: uuid("merged_into_session_id").references(
      (): AnyPgColumn => consumptionSessions.id,
      { onDelete: "set null" },
    ),
    splitFromSessionId: uuid("split_from_session_id").references(
      (): AnyPgColumn => consumptionSessions.id,
      { onDelete: "set null" },
    ),
    lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true }),
    lastHeartbeatIdempotencyKey: text("last_heartbeat_idempotency_key"),
    workSnapshotJson: jsonb("work_snapshot_json").$type<Record<
      string,
      unknown
    > | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("consumption_sessions_user_work_idx").on(
      t.userId,
      t.workType,
      t.workId,
      t.startedAt,
    ),
    index("consumption_sessions_user_ended_idx").on(t.userId, t.endedAt),
  ],
);

export const consumptionSessionIntervals = pgTable(
  "consumption_session_intervals",
  {
    id: uuid("id").primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => consumptionSessions.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }).notNull(),
    activeSeconds: integer("active_seconds").notNull(),
    contentSeconds: integer("content_seconds").notNull(),
    playbackSpeed: doublePrecision("playback_speed").notNull().default(1.0),
    startProgress: doublePrecision("start_progress"),
    endProgress: doublePrecision("end_progress"),
    startContentSeconds: doublePrecision("start_content_seconds"),
    endContentSeconds: doublePrecision("end_content_seconds"),
    idempotencyKey: text("idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("consumption_session_intervals_session_idx").on(
      t.sessionId,
      t.startedAt,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Module 14 Wave 3 — Cross-Media Reviews, Journal Locators & Sync Engine
// ---------------------------------------------------------------------------

export const journalEntryLocators = pgTable(
  "journal_entry_locators",
  {
    id: uuid("id").primaryKey(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => journalEntries.id, { onDelete: "cascade" }),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    manifestationId: uuid("manifestation_id").references(
      () => creativeWorkManifestations.id,
      { onDelete: "set null" },
    ),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    locatorJson: jsonb("locator_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    uriFragment: text("uri_fragment"),
    mappingQuality: text("mapping_quality").notNull(),
    conversionStrategy: text("conversion_strategy"),
    sourceType: text("source_type").notNull().default("feylore"),
    confirmedByUserId: uuid("confirmed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("journal_entry_locators_entry_idx").on(t.entryId)],
);

export const userReviews = pgTable(
  "user_reviews",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    occurrenceId: uuid("occurrence_id").references(
      () => consumptionOccurrences.id,
      { onDelete: "set null" },
    ),
    status: text("status").notNull().default("draft"),
    title: text("title"),
    summary: text("summary"),
    body: text("body"),
    recommendation: text("recommendation"),
    trajectoryJson: jsonb("trajectory_json").$type<Array<{
      progress: number;
      rating: number;
    }> | null>(),
    legacyRubricSnapshotJson: jsonb("legacy_rubric_snapshot_json").$type<Record<
      string,
      unknown
    > | null>(),
    externalPostsJson: jsonb("external_posts_json").$type<Record<
      string,
      unknown
    > | null>(),
    visibility: text("visibility").notNull().default("app"),
    federateEnabled: boolean("federate_enabled").notNull().default(false),
    spoilerProtected: boolean("spoiler_protected").notNull().default(false),
    spoilerBoundaryJson: jsonb("spoiler_boundary_json").$type<Record<
      string,
      unknown
    > | null>(),
    workSnapshotJson: jsonb("work_snapshot_json").$type<Record<
      string,
      unknown
    > | null>(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_reviews_user_work_unique").on(
      t.userId,
      t.workType,
      t.workId,
    ),
    check(
      "user_reviews_status_check",
      sql`${t.status} IN ('draft', 'published')`,
    ),
    check(
      "user_reviews_visibility_check",
      sql`${t.visibility} IN ('private', 'followers', 'app')`,
    ),
    check(
      "user_reviews_private_no_federate",
      sql`${t.visibility} <> 'private' OR ${t.federateEnabled} = false`,
    ),
  ],
);

export const syncPolicies = pgTable("sync_policies", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  adapterKey: text("adapter_key").notNull(),
  connectionId: uuid("connection_id"),
  appCredentialId: uuid("app_credential_id"),
  category: text("category").notNull(),
  direction: text("direction").notNull().default("disabled"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const syncCursors = pgTable("sync_cursors", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  adapterKey: text("adapter_key").notNull(),
  connectionId: uuid("connection_id"),
  appCredentialId: uuid("app_credential_id"),
  cursorKey: text("cursor_key").notNull().default("default"),
  cursorValue: text("cursor_value"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  lastError: text("last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const syncConflicts = pgTable(
  "sync_conflicts",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    adapterKey: text("adapter_key").notNull(),
    connectionId: uuid("connection_id"),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    representationId: uuid("representation_id").references(
      () => representations.id,
      { onDelete: "set null" },
    ),
    occurrenceId: uuid("occurrence_id").references(
      () => consumptionOccurrences.id,
      { onDelete: "set null" },
    ),
    serverSnapshotJson: jsonb("server_snapshot_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    externalSnapshotJson: jsonb("external_snapshot_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("open"),
    detectedAt: timestamp("detected_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    index("sync_conflicts_user_status_idx").on(
      t.userId,
      t.status,
      t.detectedAt,
    ),
  ],
);

export const externalSyncTombstones = pgTable("external_sync_tombstones", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  recordKind: text("record_kind").notNull(),
  sourceType: text("source_type").notNull(),
  connectionId: uuid("connection_id"),
  externalRecordId: text("external_record_id").notNull(),
  dismissedAt: timestamp("dismissed_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// --- Social Messaging (Wave S3) ---

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull(),
    directPairKey: text("direct_pair_key").unique(),
    title: text("title"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    lastMessagePreview: text("last_message_preview"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("conversations_last_message_idx").on(t.lastMessageAt)],
);

export const conversationParticipants = pgTable(
  "conversation_participants",
  {
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("member"),
    membershipState: text("membership_state").notNull().default("active"),
    mutedUntil: timestamp("muted_until", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    lastReadMessageId: uuid("last_read_message_id"),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }),
    historyVisibleFrom: timestamp("history_visible_from", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.userId] }),
    index("conversation_participants_user_idx").on(
      t.userId,
      t.membershipState,
      t.archivedAt,
    ),
  ],
);

export const conversationMessages = pgTable(
  "conversation_messages",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    senderUserId: uuid("sender_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    replyToMessageId: uuid("reply_to_message_id"),
    body: text("body").notNull().default(""),
    spoilerProtected: boolean("spoiler_protected").notNull().default(false),
    structuredObjectJson: jsonb("structured_object_json").$type<Record<
      string,
      unknown
    > | null>(),
    originKind: text("origin_kind").notNull().default("local"),
    originRefJson: jsonb("origin_ref_json").$type<Record<
      string,
      unknown
    > | null>(),
    pinnedAt: timestamp("pinned_at", { withTimezone: true }),
    pinnedByUserId: uuid("pinned_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("conversation_messages_conv_created_idx").on(
      t.conversationId,
      t.createdAt,
      t.id,
    ),
  ],
);

export const conversationMessageReactions = pgTable(
  "conversation_message_reactions",
  {
    messageId: uuid("message_id")
      .notNull()
      .references(() => conversationMessages.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId, t.emoji] })],
);

export const conversationPolls = pgTable(
  "conversation_polls",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    messageId: uuid("message_id")
      .notNull()
      .references(() => conversationMessages.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    optionsJson: jsonb("options_json").$type<string[]>().notNull(),
    allowsMultiple: boolean("allows_multiple").notNull().default(false),
    closesAt: timestamp("closes_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("conversation_polls_message_uidx").on(t.messageId)],
);

export const conversationPollVotes = pgTable(
  "conversation_poll_votes",
  {
    pollId: uuid("poll_id")
      .notNull()
      .references(() => conversationPolls.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    optionIndex: integer("option_index").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.pollId, t.userId, t.optionIndex] })],
);

export const conversationExperienceLinks = pgTable(
  "conversation_experience_links",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    experienceKind: text("experience_kind").notNull(),
    experienceId: uuid("experience_id").notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("conversation_experience_links_uidx").on(
      t.conversationId,
      t.experienceKind,
      t.experienceId,
    ),
  ],
);

export const userMessagingPreferences = pgTable("user_messaging_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  dmPolicy: text("dm_policy").notNull().default("followers"),
  groupInvitePolicy: text("group_invite_policy").notNull().default("friends"),
  readReceiptsEnabled: boolean("read_receipts_enabled").notNull().default(true),
  typingIndicatorsEnabled: boolean("typing_indicators_enabled")
    .notNull()
    .default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// --- Social Comments, Reactions, Moderation, Recommendations & Invitations (Waves S4-S5) ---

export const socialComments = pgTable(
  "social_comments",
  {
    id: uuid("id").primaryKey(),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    parentCommentId: uuid("parent_comment_id"),
    authorUserId: uuid("author_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    spoilerProtected: boolean("spoiler_protected").notNull().default(false),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("social_comments_target_idx").on(
      t.targetType,
      t.targetId,
      t.createdAt,
    ),
  ],
);

export const socialReactions = pgTable(
  "social_reactions",
  {
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.targetType, t.targetId, t.userId, t.emoji] }),
    index("social_reactions_target_idx").on(t.targetType, t.targetId),
  ],
);

export const contentReports = pgTable(
  "content_reports",
  {
    id: uuid("id").primaryKey(),
    reporterUserId: uuid("reporter_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    reason: text("reason").notNull(),
    details: text("details"),
    contextSnapshotJson: jsonb("context_snapshot_json").$type<Record<
      string,
      unknown
    > | null>(),
    status: text("status").notNull().default("open"),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    resolutionNote: text("resolution_note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("content_reports_status_created_idx").on(t.status, t.createdAt),
  ],
);

export const moderationActions = pgTable("moderation_actions", {
  id: uuid("id").primaryKey(),
  reportId: uuid("report_id").references(() => contentReports.id, {
    onDelete: "set null",
  }),
  moderatorUserId: uuid("moderator_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  targetUserId: uuid("target_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  actionType: text("action_type").notNull(),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const socialRecommendations = pgTable(
  "social_recommendations",
  {
    id: uuid("id").primaryKey(),
    senderUserId: uuid("sender_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    recipientUserId: uuid("recipient_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    workType: text("work_type"),
    note: text("note"),
    state: text("state").notNull().default("pending"),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("social_recommendations_recipient_idx").on(
      t.recipientUserId,
      t.state,
      t.createdAt,
    ),
  ],
);

export const socialInvitations = pgTable(
  "social_invitations",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull(),
    targetId: uuid("target_id").notNull(),
    inviterUserId: uuid("inviter_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    inviteeUserId: uuid("invitee_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    message: text("message"),
    state: text("state").notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("social_invitations_invitee_idx").on(
      t.inviteeUserId,
      t.state,
      t.createdAt,
    ),
  ],
);

export const workReleaseDates = pgTable(
  "work_release_dates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workType: text("work_type").notNull(),
    workId: text("work_id").notNull(),
    manifestationId: uuid("manifestation_id"),
    releaseType: text("release_type").notNull().default("primary"),
    region: text("region").notNull().default(""),
    datePrecision: text("date_precision").notNull().default("unknown"),
    releaseDate: text("release_date"),
    releaseBucket: text("release_bucket"),
    releaseWindowLabel: text("release_window_label"),
    status: text("status").notNull().default("tentative"),
    previousReleaseDate: text("previous_release_date"),
    previousReleaseBucket: text("previous_release_bucket"),
    providerKey: text("provider_key").notNull().default("canonical"),
    isOverride: boolean("is_override").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("work_release_dates_unique_idx").on(
      t.workType,
      t.workId,
      t.releaseType,
      t.region,
    ),
    index("work_release_dates_bucket_type_idx").on(t.releaseBucket, t.workType),
    index("work_release_dates_work_idx").on(t.workType, t.workId),
  ],
);

export const calendarPersonalEvents = pgTable(
  "calendar_personal_events",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    allDay: boolean("all_day").notNull().default(false),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    allDayStart: text("all_day_start"),
    allDayEnd: text("all_day_end"),
    timezone: text("timezone").notNull().default("UTC"),
    recurrenceRule: jsonb("recurrence_rule").$type<Record<string, unknown>>(),
    linkedSubjectType: text("linked_subject_type"),
    linkedSubjectId: text("linked_subject_id"),
    colorToken: text("color_token"),
    status: text("status").notNull().default("confirmed"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("calendar_personal_events_user_starts_idx").on(t.userId, t.startsAt),
    index("calendar_personal_events_user_allday_idx").on(
      t.userId,
      t.allDayStart,
    ),
  ],
);

export const calendarEventExceptions = pgTable(
  "calendar_event_exceptions",
  {
    id: uuid("id").primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => calendarPersonalEvents.id, { onDelete: "cascade" }),
    recurrenceDate: text("recurrence_date").notNull(),
    kind: text("kind").notNull(),
    title: text("title"),
    description: text("description"),
    allDay: boolean("all_day"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    allDayStart: text("all_day_start"),
    allDayEnd: text("all_day_end"),
    colorToken: text("color_token"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("calendar_event_exceptions_unique_idx").on(
      t.eventId,
      t.recurrenceDate,
    ),
  ],
);

export const userCalendarEventOverrides = pgTable(
  "user_calendar_event_overrides",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    eventKey: text("event_key").notNull(),
    hidden: boolean("hidden").notNull().default(false),
    mutedNotifications: boolean("muted_notifications").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.eventKey] })],
);

export const calendarFeedTokens = pgTable(
  "calendar_feed_tokens",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    domains: text("domains").array(),
    sources: text("sources").array(),
    privacyMode: text("privacy_mode").notNull().default("full"),
    windowPastDays: integer("window_past_days").notNull().default(14),
    windowFutureDays: integer("window_future_days").notNull().default(180),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("calendar_feed_tokens_user_idx").on(t.userId)],
);

export const wishlists = pgTable(
  "wishlists",
  {
    id: uuid("id").primaryKey(),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    isDefault: boolean("is_default").notNull().default(false),
    visibility: text("visibility").notNull().default("private"),
    clubId: uuid("club_id").references(() => clubs.id, {
      onDelete: "set null",
    }),
    shareNotesAndPrices: boolean("share_notes_and_prices")
      .notNull()
      .default(false),
    federateEnabled: boolean("federate_enabled").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("wishlists_owner_idx").on(t.ownerUserId, t.sortOrder),
    check(
      "wishlists_visibility_check",
      sql`${t.visibility} IN ('private', 'followers', 'app')`,
    ),
    check(
      "wishlists_private_federation_check",
      sql`NOT (${t.visibility} = 'private' AND ${t.federateEnabled} = true)`,
    ),
  ],
);

export const wishlistGrants = pgTable(
  "wishlist_grants",
  {
    wishlistId: uuid("wishlist_id")
      .notNull()
      .references(() => wishlists.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    canEdit: boolean("can_edit").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.wishlistId, t.userId] })],
);

export const wishlistItems = pgTable(
  "wishlist_items",
  {
    id: uuid("id").primaryKey(),
    wishlistId: uuid("wishlist_id")
      .notNull()
      .references(() => wishlists.id, { onDelete: "cascade" }),
    addedByUserId: uuid("added_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetKind: text("target_kind").notNull(),
    subjectType: text("subject_type"),
    subjectId: text("subject_id"),
    manifestationId: uuid("manifestation_id"),
    externalReleaseId: uuid("external_release_id").references(
      () => externalReleases.id,
      { onDelete: "set null" },
    ),
    titleSnapshot: text("title_snapshot").notNull(),
    creatorSnapshot: text("creator_snapshot"),
    artworkFileId: uuid("artwork_file_id"),
    externalCoverUrl: text("external_cover_url"),
    externalProvider: text("external_provider"),
    externalIdentifier: text("external_identifier"),
    status: text("status").notNull().default("wanted"),
    acquisitionMedium: text("acquisition_medium").notNull().default("any"),
    desiredFormat: text("desired_format"),
    editionNote: text("edition_note"),
    priority: integer("priority").notNull().default(3),
    targetPriceCents: integer("target_price_cents"),
    currency: text("currency"),
    acquisitionUrl: text("acquisition_url"),
    notes: text("notes"),
    expectedReleaseDate: text("expected_release_date"),
    expectedReleaseBucket: text("expected_release_bucket"),
    acquiredAt: timestamp("acquired_at", { withTimezone: true }),
    resolvedPhysicalCopyId: uuid("resolved_physical_copy_id"),
    resolvedWorkId: text("resolved_work_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("wishlist_items_wishlist_status_idx").on(t.wishlistId, t.status),
    index("wishlist_items_subject_idx").on(t.subjectType, t.subjectId),
    index("wishlist_items_ext_release_idx").on(t.externalReleaseId),
    index("wishlist_items_user_status_idx").on(t.addedByUserId, t.status),
  ],
);

export const userReminders = pgTable(
  "user_reminders",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetKind: text("target_kind").notNull(),
    targetId: text("target_id").notNull(),
    occurrenceKey: text("occurrence_key").notNull().default(""),
    offsetMinutes: integer("offset_minutes").notNull().default(60),
    fireAt: timestamp("fire_at", { withTimezone: true }).notNull(),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    status: text("status").notNull().default("pending"),
    firedAt: timestamp("fired_at", { withTimezone: true }),
    dedupeKey: text("dedupe_key").notNull(),
    titleSnapshot: text("title_snapshot").notNull(),
    hrefSnapshot: text("href_snapshot"),
    metadataSnapshotJson: jsonb("metadata_snapshot_json").$type<
      Record<string, unknown>
    >(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_reminders_dedupe_unique_idx").on(t.userId, t.dedupeKey),
    index("user_reminders_user_status_idx").on(t.userId, t.status, t.fireAt),
  ],
);

export const userDigestState = pgTable("user_digest_state", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  frequency: text("frequency").notNull().default("daily"),
  dayOfWeek: integer("day_of_week").notNull().default(1),
  timeLocal: text("time_local").notNull().default("08:00"),
  includeReleases: boolean("include_releases").notNull().default(true),
  includeEvents: boolean("include_events").notNull().default(true),
  includeWishlist: boolean("include_wishlist").notNull().default(true),
  lastSentPeriodKey: text("last_sent_period_key"),
  lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

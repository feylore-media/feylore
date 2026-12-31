import { and, desc, eq, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { NotFoundError } from "../../../shared/errors.js";
import type {
  CanonicalLocator,
  MappingQuality,
  NativeLocatorProvenance,
} from "../../../shared/locator/index.js";
import { generateId } from "../../security/crypto.js";
import type { ConsumptionProgressService } from "../consumption-progress/service.js";

export type SyncDirection =
  "disabled" | "import_only" | "export_only" | "bidirectional";

export type SyncCategory =
  | "progress"
  | "status"
  | "occurrences"
  | "sessions"
  | "bookmarks"
  | "annotations"
  | "journal"
  | "ratings";

export type SyncVerificationTier =
  | "live_verified"
  | "simulated_client_verified"
  | "simulated_api_verified"
  | "integration_verified"
  | "partial_review_only"
  | "unimplemented";

export interface SyncAdapterDescriptor {
  key: string;
  name: string;
  authMechanism:
    "session" | "app_credential" | "connected_account" | "manual_csv" | "none";
  domains: string[];
  supportedDirections: SyncDirection[];
  capabilities: SyncCategory[];
  verificationTier: SyncVerificationTier;
  notes: string;
}

export const SYNC_ADAPTER_REGISTRY: SyncAdapterDescriptor[] = [
  {
    key: "feylore_native",
    name: "Feylore Web Readers & Players",
    authMechanism: "session",
    domains: [
      "books",
      "comics",
      "audiobooks",
      "movies",
      "tv",
      "music",
      "podcasts",
    ],
    supportedDirections: ["bidirectional"],
    capabilities: [
      "progress",
      "status",
      "occurrences",
      "sessions",
      "bookmarks",
      "annotations",
      "journal",
      "ratings",
    ],
    verificationTier: "live_verified",
    notes:
      "Canonical Readium Locator + Storyteller URI fragment + offline reconciliation.",
  },
  {
    key: "kosync",
    name: "KOReader (KOSync)",
    authMechanism: "app_credential",
    domains: ["books"],
    supportedDirections: [
      "disabled",
      "import_only",
      "export_only",
      "bidirectional",
    ],
    capabilities: ["progress"],
    verificationTier: "simulated_client_verified",
    notes:
      "Revocable app credential; upstream util.partialMD5 match; XPointer <-> Readium CFI translation. Physical e-reader hardware unverified.",
  },
  {
    key: "opds_progression",
    name: "OPDS 2.0 Progression",
    authMechanism: "app_credential",
    domains: ["books", "comics"],
    supportedDirections: [
      "disabled",
      "import_only",
      "export_only",
      "bidirectional",
    ],
    capabilities: ["progress"],
    verificationTier: "simulated_client_verified",
    notes: "DIVINA page and Readium locator progression exchange.",
  },
  {
    key: "gpodder",
    name: "gPodder API v2",
    authMechanism: "app_credential",
    domains: ["podcasts"],
    supportedDirections: [
      "disabled",
      "import_only",
      "export_only",
      "bidirectional",
    ],
    capabilities: ["progress", "status", "sessions"],
    verificationTier: "simulated_client_verified",
    notes:
      "Temporal episode actions; active duration recorded only with evidence.",
  },
  {
    key: "trakt",
    name: "Trakt",
    authMechanism: "connected_account",
    domains: ["movies", "tv"],
    supportedDirections: ["disabled", "import_only"],
    capabilities: ["occurrences", "ratings"],
    verificationTier: "simulated_api_verified",
    notes:
      "Consolidated import using IMDb/TMDB/Trakt ID matching + tombstones. Outbound export deferred.",
  },
  {
    key: "listenbrainz",
    name: "ListenBrainz",
    authMechanism: "connected_account",
    domains: ["music"],
    supportedDirections: ["disabled", "export_only"],
    capabilities: ["sessions"],
    verificationTier: "simulated_api_verified",
    notes: "Outbound scrobbling consolidated on consumption_sessions.",
  },
  {
    key: "lastfm",
    name: "Last.fm",
    authMechanism: "connected_account",
    domains: ["music"],
    supportedDirections: ["disabled", "export_only"],
    capabilities: ["sessions"],
    verificationTier: "simulated_api_verified",
    notes: "Outbound scrobbling consolidated on consumption_sessions.",
  },
  {
    key: "hardcover",
    name: "Hardcover",
    authMechanism: "connected_account",
    domains: ["books"],
    supportedDirections: ["disabled", "export_only"],
    capabilities: ["ratings"],
    verificationTier: "partial_review_only",
    notes:
      "GraphQL review posting implemented. Work-level reading status/progress sync requires live API schema verification against an active user token.",
  },
  {
    key: "goodreads",
    name: "Goodreads (CSV)",
    authMechanism: "manual_csv",
    domains: ["books"],
    supportedDirections: ["import_only"],
    capabilities: ["occurrences", "journal", "ratings"],
    verificationTier: "integration_verified",
    notes: "Manual CSV import with explicit imported provenance.",
  },
  {
    key: "letterboxd",
    name: "Letterboxd (CSV)",
    authMechanism: "manual_csv",
    domains: ["movies"],
    supportedDirections: ["import_only", "export_only"],
    capabilities: ["occurrences", "ratings"],
    verificationTier: "integration_verified",
    notes: "Manual diary CSV import and export.",
  },
  {
    key: "kobo",
    name: "Kobo Device Sync",
    authMechanism: "none",
    domains: ["books"],
    supportedDirections: ["disabled"],
    capabilities: [],
    verificationTier: "unimplemented",
    notes:
      "See docs/audit/KOBO-PROTOCOL-FEASIBILITY.md for exact protocol constraints (KePub requirement, header buffers, selective upstream proxying).",
  },
];

export class ProgressSyncEngine {
  constructor(
    private readonly db: Database,
    private readonly progressService: ConsumptionProgressService,
  ) {}

  getAdapterRegistry(): SyncAdapterDescriptor[] {
    return SYNC_ADAPTER_REGISTRY;
  }

  async isRecordTombstoned(input: {
    userId: string;
    recordKind: "session" | "occurrence" | "journal_entry" | "progress";
    sourceType: string;
    connectionId: string | null;
    externalRecordId: string;
  }): Promise<boolean> {
    const row = await this.db.query.externalSyncTombstones.findFirst({
      where: and(
        eq(schema.externalSyncTombstones.userId, input.userId),
        eq(schema.externalSyncTombstones.recordKind, input.recordKind),
        eq(schema.externalSyncTombstones.sourceType, input.sourceType),
        eq(
          schema.externalSyncTombstones.externalRecordId,
          input.externalRecordId,
        ),
        input.connectionId
          ? eq(schema.externalSyncTombstones.connectionId, input.connectionId)
          : isNull(schema.externalSyncTombstones.connectionId),
      ),
    });
    return Boolean(row);
  }

  /**
   * Store a minimal anonymized deduplication marker so permanently deleted or
   * dismissed external records are never silently re-imported.
   * Zero personal text, notes, or titles are stored.
   */
  async recordTombstone(input: {
    userId: string;
    recordKind: "session" | "occurrence" | "journal_entry" | "progress";
    sourceType: string;
    connectionId: string | null;
    externalRecordId: string;
  }) {
    await this.db
      .insert(schema.externalSyncTombstones)
      .values({
        id: generateId(),
        userId: input.userId,
        recordKind: input.recordKind,
        sourceType: input.sourceType,
        connectionId: input.connectionId,
        externalRecordId: input.externalRecordId,
        dismissedAt: new Date(),
      })
      .onConflictDoNothing();
  }

  async getPolicyDirection(input: {
    userId: string;
    adapterKey: string;
    connectionId: string | null;
    appCredentialId: string | null;
    category: SyncCategory;
  }): Promise<SyncDirection> {
    const row = await this.db.query.syncPolicies.findFirst({
      where: and(
        eq(schema.syncPolicies.userId, input.userId),
        eq(schema.syncPolicies.adapterKey, input.adapterKey),
        eq(schema.syncPolicies.category, input.category),
        input.connectionId
          ? eq(schema.syncPolicies.connectionId, input.connectionId)
          : isNull(schema.syncPolicies.connectionId),
        input.appCredentialId
          ? eq(schema.syncPolicies.appCredentialId, input.appCredentialId)
          : isNull(schema.syncPolicies.appCredentialId),
      ),
    });
    return (row?.direction as SyncDirection) ?? "disabled";
  }

  async setPolicyDirection(input: {
    userId: string;
    adapterKey: string;
    connectionId?: string | null;
    appCredentialId?: string | null;
    category: SyncCategory;
    direction: SyncDirection;
  }) {
    const connectionId = input.connectionId ?? null;
    const appCredentialId = input.appCredentialId ?? null;
    const existing = await this.db.query.syncPolicies.findFirst({
      where: and(
        eq(schema.syncPolicies.userId, input.userId),
        eq(schema.syncPolicies.adapterKey, input.adapterKey),
        eq(schema.syncPolicies.category, input.category),
        connectionId
          ? eq(schema.syncPolicies.connectionId, connectionId)
          : isNull(schema.syncPolicies.connectionId),
        appCredentialId
          ? eq(schema.syncPolicies.appCredentialId, appCredentialId)
          : isNull(schema.syncPolicies.appCredentialId),
      ),
    });
    if (existing) {
      const [updated] = await this.db
        .update(schema.syncPolicies)
        .set({ direction: input.direction, updatedAt: new Date() })
        .where(eq(schema.syncPolicies.id, existing.id))
        .returning();
      return updated!;
    }
    const [created] = await this.db
      .insert(schema.syncPolicies)
      .values({
        id: generateId(),
        userId: input.userId,
        adapterKey: input.adapterKey,
        connectionId,
        appCredentialId,
        category: input.category,
        direction: input.direction,
        updatedAt: new Date(),
      })
      .returning();
    return created!;
  }

  /**
   * Authoritative inbound sync entrypoint.
   * Respects policy direction, tombstones, clock skew, and NEVER creates
   * fabricated reading/listening/watching sessions.
   */
  async ingestExternalProgress(input: {
    userId: string;
    adapterKey: string;
    connectionId: string | null;
    appCredentialId: string | null;
    workType: string;
    workId: string;
    representationId: string | null;
    externalEventId: string;
    locator: CanonicalLocator;
    nativeProvenance: NativeLocatorProvenance;
    mappingQuality: MappingQuality;
    clientObservedAt?: string;
    sourceApp?: string;
    enforcePolicy?: boolean;
  }) {
    if (input.enforcePolicy !== false) {
      const dir = await this.getPolicyDirection({
        userId: input.userId,
        adapterKey: input.adapterKey,
        connectionId: input.connectionId,
        appCredentialId: input.appCredentialId,
        category: "progress",
      });
      if (dir !== "import_only" && dir !== "bidirectional") {
        return { outcome: "skipped_policy" as const };
      }
    }

    const tombstoned = await this.isRecordTombstoned({
      userId: input.userId,
      recordKind: "progress",
      sourceType: input.adapterKey,
      connectionId: input.connectionId,
      externalRecordId: input.externalEventId,
    });
    if (tombstoned) {
      return { outcome: "skipped_tombstone" as const };
    }

    const result = await this.progressService.recordProgress(
      input.userId,
      {
        workType: input.workType,
        workId: input.workId,
        representationId: input.representationId,
        locator: input.locator,
        nativeProvenance: input.nativeProvenance,
        mappingQuality: input.mappingQuality,
        clientUpdatedAt: input.clientObservedAt,
        sourceType: input.adapterKey,
        sourceApp: input.sourceApp,
        idempotencyKey: `${input.adapterKey}:${input.connectionId ?? input.appCredentialId ?? "default"}:${input.externalEventId}`,
      },
      {
        connectionId: input.connectionId ?? input.appCredentialId,
        externalEventId: input.externalEventId,
        checkPreference: false,
      },
    );

    if (result.outcome === "stale" || result.outcome === "conflicted") {
      await this.db.insert(schema.syncConflicts).values({
        id: generateId(),
        userId: input.userId,
        adapterKey: input.adapterKey,
        connectionId: input.connectionId ?? input.appCredentialId,
        workType: input.workType,
        workId: input.workId,
        representationId: input.representationId,
        occurrenceId: result.occurrenceId,
        serverSnapshotJson: result.progress.locatorJson,
        externalSnapshotJson: input.locator as unknown as Record<
          string,
          unknown
        >,
        reason:
          result.outcome === "stale"
            ? "incoming_stale_or_approximate"
            : "concurrent_revision_conflict",
        status: "open",
        detectedAt: new Date(),
      });
    }

    return result;
  }

  async listOpenConflicts(userId: string) {
    return this.db
      .select()
      .from(schema.syncConflicts)
      .where(
        and(
          eq(schema.syncConflicts.userId, userId),
          eq(schema.syncConflicts.status, "open"),
        ),
      )
      .orderBy(desc(schema.syncConflicts.detectedAt));
  }

  async resolveConflict(
    userId: string,
    conflictId: string,
    resolution:
      | "resolved_server"
      | "resolved_external"
      | "kept_both"
      | "new_occurrence"
      | "dismissed",
  ) {
    const conflict = await this.db.query.syncConflicts.findFirst({
      where: and(
        eq(schema.syncConflicts.id, conflictId),
        eq(schema.syncConflicts.userId, userId),
      ),
    });
    if (!conflict) throw new NotFoundError("Sync conflict not found");

    const now = new Date();
    if (resolution === "resolved_external") {
      await this.progressService.recordProgress(
        userId,
        {
          workType: conflict.workType,
          workId: conflict.workId,
          representationId: conflict.representationId,
          locator: conflict.externalSnapshotJson as unknown as CanonicalLocator,
          mappingQuality: "user_confirmed",
          sourceType: conflict.adapterKey,
        },
        {
          connectionId: conflict.connectionId,
          checkPreference: false,
        },
      );
    } else if (resolution === "new_occurrence") {
      await this.progressService.startRepeatOccurrence(userId, {
        workType: conflict.workType,
        workId: conflict.workId,
      });
    }

    const [updated] = await this.db
      .update(schema.syncConflicts)
      .set({ status: resolution, resolvedAt: now })
      .where(eq(schema.syncConflicts.id, conflictId))
      .returning();

    return updated!;
  }
}

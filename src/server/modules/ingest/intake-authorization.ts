import { DEFAULT_ENABLED_MODULES } from "../../../shared/media-modules.js";
import { eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { AuthorizationService } from "../authorization/service.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import { ForbiddenError } from "../../../shared/errors.js";
import type pg from "pg";
import { libraryFormatModule } from "../../../shared/media-formats.js";

export async function lockIntakeAuthorization(
  client: pg.PoolClient,
  itemId: string,
  depth = 0,
) {
  if (depth > 2) throw new ForbiddenError("Derived source nesting limit");
  const item = (
    await client.query("SELECT * FROM ingest_items WHERE id=$1", [itemId])
  ).rows[0];
  if (!item?.policy_snapshot?.authorization) return;
  await client.query("SELECT pg_advisory_xact_lock_shared(1178949965)");
  const module = item.policy_snapshot.module;
  const mediaModule = ["movies", "tv"].includes(module)
    ? "video"
    : module === "podcasts"
      ? "audiobooks"
      : module === "ttrpg"
        ? "books"
        : module;
  const enabled =
    (
      await client.query(
        "SELECT value FROM system_settings WHERE key='modules.enabled' FOR SHARE",
      )
    ).rows[0]?.value?.enabled ?? DEFAULT_ENABLED_MODULES;
  if (mediaModule && !enabled.includes(mediaModule))
    throw new ForbiddenError("Module is disabled");
  const mounts = (
    await client.query(
      "SELECT processing_enabled FROM storage_locations WHERE id=ANY($1::uuid[]) FOR SHARE",
      [
        [
          item.source_storage_location_id,
          item.policy_snapshot.destinationStorageId,
          item.policy_snapshot.derivativeStorageId,
        ].filter(Boolean),
      ],
    )
  ).rows;
  if (mounts.some((m) => !m.processing_enabled))
    throw new ForbiddenError("Mount processing is disabled");
  const authorization = item.policy_snapshot.authorization;
  if (item.source_kind === "derived") {
    const parent = (
      await client.query("SELECT * FROM ingest_items WHERE id=$1 FOR SHARE", [
        item.parent_item_id,
      ])
    ).rows[0];
    if (
      !parent ||
      parent.submitted_by_user_id !== item.submitted_by_user_id ||
      parent.target_library_id !== item.target_library_id ||
      authorization.parentItemId !== parent.id ||
      authorization.sourceArtifactId !== item.source_artifact_id
    )
      throw new ForbiddenError("Derived source authorization revoked");
    const artifact = await client.query(
      "SELECT id FROM ingestion_artifacts WHERE id=$1 AND item_id=$2 AND storage_id=$3 AND relative_path=$4 AND (lifecycle='verified' OR (lifecycle='retired' AND $5)) AND (owner='temporary' OR (owner IN ('managed','external') AND evidence->>'reprocessingFileId'=$6)) FOR SHARE",
      [
        item.source_artifact_id,
        parent.id,
        item.source_storage_location_id,
        item.source_path,
        item.publication_state === "published" && item.status === "completed",
        parent.file_id,
      ],
    );
    if (!artifact.rowCount)
      throw new ForbiddenError("Derived source ownership revoked");
    await lockIntakeAuthorization(client, parent.id, depth + 1);
  } else if (
    authorization.rootId &&
    authorization.rootId !== item.source_ingest_root_id
  )
    throw new ForbiddenError("Watched intake authorization revoked");
  const permission = await client.query(
    `SELECT u.id,l.content_type,l.intended_domain FROM users u JOIN user_roles ur ON ur.user_id=u.id
   JOIN role_permissions rp ON rp.role_id=ur.role_id JOIN permissions p ON p.id=rp.permission_id
   JOIN libraries l ON l.id=$2 JOIN storage_locations s ON s.id=l.storage_location_id
   WHERE u.id=$1 AND u.disabled_at IS NULL AND p.key='ingest.write' AND l.enabled=true
   AND (s.kind='managed' OR ($4 AND s.id=$5 AND s.kind IN ('external','read_only')) OR
     ($6 AND EXISTS(SELECT 1 FROM storage_locations d WHERE d.id=$7 AND d.kind='managed'
       AND l.organization_policy->>'derivativeStorageLocationId'=d.id::text)))
   AND l.content_type::text=$3
   FOR SHARE OF u,ur,rp,p,l,s`,
    [
      item.submitted_by_user_id,
      item.target_library_id,
      ["audiobooks", "podcasts"].includes(item.policy_snapshot.module)
        ? "audiobook"
        : item.policy_snapshot.module === "music"
          ? "music"
          : ["movies", "tv"].includes(item.policy_snapshot.module)
            ? item.policy_snapshot.module
            : "book",
      item.policy_snapshot.storageMode === "reference",
      item.source_storage_location_id,
      item.source_kind === "derived" &&
        item.policy_snapshot.storageMode === "managed",
      item.policy_snapshot.destinationStorageId ?? null,
    ],
  );
  if (!permission.rowCount)
    throw new ForbiddenError("Intake authorization revoked");
  if (item.policy_snapshot.storageMode === "managed") {
    const allowed = await client.query(
      `SELECT d.id FROM libraries l JOIN storage_locations d ON d.id=$2
      WHERE l.id=$1 AND d.kind='managed' AND coalesce((d.operations->>'write')::boolean,true)
      AND (l.storage_location_id=d.id OR EXISTS(SELECT 1 FROM library_storage_locations a WHERE a.library_id=l.id AND a.storage_location_id=d.id)
        OR (l.organization_policy->>'derivativeStorageLocationId'=d.id::text AND $3))
      FOR SHARE OF l,d`,
      [
        item.target_library_id,
        item.policy_snapshot.destinationStorageId,
        item.source_kind === "derived",
      ],
    );
    if (!allowed.rowCount)
      throw new ForbiddenError("Destination authorization revoked");
  }
  if (
    item.policy_snapshot.storageMode === "reference" &&
    item.policy_snapshot.derivativeStorageId
  ) {
    const derivative = await client.query(
      "SELECT d.id FROM libraries l JOIN storage_locations d ON d.id=$2 WHERE l.id=$1 AND d.kind='managed' AND coalesce((d.operations->>'write')::boolean,true) AND l.organization_policy->>'derivativeStorageLocationId'=d.id::text FOR SHARE OF l,d",
      [item.target_library_id, item.policy_snapshot.derivativeStorageId],
    );
    if (!derivative.rowCount)
      throw new ForbiddenError(
        "Managed derivative storage authorization revoked",
      );
  }
  if (
    item.policy_snapshot.eligibilityModule &&
    libraryFormatModule({
      contentType: permission.rows[0].content_type,
      intendedDomain: permission.rows[0].intended_domain,
    }) !== item.policy_snapshot.eligibilityModule
  )
    throw new ForbiddenError("Intake module authorization revoked");
  if (item.source_ingest_root_id) {
    const root = await client.query(
      "SELECT id FROM ingest_roots WHERE id=$1 AND enabled AND owner_user_id=$2 AND default_library_id=$3 AND storage_location_id=$4 FOR SHARE",
      [
        item.source_ingest_root_id,
        item.submitted_by_user_id,
        item.target_library_id,
        item.source_storage_location_id,
      ],
    );
    if (!root.rowCount)
      throw new ForbiddenError("Watched intake authorization revoked");
  }
}

// Libraries currently describe shared configured destinations; holdings remain
// private user memberships. Never infer a watched publication owner from an admin.
export async function authorizeIntake(
  db: Database,
  ownerId: string | null,
  libraryId: string | null,
) {
  if (!ownerId || !libraryId)
    throw new ForbiddenError("Explicit intake owner and destination required");
  const owner = await db.query.users.findFirst({
    where: eq(schema.users.id, ownerId),
  });
  if (!owner || owner.disabledAt)
    throw new ForbiddenError("Active intake owner required");
  const permissions = await new AuthorizationService(db).loadUserPermissions(
    ownerId,
  );
  if (!permissions.has(PERMISSIONS.INGEST_WRITE))
    throw new ForbiddenError("Intake owner no longer has import permission");
  const library = await db.query.libraries.findFirst({
    where: eq(schema.libraries.id, libraryId),
  });
  if (
    !library?.enabled ||
    !["book", "audiobook", "music", "movies", "tv"].includes(
      library.contentType ?? "",
    ) ||
    !library.storageLocationId
  )
    throw new ForbiddenError("Eligible destination required");
  const destination = await db.query.storageLocations.findFirst({
    where: eq(schema.storageLocations.id, library.storageLocationId),
  });
  if (
    !destination ||
    !destination.processingEnabled ||
    !destination.operations.write
  )
    throw new ForbiddenError("Enabled destination storage required");
  return library;
}

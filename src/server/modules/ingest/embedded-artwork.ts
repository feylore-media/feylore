import type pg from "pg";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { groupBinding } from "./group-service.js";
import { ingestionGroupDefinition } from "../../../shared/ingestion-groups.js";
import { normalizeRelativePath } from "../../security/paths.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";
const key = (name: string) =>
  normalizeRelativePath(name).normalize("NFC").toLowerCase();
export async function registerEmbeddedArtwork(
  client: pg.PoolClient,
  itemId: string,
  artifactId: string,
  refs: {
    workType: "album" | "audiobook" | "podcast_episode";
    workId: string;
    expressionId: string;
    manifestationId: string;
    representationId: string;
  },
  artists: string[],
) {
  if (artists.some((artist) => artist.length > 200))
    throw new ValidationError(
      "Embedded artwork artist metadata exceeds the supported length",
    );
  const table =
      refs.workType === "album"
        ? "albums"
        : refs.workType === "podcast_episode"
          ? "podcast_episodes"
          : "audiobooks",
    module =
      refs.workType === "album"
        ? "music"
        : refs.workType === "podcast_episode"
          ? "podcasts"
          : "audiobooks";
  const canonical = (
    await client.query(
      `SELECT title,cover_file_id FROM ${table} WHERE id=$1 FOR SHARE`,
      [refs.workId],
    )
  ).rows[0];
  if (!canonical) throw new NotFoundError("Artwork canonical subject missing");
  if (
    canonical.cover_file_id ||
    (
      await client.query(
        "SELECT 1 FROM field_overrides WHERE subject_type=$1 AND subject_id=$2 AND field IN ('coverFileId','cover_file_id','cover') LIMIT 1",
        [refs.workType, refs.workId],
      )
    ).rowCount
  )
    return { outcome: "skipped", reason: "existing_or_protected_cover" };
  let group = await groupBinding(client, itemId);
  if (group?.definition.members.some((m) => m.role === "artwork"))
    return { outcome: "skipped", reason: "declared_artwork_preferred" };
  const parent = (
    await client.query("SELECT * FROM ingest_items WHERE id=$1 FOR UPDATE", [
      itemId,
    ])
  ).rows[0];
  const artifact = (
    await client.query(
      "SELECT * FROM ingestion_artifacts WHERE id=$1 AND item_id=$2 AND lifecycle='verified' AND owner='temporary' FOR SHARE",
      [artifactId, itemId],
    )
  ).rows[0];
  if (!artifact?.checksum || artifact.size > 8 * 1024 * 1024)
    throw new ValidationError("Owned embedded artwork missing");
  const name = `embedded-cover-${itemId}.${path.posix.extname(artifact.relative_path).slice(1)}`;
  const member = { name, role: "artwork" as const, required: false };
  if (group?.definition.members.length === 128)
    return { outcome: "unavailable", reason: "group_member_limit" };
  if (!group) {
    const id = randomUUID(),
      definition = ingestionGroupDefinition.parse({
        key: "source",
        module,
        ...(refs.workType === "podcast_episode"
          ? {
              podcast: {
                showTitle: (
                  await client.query(
                    "SELECT sh.title FROM podcast_shows sh JOIN podcast_episodes ep ON ep.show_id=sh.id WHERE ep.id=$1",
                    [refs.workId],
                  )
                ).rows[0].title,
              },
            }
          : {}),
        title: canonical.title,
        artists,
        members: [
          { name: parent.original_filename, role: "content", required: true },
          member,
        ],
      });
    await client.query(
      "INSERT INTO ingestion_groups(id,batch_id,kind,owner_id,library_id,module,source_scope,group_key,title,definition,state,work_id,expression_id,manifestation_id,representation_id) VALUES($1,$2,$3,$4,$5,$3,$6,'source',$7,$8,'publishing',$9,$10,$11,$12)",
      [
        id,
        parent.batch_id,
        module,
        parent.submitted_by_user_id,
        parent.target_library_id,
        "embedded:" + itemId,
        canonical.title,
        definition,
        refs.workId,
        refs.expressionId,
        refs.manifestationId,
        refs.workType === "album" ? null : refs.representationId,
      ],
    );
    await client.query(
      "INSERT INTO ingestion_group_members(group_id,item_id,position,member_key,role) VALUES($1,$2,0,$3,'content')",
      [id, itemId, key(parent.original_filename)],
    );
    group = (await groupBinding(client, itemId))!;
  } else {
    const definition = ingestionGroupDefinition.parse({
      ...group.definition,
      members: [...group.definition.members, member],
    });
    await client.query(
      "UPDATE ingestion_groups SET definition=$2,revision=revision+1,state='publishing',updated_at=now() WHERE id=$1",
      [group.id, definition],
    );
    group = { ...group, definition };
  }
  const child = randomUUID(),
    policy = {
      ...parent.policy_snapshot,
      storageMode: "managed",
      destinationStorageId:
        parent.policy_snapshot.storageMode === "reference"
          ? parent.policy_snapshot.derivativeStorageId
          : parent.policy_snapshot.destinationStorageId,
      hashEnabled: true,
      retainOriginal: true,
      retirement: "preserve",
      sourceRetention: { mode: "preserve" },
      authorization: {
        ...parent.policy_snapshot.authorization,
        parentItemId: itemId,
        sourceArtifactId: artifact.id,
      },
    };
  const inserted = (
    await client.query(
      `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,source_checksum,source_size,original_filename,submitted_by_user_id,target_library_id,parent_item_id,source_artifact_id,batch_id,policy_snapshot,status)
      VALUES($1,'derived',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'queued') ON CONFLICT(source_identity) DO NOTHING RETURNING id`,
      [
        child,
        "artifact:" + artifact.id,
        artifact.relative_path,
        artifact.storage_id,
        artifact.checksum,
        artifact.size,
        name,
        parent.submitted_by_user_id,
        parent.target_library_id,
        itemId,
        artifact.id,
        parent.batch_id,
        policy,
      ],
    )
  ).rows[0];
  const id =
    inserted?.id ??
    (
      await client.query(
        "SELECT id FROM ingest_items WHERE source_artifact_id=$1",
        [artifact.id],
      )
    ).rows[0]?.id;
  await client.query(
    "INSERT INTO ingestion_group_members(group_id,item_id,position,member_key,role) VALUES($1,$2,$3,$4,'artwork') ON CONFLICT(group_id,item_id) DO NOTHING",
    [group.id, id, group.definition.members.length - 1, key(name)],
  );
  return { outcome: "pending", itemId: id, artifactId };
}

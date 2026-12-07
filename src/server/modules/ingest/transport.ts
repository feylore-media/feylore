import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { Database } from "../../db/client.js";
import type { StorageAdapter } from "../storage/adapter.js";
import {
  eligibleFormat,
  formatCandidate,
  type FormatModule,
} from "../../../shared/media-formats.js";
import { ingestionGroupDefinition } from "../../../shared/ingestion-groups.js";
import { IngestionGroupService } from "./group-service.js";
import { ArchiveSafetyError } from "./archive.js";
import { lockIntakeAuthorization } from "./intake-authorization.js";
import { IngestFileLifecycle } from "./file-lifecycle.js";
import { executionScope } from "../../db/execution-fence.js";
import { normalizeRelativePath } from "../../security/paths.js";
import type { CapabilityRegistry } from "./capability-registry.js";
import {
  discoverAutomaticGroup,
  probeGroupingMetadata,
} from "./automatic-groups.js";

interface TransportMember {
  name: string;
  memberKey?: string;
  artifactId: string;
  groupId?: string;
  position?: number;
  role?: string;
  disc?: number;
  track?: number;
}

/** Transport contents become ordinary durable items, never a second pipeline. */
export class IngestionTransportService {
  constructor(private readonly db: Database) {}

  async prepare(
    parentId: string,
    directory: string,
    staging: StorageAdapter,
    module: FormatModule,
    capabilities?: CapabilityRegistry,
  ) {
    const parent = (
      await this.db.$client.query("SELECT * FROM ingest_items WHERE id=$1", [
        parentId,
      ])
    ).rows[0];
    const artifacts = (
      await this.db.$client.query(
        "SELECT * FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'extract:%' AND lifecycle='verified' ORDER BY relative_path LIMIT 100001",
        [parentId],
      )
    ).rows;
    const members: TransportMember[] = [],
      excluded: { name: string; reason: string }[] = [];
    const assigned = new Set<string>();
    const local = (r: { relative_path: string }) =>
      path.posix.relative(directory, r.relative_path);
    const key = (name: string) => name.normalize("NFC").toLowerCase();
    // Explicit manifests provide identity; directory adjacency only locates the
    // declaration. Every referenced entry must already have owned ZIP evidence.
    for (const artifact of artifacts.filter(
      (a) => path.posix.basename(a.relative_path) === "feylore-ingest.json",
    )) {
      const stat = await staging.stat(artifact.relative_path);
      if (stat.size > 65536)
        throw new ArchiveSafetyError("Group manifest size limit");
      const definition = ingestionGroupDefinition.parse(
        JSON.parse(
          await fs.readFile(
            await staging.resolve(artifact.relative_path),
            "utf8",
          ),
        ),
      );
      if (definition.module !== module)
        throw new ArchiveSafetyError("Transport group module mismatch");
      const scope = path.posix.dirname(local(artifact));
      const names = definition.members.map((m) =>
        path.posix.join(scope, m.name),
      );
      if (
        definition.members.some(
          (m) =>
            m.name.includes("\\") || normalizeRelativePath(m.name) !== m.name,
        )
      )
        throw new ArchiveSafetyError(
          "Transport group members require canonical relative names",
        );
      if (
        definition.members.some(
          (m, i) =>
            m.required &&
            !artifacts.some((a) => key(local(a)) === key(names[i])),
        )
      )
        throw new ArchiveSafetyError("Required transport member missing");
      const groupId = await new IngestionGroupService(this.db).define(
        parent.submitted_by_user_id,
        parent.target_library_id,
        `transport:${parentId}:${scope}`,
        definition,
      );
      for (const [position, m] of definition.members.entries()) {
        const found = artifacts.find(
          (a) => key(local(a)) === key(names[position]),
        );
        if (!found) continue;
        if (assigned.has(found.id))
          throw new ArchiveSafetyError("Overlapping transport groups");
        assigned.add(found.id);
        members.push({
          name: local(found),
          memberKey: m.name,
          artifactId: found.id,
          groupId,
          position,
          role: m.role,
          disc: m.disc,
          track: m.track,
        });
      }
    }
    if (
      capabilities &&
      parent.policy_snapshot?.processing?.automaticGrouping !== false
    ) {
      const owned = new Set(artifacts.map((a) => a.relative_path));
      const candidates = artifacts.filter(
        (a) =>
          !assigned.has(a.id) &&
          formatCandidate(local(a)) &&
          formatCandidate(local(a))!.role !== "transport",
      );
      if (candidates.length > 128)
        throw new ArchiveSafetyError(
          "Transport automatic grouping candidate limit; split the archive",
        );
      for (const artifact of candidates) {
        if (assigned.has(artifact.id)) continue;
        const plan = await discoverAutomaticGroup({
          adapter: staging,
          module,
          relativePath: artifact.relative_path,
          boundary: directory,
          allowed: async (relative) =>
            owned.has(relative) ||
            artifacts.some((a) => a.relative_path.startsWith(relative + "/")),
          probe: (relative, filename) =>
            probeGroupingMetadata(
              capabilities,
              staging,
              relative,
              filename,
              module,
            ),
        });
        if (!plan || "review" in plan) {
          if (plan && "review" in plan) {
            assigned.add(artifact.id);
            excluded.push({
              name: local(artifact),
              reason: "automatic_grouping:" + plan.review,
            });
          }
          continue;
        }
        const groupId = await new IngestionGroupService(this.db).define(
          parent.submitted_by_user_id,
          parent.target_library_id,
          `transport:${parentId}:${path.posix.relative(directory, plan.scope) || "."}`,
          plan.definition,
          true,
        );
        const stored = await new IngestionGroupService(this.db).read(
          groupId,
          parent.submitted_by_user_id,
        );
        for (const [position, m] of (
          stored.definition as typeof plan.definition
        ).members.entries()) {
          const found = artifacts.find(
            (a) =>
              key(a.relative_path) === key(path.posix.join(plan.scope, m.name)),
          );
          if (!found || assigned.has(found.id)) continue;
          assigned.add(found.id);
          members.push({
            name: local(found),
            memberKey: m.name,
            artifactId: found.id,
            groupId,
            position,
            role: m.role,
            disc: m.disc,
            track: m.track,
          });
        }
      }
    }
    for (const artifact of artifacts) {
      if (assigned.has(artifact.id)) continue;
      const name = local(artifact),
        candidate = formatCandidate(name);
      if (eligibleFormat(name, module))
        members.push({ name, artifactId: artifact.id });
      else
        excluded.push({
          name,
          reason:
            path.posix.basename(name) === "feylore-ingest.json"
              ? "group_declaration"
              : candidate?.role === "media"
                ? "module_ineligible"
                : candidate?.role === "transport"
                  ? "nested_transport_forbidden"
                  : candidate
                    ? "unassociated_companion"
                    : "unknown_format",
        });
    }
    if (!members.length)
      throw new ArchiveSafetyError("Transport contains no eligible media");
    if (members.length > 128)
      throw new ArchiveSafetyError("Transport media member limit");
    return { members, excluded, artifactIds: artifacts.map((a) => a.id) };
  }

  async publish(
    parentId: string,
    plan: { members: TransportMember[] },
    checkpoint: Record<string, unknown>,
  ) {
    const execution = executionScope.getStore();
    if (!execution)
      throw new Error("Transport publication requires execution ownership");
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      await lockIntakeAuthorization(client, parentId);
      const parent = (
        await client.query(
          "SELECT * FROM ingest_items WHERE id=$1 FOR UPDATE",
          [parentId],
        )
      ).rows[0];
      const children: string[] = [];
      for (const member of plan.members) {
        const a = (
          await client.query(
            "SELECT * FROM ingestion_artifacts WHERE id=$1 AND item_id=$2 AND lifecycle='verified' AND owner='temporary' FOR SHARE",
            [member.artifactId, parentId],
          )
        ).rows[0];
        if (!a || !a.checksum || !a.evidence?.ino)
          throw new Error("Owned transport source missing");
        // Filesystem verification stays mandatory even when the extraction
        // checkpoint survived a restart. Publication never trusts a pathname.
        const loc = (
          await client.query(
            "SELECT * FROM storage_locations WHERE id=$1 FOR SHARE",
            [a.storage_id],
          )
        ).rows[0];
        const { StorageAdapter } = await import("../storage/adapter.js");
        const adapter = new StorageAdapter({
          id: loc.id,
          name: loc.name,
          kind: loc.kind,
          rootPath: loc.root_path,
        });
        const full = await adapter.resolve(a.relative_path),
          stat = await fs.lstat(full);
        if (
          !stat.isFile() ||
          String(stat.ino) !== a.evidence.ino ||
          String(stat.dev) !== a.evidence.dev ||
          stat.birthtimeMs !== a.evidence.birthtimeMs
        )
          throw new Error("Transport artifact identity changed");
        await new IngestFileLifecycle().verifySource(
          adapter,
          a.relative_path,
          Number(a.size),
          a.checksum,
        );
        const g = member.groupId
          ? (
              await client.query(
                "SELECT * FROM ingestion_groups WHERE id=$1 AND owner_id=$2 AND library_id=$3 FOR UPDATE",
                [
                  member.groupId,
                  parent.submitted_by_user_id,
                  parent.target_library_id,
                ],
              )
            ).rows[0]
          : null;
        if (member.groupId && !g)
          throw new Error("Transport group authorization changed");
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
              parentItemId: parentId,
              sourceArtifactId: a.id,
            },
          };
        const inserted = (
          await client.query(
            `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,source_checksum,source_size,original_filename,submitted_by_user_id,target_library_id,parent_item_id,source_artifact_id,batch_id,policy_snapshot,status)
          VALUES($1,'derived',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'queued') ON CONFLICT(source_identity) DO NOTHING RETURNING id`,
            [
              child,
              "artifact:" + a.id,
              a.relative_path,
              a.storage_id,
              a.checksum,
              a.size,
              path.posix.basename(member.name),
              parent.submitted_by_user_id,
              parent.target_library_id,
              parentId,
              a.id,
              g?.batch_id ?? parent.batch_id,
              policy,
            ],
          )
        ).rows[0];
        const id =
          inserted?.id ??
          (
            await client.query(
              "SELECT id FROM ingest_items WHERE source_artifact_id=$1",
              [a.id],
            )
          ).rows[0]?.id;
        if (!id) throw new Error("Transport child registration failed");
        children.push(id);
        if (g)
          await client.query(
            "INSERT INTO ingestion_group_members(group_id,item_id,position,member_key,role,disc_number,track_number) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(group_id,item_id) DO NOTHING",
            [
              g.id,
              id,
              member.position,
              (member.memberKey ?? path.posix.basename(member.name))
                .normalize("NFC")
                .toLowerCase(),
              member.role,
              member.disc ?? null,
              member.track ?? null,
            ],
          );
      }
      for (const groupId of [
        ...new Set(plan.members.map((m) => m.groupId).filter(Boolean)),
      ]) {
        await client.query(
          "UPDATE ingestion_groups SET state='ready',updated_at=now() WHERE id=$1 AND work_id IS NULL",
          [groupId],
        );
      }
      const result = {
        childIds: children,
        reason: "transport_dispatched",
        canonicalPublication: false,
      };
      await client.query(
        "UPDATE ingestion_stage_attempts SET outcome='completed',checkpoint=$3,finished_at=now() WHERE item_id=$1 AND execution_id=$2 AND stage='publication' AND outcome='running'",
        [parentId, execution.attemptId, { ...checkpoint, result }],
      );
      await client.query(
        "UPDATE ingest_items SET status='completed',execution_state='settled',progress=100,completed_at=now() WHERE id=$1",
        [parentId],
      );
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

import { randomUUID } from "node:crypto";
import path from "node:path";
import fs from "node:fs/promises";
import type pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../../db/schema.js";
import { IngestItemService } from "./item-service.js";
import type { Database } from "../../db/client.js";
import {
  ingestionGroupDefinition,
  type GroupDefinition,
} from "../../../shared/ingestion-groups.js";
import {
  eligibleFormat,
  formatCandidate,
  libraryFormatModule,
} from "../../../shared/media-formats.js";
import { normalizeRelativePath } from "../../security/paths.js";
import { authorizeIntake } from "./intake-authorization.js";
import { StorageAdapter } from "../storage/adapter.js";
import {
  NotFoundError,
  ForbiddenError,
  ConflictError,
  ValidationError,
} from "../../../shared/errors.js";

export interface GroupBinding {
  id: string;
  owner_id: string;
  library_id: string;
  module:
    | "books"
    | "comics"
    | "audiobooks"
    | "music"
    | "movies"
    | "tv"
    | "podcasts"
    | "ttrpg";
  title: string;
  definition: GroupDefinition;
  revision: number;
  state: string;
  work_id: string | null;
  expression_id: string | null;
  manifestation_id: string | null;
  representation_id: string | null;
  role:
    | "content"
    | "artwork"
    | "metadata"
    | "grouping"
    | "playlist"
    | "subtitle"
    | "show-artwork"
    | "asset";
  position: number;
  disc_number: number | null;
  track_number: number | null;
}
export async function groupBinding(
  client: Pick<pg.Pool, "query"> | pg.PoolClient,
  itemId: string,
): Promise<GroupBinding | undefined> {
  return (
    await client.query(
      `SELECT g.*,m.role,m.position,m.disc_number,m.track_number FROM ingestion_groups g JOIN ingestion_group_members m ON m.group_id=g.id WHERE m.item_id=$1 AND g.module IS NOT NULL`,
      [itemId],
    )
  ).rows[0];
}
const key = (name: string) =>
  normalizeRelativePath(name).normalize("NFC").toLowerCase();

export class IngestionGroupService {
  constructor(private readonly db: Database) {}
  async retry(id: string, owner: string) {
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      await this.retryInTransaction(client, id, owner);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return this.read(id, owner);
  }

  async retryInTransaction(client: pg.PoolClient, id: string, owner: string) {
    await client.query("SELECT pg_advisory_xact_lock(1178949965)");
    const group = (
      await client.query(
        "SELECT * FROM ingestion_groups WHERE id=$1 AND owner_id=$2 FOR UPDATE",
        [id, owner],
      )
    ).rows[0];
    if (!group) throw new NotFoundError("Ingestion group not accessible");
    const transactionDb = drizzle(client, { schema }) as unknown as Database;
    await authorizeIntake(transactionDb, owner, group.library_id);
    if (
      (
        await client.query(
          "SELECT 1 FROM job_runs j JOIN ingestion_group_members m ON m.item_id=j.correlation_id WHERE m.group_id=$1 AND j.type='ingest.process' AND j.status='running' AND j.lease_until>clock_timestamp() LIMIT 1",
          [id],
        )
      ).rowCount
    )
      throw new ConflictError("Group execution is still active");
    const members = (
      await client.query(
        "SELECT i.* FROM ingest_items i JOIN ingestion_group_members m ON m.item_id=i.id WHERE m.group_id=$1 ORDER BY m.position LIMIT 129 FOR UPDATE OF i",
        [id],
      )
    ).rows;
    const items = new IngestItemService(transactionDb);
    for (const member of members)
      if (member.publication_state !== "published")
        await items.retry(member.id);
    const present = new Set(
      (
        await client.query(
          "SELECT member_key FROM ingestion_group_members WHERE group_id=$1",
          [id],
        )
      ).rows.map((member) => member.member_key),
    );
    const ready = (group.definition as GroupDefinition).members.every(
      (member) => !member.required || present.has(key(member.name)),
    );
    const state = ready
      ? group.work_id
        ? "publishing"
        : "ready"
      : "collecting";
    await client.query(
      "UPDATE ingestion_groups SET state=$2,updated_at=now() WHERE id=$1",
      [id, state],
    );
    return { state };
  }
  async read(id: string, owner: string) {
    const row = (
      await this.db.$client.query(
        "SELECT * FROM ingestion_groups WHERE id=$1 AND owner_id=$2",
        [id, owner],
      )
    ).rows[0];
    if (!row) throw new NotFoundError("Ingestion group not accessible");
    const members = (
      await this.db.$client.query(
        "SELECT i.id,m.member_key,m.position,m.role,m.disc_number,m.track_number,i.execution_state,i.publication_state,i.terminal_state,i.error FROM ingestion_group_members m JOIN ingest_items i ON i.id=m.item_id WHERE m.group_id=$1 ORDER BY m.position LIMIT 129",
        [id],
      )
    ).rows;
    return {
      ...row,
      members,
      progress: {
        observed: members.length,
        published: members.filter((m) => m.publication_state === "published")
          .length,
        attention: members.filter(
          (m) => m.terminal_state && m.terminal_state !== "duplicate",
        ).length,
      },
    };
  }
  async define(
    owner: string,
    libraryId: string,
    scope: string,
    input: GroupDefinition,
    trustedInference = false,
  ) {
    let definition = ingestionGroupDefinition.parse(input);
    if (!trustedInference) delete definition.inference;
    if (
      ["books", "comics", "podcasts", "ttrpg"].includes(definition.module) &&
      definition.members.filter((m) => m.role === "content").length !== 1
    )
      throw new ValidationError(
        "This module groups one episode or publication with companions, not a whole collection",
      );
    if (definition.module === "podcasts" && !definition.podcast?.showTitle)
      throw new ValidationError("Podcast group requires show identity");
    if (
      definition.module === "tv" &&
      (!definition.video?.showTitle ||
        definition.video.seasonNumber === undefined ||
        !definition.video.episodeNumbers)
    )
      throw new ValidationError(
        "TV groups describe one independently publishable episode or multi-episode file, not a season or series",
      );
    const library = await authorizeIntake(this.db, owner, libraryId);
    if (libraryFormatModule(library) !== definition.module)
      throw new ValidationError("Group destination module mismatch");
    const names = new Set<string>();
    for (const member of definition.members) {
      const k = key(member.name);
      if (names.has(k))
        throw new ValidationError("Ambiguous group member names");
      names.add(k);
      const format = formatCandidate(member.name);
      if (
        member.role === "content"
          ? !eligibleFormat(member.name, definition.module)
          : member.role === "asset"
            ? definition.module !== "ttrpg" ||
              !(
                eligibleFormat(member.name, "ttrpg") ||
                format?.role === "artwork"
              )
            : member.role === "show-artwork"
              ? definition.module !== "podcasts" || format?.role !== "artwork"
              : !format || format.role !== member.role
      )
        throw new ValidationError("Ineligible group member format or role");
    }
    if (!definition.members.some((m) => m.role === "content" && m.required))
      throw new ValidationError("A required primary member is needed");
    const prior = (
      await this.db.$client.query(
        "SELECT id FROM ingestion_groups WHERE owner_id=$1 AND library_id=$2 AND module=$3 AND source_scope=$4 AND group_key=$5",
        [owner, libraryId, definition.module, scope, definition.key],
      )
    ).rows[0]?.id;
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      if (prior)
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
          ["ingestion-group:" + prior],
        );
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      const existing = (
        await client.query(
          "SELECT * FROM ingestion_groups WHERE owner_id=$1 AND library_id=$2 AND module=$3 AND source_scope=$4 AND group_key=$5 FOR UPDATE",
          [owner, libraryId, definition.module, scope, definition.key],
        )
      ).rows[0];
      if (existing) {
        const old = ingestionGroupDefinition.parse(existing.definition);
        if (old.inference && definition.inference)
          definition = ingestionGroupDefinition.parse({
            ...old,
            members: [
              ...old.members,
              ...definition.members.filter(
                (m) => !old.members.some((p) => key(p.name) === key(m.name)),
              ),
            ],
          });
        if (
          old.title !== definition.title ||
          old.publication !== definition.publication ||
          JSON.stringify(old.artists) !== JSON.stringify(definition.artists) ||
          JSON.stringify(old.video) !== JSON.stringify(definition.video) ||
          JSON.stringify(old.podcast) !== JSON.stringify(definition.podcast) ||
          JSON.stringify(old.ttrpg) !== JSON.stringify(definition.ttrpg) ||
          old.members.some(
            (member, i) =>
              JSON.stringify(member) !== JSON.stringify(definition.members[i]),
          )
        )
          throw new ConflictError(
            "Existing group members and identity cannot be replaced implicitly",
          );
        if (JSON.stringify(old) !== JSON.stringify(definition)) {
          const present = new Set(
            (
              await client.query(
                "SELECT member_key FROM ingestion_group_members WHERE group_id=$1",
                [existing.id],
              )
            ).rows.map((r) => r.member_key),
          );
          const missing = definition.members.some(
            (m) => m.required && !present.has(key(m.name)),
          );
          await client.query(
            "UPDATE ingestion_groups SET definition=$2,revision=revision+1,state=$3,updated_at=now() WHERE id=$1",
            [
              existing.id,
              definition,
              existing.state === "needs-review"
                ? existing.state
                : missing
                  ? "collecting"
                  : existing.state,
            ],
          );
        }
        await client.query("COMMIT");
        return existing.id as string;
      }
      const id = randomUUID(),
        batch = randomUUID();
      await client.query(
        "INSERT INTO ingestion_batches(id,owner_id,discovery_closed) VALUES($1,$2,true)",
        [batch, owner],
      );
      await client.query(
        "INSERT INTO ingestion_groups(id,batch_id,kind,owner_id,library_id,module,source_scope,group_key,title,definition) VALUES($1,$2,$3,$4,$5,$3,$6,$7,$8,$9)",
        [
          id,
          batch,
          definition.module,
          owner,
          libraryId,
          scope,
          definition.key,
          definition.title,
          definition,
        ],
      );
      await client.query("COMMIT");
      return id;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async attach(id: string, itemId: string, owner: string, name: string) {
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        ["ingestion-group:" + id],
      );
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      const g = (
        await client.query(
          "SELECT * FROM ingestion_groups WHERE id=$1 AND owner_id=$2 FOR UPDATE",
          [id, owner],
        )
      ).rows[0];
      const item = (
        await client.query(
          "SELECT * FROM ingest_items WHERE id=$1 FOR UPDATE",
          [itemId],
        )
      ).rows[0];
      if (
        !g ||
        !item ||
        item.submitted_by_user_id !== owner ||
        item.target_library_id !== g.library_id
      )
        throw new ForbiddenError(
          "Group member ownership or destination mismatch",
        );
      const previous = (
        await client.query(
          "SELECT group_id,member_key FROM ingestion_group_members WHERE item_id=$1",
          [itemId],
        )
      ).rows[0];
      if (
        previous &&
        (previous.group_id !== id || previous.member_key !== key(name))
      )
        throw new ConflictError(
          "An existing member cannot be regrouped implicitly",
        );
      const library = (
        await client.query(
          "SELECT content_type,intended_domain FROM libraries WHERE id=$1 FOR SHARE",
          [g.library_id],
        )
      ).rows[0];
      if (
        !library ||
        libraryFormatModule({
          contentType: library.content_type,
          intendedDomain: library.intended_domain,
        }) !== g.module
      )
        throw new ForbiddenError("Group module authorization changed");
      const definition = g.definition as GroupDefinition,
        position = definition.members.findIndex(
          (m) => key(m.name) === key(name),
        ),
        member = definition.members[position];
      if (!member)
        throw new ForbiddenError("Source is not declared in the group policy");
      const old = (
        await client.query(
          "SELECT * FROM ingestion_group_members WHERE group_id=$1 AND member_key=$2",
          [id, key(name)],
        )
      ).rows[0];
      if (old && old.item_id !== itemId)
        throw new ConflictError(
          "Changed source requires explicit group review",
        );
      if (
        !old &&
        (item.publication_state !== "unpublished" ||
          (
            await client.query(
              "SELECT 1 FROM job_runs WHERE type='ingest.process' AND correlation_id=$1 LIMIT 1",
              [itemId],
            )
          ).rowCount)
      )
        throw new ConflictError("Cannot regroup dispatched or published input");
      await client.query(
        "INSERT INTO ingestion_group_members(group_id,item_id,position,member_key,role,disc_number,track_number) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(group_id,item_id) DO NOTHING",
        [
          id,
          itemId,
          position,
          key(name),
          member.role,
          member.disc ?? null,
          member.track ?? null,
        ],
      );
      if (!item.batch_id)
        await client.query("UPDATE ingest_items SET batch_id=$2 WHERE id=$1", [
          itemId,
          g.batch_id,
        ]);
      const present = new Set(
        (
          await client.query(
            "SELECT member_key FROM ingestion_group_members WHERE group_id=$1",
            [id],
          )
        ).rows.map((r) => r.member_key),
      );
      const ready = definition.members
        .filter((m) => m.required)
        .every((m) => present.has(key(m.name)));
      const pending = (
        await client.query(
          "SELECT 1 FROM ingestion_group_members m JOIN ingest_items i ON i.id=m.item_id WHERE m.group_id=$1 AND i.publication_state<>'published' LIMIT 1",
          [id],
        )
      ).rowCount;
      await client.query(
        "UPDATE ingestion_groups SET state=$2,updated_at=now() WHERE id=$1",
        [
          id,
          g.state === "needs-review"
            ? g.state
            : ready
              ? g.work_id
                ? pending
                  ? "publishing"
                  : "published"
                : "ready"
              : "collecting",
        ],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

/** Resolve explicit declarations first; inference must never replace their scope. */
export async function watchedGroup(
  adapter: StorageAdapter,
  relativePath: string,
) {
  let directory = path.posix.dirname(normalizeRelativePath(relativePath));
  let found:
    | { definition: GroupDefinition; scope: string; memberName: string }
    | undefined;
  for (let depth = 0; depth < 32; depth++) {
    const manifest = path.posix.join(directory, "feylore-ingest.json");
    let handle;
    try {
      handle = await fs.open(await adapter.resolve(manifest), "r");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (handle)
      try {
        const buffer = Buffer.alloc(65537),
          { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        if (bytesRead > 65536)
          throw new ValidationError("Group manifest size limit");
        const definition = ingestionGroupDefinition.parse(
          JSON.parse(buffer.subarray(0, bytesRead).toString("utf8")),
        );
        delete definition.inference;
        for (const member of definition.members) {
          key(member.name);
          if (member.name.includes("\\"))
            throw new ValidationError(
              "Group names require canonical relative paths",
            );
        }
        const memberName = path.posix.relative(directory, relativePath);
        if (definition.members.some((m) => key(m.name) === key(memberName))) {
          if (found)
            throw new ConflictError(
              "Overlapping group declarations require review",
            );
          found = { definition, scope: directory, memberName };
        }
      } finally {
        await handle.close();
      }
    if (directory === ".") return found;
    directory = path.posix.dirname(directory);
  }
  throw new ValidationError("Group declaration discovery depth limit");
}

import type { AppContext } from "../../context.js";
import { executionScope } from "../../db/execution-fence.js";
import { MaintenanceReporting } from "./maintenance-reporting.js";
import type { MaintenanceScope } from "../../../shared/maintenance.js";
import { AuthorizationService } from "../authorization/service.js";

import { identityLock } from "../ingest/identity.js";

export function maintenanceIndexers(ctx: AppContext) {
  return [
    {
      type: "book",
      table: "books",
      module: "books",
      index: (id: string) => ctx.books.indexBook(id),
    },
    {
      type: "audiobook",
      table: "audiobooks",
      module: "audiobooks",
      index: (id: string) => ctx.audiobooks.indexAudiobook(id),
    },
    {
      type: "album",
      table: "albums",
      module: "music",
      index: (id: string) => ctx.music.indexAlbum(id),
    },
    {
      type: "track",
      table: "music_tracks",
      module: "music",
      index: (id: string) => ctx.music.indexTrack(id),
    },
    {
      type: "artist",
      table: "music_artists",
      module: "music",
      index: (id: string) => ctx.music.indexArtist(id),
    },
    {
      type: "movie",
      table: "movies",
      module: "video",
      index: (id: string) => ctx.movies.indexMovie(id),
    },
    {
      type: "show",
      table: "tv_shows",
      module: "video",
      index: (id: string) => ctx.tv.indexShow(id),
    },
    {
      type: "tv_episode",
      table: "tv_episodes",
      module: "video",
      index: (id: string) => ctx.tv.indexEpisode(id),
    },
    {
      type: "podcast",
      table: "podcast_shows",
      module: "audiobooks",
      index: (id: string) => ctx.podcasts.indexShow(id),
    },
  ];
}
export class LibraryMaintenance {
  readonly report: MaintenanceReporting;
  constructor(private ctx: AppContext) {
    this.report = new MaintenanceReporting(ctx.db);
  }
  async search(scope: MaintenanceScope, signal: AbortSignal) {
    let cp = await this.report.checkpoint();
    for (const entry of maintenanceIndexers(this.ctx)) {
      if (scope.entityType && entry.type !== scope.entityType) continue;
      if (
        !(await this.ctx.systemSettings.getEnabledModules()).includes(
          entry.module as never,
        )
      )
        continue;
      if (
        cp.completedTypes &&
        Array.isArray(cp.completedTypes) &&
        cp.completedTypes.includes(entry.type)
      )
        continue;
      let cursor =
        cp.type === entry.type && typeof cp.cursor === "string"
          ? cp.cursor
          : "";
      const sourceUpdated = (
        await this.ctx.db.$client.query(
          "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name='updated_at'",
          [entry.table],
        )
      ).rowCount;
      const freshness = sourceUpdated ? "d.indexed_at>=w.updated_at" : "true";
      const pending = `($2::bool OR NOT EXISTS(SELECT 1 FROM search_documents d WHERE d.entity_type=$3 AND d.entity_id=w.id::text AND ${freshness}))`;
      const total = Number(
        (
          await this.ctx.db.$client.query(
            `SELECT count(*) count FROM ${entry.table} w WHERE ${pending.replaceAll("$2", "$1").replaceAll("$3", "$2")}`,
            [scope.full, entry.type],
          )
        ).rows[0].count,
      );
      let processed = Number(cp.processed ?? 0);
      for (;;) {
        const rows = await this.ctx.db.$client.query(
          `SELECT id FROM ${entry.table} w WHERE id::text>$1 AND ${pending} ORDER BY id::text LIMIT 128`,
          [cursor, scope.full, entry.type],
        );
        if (!rows.rowCount) break;
        for (const row of rows.rows) {
          signal.throwIfAborted();
          await entry.index(row.id);
          cursor = row.id;
          processed++;
          cp = { ...cp, type: entry.type, cursor, processed };
          await this.report.save(cp, { examined: 1, updated: 1 });
          await this.ctx.db.$client.query(
            "UPDATE job_runs SET progress=$2 WHERE id=$1",
            [
              executionScope.getStore()!.runId,
              Math.min(99, Math.floor((processed / Math.max(total, 1)) * 100)),
            ],
          );
        }
      }
      // Removing a search-only document with an absent canonical target is deterministic.
      let deleted: number;
      do {
        signal.throwIfAborted();
        const result = await this.ctx.db.$client.query(
          `DELETE FROM search_documents WHERE id IN(SELECT d.id FROM search_documents d WHERE entity_type=$1 AND NOT EXISTS(SELECT 1 FROM ${entry.table} w WHERE w.id::text=d.entity_id) LIMIT 128)`,
          [entry.type],
        );
        deleted = result.rowCount ?? 0;
        await this.report.save(cp, { examined: deleted, updated: deleted });
      } while (deleted === 128);
      cp = {
        completedTypes: [
          ...(Array.isArray(cp.completedTypes) ? cp.completedTypes : []),
          entry.type,
        ],
      };
      await this.report.save(cp);
    }
    await this.ctx.db.$client.query(
      "UPDATE job_runs SET progress=100 WHERE id=$1",
      [executionScope.getStore()!.runId],
    );
  }
  async consistency(signal: AbortSignal) {
    let cp = await this.report.checkpoint();
    const checks = [
      {
        key: "representation_without_files",
        sql: "SELECT r.id::text id,'representation' kind FROM representations r WHERE NOT EXISTS(SELECT 1 FROM representation_files f WHERE f.representation_id=r.id)",
      },
      {
        key: "orphan_file_record",
        sql: "SELECT f.id::text id,'file' kind FROM files f WHERE NOT EXISTS(SELECT 1 FROM representation_files r WHERE r.file_id=f.id) AND NOT EXISTS(SELECT 1 FROM ingestion_artifacts a WHERE a.storage_id=f.storage_location_id AND a.relative_path=f.relative_path AND a.lifecycle<>'retired') AND f.media_type NOT LIKE 'image/%'",
      },
      ...maintenanceIndexers(this.ctx)
        .filter((e) =>
          ["book", "audiobook", "album", "movie", "tv_episode"].includes(
            e.type,
          ),
        )
        .map((e) => ({
          key: `orphan_${e.type}_membership`,
          sql: `SELECT (lm.user_id::text||':'||lm.target_type||':'||lm.target_id) id,'library_membership' kind FROM library_memberships lm WHERE target_type='${e.type}' AND NOT EXISTS(SELECT 1 FROM ${e.table} w WHERE w.id::text=lm.target_id)`,
        })),
    ];
    for (let i = Number(cp.check ?? 0); i < checks.length; i++) {
      const check = checks[i];
      let cursor = i === Number(cp.check ?? 0) ? String(cp.cursor ?? "") : "";
      for (;;) {
        const rows = await this.ctx.db.$client.query(
          `SELECT * FROM (${check.sql}) findings WHERE id>$1 ORDER BY id LIMIT 128`,
          [cursor],
        );
        if (!rows.rowCount) break;
        for (const row of rows.rows) {
          signal.throwIfAborted();
          await this.report.finding(
            `${check.key}:${row.id}`,
            check.key,
            row.kind,
            row.id,
          );
          cursor = row.id;
          cp = { check: i, cursor };
          await this.report.save(cp, { examined: 1 });
        }
      }
      cp = { check: i + 1 };
      await this.report.save(cp);
    }
  }
  async duplicates(signal: AbortSignal) {
    // Existing canonical identity vocabulary is reused; possible matches are review-only.
    const cp = await this.report.checkpoint();
    let cursor = String(cp.cursor ?? "");
    for (;;) {
      const rows = await this.ctx.db.$client.query(
        "SELECT b.id,b.title,coalesce((SELECT jsonb_agg(a.name ORDER BY a.name) FROM book_authors a WHERE a.book_id=b.id),'[]') authors FROM books b WHERE b.id>$1 ORDER BY b.id LIMIT 128",
        [cursor],
      );
      if (!rows.rowCount) break;
      for (const row of rows.rows) {
        signal.throwIfAborted();
        const key = identityLock(null, {
          title: row.title,
          authors: row.authors,
        });
        const duplicate = await this.ctx.db.$client.query(
          "SELECT b.id,b.title,coalesce((SELECT jsonb_agg(a.name ORDER BY a.name) FROM book_authors a WHERE a.book_id=b.id),'[]') authors FROM books b WHERE lower(trim(title))=lower(trim($1)) AND b.id<>$2 LIMIT 101",
          [row.title, row.id],
        );
        if (
          duplicate.rows.some(
            (other) =>
              identityLock(null, {
                title: other.title,
                authors: other.authors,
              }) === key,
          )
        )
          await this.report.finding(key, "probable_duplicate", "book", row.id);
        cursor = row.id;
        await this.report.save({ cursor }, { examined: 1 });
      }
    }
  }
  async users(scope: MaintenanceScope, signal: AbortSignal) {
    let cp = await this.report.checkpoint(),
      cursor = String(cp.cursor ?? "");
    for (;;) {
      const rows = await this.ctx.db.$client.query(
        "SELECT id FROM users WHERE disabled_at IS NULL AND ($1::uuid IS NULL OR id=$1) AND id::text>$2 ORDER BY id::text LIMIT 32",
        [scope.userId ?? null, cursor],
      );
      if (!rows.rowCount) break;
      for (const user of rows.rows) {
        signal.throwIfAborted();
        const permissions = await new AuthorizationService(
            this.ctx.db,
          ).loadUserPermissions(user.id),
          actor = { id: user.id, permissions };
        // Evaluate with the user's current grants, never an administrator impersonation.
        let goalCursor = "";
        for (;;) {
          const goals = await this.ctx.db.$client.query(
            "SELECT id FROM goals WHERE user_id=$1 AND id::text>$2 ORDER BY id::text LIMIT 64",
            [user.id, goalCursor],
          );
          if (!goals.rowCount) break;
          for (const row of goals.rows) {
            signal.throwIfAborted();
            try {
              const goal = await this.ctx.goals.getGoal(row.id);
              await this.ctx.goals.evaluateProgress(
                this.ctx.goals.toPublic(goal),
              );
            } catch {
              await this.report.finding(
                row.id,
                "goal_reconciliation_failed",
                "goal",
                row.id,
              );
            }
            goalCursor = row.id;
          }
        }
        if (await this.ctx.challenges.isEnabled()) {
          let challengeCursor = "";
          for (;;) {
            const joined = await this.ctx.db.$client.query(
              "SELECT challenge_id id FROM challenge_participants WHERE user_id=$1 AND challenge_id::text>$2 ORDER BY challenge_id::text LIMIT 64",
              [user.id, challengeCursor],
            );
            if (!joined.rowCount) break;
            for (const row of joined.rows) {
              signal.throwIfAborted();
              try {
                await this.ctx.challenges.evaluateViewerProgress(
                  actor as never,
                  row.id,
                );
              } catch {
                await this.report.finding(
                  row.id,
                  "challenge_reconciliation_unavailable",
                  "challenge",
                  row.id,
                );
              }
              challengeCursor = row.id;
            }
          }
        }

        cursor = user.id;
        cp = { cursor };
        await this.report.save(cp, { examined: 1, updated: 1 });
      }
    }
  }
}

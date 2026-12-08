import type { AppContext } from "../../context.js";
import { MaintenanceReporting } from "../jobs/maintenance-reporting.js";
import type { MaintenanceScope } from "../../../shared/maintenance.js";
import { datasetConfigSchema } from "../../../shared/metadata-datasets.js";

export class MetadataMaintenance {
  readonly report: MaintenanceReporting;
  constructor(private ctx: AppContext) {
    this.report = new MaintenanceReporting(ctx.db);
  }
  async aliases(scope: MaintenanceScope, signal: AbortSignal) {
    const kinds = [
      {
        type: "book",
        table: "book_genres",
        key: "book_id",
        field: "genres",
        module: "books",
        set: (id: string, names: string[]) =>
          this.ctx.books.setGenres(id, names),
        index: (id: string) => this.ctx.books.indexBook(id),
      },
      {
        type: "book",
        table: "book_tags",
        key: "book_id",
        field: "tags",
        module: "books",
        set: (id: string, names: string[]) => this.ctx.books.setTags(id, names),
        index: (id: string) => this.ctx.books.indexBook(id),
      },
      {
        type: "audiobook",
        table: "audiobook_genres",
        key: "audiobook_id",
        field: "genres",
        module: "audiobooks",
        set: (id: string, names: string[]) =>
          this.ctx.audiobooks.setGenres(id, names),
        index: (id: string) => this.ctx.audiobooks.indexAudiobook(id),
      },
      {
        type: "album",
        table: "album_genres",
        key: "album_id",
        field: "genres",
        module: "music",
        set: (id: string, names: string[]) =>
          this.ctx.music.setAlbumGenres(id, names),
        index: (id: string) => this.ctx.music.indexAlbum(id),
      },
      {
        type: "movie",
        table: "movie_genres",
        key: "movie_id",
        field: "genres",
        module: "video",
        set: (id: string, names: string[]) =>
          this.ctx.movies.setGenres(id, names),
        index: (id: string) => this.ctx.movies.indexMovie(id),
      },
      {
        type: "show",
        table: "tv_genres",
        key: "show_id",
        field: "genres",
        module: "video",
        set: (id: string, names: string[]) => this.ctx.tv.setGenres(id, names),
        index: (id: string) => this.ctx.tv.indexShow(id),
      },
    ];
    let cp = await this.report.checkpoint();
    for (let i = Number(cp.kind ?? 0); i < kinds.length; i++) {
      const kind = kinds[i];
      if (scope.entityType && scope.entityType !== kind.type) continue;
      if (
        !(await this.ctx.systemSettings.getEnabledModules()).includes(
          kind.module as never,
        )
      )
        continue;
      let cursor = i === Number(cp.kind ?? 0) ? String(cp.cursor ?? "") : "";
      for (;;) {
        const rows = await this.ctx.db.$client.query(
          `SELECT DISTINCT ${kind.key}::text id FROM ${kind.table} WHERE ${kind.key}::text>$1 ORDER BY id LIMIT 128`,
          [cursor],
        );
        if (!rows.rowCount) break;
        for (const row of rows.rows) {
          signal.throwIfAborted();
          let updated = 0,
            skipped = 0;
          await this.ctx.metadata.withSubjectWrite(
            kind.type,
            row.id,
            async () => {
              if (
                (await this.ctx.metadata.getOverrides(kind.type, row.id)).some(
                  (o) => o.field === kind.field,
                )
              ) {
                skipped++;
                return;
              }
              const names = (
                await this.ctx.db.$client.query(
                  `SELECT name FROM ${kind.table} WHERE ${kind.key}=$1 ORDER BY name`,
                  [row.id],
                )
              ).rows.map((r) => r.name as string);
              const next =
                kind.field === "tags"
                  ? await this.ctx.metadataFormatting.resolveTags(names)
                  : await this.ctx.metadataFormatting.resolveGenres(names);
              if (JSON.stringify([...next].sort()) !== JSON.stringify(names)) {
                // Only replace the relationship vocabulary. Existing provenance and all other fields stay intact.
                await kind.set(row.id, next);
                await kind.index(row.id);
                updated++;
              } else skipped++;
            },
          );
          cursor = row.id;
          cp = { kind: i, cursor };
          await this.report.save(cp, { examined: 1, updated, skipped });
        }
      }
      cp = { kind: i + 1 };
      await this.report.save(cp);
    }
  }
  async providersAndDatasets(scope: MaintenanceScope, signal: AbortSignal) {
    const db = this.ctx.db.$client;
    await this.ctx.metadataRegistry.infrastructure!.cleanup();
    const providers = this.ctx.metadataRegistry.list();
    for (const registration of providers) {
      const provider = this.ctx.metadataRegistry.get(registration.key)!;
      const modules = await this.ctx.systemSettings.getEnabledModules();
      if (
        !provider.descriptor.mediaModules.some((module) =>
          modules.includes(module),
        )
      )
        continue;
      signal.throwIfAborted();
      if (scope.provider && provider.key !== scope.provider) continue;
      // Inspect durable budget/circuit state. Recovery is a normal protected request after cooldown, never a probe storm.
      const control = (
        await db.query(
          "SELECT * FROM metadata_provider_control WHERE upstream_id=$1",
          [provider.plugin.upstreamId],
        )
      ).rows[0];
      if (
        control &&
        (Number(control.failures) > 0 ||
          control.retry_at > new Date() ||
          control.circuit_until > new Date())
      )
        await this.report.finding(
          provider.key,
          "provider_recovery_pending",
          "provider",
          provider.key,
        );
      for (const dataset of provider.datasets ?? []) {
        if (scope.dataset && dataset.id !== scope.dataset) continue;
        const row = (
          await this.ctx.metadataRegistry.datasets!.list(provider.key)
        ).find((r) => r.id === dataset.id);
        if (!row) continue;
        const datasetId = `${provider.key}.${dataset.id}`;
        const config = datasetConfigSchema.parse(row.configuration);
        if (config.updatePolicy === "manual") {
          await this.report.save(await this.report.checkpoint(), {
            examined: 1,
            skipped: 1,
          });
          continue;
        }
        const actor = config.updateActorUserId;
        if (!actor) {
          await this.report.finding(
            datasetId,
            "dataset_update_actor_required",
            "dataset",
            datasetId,
          );
          continue;
        }
        try {
          await this.ctx.metadataRegistry.datasets!.authorize(actor);
          const release = await this.ctx.metadataRegistry.datasets!.check(
            provider.key,
            dataset.id,
            signal,
          );
          const active = row.versions.find((v) => v.id === row.activeVersion);
          if (active?.version !== release.version) {
            if (config.updatePolicy === "notify")
              await this.report.finding(
                `${datasetId}:${release.version}`,
                "dataset_update_available",
                "dataset",
                datasetId,
              );
            else {
              const existing = await db.query(
                "SELECT 1 FROM metadata_dataset_versions WHERE dataset_id=$1 AND version=$2 AND status IN ('queued','downloading','indexing','active') LIMIT 1",
                [datasetId, release.version],
              );
              if (!existing.rowCount) {
                const versionId =
                  await this.ctx.metadataRegistry.datasets!.prepare(
                    provider.key,
                    dataset.id,
                    { version: release.version, source: { kind: "download" } },
                  );
                const job = await this.ctx.jobs.enqueue(
                  "metadata.dataset.import",
                  { versionId, userId: actor },
                  { actorUserId: actor },
                );
                await this.ctx.metadataRegistry.datasets!.trackJob(
                  versionId,
                  job,
                );
              }
            }
          }
          await this.report.save(await this.report.checkpoint(), {
            examined: 1,
            updated: 1,
          });
        } catch {
          signal.throwIfAborted();
          await this.report.finding(
            datasetId,
            "dataset_update_failed",
            "dataset",
            datasetId,
          );
        }
      }
    }
    const failures = await db.query(
      "SELECT id,dataset_id FROM metadata_dataset_versions WHERE status='failed' ORDER BY updated_at DESC LIMIT 128",
    );
    for (const row of failures.rows)
      await this.report.finding(
        row.id,
        "dataset_import_failed",
        "dataset",
        row.dataset_id,
      );
    await scheduleImportDeferredRetries(this.ctx.db);
  }
  async activatedLocal(signal: AbortSignal) {
    const db = this.ctx.db.$client;
    const enabled = await this.ctx.systemSettings.getEnabledModules();
    const providers = this.ctx.metadataRegistry
      .list()
      .filter((registration) =>
        this.ctx.metadataRegistry
          .get(registration.key)
          ?.descriptor.mediaModules.some((module) => enabled.includes(module)),
      )
      .map((registration) => registration.key);
    if (!providers.length) return;
    for (;;) {
      const work = (
        await db.query(
          "SELECT * FROM metadata_dataset_activation_work WHERE completed_at IS NULL AND provider_key=ANY($1::text[]) ORDER BY version_id LIMIT 1",
          [providers],
        )
      ).rows[0];
      if (!work) break;
      const active = (
        await db.query(
          "SELECT 1 FROM metadata_datasets WHERE active_version=$1",
          [work.version_id],
        )
      ).rowCount;
      if (!active) {
        await db.query(
          "UPDATE metadata_dataset_activation_work SET completed_at=now() WHERE version_id=$1",
          [work.version_id],
        );
        continue;
      }
      const rows = await db.query(
        "SELECT subject_type,subject_id,module FROM metadata_enrichment_subjects WHERE (subject_type,subject_id)>($1,$2) AND state IN ('pending','failed','disabled') AND policy->>'effectiveMode'<>'embedded-only' AND NOT needs_apply ORDER BY subject_type,subject_id LIMIT 64",
        [work.cursor_type ?? "", work.cursor_id ?? ""],
      );
      if (!rows.rowCount) {
        await db.query(
          "UPDATE metadata_dataset_activation_work SET completed_at=now() WHERE version_id=$1",
          [work.version_id],
        );
        continue;
      }
      for (const row of rows.rows) {
        signal.throwIfAborted();
        const module =
          row.module === "movies" || row.module === "tv"
            ? "video"
            : row.module === "podcasts"
              ? "audiobooks"
              : row.module === "ttrpg"
                ? "books"
                : row.module;
        const applicable =
          enabled.includes(module) &&
          this.ctx.metadataRegistry
            .get(work.provider_key)
            ?.descriptor.mediaModules.includes(module);
        // The domain service rechecks owner access and overrides and forces the local-only lane.
        const outcome = applicable
          ? await this.ctx.metadata.enrichment!.processSubject(
              row.subject_type,
              row.subject_id,
              signal,
              false,
              new Set(),
              true,
            )
          : "unchanged";
        await db.query(
          "UPDATE metadata_dataset_activation_work SET cursor_type=$2,cursor_id=$3 WHERE version_id=$1",
          [work.version_id, row.subject_type, row.subject_id],
        );
        await this.report.save(
          { versionId: work.version_id },
          {
            examined: 1,
            updated: outcome === "completed" ? 1 : 0,
            skipped: applicable ? 0 : 1,
          },
        );
      }
    }
  }
}

export async function scheduleImportDeferredRetries(db: AppContext["db"]) {
  const client = await db.$client.connect();
  try {
    await client.query("BEGIN");
    const batches = await client.query(
      "SELECT id FROM ingestion_batches b WHERE discovery_closed AND deferred_retry_checked_at IS NULL AND NOT EXISTS(SELECT 1 FROM ingest_items i WHERE i.batch_id=b.id AND i.execution_state<>'settled') AND NOT EXISTS(SELECT 1 FROM ingest_items i JOIN metadata_enrichment_subjects s ON s.subject_type=i.work_type AND s.subject_id=i.work_id WHERE i.batch_id=b.id AND (s.needs_apply OR s.state='processing')) ORDER BY created_at LIMIT 32 FOR UPDATE SKIP LOCKED",
    );
    for (const batch of batches.rows) {
      // One end-of-import eligibility pass. No immediate remote dispatch or random-cycle reset.
      await client.query(
        "UPDATE metadata_enrichment_subjects s SET state='pending',eligible_at=greatest(eligible_at,now()+interval '31 minutes'),reason='end_of_import_retry' WHERE state='failed' AND attempts<3 AND reason IN ('provider_unavailable','processing_failed','optional_metadata') AND policy->>'effectiveMode' IN ('remote','deferred-remote') AND EXISTS(SELECT 1 FROM ingest_items i WHERE i.batch_id=$1 AND i.work_type=s.subject_type AND i.work_id=s.subject_id)",
        [batch.id],
      );
      await client.query(
        "UPDATE ingestion_batches SET deferred_retry_checked_at=now() WHERE id=$1",
        [batch.id],
      );
    }
    await client.query("COMMIT");
    return batches.rowCount ?? 0;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

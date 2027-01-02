import { randomInt, randomUUID } from "node:crypto";
import type { Database } from "../../db/client.js";
import { executionScope } from "../../db/execution-fence.js";
import type { MetadataService } from "./service.js";
import type { MetadataPolicyService } from "./policy.js";
import type { MetadataProviderRegistry } from "./registry.js";
import type { MetadataCanonicalService } from "./canonical.js";
import { MetadataProvenanceService } from "./provenance.js";
import {
  SubjectTaxonomyService,
  type SubjectCountryInput,
  type SubjectTermInput,
} from "./taxonomy-service.js";
import type { BooksService } from "../books/service.js";
import type { AudiobooksService } from "../audiobooks/service.js";
import type { MusicService } from "../music/service.js";
import type { MoviesService } from "../movies/service.js";
import type { TvService } from "../tv/service.js";
import type { PodcastsService } from "../podcasts/service.js";
import {
  ENRICHMENT_MODULES,
  enrichmentSettingsSchema,
  metadataModule,
  type EffectiveEnrichmentPolicy,
  type ModuleEnrichmentPolicy,
  type EnrichmentModule,
} from "../../../shared/metadata-enrichment.js";
import {
  CANONICAL_FIELD_IDS,
  getCanonicalFieldsForModule,
  type CanonicalFieldId,
} from "../../../shared/metadata-fields.js";
import type { MetadataLookupOutcome } from "../../../shared/metadata-contract/index.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import { resolveSourceCategory } from "./source-category.js";
import { resolveLanguage } from "../../../shared/metadata-formatting.js";

type CanonicalServices = {
  books: BooksService;
  audiobooks: AudiobooksService;
  music: MusicService;
  movies: MoviesService;
  tv: TvService;
  podcasts: PodcastsService;
  canonical: MetadataCanonicalService;
};
const present = (value: unknown) =>
  value !== null &&
  value !== undefined &&
  value !== "" &&
  (!Array.isArray(value) || value.length > 0);
const tables: Record<string, string> = {
  book: "books",
  audiobook: "audiobooks",
  album: "albums",
  movie: "movies",
  tv_episode: "tv_episodes",
  podcast_episode: "podcast_episodes",
};
export const enrichmentDelay = () => randomInt(31, 151) * 60_000;

/** Shared acquisition/reconciliation for stage 05 and canonical deferred subjects. */
export class MetadataEnrichmentService {
  constructor(
    private db: Database,
    private metadata: MetadataService,
    private policies: MetadataPolicyService,
    private registry: MetadataProviderRegistry,
    private canonical: CanonicalServices,
  ) {}

  async settings() {
    const row = (
      await this.db.$client.query(
        "SELECT value FROM system_settings WHERE key='metadata.enrichment' ",
      )
    ).rows[0];
    return enrichmentSettingsSchema.parse(row?.value ?? {});
  }
  async configure(input: unknown) {
    const value = enrichmentSettingsSchema.parse(input);
    for (const module of ENRICHMENT_MODULES) {
      const fields = new Set(
        getCanonicalFieldsForModule(metadataModule(module)).map(
          (field) => field.id,
        ),
      );
      if (
        [
          ...value.modules[module].requiredIdentity,
          ...value.modules[module].desiredFields,
        ].some((field) => !fields.has(field))
      )
        throw new ValidationError(
          "Enrichment field is not applicable to its module",
        );
    }
    await this.db.$client.query(
      "INSERT INTO system_settings(key,value) VALUES('metadata.enrichment',$1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      [JSON.stringify(value)],
    );
    if (value.enabled && !value.paused)
      await this.db.$client.query(
        "UPDATE metadata_enrichment_control SET next_run_at=coalesce(next_run_at,now()) WHERE id=true",
      );
    return value;
  }
  async intakePolicy(
    module: EnrichmentModule,
    scope: {
      userId: string | null;
      libraryId: string | null;
      rootId: string | null;
      batchId: string;
    },
    frozen?: ModuleEnrichmentPolicy,
  ): Promise<EffectiveEnrichmentPolicy> {
    const policy = frozen ?? (await this.settings()).modules[module];
    // Bound counting at the threshold. Watched arrivals form an observed one-hour
    // intake cohort; upload batches retain their explicit durable batch identity.
    const observed = (
      await this.db.$client.query(
        `SELECT count(*)::int AS count FROM (
           SELECT id FROM import_activity
           WHERE user_id IS NOT DISTINCT FROM $1::uuid
             AND created_at >= now() - interval '1 hour'
           LIMIT $2
         ) observed`,
        [scope.userId, policy.bulkThreshold],
      )
    ).rows[0].count;
    const bulk = observed >= policy.bulkThreshold;
    return {
      ...policy,
      version: 1,
      module,
      bulk,
      observedCount: observed,
      effectiveMode:
        bulk && ["remote", "deferred-remote"].includes(policy.mode)
          ? policy.bulkMode
          : policy.mode,
    };
  }
  async resolve(
    policy: EffectiveEnrichmentPolicy,
    embedded: Record<string, unknown>,
    subject?: { type: string; id: string; userId: string | null },
    remoteBlockedProviders: string[] = [],
    requester = subject?.userId,
  ) {
    const module = metadataModule(policy.module),
      mode = policy.effectiveMode;
    const hints: Record<string, unknown> = {
      ...Object.fromEntries(
        [
          "isbn10",
          "isbn13",
          "asin",
          "language",
          "format",
          "year",
          "musicbrainzReleaseId",
          "musicbrainzRecordingId",
          "releaseId",
          "recordingId",
          "artist",
        ]
          .filter((field) => present(embedded[field]))
          .map((field) => [field, embedded[field]]),
      ),
      title:
        policy.module === "music"
          ? (embedded.album ?? embedded.title)
          : embedded.title,
      author: (embedded.authors as string[] | undefined)?.[0],
    };
    if (typeof hints.language === "string")
      hints.language = resolveLanguage(hints.language, "locale");
    if (subject) {
      const manifestation = (
        await this.db.$client.query(
          "SELECT m.id FROM creative_work_manifestations m JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_type=$1 AND e.work_id=$2 ORDER BY m.id LIMIT 1",
          [subject.type, subject.id],
        )
      ).rows[0];
      if (manifestation)
        Object.assign(
          hints,
          await this.metadata.getEditionIdentifiers(manifestation.id),
        );
    }
    const matchingRules = await this.policies.getMatchingRules(module);
    const outcomes: MetadataLookupOutcome[] =
      mode === "embedded-only"
        ? []
        : await this.metadata.collectCandidates(module, {
            hints,
            matchingRules,
            userId: requester ?? undefined,
            subjectType:
              subject?.type ??
              {
                books: "book",
                comics: "book",
                ttrpg: "book",
                audiobooks: "audiobook",
                music: "album",
                movies: "movie",
                tv: "tv_episode",
                podcasts: "podcast_episode",
              }[policy.module],
            subjectId: subject?.id,
            priority: "bulk",
            signal: executionScope.getStore()?.controller.signal,
            retrievalPolicy:
              mode === "remote"
                ? "local-cache-remote"
                : mode === "deferred-remote"
                  ? "local-cache"
                  : mode,
            remoteBlockedProviders,
          });
    if (outcomes.some((outcome) => outcome.outcome === "cancelled"))
      throw new Error("Enrichment cancelled");
    for (const outcome of outcomes)
      if (
        remoteBlockedProviders.includes(outcome.providerKey) &&
        outcome.outcome === "unavailable" &&
        outcome.error?.reason === "policy"
      ) {
        outcome.error.reason = "cycle-backoff";
        outcome.error.retryable = true;
        const provider = this.registry.get(outcome.providerKey);
        const availability = provider
          ? await this.registry.infrastructure?.availability(provider)
          : null;
        const retryAt = Math.max(
          0,
          ...[availability?.retry_at, availability?.circuit_until]
            .filter(Boolean)
            .map((value) => new Date(value).getTime()),
        );
        if (retryAt) outcome.error.retryAt = new Date(retryAt).toISOString();
      }
    const sourcePayloads = new Map<string, Record<string, unknown>>([
      ["embedded.media", embedded],
    ]);
    for (const result of outcomes)
      if (result.result)
        sourcePayloads.set(result.providerKey, result.result.payload);
    const fieldPolicies = await this.policies.getFieldPriorities(module);
    for (const field of CANONICAL_FIELD_IDS)
      fieldPolicies.set(field, [
        ...(fieldPolicies.get(field) ?? []),
        "embedded.media",
      ]);
    const overrides = subject
      ? await this.metadata.getOverrides(subject.type, subject.id)
      : [];
    const overriddenFields = new Set(
      overrides.map((override) => override.field),
    );
    const result = await this.metadata.reconcileFields(
      {
        fieldPolicies,
        sourcePayloads,
        overriddenFields,
        matchingRules,
        subjectIdentifiers: {
          isbn13: typeof hints.isbn13 === "string" ? hints.isbn13 : undefined,
          isbn10: typeof hints.isbn10 === "string" ? hints.isbn10 : undefined,
          asin: typeof hints.asin === "string" ? hints.asin : undefined,
        },
        subjectEdition: {
          language:
            typeof hints.language === "string" ? hints.language : undefined,
          physicalFormat:
            typeof hints.format === "string" ? hints.format : undefined,
        },
      },
      subject ? { type: subject.type, id: subject.id } : undefined,
    );
    const values = { ...embedded, ...result.values };
    const missingIdentity = policy.requiredIdentity.filter(
      (field) => !present(values[field]) && !overriddenFields.has(field),
    );
    const missing = policy.desiredFields.filter(
      (field) => !present(values[field]) && !overriddenFields.has(field),
    );
    return {
      values,
      outcomes,
      providers: outcomes
        .filter((outcome) => outcome.result)
        .map((outcome) => ({ key: outcome.providerKey, ...outcome.result! })),
      reconciliation: result,
      missingIdentity,
      missing,
    };
  }

  async registerSubject(input: {
    subjectType: string;
    subjectId: string;
    module: EnrichmentModule;
    userId: string | null;
    embedded?: Record<string, unknown>;
    mode?: string;
    libraryId?: string | null;
    rootId?: string | null;
  }): Promise<EffectiveEnrichmentPolicy | undefined> {
    if (!tables[input.subjectType]) return undefined;
    const settings = await this.settings();
    const effectivePolicy = await this.intakePolicy(input.module, {
      userId: input.userId,
      libraryId: input.libraryId ?? null,
      rootId: input.rootId ?? null,
      batchId: randomUUID(),
    });
    if (
      input.mode &&
      [
        "embedded-only",
        "local-only",
        "local-cache",
        "deferred-remote",
        "remote",
      ].includes(input.mode)
    ) {
      effectivePolicy.effectiveMode =
        input.mode as EffectiveEnrichmentPolicy["effectiveMode"];
    }
    await this.db.$client.query(
      `INSERT INTO metadata_enrichment_subjects(subject_type,subject_id,module,requested_by,state,policy,embedded,evidence,needs_apply,reason)
       VALUES($1,$2,$3,$4,'pending',$5,$6,'{}',false,$7)
       ON CONFLICT(subject_type,subject_id) DO UPDATE SET
         policy=EXCLUDED.policy,
         embedded=CASE WHEN metadata_enrichment_subjects.embedded='{}'::jsonb THEN EXCLUDED.embedded ELSE metadata_enrichment_subjects.embedded END,
         updated_at=now()`,
      [
        input.subjectType,
        input.subjectId,
        input.module,
        input.userId,
        JSON.stringify(effectivePolicy),
        JSON.stringify(input.embedded ?? {}),
        settings.enabled ? "optional_metadata" : "enrichment_disabled",
      ],
    );
    return effectivePolicy;
  }

  async tick(manual = false) {
    const settings = await this.settings();
    if (!settings.enabled || settings.paused) return null;
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      const control = (
        await client.query(
          "SELECT *,clock_timestamp() now FROM metadata_enrichment_control WHERE id=true FOR UPDATE",
        )
      ).rows[0];
      if (control.run_id) {
        const job = (
          await client.query("SELECT status FROM job_runs WHERE id=$1", [
            control.run_id,
          ])
        ).rows[0];
        if (job && ["queued", "running"].includes(job.status)) {
          await client.query("COMMIT");
          return control.run_id as string;
        }
        await client.query(
          "UPDATE metadata_enrichment_control SET run_id=NULL,next_run_at=now()+$1*interval '1 millisecond' WHERE id=true",
          [enrichmentDelay()],
        );
        await client.query("COMMIT");
        return null;
      }
      if (!manual && control.next_run_at && control.next_run_at > control.now) {
        await client.query("COMMIT");
        return null;
      }
      const id = randomUUID();
      await client.query(
        "INSERT INTO job_runs(id,type,task_key,operation_key,singleton_key,resource,priority,payload) VALUES($1::uuid,'metadata.enrichment.cycle','metadata.enrichment.cycle',$2,'metadata.enrichment.cycle','metadata-enrichment','bulk','{}')",
        [id, id],
      );
      await client.query(
        "UPDATE metadata_enrichment_control SET run_id=$1 WHERE id=true",
        [id],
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
  async cycle(signal: AbortSignal) {
    const execution = executionScope.getStore();
    if (!execution) throw new Error("Shared execution ownership required");
    const lock = await this.db.$client.connect();
    const summary: Record<string, number> = {},
      blocked = new Set<string>();
    try {
      if (
        !(await lock.query("SELECT pg_try_advisory_lock(1178949975) AS locked"))
          .rows[0].locked
      )
        return;
      await this.db.$client.query(
        "UPDATE metadata_enrichment_control SET run_id=$1,last_started_at=now() WHERE id=true",
        [execution.runId],
      );
      await this.db.$client
        .query(`UPDATE metadata_enrichment_subjects SET state='pending',run_id=NULL,execution_id=NULL WHERE (subject_type,subject_id) IN
        (SELECT s.subject_type,s.subject_id FROM metadata_enrichment_subjects s WHERE state='processing' AND NOT EXISTS
        (SELECT 1 FROM job_runs j WHERE j.id=s.run_id AND j.execution_id=s.execution_id AND j.status='running' AND j.lease_until>now()) ORDER BY updated_at LIMIT 100)`);
      await this.db.$client.query(
        "UPDATE metadata_enrichment_subjects SET state='pending' WHERE (subject_type,subject_id) IN (SELECT subject_type,subject_id FROM metadata_enrichment_subjects WHERE state='disabled' AND reason='optional_metadata' ORDER BY created_at LIMIT 32)",
      );
      // Four oldest candidates per module, at most 32 subjects per cycle.
      const rows = (
        await this.db.$client.query(
          `SELECT * FROM (SELECT s.*,row_number() OVER(PARTITION BY s.module ORDER BY eligible_at,created_at,subject_id) AS rank
        FROM unnest($1::text[]) modules(module) CROSS JOIN (VALUES('pending'),('failed')) states(state)
        CROSS JOIN LATERAL (SELECT * FROM metadata_enrichment_subjects s WHERE s.module=modules.module AND s.state=states.state AND attempts<3 AND eligible_at<=now()
        ORDER BY eligible_at,created_at,subject_id LIMIT 4) s) eligible WHERE rank<=4 ORDER BY rank,eligible_at,module LIMIT 32`,
          [ENRICHMENT_MODULES],
        )
      ).rows;
      for (const row of rows) {
        signal.throwIfAborted();
        const settings = await this.settings();
        if (!settings.enabled || settings.paused) break;
        let result = row.needs_apply
          ? await this.processSubject(
              row.subject_type,
              row.subject_id,
              signal,
              false,
              blocked,
            )
          : "pending";
        if (result === "pending")
          result = await this.processSubject(
            row.subject_type,
            row.subject_id,
            signal,
            true,
            blocked,
          );
        summary[result] = (summary[result] ?? 0) + 1;
      }
      summary.blockedProviders = blocked.size;
      await this.db.$client.query(
        "UPDATE metadata_enrichment_control SET run_id=NULL,next_run_at=now()+$1*interval '1 millisecond',last_completed_at=now(),last_outcomes=$2 WHERE id=true AND run_id=$3",
        [enrichmentDelay(), JSON.stringify(summary), execution.runId],
      );
    } finally {
      await lock.query("SELECT pg_advisory_unlock(1178949975)").catch(() => {});
      lock.release();
    }
  }
  async processSubject(
    type: string,
    id: string,
    signal: AbortSignal,
    remote = false,
    blocked = new Set<string>(),
    localOnly = false,
  ) {
    const execution = executionScope.getStore();
    if (!execution) throw new Error("Shared execution ownership required");
    await this.db.$client.query(
      `UPDATE metadata_enrichment_subjects s SET state='pending',run_id=NULL,execution_id=NULL WHERE subject_type=$1 AND subject_id=$2 AND state='processing'
      AND NOT EXISTS(SELECT 1 FROM job_runs j WHERE j.id=s.run_id AND j.execution_id=s.execution_id AND j.status='running' AND j.lease_until>now())`,
      [type, id],
    );
    const row = (
      await this.db.$client.query(
        `UPDATE metadata_enrichment_subjects SET state='processing',run_id=$3,execution_id=$4,updated_at=now()
      WHERE subject_type=$1 AND subject_id=$2 AND (state IN ('pending','failed') OR ($5::bool AND state='disabled')) RETURNING *`,
        [type, id, execution.runId, execution.attemptId, localOnly],
      )
    ).rows[0];
    if (!row) return "unchanged";
    let resolvedResult: Awaited<
      ReturnType<MetadataEnrichmentService["resolve"]>
    > | null = null;
    try {
      signal.throwIfAborted();
      const current = await this.current(row);
      const policy = row.policy as EffectiveEnrichmentPolicy;
      remote =
        remote && ["remote", "deferred-remote"].includes(policy.effectiveMode);
      const overrides = await this.metadata.getOverrides(type, id),
        protectedFields = new Set(overrides.map((value) => value.field));
      const missing = policy.desiredFields.filter(
        (field) => !present(current[field]) && !protectedFields.has(field),
      );
      let result = row.needs_apply ? row.evidence : null;
      if (!result && !missing.length) {
        await this.setState(row, "completed", "sufficient_metadata", {});
        return "completed";
      }
      if (!result) {
        result = await this.resolve(
          {
            ...policy,
            effectiveMode: localOnly
              ? "local-only"
              : remote
                ? "remote"
                : policy.effectiveMode,
          },
          { ...row.embedded, ...current },
          { type, id, userId: row.requested_by },
          [...blocked],
        );
        resolvedResult = result;
      }
      for (const outcome of result.outcomes as MetadataLookupOutcome[])
        if (
          outcome.outcome === "failed" ||
          (outcome.outcome === "unavailable" &&
            !["policy", "local-miss"].includes(outcome.error?.reason ?? ""))
        )
          blocked.add(outcome.providerKey);
      return await this.metadata.withSubjectWrite(type, id, async () => {
        await this.current(row); // Recheck authorization after provider I/O.
        await this.apply(row, result);
        const currentValues = await this.current(row),
          protectedNow = new Set(
            (await this.metadata.getOverrides(type, id)).map(
              (value) => value.field,
            ),
          );
        const effectiveValues = { ...result.values, ...currentValues };
        const missingNow = policy.desiredFields.filter(
          (field) =>
            !present(effectiveValues[field]) && !protectedNow.has(field),
        );
        const failures = result.outcomes.some(
          (outcome: MetadataLookupOutcome) =>
            ["failed", "unavailable"].includes(outcome.outcome) &&
            !["policy", "local-miss"].includes(outcome.error?.reason ?? ""),
        );
        const settings = await this.settings();
        const followup =
          (!remote || row.needs_apply) &&
          missingNow.length > 0 &&
          policy.effectiveMode === "deferred-remote" &&
          result.outcomes.some((outcome: MetadataLookupOutcome) =>
            ["unavailable", "failed"].includes(outcome.outcome),
          );
        const successful = result.outcomes.some(
          (outcome: MetadataLookupOutcome) =>
            ["completed", "no-match"].includes(outcome.outcome),
        );
        const state =
          localOnly &&
          missingNow.length &&
          ["remote", "deferred-remote"].includes(policy.effectiveMode)
            ? "pending"
            : policy.effectiveMode === "embedded-only" && !remote
              ? "not_required"
              : result.missingIdentity.length
                ? "failed"
                : failures && missingNow.length
                  ? "failed"
                  : followup
                    ? settings.enabled
                      ? "pending"
                      : "disabled"
                    : missingNow.length && !successful
                      ? "disabled"
                      : "completed";
        await this.setState(
          row,
          state,
          result.missingIdentity.length
            ? "identity_review"
            : followup
              ? "optional_metadata"
              : failures
                ? "provider_unavailable"
                : missingNow.length && !successful
                  ? "no_applicable_provider"
                  : missingNow.length
                    ? "no_match"
                    : "sufficient_metadata",
          result.outcomes,
          remote &&
            !row.needs_apply &&
            result.outcomes.some(
              (outcome: MetadataLookupOutcome) =>
                outcome.outcome === "completed" ||
                outcome.outcome === "no-match" ||
                outcome.outcome === "failed",
            ),
        );
        return state;
      });
    } catch (error) {
      signal.throwIfAborted();
      const state =
        error instanceof ForbiddenError || error instanceof NotFoundError
          ? "disabled"
          : "failed";
      const preserveEvidence = Boolean(
        row.needs_apply || (state === "failed" && resolvedResult),
      );
      if (state === "failed" && resolvedResult) {
        await this.db.$client.query(
          "UPDATE metadata_enrichment_subjects SET evidence=$3::jsonb WHERE subject_type=$1 AND subject_id=$2 AND run_id=$4 AND execution_id=$5",
          [
            row.subject_type,
            row.subject_id,
            JSON.stringify(resolvedResult),
            execution.runId,
            execution.attemptId,
          ],
        );
      }
      await this.setState(
        row,
        state,
        state === "disabled" ? "subject_unavailable" : "processing_failed",
        {},
        state === "failed",
        preserveEvidence,
      );
      return state;
    }
  }
  private async setState(
    row: { subject_type: string; subject_id: string },
    state: string,
    reason: string,
    outcomes: unknown,
    attempted = false,
    preserveEvidence = false,
  ) {
    const execution = executionScope.getStore()!;
    const retry = Array.isArray(outcomes)
      ? Math.max(
          0,
          ...outcomes
            .map((outcome) => Date.parse(outcome.error?.retryAt ?? ""))
            .filter(Number.isFinite),
        )
      : 0;
    const result = await this.db.$client.query(
      "UPDATE metadata_enrichment_subjects SET state=$3,reason=$4,outcomes=$5,attempts=attempts+$6,needs_apply=$11,evidence=CASE WHEN $11 THEN evidence ELSE '{}'::jsonb END,run_id=NULL,execution_id=NULL,eligible_at=greatest(eligible_at,now()+$7*interval '1 millisecond',$10::timestamptz),updated_at=now() WHERE subject_type=$1 AND subject_id=$2 AND run_id=$8 AND execution_id=$9",
      [
        row.subject_type,
        row.subject_id,
        state,
        reason,
        JSON.stringify(
          Array.isArray(outcomes)
            ? outcomes.map(
                ({ providerKey, outcome, error }: MetadataLookupOutcome) => ({
                  providerKey,
                  outcome,
                  error,
                }),
              )
            : outcomes,
        ),
        attempted ? 1 : 0,
        state === "pending" ? 0 : enrichmentDelay(),
        execution.runId,
        execution.attemptId,
        retry ? new Date(retry) : new Date(0),
        preserveEvidence,
      ],
    );
    if (!result.rowCount) throw new Error("Enrichment ownership lost");
  }
  private async current(row: {
    subject_type: string;
    subject_id: string;
    requested_by: string | null;
  }) {
    const table = tables[row.subject_type];
    if (!table || !row.requested_by)
      throw new NotFoundError("Enrichment subject unavailable");
    const entity = (
      await this.db.$client.query(`SELECT * FROM ${table} WHERE id=$1`, [
        row.subject_id,
      ])
    ).rows[0];
    if (!entity) throw new NotFoundError("Enrichment subject missing");
    if (row.subject_type === "book")
      await this.canonical.books.ensureUserAccess(
        row.requested_by,
        row.subject_id,
      );
    else if (row.subject_type === "audiobook")
      await this.canonical.audiobooks.ensureUserAccess(
        row.requested_by,
        row.subject_id,
      );
    else if (row.subject_type === "album")
      await this.canonical.music.ensureUserAccess(
        row.requested_by,
        row.subject_id,
      );
    else if (row.subject_type === "movie")
      await this.canonical.movies.ensureUserAccess(
        row.requested_by,
        row.subject_id,
      );
    else if (row.subject_type === "tv_episode")
      await this.canonical.tv.ensureUserAccess(
        row.requested_by,
        entity.show_id,
      );
    else {
      const show = await this.canonical.podcasts.getShow(entity.show_id);
      if (show.localOwnerId && show.localOwnerId !== row.requested_by)
        throw new ForbiddenError("Podcast unavailable");
    }
    const extra: Record<string, unknown> = {};
    if (row.subject_type === "book") {
      extra.authors = await this.canonical.books.getAuthorNames(row.subject_id);
      extra.genres = await this.canonical.books.getGenreNames(row.subject_id);
    }
    if (row.subject_type === "audiobook")
      extra.authors = await this.canonical.audiobooks.getAuthorNames(
        row.subject_id,
      );
    return {
      ...entity,
      ...extra,
      runtime: entity.runtime_seconds ?? entity.duration_seconds,
      releaseDate: entity.release_date ?? entity.air_date,
      airDate: entity.air_date,
    } as Record<string, unknown>;
  }
  private async apply(
    row: { subject_type: string; subject_id: string },
    result: Awaited<ReturnType<MetadataEnrichmentService["resolve"]>>,
  ) {
    const type = row.subject_type,
      id = row.subject_id;
    const overrides = new Set(
      (await this.metadata.getOverrides(type, id)).map((value) => value.field),
    );
    // Recheck protection under the canonical subject lock: user edits/null clears
    // made while a provider was responding remain authoritative.
    const values = { ...result.reconciliation.values };
    const writable: Record<string, string[]> = {
      book: [
        "title",
        "subtitle",
        "description",
        "authors",
        "contributors",
        "genres",
        "tags",
        "series",
        "seriesPosition",
      ],
      audiobook: ["title", "subtitle", "description", "authors", "genres"],
      album: ["title", "description", "authors", "genres", "releaseDate"],
      movie: ["title", "subtitle", "description", "genres", "runtime"],
      tv_episode: ["title", "description", "releaseDate", "runtime"],
      podcast_episode: ["title", "description", "runtime"],
    };
    for (const field of Object.keys(values) as CanonicalFieldId[])
      if (!writable[type]?.includes(field)) delete values[field];
    for (const field of overrides) delete values[field as CanonicalFieldId];
    const current = (
      await this.db.$client.query(`SELECT * FROM ${tables[type]} WHERE id=$1`, [
        id,
      ])
    ).rows[0];
    for (const field of Object.keys(values) as CanonicalFieldId[])
      if (
        result.reconciliation.provenance[field] === "embedded.media" &&
        present(current[field])
      )
        delete values[field];
    for (const provider of result.providers)
      await this.metadata.storeRecord({
        providerKey: provider.key,
        externalId: provider.externalId,
        subjectType: type,
        subjectId: id,
        payload: provider.payload,
      });
    const strings = (value: unknown): string[] | undefined =>
      Array.isArray(value) && value.every((item) => typeof item === "string")
        ? value
        : undefined;
    const base = {
      title: typeof values.title === "string" ? values.title : undefined,
      subtitle:
        typeof values.subtitle === "string" ? values.subtitle : undefined,
      description:
        typeof values.description === "string" ? values.description : undefined,
      genres: strings(values.genres),
    };
    if (type === "book") {
      const fields = Object.fromEntries(
        Object.entries(values)
          .filter(([field]) =>
            [
              "title",
              "subtitle",
              "description",
              "authors",
              "contributors",
              "genres",
              "tags",
              "series",
              "seriesPosition",
            ].includes(field),
          )
          .map(([field, value]) => [
            field,
            {
              value,
              sourceKey:
                result.reconciliation.provenance[field as CanonicalFieldId]!,
              sourceCategory: resolveSourceCategory(
                result.reconciliation.provenance[field as CanonicalFieldId]!,
                this.registry,
              ),
            },
          ]),
      );
      await this.canonical.canonical.applyMergedFields({
        subjectType: type,
        subjectId: id,
        fields,
        origin: "merge",
        overriddenFields: overrides,
        skipPersistenceSync: true,
      });
      await this.canonical.books.indexBook(id);
    } else if (type === "audiobook")
      await this.canonical.audiobooks.applyIngestedMetadata(id, {
        merged: { ...base, authors: strings(values.authors) },
        manifestationId: "",
      });
    else if (type === "album")
      await this.canonical.music.applyIngestedMetadata(id, {
        merged: {
          ...base,
          artists: strings(values.authors),
          releaseDate:
            typeof values.releaseDate === "string"
              ? values.releaseDate
              : undefined,
        },
      });
    else if (type === "movie")
      await this.canonical.movies.applyIngestedMetadata(id, {
        merged: {
          ...base,
          runtimeSeconds:
            typeof values.runtime === "number" ? values.runtime : undefined,
        },
        manifestationId: "",
      });
    else if (type === "tv_episode")
      await this.canonical.tv.applyIngestedMetadata(id, values);
    else
      await this.canonical.podcasts.applyIngestedMetadata(
        id,
        values,
        overrides,
      );
    const provenance = new MetadataProvenanceService(this.db);
    for (const field of Object.keys(values) as CanonicalFieldId[])
      if (result.reconciliation.provenance[field])
        await provenance.upsertProvenance({
          subjectType: type,
          subjectId: id,
          field,
          sourceKey: result.reconciliation.provenance[field]!,
          sourceCategory: resolveSourceCategory(
            result.reconciliation.provenance[field]!,
            this.registry,
          ),
          origin: "merge",
        });

    await this.applySharedTaxonomy(type, id, values, result.providers);
  }
  private async applySharedTaxonomy(
    subjectType: string,
    subjectId: string,
    values: Record<string, unknown>,
    providers: Awaited<
      ReturnType<MetadataEnrichmentService["resolve"]>
    >["providers"],
  ) {
    const taxonomy = new SubjectTaxonomyService(this.db);
    const countryMap = new Map<string, SubjectCountryInput>();
    const moodMap = new Map<string, SubjectTermInput>();
    const themeMap = new Map<string, SubjectTermInput>();

    const collectCountries = (raw: unknown, sourceProvider: string | null) => {
      const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
      for (const item of items) {
        let code = "";
        let name = "";
        if (typeof item === "string") {
          const trimmed = item.trim();
          if (!trimmed) continue;
          code = trimmed.slice(0, 2).toUpperCase();
          name = trimmed;
        } else if (item && typeof item === "object") {
          const obj = item as Record<string, unknown>;
          const rawCode =
            typeof obj.countryCode === "string"
              ? obj.countryCode
              : typeof obj.code === "string"
                ? obj.code
                : typeof obj.iso_3166_1 === "string"
                  ? obj.iso_3166_1
                  : "";
          const rawName =
            typeof obj.countryName === "string"
              ? obj.countryName
              : typeof obj.name === "string"
                ? obj.name
                : rawCode;
          code = (rawCode || rawName).trim().slice(0, 2).toUpperCase();
          name = (rawName || rawCode).trim();
        }
        if (code.length === 2 && name && !countryMap.has(code)) {
          countryMap.set(code, {
            countryCode: code,
            countryName: name,
            provenance: "provider",
            sourceProvider,
          });
        }
      }
    };

    const collectTerms = (
      raw: unknown,
      kind: "mood" | "theme",
      target: Map<string, SubjectTermInput>,
      sourceProvider: string | null,
    ) => {
      if (!Array.isArray(raw)) return;
      for (const item of raw) {
        const name =
          typeof item === "string"
            ? item.trim()
            : item &&
                typeof item === "object" &&
                typeof (item as Record<string, unknown>).name === "string"
              ? ((item as Record<string, unknown>).name as string).trim()
              : "";
        if (!name) continue;
        const key = name.toLowerCase();
        if (!target.has(key)) {
          target.set(key, {
            kind,
            name,
            provenance: "provider",
            sourceProvider,
          });
        }
      }
    };

    collectCountries(values.countries ?? values.country, null);
    collectTerms(values.moods, "mood", moodMap, null);
    collectTerms(values.themes, "theme", themeMap, null);

    for (const provider of providers) {
      if (!provider.payload || typeof provider.payload !== "object") continue;
      const p = provider.payload as Record<string, unknown>;
      collectCountries(
        p.countries ?? p.originCountries ?? p.productionCountries ?? p.country,
        provider.key,
      );
      collectTerms(p.moods, "mood", moodMap, provider.key);
      collectTerms(p.themes, "theme", themeMap, provider.key);
    }

    if (countryMap.size > 0) {
      await taxonomy.setSubjectCountries(
        subjectType,
        subjectId,
        [...countryMap.values()],
        { replaceNonUser: true },
      );
    }
    if (moodMap.size > 0) {
      await taxonomy.addSubjectTerms(
        subjectType,
        subjectId,
        [...moodMap.values()],
        { replaceKindForNonUser: "mood" },
      );
    }
    if (themeMap.size > 0) {
      await taxonomy.addSubjectTerms(
        subjectType,
        subjectId,
        [...themeMap.values()],
        { replaceKindForNonUser: "theme" },
      );
    }
  }
  async status() {
    return {
      settings: await this.settings(),
      control: (
        await this.db.$client.query(
          "SELECT * FROM metadata_enrichment_control WHERE id=true",
        )
      ).rows[0],
      counts: (
        await this.db.$client.query(
          "SELECT module,state,count(*)::int AS count FROM metadata_enrichment_subjects GROUP BY module,state ORDER BY module,state",
        )
      ).rows,
    };
  }
  async subjects(limit = 50, after = "", state?: string) {
    return (
      await this.db.$client.query(
        "SELECT subject_type,subject_id,module,state,attempts,eligible_at,reason,outcomes,updated_at FROM metadata_enrichment_subjects WHERE subject_type||':'||subject_id>$2 AND ($3::text IS NULL OR state=$3) ORDER BY subject_type,subject_id LIMIT $1",
        [Math.min(100, Math.max(1, limit)), after, state ?? null],
      )
    ).rows;
  }
  async retry(type: string, id: string, userId: string) {
    const row = (
      await this.db.$client.query(
        "SELECT * FROM metadata_enrichment_subjects WHERE subject_type=$1 AND subject_id=$2",
        [type, id],
      )
    ).rows[0];
    if (!row) throw new NotFoundError("Enrichment subject not found");
    await this.current({ ...row, requested_by: userId });
    await this.metadata.withSubjectWrite(type, id, async () => {
      const updated = await this.db.$client.query(
        "UPDATE metadata_enrichment_subjects SET state='pending',attempts=0,eligible_at=now(),requested_by=$3 WHERE subject_type=$1 AND subject_id=$2 AND state<>'processing'",
        [type, id, userId],
      );
      if (updated.rowCount)
        await this.db.$client.query(
          `INSERT INTO job_runs(id,type,task_key,operation_key,singleton_key,resource,priority,payload)
        VALUES(gen_random_uuid(),'metadata.enrichment.apply',$1,$2,$1,'general','bulk',$3) ON CONFLICT DO NOTHING`,
          [
            `enrichment-apply:${type}:${id}`,
            randomUUID(),
            JSON.stringify({ subjectType: type, subjectId: id }),
          ],
        );
    });
  }
}

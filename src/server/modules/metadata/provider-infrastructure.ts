import { createHash, createHmac, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Database } from "../../db/client.js";
import type {
  MetadataFetchContext,
  MetadataProvider,
  MetadataProviderResult,
} from "../../../shared/metadata-contract/index.js";
import {
  metadataProviderPolicySchema,
  type MetadataProviderPolicy,
} from "../../../shared/metadata-provider-policy.js";
import { executionScope } from "../../db/execution-fence.js";
import { ValidationError } from "../../../shared/errors.js";

export class ProviderUnavailableError extends Error {
  constructor(
    readonly reason:
      | "budget"
      | "rate-limit"
      | "concurrency"
      | "circuit"
      | "backoff"
      | "coalescing"
      | "ownership"
      | "capacity"
      | "authentication"
      | "policy",
    readonly retryAt?: Date,
  ) {
    super(`Metadata provider unavailable: ${reason}`);
  }
}

export interface ProviderRequestAdmission {
  signal: AbortSignal;
  verify(): Promise<void>;
  release(): Promise<void>;
}
export const providerRequestControls = new AsyncLocalStorage<{
  acquire(signal: AbortSignal): Promise<ProviderRequestAdmission>;
  observe(status: number, headers: Headers): Promise<void>;
  failure(): Promise<void>;
}>();

function stable(value: unknown): string {
  if (Array.isArray(value))
    return JSON.stringify(value.map((item) => JSON.parse(stable(item))));
  if (value && typeof value === "object")
    return JSON.stringify(
      Object.fromEntries(
        Object.entries(value)
          .filter(([, v]) => v !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, JSON.parse(stable(v))]),
      ),
    );
  return JSON.stringify(value) ?? "null";
}

export function normalizedProviderLookup(context: MetadataFetchContext) {
  const hints = Object.fromEntries(
    Object.entries(context.hints ?? {}).map(([key, value]) => {
      if (typeof value !== "string") return [key, value];
      let normalized = value.normalize("NFKC").trim().replace(/\s+/g, " ");
      if (["isbn", "isbn10", "isbn13"].includes(key))
        normalized = normalized.replace(/[-\s]/g, "").toUpperCase();
      else if (["title", "author", "name", "artist", "language"].includes(key))
        normalized = normalized.toLowerCase();
      return [key, normalized];
    }),
  );
  return {
    hints,
    operation: context.operation ?? "metadata-lookup",
    method: context.lookupMethod ?? "auto",
    module: context.mediaModule,
    subjectType: context.subjectType,
    edition: context.editionFormatPreference,
    preferIsbn: context.matchingRules?.preferIsbnMatching ?? true,
    exactEdition: context.matchingRules?.preferExactEditionMatch ?? true,
  };
}

/** PostgreSQL is authoritative for candidates, claims and actual HTTP admissions. */
export class MetadataProviderInfrastructure {
  private readonly requirements = new Map<
    string,
    { minIntervalMs: number; maxConcurrency: number }
  >();
  constructor(
    private readonly db: Database,
    private readonly secret: string,
  ) {}
  declare(provider: MetadataProvider) {
    const existing = this.requirements.get(provider.plugin.upstreamId);
    this.requirements.set(provider.plugin.upstreamId, {
      minIntervalMs: Math.max(
        existing?.minIntervalMs ?? 0,
        provider.requirements?.minIntervalMs ?? 0,
      ),
      maxConcurrency: Math.min(
        existing?.maxConcurrency ?? 16,
        provider.requirements?.maxConcurrency ?? 16,
      ),
    });
  }
  private effective(
    provider: MetadataProvider,
    policy: MetadataProviderPolicy,
  ) {
    const floor = this.requirements.get(provider.plugin.upstreamId);
    return {
      ...policy,
      minIntervalMs: Math.max(
        policy.minIntervalMs,
        floor?.minIntervalMs ?? 0,
        provider.requirements?.minIntervalMs ?? 0,
      ),
      concurrency: Math.min(
        policy.concurrency,
        floor?.maxConcurrency ?? 16,
        provider.requirements?.maxConcurrency ?? 16,
      ),
    };
  }

  async policy(provider: MetadataProvider): Promise<MetadataProviderPolicy> {
    const defaults = metadataProviderPolicySchema.parse(
      provider.infrastructure ?? {},
    );
    await this.db.$client.query(
      "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [
        `metadata.provider.${provider.plugin.upstreamId}`,
        JSON.stringify(defaults),
      ],
    );
    const row = (
      await this.db.$client.query(
        "SELECT value FROM system_settings WHERE key=$1",
        [`metadata.provider.${provider.plugin.upstreamId}`],
      )
    ).rows[0];
    return this.effective(
      provider,
      metadataProviderPolicySchema.parse({ ...defaults, ...row?.value }),
    );
  }
  async configure(
    provider: MetadataProvider,
    input: Partial<MetadataProviderPolicy>,
  ) {
    const value = metadataProviderPolicySchema.parse({
      ...(await this.policy(provider)),
      ...input,
    });
    const effective = this.effective(provider, value);
    if (
      effective.minIntervalMs !== value.minIntervalMs ||
      effective.concurrency !== value.concurrency
    )
      throw new ValidationError(
        "Provider requirements prohibit this request rate or concurrency",
      );
    await this.db.$client.query(
      "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      [
        `metadata.provider.${provider.plugin.upstreamId}`,
        JSON.stringify(value),
      ],
    );
    return value;
  }
  cacheKey(
    provider: MetadataProvider,
    context: MetadataFetchContext,
    config: Record<string, unknown>,
  ) {
    // Credentials affect scope, but neither credentials nor queries are stored in the key.
    const scope = createHmac("sha256", this.secret)
      .update(stable(config))
      .digest("hex");
    return createHash("sha256")
      .update(
        stable({
          v: 2,
          provider: provider.key,
          upstream: provider.plugin.upstreamId,
          version: provider.plugin.version,
          contract: provider.contractVersion,
          scope,
          user:
            provider.cacheScope === "user"
              ? (context.userId ?? "system")
              : undefined,
          operation: context.operation ?? "metadata-lookup",
          method: context.lookupMethod ?? "auto",
          module: context.mediaModule,
          subjectType: context.subjectType,
          lookup:
            provider.cacheKey?.(context) ?? normalizedProviderLookup(context),
        }),
      )
      .digest("hex");
  }
  async executeRequests<T>(
    provider: MetadataProvider,
    context: MetadataFetchContext,
    invoke: () => Promise<T>,
    policy?: MetadataProviderPolicy,
    configuration: Record<string, unknown> = {},
  ) {
    const effective = policy ?? (await this.policy(provider)),
      upstream = provider.plugin.upstreamId;
    const authenticationScope = this.authenticationScope(
      provider,
      configuration,
    );
    let attempted = false;
    let reportedFailure = false;
    let blocked: ProviderUnavailableError | undefined;
    const reportFailure = async (retryAt?: Date, reason = "transport") => {
      if (reportedFailure) return;
      reportedFailure = true;
      await this.failure(upstream, effective, retryAt);
      await this.db.$client.query(
        "INSERT INTO system_settings(key,value) VALUES($1,jsonb_build_object('reason',$2::text,'at',clock_timestamp())||CASE WHEN $3::text IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('authenticationScope',$3::text) END) ON CONFLICT(key) DO UPDATE SET value=excluded.value||CASE WHEN excluded.value ? 'authenticationScope' THEN '{}'::jsonb ELSE jsonb_strip_nulls(jsonb_build_object('authenticationScope',system_settings.value->'authenticationScope')) END",
        [
          `metadata.failure.${upstream}`,
          reason,
          reason === "authentication" ? authenticationScope : null,
        ],
      );
    };
    return providerRequestControls.run(
      {
        acquire: async (signal) => {
          try {
            const admission = await this.acquire(
              provider,
              effective,
              context.priority ??
                (["bulk", "normal", "maintenance"].includes(
                  executionScope.getStore()?.priority ?? "",
                )
                  ? "bulk"
                  : "interactive"),
              signal,
              authenticationScope,
            );
            attempted = true;
            return admission;
          } catch (error) {
            if (error instanceof ProviderUnavailableError) blocked = error;
            throw error;
          }
        },
        observe: (status, headers) =>
          this.observe(status, headers, reportFailure),
        failure: () => reportFailure(),
      },
      async () => {
        try {
          const result = await invoke();
          if (blocked) throw blocked;
          if (result === null && reportedFailure)
            throw new Error("Provider failure cannot be cached as no match");
          if (
            attempted &&
            result &&
            typeof result === "object" &&
            "ok" in result &&
            result.ok === false
          )
            await reportFailure();
          if (attempted && !reportedFailure)
            await this.db.$client.query(
              "UPDATE system_settings SET value=value-'authenticationScope' WHERE key=$1 AND value->>'authenticationScope'=$2",
              [`metadata.failure.${upstream}`, authenticationScope],
            );
          if (attempted && !reportedFailure)
            await this.db.$client.query(
              "UPDATE metadata_provider_control SET failures=0,retry_at=NULL,circuit_until=NULL WHERE upstream_id=$1 AND (retry_at IS NULL OR retry_at<=clock_timestamp()) AND (circuit_until IS NULL OR circuit_until<=clock_timestamp())",
              [upstream],
            );
          return result;
        } catch (error) {
          if (
            attempted &&
            !(error instanceof ProviderUnavailableError) &&
            !context.signal?.aborted
          )
            await reportFailure();
          throw error;
        }
      },
    );
  }
  async availability(provider: MetadataProvider) {
    return (
      (
        await this.db.$client.query(
          "SELECT window_requests,day_requests,failures,next_request_at,retry_at,circuit_until FROM metadata_provider_control WHERE upstream_id=$1",
          [provider.plugin.upstreamId],
        )
      ).rows[0] ?? null
    );
  }

  async cacheStatus(
    provider: MetadataProvider,
    configuration: Record<string, unknown> = {},
  ) {
    const upstream = provider.plugin.upstreamId;
    const cache = await this.db.$client.query(
      `SELECT state,count(*)::int entries,coalesce(sum(bytes),0)::text bytes,
       min(retrieved_at) oldest,max(retrieved_at) newest,
       count(*) FILTER (WHERE expires_at>clock_timestamp())::int fresh
       FROM metadata_provider_cache WHERE upstream_id=$1 GROUP BY state ORDER BY state`,
      [upstream],
    );
    const requests = await this.db.$client.query(
      "SELECT state,priority,count(*)::int count FROM metadata_provider_requests WHERE upstream_id=$1 AND lease_until>clock_timestamp() GROUP BY state,priority",
      [upstream],
    );
    const failure =
      (
        await this.db.$client.query(
          "SELECT value FROM system_settings WHERE key=$1",
          [`metadata.failure.${upstream}`],
        )
      ).rows[0]?.value ?? null;
    return {
      cache: cache.rows,
      requests: requests.rows,
      hitRate: null,
      lastFailure: failure
        ? {
            reason: failure.reason,
            at: failure.at,
            requiresConfiguration:
              failure.authenticationScope ===
              this.authenticationScope(provider, configuration),
          }
        : null,
    };
  }

  /** Explicit authorized connection tests may retry credentials; budgets/backoff remain intact. */
  async retryAuthentication(
    provider: MetadataProvider,
    configuration: Record<string, unknown>,
  ) {
    const scope = this.authenticationScope(provider, configuration);
    await this.db.$client.query(
      "UPDATE system_settings SET value=value-'authenticationScope' WHERE key=$1 AND value->>'authenticationScope'=$2",
      [`metadata.failure.${provider.plugin.upstreamId}`, scope],
    );
  }

  private authenticationScope(
    provider: MetadataProvider,
    configuration: Record<string, unknown>,
  ) {
    // Status/connection tests receive stored configuration; lookup receives parsed
    // configuration. Normalize defaults/trimming so the same credentials match.
    const parsed = provider.configuration?.safeParse(configuration);
    return createHmac("sha256", this.secret)
      .update(stable(parsed?.success ? parsed.data : configuration))
      .digest("hex");
  }

  async lookup(
    provider: MetadataProvider,
    context: MetadataFetchContext,
    config: Record<string, unknown>,
    invoke: (signal: AbortSignal) => Promise<MetadataProviderResult | null>,
  ) {
    const policy = await this.policy(provider),
      upstream = provider.plugin.upstreamId;
    const key = this.cacheKey(provider, context, config),
      token = randomUUID();
    const parentSignal = context.signal ?? new AbortController().signal;
    const deadline = Date.now() + policy.coalesceWaitMs;
    let initialGeneration: string | undefined;
    for (;;) {
      parentSignal.throwIfAborted();
      const client = await this.db.$client.connect();
      let claimed = false;
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
          [`provider-cache:${upstream}`],
        );
        const row = (
          await client.query(
            "SELECT *,xmin::text AS generation,clock_timestamp() AS now FROM metadata_provider_cache WHERE cache_key=$1 FOR UPDATE",
            [key],
          )
        ).rows[0];
        if (initialGeneration === undefined)
          initialGeneration = row?.generation ?? "none";
        const ttl =
          row?.state === "positive"
            ? policy.positiveTtlMs
            : policy.negativeTtlMs;
        const fresh =
          row &&
          ttl > 0 &&
          ["positive", "negative"].includes(row.state) &&
          row.expires_at > row.now &&
          row.retrieved_at?.getTime() + ttl > row.now.getTime();
        if (context.cacheMode === "refresh" && row?.retry_at > row?.now)
          throw new ProviderUnavailableError("backoff", row.retry_at);
        if (
          fresh &&
          (context.cacheMode !== "refresh" ||
            row.generation !== initialGeneration)
        ) {
          await client.query("COMMIT");
          return row.candidate.result as MetadataProviderResult | null;
        }
        if (context.retrievalPolicy === "local-cache")
          throw new ProviderUnavailableError("policy");
        if (row?.retry_at > row?.now)
          throw new ProviderUnavailableError("backoff", row.retry_at);
        if (!row || row.state !== "pending" || row.lease_until <= row.now) {
          const total = (
            await client.query(
              "SELECT count(*)::int AS count FROM metadata_provider_cache WHERE upstream_id=$1",
              [upstream],
            )
          ).rows[0].count;
          if (!row && total >= policy.maxEntries) {
            const needed = total - policy.maxEntries + 1;
            if (needed > 500) throw new ProviderUnavailableError("capacity");
            const removed = await client.query(
              "DELETE FROM metadata_provider_cache WHERE cache_key IN (SELECT cache_key FROM metadata_provider_cache WHERE upstream_id=$1 AND state<>'pending' ORDER BY CASE WHEN state='failed' THEN 0 WHEN expires_at<=clock_timestamp() THEN 1 ELSE 2 END,updated_at,cache_key LIMIT $2)",
              [upstream, needed],
            );
            if ((removed.rowCount ?? 0) < needed)
              throw new ProviderUnavailableError("capacity");
          }
          await client.query(
            `INSERT INTO metadata_provider_cache(cache_key,provider_key,upstream_id,state,claim_id,lease_until)
            VALUES($1,$2,$3,'pending',$4,clock_timestamp()+$5*interval '1 millisecond')
            ON CONFLICT(cache_key) DO UPDATE SET state='pending',claim_id=$4,lease_until=clock_timestamp()+$5*interval '1 millisecond',retry_at=NULL,updated_at=clock_timestamp()`,
            [key, provider.key, upstream, token, policy.claimLeaseMs],
          );
          claimed = true;
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      if (claimed) break;
      if (Date.now() >= deadline)
        throw new ProviderUnavailableError("coalescing");
      await delay(40, undefined, { signal: parentSignal });
    }
    const controller = new AbortController(),
      signal = AbortSignal.any([parentSignal, controller.signal]);
    const heartbeat = setInterval(
      () => {
        void this.db.$client
          .query(
            "UPDATE metadata_provider_cache SET lease_until=clock_timestamp()+$3*interval '1 millisecond' WHERE cache_key=$1 AND claim_id=$2 AND state='pending' AND lease_until>clock_timestamp()",
            [key, token, policy.claimLeaseMs],
          )
          .then((result) => {
            if (!result.rowCount) controller.abort();
          })
          .catch(() => controller.abort());
      },
      Math.max(100, policy.claimLeaseMs / 3),
    );
    heartbeat.unref();
    try {
      const candidate = await this.executeRequests(
        provider,
        { ...context, signal },
        () => invoke(signal),
        policy,
        config,
      );
      signal.throwIfAborted();
      const encoded = JSON.stringify({
          version: 2,
          result: candidate,
          provenance: {
            providerKey: provider.key,
            upstreamId: upstream,
            implementationVersion: provider.plugin.version,
            contractVersion: provider.contractVersion,
            operation: context.operation ?? "metadata-lookup",
            retrievedAt: new Date().toISOString(),
          },
        }),
        bytes = Buffer.byteLength(encoded);
      const client = await this.db.$client.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
          [`provider-cache:${upstream}`],
        );
        const own = await client.query(
          "SELECT 1 FROM metadata_provider_cache WHERE cache_key=$1 AND claim_id=$2 AND state='pending' AND lease_until>clock_timestamp() FOR UPDATE",
          [key, token],
        );
        if (!own.rowCount) throw new ProviderUnavailableError("ownership");
        const ttl = candidate ? policy.positiveTtlMs : policy.negativeTtlMs;
        if (bytes > policy.maxEntryBytes || !ttl)
          await client.query(
            "DELETE FROM metadata_provider_cache WHERE cache_key=$1 AND claim_id=$2",
            [key, token],
          );
        else {
          await client.query(
            `UPDATE metadata_provider_cache SET state=$3,candidate=$4,bytes=$5,retrieved_at=clock_timestamp(),expires_at=clock_timestamp()+$6*interval '1 millisecond',claim_id=NULL,lease_until=NULL,retry_at=NULL,updated_at=clock_timestamp() WHERE cache_key=$1 AND claim_id=$2`,
            [
              key,
              token,
              candidate ? "positive" : "negative",
              encoded,
              bytes,
              ttl,
            ],
          );
          // Quotas include all versions and configuration scopes of this upstream.
          for (let removed = 0; removed < 500; removed++) {
            const total = (
              await client.query(
                "SELECT coalesce(sum(bytes),0)::bigint AS bytes FROM metadata_provider_cache WHERE upstream_id=$1",
                [upstream],
              )
            ).rows[0];
            if (Number(total.bytes) <= policy.maxBytes) break;
            await client.query(
              "DELETE FROM metadata_provider_cache WHERE cache_key IN (SELECT cache_key FROM metadata_provider_cache WHERE upstream_id=$1 AND state<>'pending' ORDER BY updated_at,cache_key LIMIT 1)",
              [upstream],
            );
          }
          const remaining = (
            await client.query(
              "SELECT coalesce(sum(bytes),0)::bigint AS bytes FROM metadata_provider_cache WHERE upstream_id=$1",
              [upstream],
            )
          ).rows[0];
          if (Number(remaining.bytes) > policy.maxBytes)
            throw new ProviderUnavailableError("capacity");
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      return candidate;
    } catch (error) {
      await this.db.$client.query(
        `UPDATE metadata_provider_cache SET
        state=CASE WHEN expires_at>clock_timestamp() AND retrieved_at IS NOT NULL THEN CASE WHEN candidate->'result'='null'::jsonb THEN 'negative' ELSE 'positive' END ELSE 'failed' END,
        candidate=CASE WHEN expires_at>clock_timestamp() THEN candidate ELSE NULL END,
        bytes=CASE WHEN expires_at>clock_timestamp() THEN bytes ELSE 0 END,
        expires_at=CASE WHEN expires_at>clock_timestamp() AND retrieved_at IS NOT NULL THEN expires_at ELSE NULL END,
        claim_id=NULL,lease_until=NULL,retry_at=clock_timestamp()+$3*interval '1 millisecond',updated_at=clock_timestamp() WHERE cache_key=$1 AND claim_id=$2`,
        [key, token, policy.backoffMs],
      );
      throw controller.signal.aborted && !parentSignal.aborted
        ? new ProviderUnavailableError("ownership")
        : error;
    } finally {
      clearInterval(heartbeat);
    }
  }

  async acquire(
    provider: MetadataProvider,
    policy: MetadataProviderPolicy,
    priority: "interactive" | "bulk",
    signal: AbortSignal,
    authenticationScope = this.authenticationScope(provider, {}),
  ): Promise<ProviderRequestAdmission> {
    const upstream = provider.plugin.upstreamId,
      id = randomUUID(),
      deadline = Date.now() + policy.maxWaitMs;
    await this.db.$client.query(
      "INSERT INTO metadata_provider_control(upstream_id) VALUES($1) ON CONFLICT DO NOTHING",
      [upstream],
    );
    await this.db.$client.query(
      "INSERT INTO metadata_provider_requests(id,upstream_id,priority,state,lease_until) VALUES($1,$2,$3,'waiting',clock_timestamp()+$4*interval '1 millisecond')",
      [id, upstream, priority, policy.maxWaitMs + 1000],
    );
    let active = false;
    let leaseMs = policy.requestLeaseMs;
    try {
      while (!active) {
        signal.throwIfAborted();
        const client = await this.db.$client.connect();
        let reason: "rate-limit" | "concurrency" = "concurrency";
        try {
          await client.query("BEGIN");
          const row = (
            await client.query(
              "SELECT *,clock_timestamp() AS now FROM metadata_provider_control WHERE upstream_id=$1 FOR UPDATE",
              [upstream],
            )
          ).rows[0];
          const settings = (
            await client.query(
              "SELECT value FROM system_settings WHERE key=$1 FOR SHARE",
              [`metadata.provider.${upstream}`],
            )
          ).rows[0];
          const authentication = (
            await client.query(
              "SELECT value FROM system_settings WHERE key=$1 FOR SHARE",
              [`metadata.failure.${upstream}`],
            )
          ).rows[0]?.value;
          if (authentication?.authenticationScope === authenticationScope)
            throw new ProviderUnavailableError("authentication");
          const live = this.effective(
            provider,
            metadataProviderPolicySchema.parse({
              ...policy,
              ...settings?.value,
            }),
          );
          await client.query(
            "DELETE FROM metadata_provider_requests WHERE upstream_id=$1 AND lease_until<=clock_timestamp()",
            [upstream],
          );
          if (row.circuit_until > row.now)
            throw new ProviderUnavailableError("circuit", row.circuit_until);
          if (row.retry_at > row.now)
            throw new ProviderUnavailableError("backoff", row.retry_at);
          const windowReset = row.now - row.window_started_at >= live.windowMs,
            dayReset = row.now - row.day_started_at >= 86_400_000;
          const requests = windowReset ? 0 : row.window_requests,
            daily = dayReset ? 0 : row.day_requests;
          const reserveWindow =
            priority === "bulk" && live.requestsPerWindow > 1
              ? Math.min(live.interactiveReserve, live.requestsPerWindow - 1)
              : 0;
          const reserveDaily =
            priority === "bulk" && live.dailyBudget > 1
              ? Math.min(live.interactiveReserve, live.dailyBudget - 1)
              : 0;
          if (
            requests >= live.requestsPerWindow - reserveWindow ||
            daily >= live.dailyBudget - reserveDaily
          )
            throw new ProviderUnavailableError(
              "budget",
              new Date(
                daily >= live.dailyBudget - reserveDaily
                  ? row.day_started_at.getTime() + 86_400_000
                  : row.window_started_at.getTime() + live.windowMs,
              ),
            );
          const running = (
            await client.query(
              "SELECT count(*)::int AS count,count(*) FILTER(WHERE priority='bulk')::int AS bulk_count FROM metadata_provider_requests WHERE upstream_id=$1 AND state='active'",
              [upstream],
            )
          ).rows[0];
          const first = (
            await client.query(
              "SELECT id FROM metadata_provider_requests WHERE upstream_id=$1 AND state='waiting' ORDER BY CASE WHEN priority='interactive' THEN 0 ELSE 1 END,created_at,id LIMIT 1",
              [upstream],
            )
          ).rows[0]?.id;
          const capacity =
            row.failures >= live.failureThreshold ? 1 : live.concurrency;
          const bulkCapacity =
            live.concurrency > 1
              ? Math.max(1, live.concurrency - live.interactiveReserve)
              : 1;
          if (row.next_request_at > row.now) reason = "rate-limit";
          else if (
            running.count < capacity &&
            (priority !== "bulk" || running.bulk_count < bulkCapacity) &&
            first === id
          ) {
            await client.query(
              `UPDATE metadata_provider_control SET window_requests=$2+1,day_requests=$3+1,
              window_started_at=CASE WHEN $4 THEN clock_timestamp() ELSE window_started_at END,
              day_started_at=CASE WHEN $5 THEN clock_timestamp() ELSE day_started_at END,
              next_request_at=clock_timestamp()+$6*interval '1 millisecond' WHERE upstream_id=$1`,
              [
                upstream,
                requests,
                daily,
                windowReset,
                dayReset,
                live.minIntervalMs,
              ],
            );
            leaseMs = live.requestLeaseMs;
            await client.query(
              "UPDATE metadata_provider_requests SET state='active',lease_until=clock_timestamp()+$2*interval '1 millisecond' WHERE id=$1",
              [id, leaseMs],
            );
            active = true;
          }
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
        if (!active) {
          if (Date.now() >= deadline)
            throw new ProviderUnavailableError(reason);
          await delay(25, undefined, { signal });
        }
      }
      const controller = new AbortController();
      const heartbeat = setInterval(
        () => {
          void this.db.$client
            .query(
              "UPDATE metadata_provider_requests SET lease_until=clock_timestamp()+$2*interval '1 millisecond' WHERE id=$1 AND state='active' AND lease_until>clock_timestamp()",
              [id, leaseMs],
            )
            .then((result) => {
              if (!result.rowCount) controller.abort();
            })
            .catch(() => controller.abort());
        },
        Math.max(100, leaseMs / 3),
      );
      heartbeat.unref();
      return {
        signal: AbortSignal.any([signal, controller.signal]),
        verify: async () => {
          signal.throwIfAborted();
          controller.signal.throwIfAborted();
          const current = await this.db.$client.query(
            "SELECT 1 FROM metadata_provider_requests WHERE id=$1 AND state='active' AND lease_until>clock_timestamp()",
            [id],
          );
          if (!current.rowCount)
            throw new ProviderUnavailableError("ownership");
        },
        release: async () => {
          clearInterval(heartbeat);
          await this.db.$client.query(
            "DELETE FROM metadata_provider_requests WHERE id=$1",
            [id],
          );
        },
      };
    } catch (error) {
      await this.db.$client.query(
        "DELETE FROM metadata_provider_requests WHERE id=$1",
        [id],
      );
      throw error;
    }
  }

  private async failure(
    upstream: string,
    policy: MetadataProviderPolicy,
    retryAt?: Date,
  ) {
    await this.db.$client.query(
      `UPDATE metadata_provider_control SET failures=failures+1,
      retry_at=greatest(coalesce($2::timestamptz,clock_timestamp()),clock_timestamp()+least($3::double precision,$4::double precision*power(2,least(failures,16)))*interval '1 millisecond'),
      circuit_until=CASE WHEN failures+1 >= $5 THEN greatest(coalesce($2::timestamptz,clock_timestamp()),clock_timestamp()+$6*interval '1 millisecond') ELSE circuit_until END WHERE upstream_id=$1`,
      [
        upstream,
        retryAt ?? null,
        policy.maxBackoffMs,
        policy.backoffMs,
        policy.failureThreshold,
        policy.circuitMs,
      ],
    );
  }
  private async observe(
    status: number,
    headers: Headers,
    reportFailure: (retryAt?: Date, reason?: string) => Promise<void>,
  ) {
    if (status === 401 || status === 403 || status === 429 || status >= 500) {
      const value = headers.get("retry-after");
      const milliseconds =
        value && /^\d+$/.test(value) ? Number(value) * 1000 : undefined;
      const date =
        milliseconds !== undefined
          ? new Date(Date.now() + milliseconds)
          : value
            ? new Date(value)
            : undefined;
      await reportFailure(
        date && Number.isFinite(date.getTime()) ? date : undefined,
        status === 401 || status === 403
          ? "authentication"
          : status === 429
            ? "rate-limit"
            : "upstream-server",
      );
    }
  }

  async cleanup(upstream?: string) {
    let deleted = 0;
    const policies = (
      await this.db.$client.query(
        "SELECT key,value FROM system_settings WHERE key LIKE 'metadata.provider.%' AND ($1::text IS NULL OR key='metadata.provider.'||$1) ORDER BY key LIMIT 100",
        [upstream ?? null],
      )
    ).rows;
    for (const row of policies) {
      const id = row.key.slice("metadata.provider.".length),
        policy = metadataProviderPolicySchema.parse(row.value);
      const client = await this.db.$client.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
          [`provider-cache:${id}`],
        );
        const result = await client.query(
          `DELETE FROM metadata_provider_cache WHERE cache_key IN (SELECT cache_key FROM metadata_provider_cache
          WHERE upstream_id=$1 AND ((state='pending' AND lease_until<=clock_timestamp()) OR (state<>'pending' AND
            (coalesce(expires_at,retry_at,updated_at)<=clock_timestamp() OR (state IN ('positive','negative') AND retrieved_at+(CASE WHEN state='positive' THEN $2::double precision ELSE $3::double precision END)*interval '1 millisecond'<=clock_timestamp()))))
          ORDER BY updated_at LIMIT 500 FOR UPDATE SKIP LOCKED)`,
          [id, policy.positiveTtlMs, policy.negativeTtlMs],
        );
        deleted += result.rowCount ?? 0;
        const quota = await client.query(
          `DELETE FROM metadata_provider_cache WHERE cache_key IN (
          SELECT cache_key FROM (SELECT cache_key,row_number() OVER(ORDER BY updated_at DESC,cache_key) AS rank,
            sum(bytes) OVER(ORDER BY updated_at DESC,cache_key) AS retained_bytes FROM metadata_provider_cache WHERE upstream_id=$1 AND state<>'pending') ranked
          WHERE rank>greatest(0,$2-(SELECT count(*) FROM metadata_provider_cache WHERE upstream_id=$1 AND state='pending'))
            OR retained_bytes>greatest(0,$3-(SELECT coalesce(sum(bytes),0) FROM metadata_provider_cache WHERE upstream_id=$1 AND state='pending'))
          ORDER BY rank DESC LIMIT 500)`,
          [id, policy.maxEntries, policy.maxBytes],
        );
        deleted += quota.rowCount ?? 0;
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }
    await this.db.$client.query(
      "DELETE FROM metadata_provider_requests WHERE id IN (SELECT id FROM metadata_provider_requests WHERE lease_until<=clock_timestamp() LIMIT 500)",
    );
    return deleted;
  }
}

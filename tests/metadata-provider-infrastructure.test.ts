import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb, createPool } from "../src/server/db/client.js";
import { MetadataProviderRegistry } from "../src/server/modules/metadata/registry.js";
import { MetadataProviderInfrastructure } from "../src/server/modules/metadata/provider-infrastructure.js";
import { metadataProviderFixture } from "./helpers/metadata-provider-fixture.js";
import { outboundFetchJson } from "../src/server/modules/metadata/outbound-fetch.js";
import { MetadataService } from "../src/server/modules/metadata/service.js";
import { seed } from "../src/server/db/seed.js";
import * as schema from "../src/server/db/schema.js";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { MetadataProvider } from "../src/shared/metadata-contract/index.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.includes("test"))
  throw new Error("Isolated PostgreSQL required");
const pool = createPool(url),
  db = createDb(pool),
  infrastructure = new MetadataProviderInfrastructure(
    db,
    "fixture-secret-16-chars",
  );
const children: ChildProcess[] = [];
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await seed(db);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  for (const child of children)
    if (child.exitCode === null && !child.killed) child.kill();
  await pool.end();
});
function fixture(configuration?: MetadataProvider["configuration"]) {
  const original = metadataProviderFixture(`fixture-${randomUUID()}`);
  const provider = configuration ? { ...original, configuration } : original;
  const registry = new MetadataProviderRegistry(undefined, infrastructure);
  registry.register({
    key: provider.key,
    contractVersion: provider.contractVersion,
    provider,
  });
  return {
    provider,
    registry,
    lookup: (title = "Fixture", extra = {}) =>
      registry.lookup([provider.key], {
        mediaModule: "books",
        hints: { title },
        ...extra,
      }),
  };
}
function mockHttp(
  body: unknown = { title: "Cached candidate" },
  status = 200,
  headers?: HeadersInit,
) {
  const fetch = vi.fn(
    async () => new Response(JSON.stringify(body), { status, headers }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await delay(20);
  }
  throw new Error("Timed out waiting for provider fixture");
}

it("records credential-free authentication failures separately from valid no-match results", async () => {
  const f = fixture();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response("Unauthorized secret upstream response", { status: 401 }),
    ),
  );
  await f.lookup();
  const status = await infrastructure.cacheStatus(f.provider);
  expect(status.lastFailure).toMatchObject({ reason: "authentication" });
  expect(JSON.stringify(status)).not.toContain("secret upstream response");
  expect(status.cache.some((row) => row.state === "negative")).toBe(false);
  expect(
    (await infrastructure.availability(f.provider))?.failures,
  ).toBeGreaterThan(0);
});

it("pauses remote authentication failures across infrastructure restarts while preserving cached candidates and changed credentials", async () => {
  const f = fixture(),
    cached = mockHttp({ title: "Cached before failure" });
  await f.lookup("Cached before failure");
  expect(cached).toHaveBeenCalledTimes(1);
  const rejected = mockHttp({}, 401);
  await f.lookup("Bad authentication");
  expect(rejected).toHaveBeenCalledTimes(1);
  await pool.query(
    "UPDATE metadata_provider_control SET retry_at=NULL,circuit_until=NULL WHERE upstream_id=$1",
    [f.provider.plugin.upstreamId],
  );
  const restarted = new MetadataProviderInfrastructure(
      db,
      "fixture-secret-16-chars",
    ),
    registry = new MetadataProviderRegistry(undefined, restarted);
  registry.register({
    key: f.provider.key,
    contractVersion: f.provider.contractVersion,
    provider: f.provider,
  });
  const lookup = (title: string, config: Record<string, unknown> = {}) =>
    registry.lookup(
      [f.provider.key],
      { mediaModule: "books", hints: { title } },
      new Map([[f.provider.key, config]]),
    );
  expect(await lookup("Still blocked")).toMatchObject([
    { outcome: "unavailable", error: { reason: "authentication" } },
  ]);
  expect(rejected).toHaveBeenCalledTimes(1);
  expect(await lookup("Cached before failure")).toMatchObject([
    {
      outcome: "completed",
      result: { payload: { title: "Cached before failure" } },
    },
  ]);
  expect(rejected).toHaveBeenCalledTimes(1);
  const status = await restarted.cacheStatus(f.provider);
  expect(status.lastFailure).toMatchObject({ requiresConfiguration: true });
  expect(JSON.stringify(status)).not.toContain("authenticationScope");
  const recovered = mockHttp({ title: "Recovered" });
  expect(
    await lookup("Changed credentials", { apiKey: "replacement-credential" }),
  ).toMatchObject([{ outcome: "completed" }]);
  expect(recovered).toHaveBeenCalledTimes(1);
  expect(
    (
      await restarted.cacheStatus(f.provider, {
        apiKey: "replacement-credential",
      })
    ).lastFailure?.requiresConfiguration,
  ).toBe(false);
});

it("explicit authentication retry does not reset provider request budgets", async () => {
  const f = fixture();
  await infrastructure.configure(f.provider, { dailyBudget: 1 });
  const rejected = mockHttp({}, 403);
  await f.lookup("Denied");
  expect(rejected).toHaveBeenCalledTimes(1);
  await pool.query(
    "UPDATE metadata_provider_control SET retry_at=NULL,circuit_until=NULL WHERE upstream_id=$1",
    [f.provider.plugin.upstreamId],
  );
  await infrastructure.retryAuthentication(f.provider, {});
  expect(await f.lookup("Explicit retry")).toMatchObject([
    { outcome: "unavailable", error: { reason: "budget" } },
  ]);
  expect(rejected).toHaveBeenCalledTimes(1);
});

it("normalizes stored credentials before status inspection and authorized authentication retry", async () => {
  const f = fixture(
    z.object({
      apiKey: z.string().trim(),
      region: z.string().default("fixture"),
    }),
  );
  const config = { apiKey: " fixture-key " };
  mockHttp({}, 401);
  await f.registry.lookup(
    [f.provider.key],
    { mediaModule: "books", hints: { title: "Denied normalized" } },
    new Map([[f.provider.key, config]]),
  );
  expect(
    (await infrastructure.cacheStatus(f.provider, config)).lastFailure
      ?.requiresConfiguration,
  ).toBe(true);
  await infrastructure.retryAuthentication(f.provider, config);
  expect(
    (await infrastructure.cacheStatus(f.provider, config)).lastFailure
      ?.requiresConfiguration,
  ).toBe(false);
});

it.each(["headers", "body"])(
  "counts %s timeouts without negative caching and opens the circuit",
  async (phase) => {
    const f = fixture();
    // Start the simulated timeout only after database admission. Otherwise
    // a busy runner can spend the whole HTTP budget waiting for its slot.
    let timer: AbortController;
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      if (ms !== 40) return timeout(ms);
      timer = new AbortController();
      return timer.signal;
    });
    f.provider.fetch = async () => {
      await outboundFetchJson("https://203.0.113.10/timeout", {
        timeoutMs: 40,
      });
      return null;
    };
    await infrastructure.configure(f.provider, { failureThreshold: 2 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, options: RequestInit) => {
        const expire = () =>
          timer.abort(new DOMException("Timed out", "TimeoutError"));
        if (phase === "headers") {
          queueMicrotask(expire);
          return new Promise((_resolve, reject) =>
            options.signal!.addEventListener(
              "abort",
              () => reject(options.signal!.reason),
              { once: true },
            ),
          );
        }
        return new Response(
          new ReadableStream({
            pull() {
              expire();
            },
            start(controller) {
              options.signal!.addEventListener(
                "abort",
                () => controller.error(options.signal!.reason),
                { once: true },
              );
            },
          }),
        );
      }),
    );
    for (let i = 0; i < 2; i++) {
      expect((await f.lookup(`timeout-${i}`))[0].outcome).toBe("failed");
      await pool.query(
        "UPDATE metadata_provider_control SET retry_at=NULL WHERE upstream_id=$1",
        [f.provider.key],
      );
    }
    expect(await f.lookup("circuit")).toMatchObject([
      { outcome: "unavailable", error: { reason: "circuit" } },
    ]);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM metadata_provider_cache WHERE upstream_id=$1 AND state='negative'",
          [f.provider.key],
        )
      ).rows[0].n,
    ).toBe(0);
  },
);

it("shares normalized candidates across users and registries, preserves provenance, and isolates credentials and versions", async () => {
  const { provider, registry } = fixture(),
    fetch = mockHttp();
  const context = {
    mediaModule: "books" as const,
    hints: { title: "  Shared   Title " },
    userId: "first-user",
  };
  const config = new Map([[provider.key, { apiKey: "private-token-one" }]]);
  const first = await registry.lookup([provider.key], context, config);
  const secondRegistry = new MetadataProviderRegistry(
    undefined,
    new MetadataProviderInfrastructure(
      createDb(pool),
      "fixture-secret-16-chars",
    ),
  );
  secondRegistry.register({
    key: provider.key,
    contractVersion: provider.contractVersion,
    provider,
  });
  const second = await secondRegistry.lookup(
    [provider.key],
    { ...context, userId: "second-user", hints: { title: "shared title" } },
    config,
  );
  expect(second).toEqual(first);
  expect(fetch).toHaveBeenCalledTimes(1);
  await registry.lookup(
    [provider.key],
    context,
    new Map([[provider.key, { apiKey: "private-token-two" }]]),
  );
  expect(fetch).toHaveBeenCalledTimes(2);
  const next = {
    ...provider,
    plugin: { ...provider.plugin, version: "1.1.0" },
  };
  const thirdRegistry = new MetadataProviderRegistry(undefined, infrastructure);
  thirdRegistry.register({
    key: next.key,
    contractVersion: next.contractVersion,
    provider: next,
  });
  await thirdRegistry.lookup([next.key], context, config);
  expect(fetch).toHaveBeenCalledTimes(3);
  const rows = (
    await pool.query(
      "SELECT * FROM metadata_provider_cache WHERE provider_key=$1",
      [provider.key],
    )
  ).rows;
  expect(JSON.stringify(rows)).not.toContain("private-token");
  expect(rows).toHaveLength(3);
  expect(first[0]?.result?.payload.$provider).toMatchObject({
    version: "1.0.0",
    externalId: "fixture-id",
  });
});

it("expires positive and valid negative results without caching transport failures as negatives", async () => {
  const f = fixture(),
    fetch = mockHttp({ match: false });
  expect(await f.lookup()).toMatchObject([{ outcome: "no-match" }]);
  await f.lookup();
  expect(fetch).toHaveBeenCalledTimes(1);
  await pool.query(
    "UPDATE metadata_provider_cache SET expires_at=now()-interval '1 second' WHERE provider_key=$1",
    [f.provider.key],
  );
  await f.lookup();
  expect(fetch).toHaveBeenCalledTimes(2);
  mockHttp({ error: "unavailable" }, 503);
  expect(await f.lookup("failure")).toMatchObject([
    { outcome: "failed", error: { retryable: true } },
  ]);
  const rows = (
    await pool.query(
      "SELECT state,candidate FROM metadata_provider_cache WHERE provider_key=$1",
      [f.provider.key],
    )
  ).rows;
  expect(rows.filter((row) => row.state === "negative")).toHaveLength(1);
  expect(
    rows.find((row) => row.state === "negative")?.candidate.provenance,
  ).toMatchObject({
    providerKey: f.provider.key,
    implementationVersion: "1.0.0",
    contractVersion: f.provider.contractVersion,
  });
  expect(rows.find((row) => row.state === "failed")?.candidate).toBeNull();
});

it("coalesces concurrent identical lookups into one actual HTTP request", async () => {
  const f = fixture();
  const fetch = vi.fn(async () => {
    await delay(100);
    return new Response('{"title":"One request"}');
  });
  vi.stubGlobal("fetch", fetch);
  const results = await Promise.all(
    Array.from({ length: 8 }, () => f.lookup()),
  );
  expect(results.every((result) => result[0]?.outcome === "completed")).toBe(
    true,
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("counts every HTTP call in a multi-request lookup and shares window and daily budgets", async () => {
  const f = fixture(),
    fetch = mockHttp();
  f.provider.fetch = async () => {
    await outboundFetchJson("https://203.0.113.10/one");
    await outboundFetchJson("https://203.0.113.10/two");
    return null;
  };
  await infrastructure.configure(f.provider, { requestsPerWindow: 1 });
  expect(await f.lookup()).toMatchObject([
    { outcome: "unavailable", error: { reason: "budget" } },
  ]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(
    (
      await pool.query(
        "SELECT window_requests FROM metadata_provider_control WHERE upstream_id=$1",
        [f.provider.key],
      )
    ).rows[0].window_requests,
  ).toBe(1);
  f.provider.fetch = metadataProviderFixture(f.provider.key).fetch;
  await infrastructure.configure(f.provider, {
    requestsPerWindow: 100,
    dailyBudget: 1,
  });
  expect(await f.lookup("different")).toMatchObject([
    { outcome: "unavailable", error: { reason: "budget" } },
  ]);
  await pool.query(
    "UPDATE metadata_provider_control SET day_started_at=now()-interval '25 hours' WHERE upstream_id=$1",
    [f.provider.key],
  );
  expect(await f.lookup("after reset")).toMatchObject([
    { outcome: "completed" },
  ]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("enforces rate limits and honors Retry-After, circuit opening and recovery", async () => {
  const f = fixture(),
    fetch = mockHttp();
  await infrastructure.configure(f.provider, {
    minIntervalMs: 1000,
    maxWaitMs: 100,
  });
  await f.lookup();
  expect(await f.lookup("rate limited")).toMatchObject([
    { outcome: "unavailable", error: { reason: "rate-limit" } },
  ]);
  expect(fetch).toHaveBeenCalledTimes(1);
  await infrastructure.configure(f.provider, {
    minIntervalMs: 0,
    failureThreshold: 2,
    circuitMs: 300,
  });
  await pool.query(
    "UPDATE metadata_provider_control SET next_request_at=now()-interval '1 second' WHERE upstream_id=$1",
    [f.provider.key],
  );
  mockHttp({ error: "slow down" }, 429, { "Retry-After": "2" });
  await f.lookup("first failure");
  let state = await infrastructure.availability(f.provider);
  expect(new Date(state.retry_at).getTime()).toBeGreaterThan(Date.now() + 1200);
  expect(await f.lookup("during cooldown")).toMatchObject([
    { outcome: "unavailable", error: { reason: "backoff" } },
  ]);
  await pool.query(
    "UPDATE metadata_provider_control SET retry_at=now()-interval '1 second' WHERE upstream_id=$1",
    [f.provider.key],
  );
  await f.lookup("second failure");
  expect(await f.lookup("circuit open")).toMatchObject([
    { outcome: "unavailable", error: { reason: "circuit" } },
  ]);
  state = await infrastructure.availability(f.provider);
  expect(state.failures).toBe(2);
  await pool.query(
    "UPDATE metadata_provider_control SET retry_at=now()-interval '1 second',circuit_until=now()-interval '1 second' WHERE upstream_id=$1",
    [f.provider.key],
  );
  mockHttp();
  expect(await f.lookup("recovery probe")).toMatchObject([
    { outcome: "completed" },
  ]);
  expect((await infrastructure.availability(f.provider)).failures).toBe(0);
});

it("bounds active requests and admits waiting interactive work before bulk work", async () => {
  const f = fixture();
  await infrastructure.configure(f.provider, {
    concurrency: 1,
    maxWaitMs: 2000,
  });
  const policy = await infrastructure.policy(f.provider),
    signal = new AbortController().signal;
  const held = await infrastructure.acquire(f.provider, policy, "bulk", signal),
    order: string[] = [];
  const bulk = infrastructure
    .acquire(f.provider, policy, "bulk", signal)
    .then(async (admission) => {
      order.push("bulk");
      await admission.release();
    });
  await until(
    async () =>
      (
        await pool.query(
          "SELECT count(*)::int n FROM metadata_provider_requests WHERE upstream_id=$1 AND state='waiting'",
          [f.provider.key],
        )
      ).rows[0].n === 1,
  );
  const interactive = infrastructure
    .acquire(f.provider, policy, "interactive", signal)
    .then(async (admission) => {
      order.push("interactive");
      await delay(50);
      await admission.release();
    });
  await until(
    async () =>
      (
        await pool.query(
          "SELECT count(*)::int n FROM metadata_provider_requests WHERE upstream_id=$1 AND state='waiting'",
          [f.provider.key],
        )
      ).rows[0].n === 2,
  );
  expect(
    (
      await pool.query(
        "SELECT count(*)::int n FROM metadata_provider_requests WHERE upstream_id=$1 AND state='active'",
        [f.provider.key],
      )
    ).rows[0].n,
  ).toBe(1);
  await held.release();
  await Promise.all([bulk, interactive]);
  expect(order).toEqual(["interactive", "bulk"]);
});

it("rejects stale cache owners and preserves the replacement candidate", async () => {
  const f = fixture();
  let release!: () => void, reached!: () => void;
  const started = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let calls = 0;
  f.provider.fetch = async () => {
    if (++calls === 1) {
      reached();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { payload: { title: "Stale" } };
    }
    return { payload: { title: "Replacement" } };
  };
  const stale = f.lookup();
  await started;
  await pool.query(
    "UPDATE metadata_provider_cache SET lease_until=now()-interval '1 second' WHERE provider_key=$1",
    [f.provider.key],
  );
  expect(await f.lookup()).toMatchObject([
    { result: { payload: { title: "Replacement" } } },
  ]);
  release();
  expect(await stale).toMatchObject([
    { outcome: "unavailable", error: { reason: "ownership" } },
  ]);
  expect(await f.lookup()).toMatchObject([
    { result: { payload: { title: "Replacement" } } },
  ]);
});

it("cancels active HTTP without accepting a result or creating a negative cache entry", async () => {
  const f = fixture(),
    controller = new AbortController();
  let reached!: () => void;
  const started = new Promise<void>((resolve) => {
    reached = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: unknown, options: RequestInit) => {
      reached();
      await new Promise((_resolve, reject) =>
        options.signal?.addEventListener(
          "abort",
          () => reject(new Error("cancelled")),
          { once: true },
        ),
      );
      return new Response("{}");
    }),
  );
  const pending = f.lookup("cancelled", { signal: controller.signal });
  await started;
  controller.abort();
  expect(await pending).toMatchObject([{ outcome: "cancelled" }]);
  expect(
    (
      await pool.query(
        "SELECT state FROM metadata_provider_cache WHERE provider_key=$1",
        [f.provider.key],
      )
    ).rows[0].state,
  ).toBe("failed");
  expect(
    (
      await pool.query(
        "SELECT count(*)::int n FROM metadata_provider_requests WHERE upstream_id=$1",
        [f.provider.key],
      )
    ).rows[0].n,
  ).toBe(0);
});

it("bounds retained entries and bytes and cleans expired candidates without touching live claims", async () => {
  const f = fixture(),
    fetch = mockHttp();
  await infrastructure.configure(f.provider, {
    maxEntries: 2,
    maxBytes: 2048,
    maxEntryBytes: 1024,
  });
  await f.lookup("first");
  await f.lookup("second");
  await f.lookup("third");
  const rows = (
    await pool.query(
      "SELECT cache_key,bytes FROM metadata_provider_cache WHERE provider_key=$1",
      [f.provider.key],
    )
  ).rows;
  expect(rows).toHaveLength(2);
  expect(rows.reduce((sum, row) => sum + row.bytes, 0)).toBeLessThanOrEqual(
    2048,
  );
  await pool.query(
    "UPDATE metadata_provider_cache SET expires_at=now()-interval '1 second' WHERE provider_key=$1",
    [f.provider.key],
  );
  await pool.query(
    "INSERT INTO metadata_provider_cache(cache_key,provider_key,upstream_id,state,claim_id,lease_until) VALUES($1,$2,$2,'pending',$3,now()+interval '1 minute')",
    [randomUUID(), f.provider.key, randomUUID()],
  );
  expect(await infrastructure.cleanup(f.provider.key)).toBe(rows.length);
  mockHttp({ title: "x".repeat(2000) });
  await f.lookup("oversize");
  await f.lookup("oversize");
  expect(
    (
      await pool.query(
        "SELECT count(*)::int n FROM metadata_provider_cache WHERE provider_key=$1",
        [f.provider.key],
      )
    ).rows[0].n,
  ).toBe(1);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("requires live administration permission for explicit cache bypass", async () => {
  const f = fixture(),
    fetch = mockHttp(),
    service = new MetadataService(db, f.registry, "fixture-secret-16-chars");
  await service.upsertProvider({
    key: f.provider.key,
    contractVersion: f.provider.contractVersion,
    enabled: true,
  });
  const userId = randomUUID();
  await db.insert(schema.users).values({
    id: userId,
    displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
    discriminator: "2051",
    profileHandle: `cache-${userId}`,
    email: `${userId}@test.local`,
    displayName: "Cache fixture",
    passwordHash: "not-used",
  });
  const role = await db.query.roles.findFirst({
    where: eq(schema.roles.name, "admin"),
  });
  await db.insert(schema.userRoles).values({ userId, roleId: role!.id });
  const context = { hints: { title: "Bypass" }, userId };
  await service.fetchForSubject(context);
  await service.fetchForSubject(context);
  expect(fetch).toHaveBeenCalledTimes(1);
  await service.fetchForSubject({ ...context, cacheMode: "refresh" });
  expect(fetch).toHaveBeenCalledTimes(2);
  await db.delete(schema.userRoles).where(eq(schema.userRoles.userId, userId));
  await expect(
    service.fetchForSubject({ ...context, cacheMode: "refresh" }),
  ).rejects.toThrow("administration permission");
  expect(fetch).toHaveBeenCalledTimes(2);
  await service.upsertProvider({
    key: f.provider.key,
    contractVersion: f.provider.contractVersion,
    enabled: false,
  });
});

function worker(key: string, hang = false, title = "Process fixture") {
  const child = fork(
    fileURLToPath(
      new URL("./helpers/metadata-provider-process.ts", import.meta.url),
    ),
    [],
    {
      execArgv: ["--import", "tsx"],
      env: {
        ...process.env,
        FEYLORE_PROVIDER_FIXTURE: key,
        FEYLORE_PROVIDER_HANG: String(hang),
        FEYLORE_PROVIDER_TITLE: title,
      },
      silent: true,
    },
  );
  children.push(child);
  const events: Array<{ event: string; results?: Array<{ outcome: string }> }> =
    [];
  child.on("message", (message) =>
    events.push(message as (typeof events)[number]),
  );
  const exited = new Promise<void>((resolve) =>
    child.once("exit", () => resolve()),
  );
  return { child, events, exited };
}
it("coalesces across actual processes and recovers a terminated request owner", async () => {
  const f = fixture();
  await infrastructure.configure(f.provider, {
    claimLeaseMs: 1500,
    requestLeaseMs: 1000,
  });
  const first = worker(f.provider.key),
    second = worker(f.provider.key);
  await Promise.all([first.exited, second.exited]);
  expect(
    [...first.events, ...second.events].filter(
      (event) => event.event === "request",
    ),
  ).toHaveLength(1);
  expect(
    [...first.events, ...second.events].filter(
      (event) => event.event === "result",
    ),
  ).toHaveLength(2);
  expect(
    [...first.events, ...second.events]
      .filter((event) => event.event === "result")
      .every((event) => event.results?.[0]?.outcome === "completed"),
  ).toBe(true);
  await pool.query(
    "DELETE FROM metadata_provider_cache WHERE provider_key=$1",
    [f.provider.key],
  );
  const killed = worker(f.provider.key, true);
  await until(async () =>
    killed.events.some((event) => event.event === "request"),
  );
  killed.child.kill();
  await killed.exited;
  await pool.query(
    "UPDATE metadata_provider_cache SET lease_until=now()-interval '1 second' WHERE provider_key=$1",
    [f.provider.key],
  );
  await pool.query(
    "UPDATE metadata_provider_requests SET lease_until=now()-interval '1 second' WHERE upstream_id=$1",
    [f.provider.key],
  );
  const replacement = worker(f.provider.key);
  await replacement.exited;
  expect(
    replacement.events.find((event) => event.event === "result")?.results?.[0]
      ?.outcome,
  ).toBe("completed");
  expect(
    (
      await pool.query(
        "SELECT state FROM metadata_provider_cache WHERE provider_key=$1",
        [f.provider.key],
      )
    ).rows[0].state,
  ).toBe("positive");
}, 20_000);

it("enforces one upstream budget across independent worker processes and different lookups", async () => {
  const f = fixture();
  await infrastructure.configure(f.provider, { requestsPerWindow: 1 });
  const first = worker(f.provider.key, false, "First"),
    second = worker(f.provider.key, false, "Second");
  await Promise.all([first.exited, second.exited]);
  const events = [...first.events, ...second.events];
  expect(events.filter((event) => event.event === "request")).toHaveLength(1);
  const outcomes = events
    .filter((event) => event.event === "result")
    .flatMap((event) => event.results ?? [])
    .map((result) => result.outcome)
    .sort();
  expect(outcomes).toEqual(["completed", "unavailable"]);
}, 15_000);

it("keeps a valid cached candidate when an authorized refresh fails", async () => {
  const f = fixture();
  mockHttp({ title: "Valid cached metadata" });
  const first = await f.lookup();
  mockHttp({}, 503);
  expect(await f.lookup("Fixture", { cacheMode: "refresh" })).toMatchObject([
    { outcome: "failed" },
  ]);
  expect(await f.lookup()).toEqual(first);
});

it("enforces live budgets between HTTP calls and shared mandatory floors across upstream mirrors", async () => {
  const f = fixture(),
    fetch = mockHttp();
  f.provider.fetch = async () => {
    await outboundFetchJson("https://203.0.113.10/first");
    await infrastructure.configure(f.provider, { dailyBudget: 1 });
    await outboundFetchJson("https://203.0.113.10/second");
    return null;
  };
  expect(await f.lookup()).toMatchObject([
    { outcome: "unavailable", error: { reason: "budget" } },
  ]);
  expect(fetch).toHaveBeenCalledTimes(1);
  const source = {
    ...f.provider,
    key: `source-${randomUUID()}`,
    descriptor: { ...f.provider.descriptor, id: "placeholder" },
    requirements: { minIntervalMs: 1000 },
  };
  source.descriptor.id = source.key;
  const mirror = {
    ...source,
    key: `mirror-${randomUUID()}`,
    descriptor: { ...source.descriptor, id: "placeholder" },
    requirements: undefined,
  };
  mirror.descriptor.id = mirror.key;
  const registry = new MetadataProviderRegistry(undefined, infrastructure);
  registry.register({
    key: source.key,
    contractVersion: source.contractVersion,
    provider: source,
  });
  registry.register({
    key: mirror.key,
    contractVersion: mirror.contractVersion,
    provider: mirror,
  });
  await expect(
    infrastructure.configure(mirror, { minIntervalMs: 0 }),
  ).rejects.toThrow("Provider requirements");
  expect((await infrastructure.policy(mirror)).minIntervalMs).toBe(1000);
});

it("applies reduced TTLs and quota maintenance to already cached candidates", async () => {
  const f = fixture(),
    fetch = mockHttp();
  await f.lookup("first");
  await f.lookup("second");
  await f.lookup("third");
  await infrastructure.configure(f.provider, { maxEntries: 1 });
  expect(await infrastructure.cleanup(f.provider.key)).toBe(2);
  await infrastructure.configure(f.provider, { positiveTtlMs: 50 });
  await pool.query(
    "UPDATE metadata_provider_cache SET retrieved_at=now()-interval '1 second' WHERE provider_key=$1",
    [f.provider.key],
  );
  await f.lookup("third");
  expect(fetch).toHaveBeenCalledTimes(4);
});

it("applies persisted expiration policy and keeps user-scoped candidates isolated", async () => {
  const f = fixture(),
    fetch = mockHttp();
  await infrastructure.configure(f.provider, { positiveTtlMs: 50 });
  Object.assign(f.provider, { cacheScope: "user" });
  expect(await f.lookup("expiry")).toMatchObject([
    { outcome: "failed", error: { code: "configuration", retryable: false } },
  ]);
  expect(fetch).not.toHaveBeenCalled();
  await f.lookup("expiry", { userId: "first" });
  await f.lookup("expiry", { userId: "second" });
  expect(fetch).toHaveBeenCalledTimes(2);
  await delay(80);
  await f.lookup("expiry", { userId: "first" });
  expect(fetch).toHaveBeenCalledTimes(3);
});

# Bundled metadata providers

Feylore ships trusted TypeScript providers. `MetadataProvider` in
[`src/shared/metadata-contract/index.ts`](../src/shared/metadata-contract/index.ts)
is contract `feylore.metadata.provider.v1`. There is no runtime package loader.

## Contract and ownership

Each provider directory owns its descriptor, configuration, client, response
validation, parsing and candidate mapping. Hardcover and Open Library are the
reference implementations; their fixture tests are in `tests/providers/`.

| Contract member | Meaning |
|---|---|
| `key`, `contractVersion` | Stable plugin identity and executable contract |
| `plugin.version`, `plugin.upstreamId` | Implementation provenance and independent voting source; mirrors declare the original upstream |
| `plugin.lookupMethods` | Supported search/identifier methods; empty for extraction-only or unimplemented sources, which do not register a lookup capability |
| `descriptor` | Modules, canonical fields, provider-specific evidence fields and configuration/credential form descriptors |
| `configuration` | Optional provider-owned Zod schema; otherwise validated string settings are derived from the owned form descriptors |
| `fetch(context, config)` | Existing automatic hint-based lookup, returning a normalized candidate or `null` |
| `search`, `lookup` | Optional explicit operations; reference searches return at most one identity-selected candidate, preserving their existing bounded queries |
| `artwork`, `ratings`, `localDataset` | Optional independent operations using the same candidate contract; absence means unavailable, not an empty implementation |
| `context.signal` | Cancellation; shared outbound requests inherit it through the invocation scope |
| `infrastructure`, `requirements` | Recommended cache/execution defaults and mandatory minimum request interval / maximum concurrency; shared PostgreSQL controls enforce them per upstream |
| `datasets` | Optional provider-owned dataset descriptors, release discovery, bounded record parsing and indexed local lookup; shared service owns activation and tasks |
| `cacheKey(context)`, `cacheScope` | Optional provider-owned normalized lookup plan; default shared scope, or explicit `user` scope for private account evidence |

Candidates contain `externalId` and a JSON `payload` with canonical field names
and declared provider evidence. They contain no database handles, canonical
mutations or credentials. HTTP uses the existing bounded HTTPS outbound service.
The registry validates candidate structure, stamps `$provider` provenance
(identity, upstream, implementation/contract version, source record and retrieval
time), and rejects results returned after cancellation.

The metadata registry adapts these operations to the existing `CapabilityRegistry`.
Application context injects the **same registry instance** used by ingestion.
`metadata.<key>` is the lookup capability; optional operations receive separate
capability IDs. Core selects applicable enabled modules/methods, validates
configuration and returns structured completed, no-match, unavailable, cancelled
or failed outcomes. Errors expose a stable category and retry eligibility rather
than upstream text or secrets. One provider failure does not discard healthy results.

## Reconciliation and persistence

`MetadataService.reconcileFields` normalizes copies using the existing vocabulary
and language service, then invokes the shared merge engine. Original candidate
evidence remains in `metadata_records`, even for protected fields. Provider
refresh, book re-extraction and the existing metadata job paths use this service;
manual editor projections use the same engine. Bulk-dispatched metadata jobs use
the same resolution functions. Music and audiobook lookup no longer depend on a
particular provider identifier being present. Video refresh accepts registered
video providers; People refresh retains its existing explicit adoption behavior.

`POST /api/v1/books/metadata/fetch` accepts `bookRefs` (1–100), authorizes the
entire selection before dispatch, deduplicates canonical subjects and schedules
the same `metadata.ingest` jobs at bulk priority. Publications without a file
return explicit `no-file` outcomes. The single-book route uses the same dispatch
service. Workers recheck requesting-user access before Book resolution. No bulk
administration UI or new scheduling engine is introduced.

The durable ten-stage pipeline also uses shared reconciliation for its
embedded-only metadata stage. Decision evidence lives in its stage checkpoint
before canonical publication. It still makes zero outbound provider requests.
This change does not enable remote ingestion profiles or deferred enrichment.

The existing module matching-rules API stores these settings in its JSON policy:

```json
{
  "strategy": "consensus",
  "providerWeights": { "hardcover": 2, "open-library": 1 },
  "fieldStrategies": { "description": "priority", "genres": "union" }
}
```

Consensus is the default; weighted, priority and opt-in collection union are
available. Weights must be finite numbers from 0 to 100. Missing values abstain.
Only the first nonempty eligible contribution per upstream votes for a field.
Comparison uses Unicode/whitespace/case normalization, normalized ISBN keys and
order-independent collection keys; winning display values remain intact.
Ties prefer compatible existing values when supplied, then configured source
priority. Known conflicting ISBN editions cannot contribute edition-specific
fields when the subject identifier is available. Unknown identity is not proof of
edition compatibility.

Persisted reconciliation records include selected values, source keys, supporting
sources, scores, alternative counts and effective rules. The underlying candidate
records retain conflicts and provider provenance. Existing canonical services own
writes, indexing and user state. Protected fields, including JSON-null intentional
clears, do not vote and are rechecked before automatic Book canonical writes.
Existing lock/unlock APIs are retained.

## Provider inventory and limits

| Provider | Current operation |
|---|---|
| Hardcover | Books/comics search and ISBN lookup; credential schema and response validation; artwork/rating evidence included in candidates |
| Open Library | Existing publication search, ISBN/edition selection, Comic/Book metadata and author resolution; no credentials |
| Audible through AudNexus | Existing ASIN lookup; upstream identity `audible` |
| MusicBrainz | Existing release/recording identifier lookup |
| Wikidata | Existing person identifier/search parsing; provider-specific identifier interpretation stays in its plugin |
| Apple Books, IMDb, Lubimyczytac | Descriptor-only, explicitly unavailable; not claimed as working providers |
| Embedded OPF, filename, Music tags | Existing extraction identities; metadata fetch is not a second extraction implementation |

No live upstream compatibility or API availability is asserted by mocked tests.
Audible, MusicBrainz and Open Library distinguish a valid 404/no-match from a
request failure. Malformed Hardcover/Wikidata responses fail validation. Optional
Open Library details may omit a missing 404 record; transport failures propagate.
Hardcover/Open Library retain bounded selected-candidate searches. Local Open Library/MusicBrainz dataset lookup now uses the same registered
provider identities; see [dataset setup](METADATA-DATASETS.md). Deferred
enrichment and richer administration/presentation remain separate work.

## Edition safety and protected writes

`metadata-field-scope.ts` defines edition-sensitive fields. Remote edition
contributions require compatible strong ISBN/ASIN evidence, including ISBN
checksum validation and ISBN-10/13 equivalence. Conflicting or unidentified
edition cohorts abstain; Work fields can still contribute. Language and physical
format conflicts also exclude edition fields. `$identity` records Work/Edition
lineage and selected-edition identifiers. Only artwork may explicitly declare
Work scope to override its default edition scope; a provider cannot bypass
page-count protection by declaring it a Work field. Hardcover maps matched
edition publication dates and page counts to canonical edition fields, keeps its
book-level page count as provider-specific evidence, and maps the book release
date to original Work publication date.

Canonical field writes and participating Book, audiobook, Music and Movie
metadata applications share a subject-scoped PostgreSQL advisory transaction.
Override reads, canonical updates and provenance commit together. Manual edits
and automated writes serialize in either order, including deliberately cleared
JSON-null fields. Ordinary Book edit and author/genre routes establish overrides.
Unknown editions safely abstain; this is not a canonical identity-model redesign.

## Persistent candidates and shared execution

Migration `0079_metadata_provider_infrastructure.sql` adds candidate cache,
upstream controls and leased HTTP admissions. Cache normalized provider
candidates **before reconciliation**, never final canonical values or credentials.
Keys include provider/upstream, implementation and contract versions, operation,
module, normalized lookup plan and an HMAC configuration scope. User-scoped
providers additionally include requesting-user identity. Hardcover/Open Library
own their search-plan keys. Cache reuse retains original retrieval provenance.

Defaults are seven days positive, one hour negative, 10,000 entries / 100 MiB per
upstream and 1 MiB per entry. Expiration, retention and request controls are
configurable through the existing provider PATCH API's `infrastructure` object.
Omitted PATCH settings retain their values. Oversized results remain usable but
are not cached. Failed requests never become negative results; a failed forced
refresh preserves still-fresh cached evidence. UUID claims, renewable leases and
conditional commits coalesce identical requests across processes and reject
stale owners. Startup/hourly `metadata.cache.cleanup` uses the shared task system,
bounded expiry/quota sweeps and excludes live claims.

Actual outbound HTTP calls, including redirect hops and detail requests, consume
shared PostgreSQL rate-window and 24-hour budgets. Active request leases enforce
concurrency across workers. Waiting interactive calls precede bulk calls; they
cannot preempt an active request. Retry-After, bounded exponential backoff and a
provider-wide circuit breaker gate new calls, with one recovery probe at a time.
Success is recorded after complete parsing, not at response headers. Transport,
body timeout and malformed-response failures count once per failed operation;
caller cancellation does not poison provider health. Availability outcomes expose
a safe category, retry eligibility and next eligible time without upstream text.

Bundled defaults are conservative application policies, including 5,000 calls/day,
not assertions of vendor account allowances. Required one-second spacing for
Hardcover, unidentified Open Library clients and MusicBrainz follows their
[Hardcover API](https://docs.hardcover.app/api/getting-started/),
[Open Library API](https://openlibrary.org/developers/api?show_page_status=1) and
[MusicBrainz rate-limit](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting)
documentation. Administrators may tighten limits; plugins sharing an upstream
share its strictest registered requirements and counters.

`GET /api/v1/metadata/providers/:key/infrastructure` requires provider-read
permission. Provider PATCH requires provider-write permission. Authorized Book
single/bulk fetch accepts `refreshCache: true`; the worker rechecks provider-write
permission before bypass. Bypass and connection tests still consume shared HTTP
admissions. Ordinary cache hits need no outbound admission. Persisted sanitized
provider outcomes support diagnosis. Embedded-only ingestion performs no lookup.

Limits: budget windows are fixed/tumbling, not a distributed sliding window.
Cache quotas measure serialized candidate bytes, not physical PostgreSQL disk;
large quota reductions may require multiple bounded cleanup cycles. A crash after
an upstream response but before cache commit may repeat that request after lease
expiry. There is no deferred retry scheduler, automatic remote intake profile,
new administration UI in this implementation. Local dataset lifecycle and initial
provider adapters are documented in [dataset setup](METADATA-DATASETS.md). Interactive
priority does not reserve idle capacity or guarantee bulk fairness under an
unending interactive workload. Provider policy changes take effect at the next
HTTP admission; ongoing calls are not retroactively cancelled.

## Adding a bundled provider

Production ingestion and deferred processing consume these same provider contracts;
see [Automatic metadata enrichment](METADATA-ENRICHMENT.md) for policy, canonical
subject state, backend operations and fixed adaptive scheduling. Providers need no
separate ingestion or deferred adapter. `interactiveReserve` is enforced by the
shared PostgreSQL admission service when upstream capacity permits it.

1. Add `src/providers/<key>/` with an owned descriptor and `MetadataProvider`.
   Declare accurate modules, fields, lookup methods, version and upstream lineage.
   Use a Zod configuration schema for credentials or nontrivial settings.
2. Implement bounded requests through the shared outbound client and validate
   supported response shapes before mapping. Return normalized evidence; return
   `null` only for a valid no-match and throw for a failed lookup. Do not write
   canonical records or import ingestion orchestration.
   Declare upstream requirements/defaults and a normalized `cacheKey` when the
   lookup plan differs from generic hints. Mark private account candidates
   `cacheScope: "user"` and require a requesting user. Supply `$identity` for
   edition-sensitive evidence. Return `null` only after a valid no-match.
3. Add one registration to `bootstrapMetadataProviders`. Enable/configure the
   provider and select its field priorities through existing Metadata settings.
   No pipeline or merge-engine branch is needed.
4. Add mocked-HTTP provider tests under `tests/providers/` and list them in
   `tests/partitions.ts`. Exercise missing credentials, malformed responses,
   no-match, lookup/search and normalized mapping. Shared contract tests cover
   registration, optional operations, upstream deduplication and cancellation.

Run targeted tests with `pnpm exec vitest run --config vitest.unit.config.ts
tests/providers/<key>.test.ts tests/metadata-plugin-contract.test.ts`. Database
refresh/protection coverage is in `tests/metadata-ingest.test.ts` and requires a
fresh isolated PostgreSQL database through `TEST_DATABASE_URL`/`DATABASE_URL`.

## Validation evidence — 2026-12-04

Observed on native Windows with isolated PostgreSQL and real pg-boss workers;
provider HTTP responses were mocked. No production database, live provider API,
large workload or container build was used.

| Command / selection | Observed result |
|---|---|
| `pnpm exec vitest run --config vitest.unit.config.ts tests/metadata-plugin-contract.test.ts tests/metadata-module-resolution.test.ts tests/providers/hardcover.test.ts tests/providers/open-library.test.ts tests/metadata-merge.test.ts tests/metadata-sources.test.ts tests/metadata-canonical.test.ts tests/metadata-persistence.test.ts tests/movies-ingest.test.ts tests/unit.test.ts` | 48/48 across ten files |
| Integration config: `tests/metadata-ingest.test.ts tests/books-metadata-editor.test.ts tests/ingest-pipeline.test.ts` | Final fresh-database run: 15/15; includes actual bulk metadata jobs and zero provider calls during embedded-only ingestion with a provider enabled |
| Integration config: `tests/ingestion-groups.test.ts tests/ingestion-transfer-recovery.test.ts` | 35/35; grouped Audio/Music publication, actual process termination at storage/publication boundaries, cancellation, fencing, collisions, source changes, failed registration and retained sources |
| Integration config: `tests/metadata-providers.test.ts tests/metadata-policies.test.ts tests/people-metadata-edit.test.ts tests/metadata-formatting-service.test.ts` | 35/35 in the broader targeted run |
| `pnpm typecheck`; `pnpm exec tsc -p scripts/ingestion/tsconfig.json --noEmit` | Passed |
| ESLint and Prettier on changed TypeScript; `pnpm format:check`; `git diff --check` | Passed |
| `pnpm db:check`; fresh `pnpm db:migrate` | Passed, 68 journal entries; existing unjournaled `0013_shelf_icon_ids.sql` warning remains; no new migration |

The first new persistence test exposed SQL-null override insertion and an
unseeded field-policy duplicate insert; both services were corrected and the
fresh-database rerun passed. The first bulk test inherited the ingestion helper's
provider-disable mock; it was corrected to exercise real selection and now
asserts both zero ingestion lookups and two successful bulk provider calls.

`tests/music-ingest.test.ts` still has an unrelated failure: “enqueues album
import via API” expects 202 but receives 403. It reproduced in a fresh isolated
database using an untouched export of `5f0e38e` (2 passed, 1 failed), matching the
current-tree result. No authorization was weakened and the test was not skipped.
The full repository suite and live upstream API checks were not run.

## Shared infrastructure validation

Observed on native Windows, Node 26.12.1, PostgreSQL on localhost:55479 and
pnpm 11.24.0. All databases and media fixtures were isolated. HTTP was mocked;
two actual Node worker processes exercised shared admissions/cache ownership and
one was terminated during a pending request. Existing pg-boss metadata jobs were
validated separately. No real provider request or Docker build was performed.

| Command / selection | Observed result |
|---|---|
| Integration config: metadata-provider-infrastructure + metadata-ingest | 25/25: cache reuse, versions/credential scope, positive/negative expiry, concurrent requests, actual HTTP budgets, Retry-After, circuit probes, headers/body timeouts, interactive priority, stale claims, cancellation, bounded cleanup, live policy changes, failed-refresh preservation, actual child termination/recovery, atomic edit/refresh races in both orders and rollback |
| Final infrastructure-only rerun after private-cache user guard | 18/18; missing user rejected before network access |
| Unit config: metadata-provider-policy, metadata-edition-safety, metadata-plugin-contract, providers/hardcover, providers/open-library, metadata-merge, metadata-sources, metadata-module-resolution, metadata-canonical | 51/51 across nine files |
| Broader targeted integration selection: metadata-providers, books-metadata-editor, metadata-policies, ingest-pipeline | 28/28; policy API authorization/partial update/rate floors, normalized canonical persistence, real pg-boss bulk refresh, zero provider calls in embedded-only ingestion with a provider enabled |
| Fresh migration through 0079; upgrade from 0078 with existing Book/provider evidence/JSON-null override; repeated startup migration | Passed; existing metadata and null protection preserved |
| pnpm db:check | Passed, 80 journal entries |
| pnpm typecheck; pnpm exec tsc -p scripts/ingestion/tsconfig.json --noEmit | Passed |
| ESLint and Prettier on changed TypeScript; pnpm format:check; git diff --check | Passed |

The broader run initially exposed a PostgreSQL CASE parameter type ambiguity in
cache cleanup and an ISBN fallback type regression. Explicit numeric casts and
normalized OPF identifier types fixed them; the final 25-test run passed without
weakening assertions. A provider fixture also needed the actual Open Library
edition detail URL; its subsequent 11-test selection passed. Full-suite, live
upstream, Linux Docker and multi-architecture validation were not run. Existing
storage/format limitations and source retention defaults are unchanged.

## Automatic and deferred enrichment validation

Observed 2026-12-05 on native Windows, Node 26.12.1 and PostgreSQL 16.16 at
localhost:55479. The checkout uses pnpm 11.24.0; validation invoked the installed
Vitest/TypeScript/ESLint/Prettier entry points directly because the global pnpm is
9.15.9. All databases and media were isolated; provider HTTP was mocked. Actual
pg-boss workers and child process termination/restart were used. No live provider,
production media, complete dataset, Docker image build or benchmark was used.

| Selection/check | Observed result |
|---|---|
| Integration: `tests/metadata-enrichment.test.ts` | 17/17; actual stage 05 and canonical apply, all five policies, positive offline cache/activated Open Library dataset, bulk threshold, publication before deferred requests, same-subject deduplication, null-clear race during response, application-failure evidence/retry, valid negative cache, module fairness (4/module, 32/cycle), required identity review, control authorization and actual killed-worker recovery with fenced stale canonical writes |
| Integration: `tests/ingest-pipeline.test.ts tests/ingestion-automatic-groups.test.ts` | 27/27 in the final combined 42-test run; the other 15 were the then-current enrichment tests, subsequently extended to 17; covers all adopted modules, browser/watch/archive groups, interruption, duplicate publication, retained sources and hash-disabled reference-only media |
| Integration: `tests/job-execution.test.ts` on an explicitly migrated fresh database | 8/8 including clean teardown; independent workers, cancellation, stale-owner rejection, durable intent recovery and admission fairness |
| Integration: `tests/metadata-provider-infrastructure.test.ts tests/metadata-ingest.test.ts tests/jobs-handlers.test.ts` | Final fresh-database run: 28/28; shared cache/budgets across processes, protected canonical persistence, existing refresh and job-handler behavior |
| Unit: `metadata-provider-policy`, `metadata-edition-safety`, `metadata-plugin-contract`, `metadata-merge`, `metadata-module-resolution`, `metadata-canonical`, `task-key` | 52/52 across seven files |
| Fresh migrations; upgrade 0081 through 0083; repeated startup | Passed; 84 migration entries, existing settings preserved |
| App/server/ingestion-script TypeScript checks; ESLint and strict Prettier on changed TypeScript | Passed |
| `drizzle-kit check`; `scripts/check-migrations.mjs`; `git diff --check`; no-skips report guards | Passed; selected successful runs have zero skipped tests |

Validation found and fixed a concrete normalized-language identity regression
(`en` versus `English`) during coordinated duplicate publication. The existing
pipeline checkpoint expectation was updated to reconciliation version 2, retaining
its field/provenance assertions. A rejected-BEGIN change initially leaked
connections because Drizzle begins before its release/finally block; immediate
release plus safe explicit-caller cleanup fixed the execution teardown. The
unchanged HEAD export passed 8/8, and the final changed-tree execution run also
passed 8/8. An intermediate fresh combined run started the execution-only suite
before any migration and failed with missing tables; the standalone final run
explicitly migrated its database. No tests or assertions were skipped to pass.

Operational setup, backend endpoints and remaining scope are recorded in
[METADATA-ENRICHMENT.md](METADATA-ENRICHMENT.md). Shared maintenance now implements ING-13.12 end-of-import eligibility and ING-13.16 activation-triggered local-only draining; ordinary bounded cycles, provider backoff and randomized cadence remain authoritative. Approval workflows,
administration presentation, artist-level queue coalescing, broader canonical
edition writers, performance/load acceptance and Linux Docker/ARM64 validation
remain separate requirements. Full repository validation and live upstream
interoperability were not run in this wave.

## Administration Wave B — 2026-12-07

[Functional administration evidence](ADMINISTRATION.md#wave-b-functional-implementation) supersedes earlier statements that strategy/weight presentation, cache diagnostics and all metadata administration are outstanding. Implemented provider descriptors expose versions, upstream identity, fields, modules, methods, dataset/artwork/rating declarations and availability without config values. Tests/comparisons share existing admission. Authentication/429/5xx/transport failures record only a safe classification and timestamp; authentication failures now participate in ordinary shared backoff/breaker handling. Credential-scoped administrative suspension is now persisted; see the recovery contract below. Preview diagnostics recursively redact credential keys, known secret values and URL credentials/query parameters. Descriptor-only providers cannot return a successful placeholder connection test.


## Authentication recovery contract — 2026-12-09

A 401/403 records a keyed configuration fingerprint in the existing private failure diagnostic and pauses further remote HTTP for that configuration across infrastructure restarts. No credential or fingerprint is returned by public status; it exposes only safe reason/time and requiresConfiguration. Cached and local candidates stay available. Changed configuration or an authorized existing connection test releases the corresponding pause; neither resets daily/window budgets, Retry-After, circuit cooldown or ordinary backoff. Automatic refresh/retry does not release suspension. A paused authentication result is nonretryable without administrative intervention. Provider status gives an English localized recovery message using existing controls.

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
Older Audible/MusicBrainz adapters retain their existing null-on-request-failure
behavior. Optional Open Library detail requests may omit unavailable details.
Hardcover/Open Library use their existing selected-candidate search, not a new
interactive multi-result browser. Full edition-cohort reconciliation, atomic
serialization of simultaneous manual edits and refreshes, and richer per-field
decision presentation remain V1 work. Persistent caches, budgets, datasets,
enrichment scheduling and administration controls are separate backlog items.

## Adding a bundled provider

1. Add `src/providers/<key>/` with an owned descriptor and `MetadataProvider`.
   Declare accurate modules, fields, lookup methods, version and upstream lineage.
   Use a Zod configuration schema for credentials or nontrivial settings.
2. Implement bounded requests through the shared outbound client and validate
   supported response shapes before mapping. Return normalized evidence; return
   `null` only for a valid no-match and throw for a failed lookup. Do not write
   canonical records or import ingestion orchestration.
3. Add one registration to `bootstrapMetadataProviders`. Enable/configure the
   provider and select its field priorities through existing Metadata settings.
   No pipeline or merge-engine branch is needed.
4. Add mocked-HTTP provider tests under `tests/providers/` and list them in
   `tests/unit-files.ts`. Exercise missing credentials, malformed responses,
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

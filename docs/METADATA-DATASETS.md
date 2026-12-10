# Local metadata datasets

Feylore imports provider-owned lookup subsets into PostgreSQL. It does not install
an upstream database server or refresh the library automatically after activation.
Provider candidates still pass through shared reconciliation and user protection.

## Supported imports and licensing

| Provider / dataset ID | Supported input | Indexed lookup evidence |
|---|---|---|
| Open Library / `catalog` | Current five-column TSV, plain or gzip; all-types dump or a deliberately filtered current-record subset | Author names, Work/edition relationships, identifiers, exact normalized titles and publication metadata |
| MusicBrainz / `release` | Official JSON `release.tar.xz` containing `mbdump/release`, or extracted JSONL | Release MBID, title, artist credits and date |
| MusicBrainz / `recording` | Official JSON `recording.tar.xz` containing `mbdump/recording`, or extracted JSONL | Recording MBID, title, artist credits, duration and release references |

[Open Library's dump documentation](https://openlibrary.org/developers/dumps)
describes its monthly current-record format. Its
[licensing statement](https://openlibrary.org/developers/licensing) asserts no new
Internet Archive rights and notes that existing contribution rights may apply;
Feylore does not label the catalog CC0. Historical revisions, reading logs,
ratings, cover image downloads and arbitrary dump formats are unsupported.

The [MetaBrainz dataset catalog](https://metabrainz.org/datasets) documents JSON
entity exports. The official
[JSON download directory](https://data.metabrainz.org/pub/musicbrainz/data/json-dumps/)
provides version discovery and SHA256SUMS. Feylore retains core lookup fields only,
excluding supplementary tags, ratings, annotations and full upstream documents.
See [MusicBrainz data licensing](https://musicbrainz.org/doc/About/Data_License)
for the distinction between CC0 core data and supplementary licensed data.
Downloads remain subject to upstream terms; this implementation verifies SHA-256,
not detached GPG signatures.

Full production dumps are large. Importing them is an explicit administrator
operation, never seed/startup behavior. Provision PostgreSQL data/WAL space as
well as application staging space; index/JSON/WAL overhead is additional to the
compressed download. Full-catalog capacity and import-time benchmarking remain
unmeasured. Start with a representative filtered subset when sizing a deployment.

## Setup and backend operations

The standard container already bundles 7-Zip and its process resource wrapper.
MusicBrainz XZ decoding reuses that tool; `tar-stream` (MIT) inspects tar entries
in memory with backpressure. No additional container is required. Native Windows
development uses `ARCHIVE_READER_PATH` as described in the archive setup guide.

Staging lives under `STORAGE_ROOT/.metadata-datasets`, using generated version and
attempt identifiers. PostgreSQL stores dataset status, source references, parser
versions, checksums, checkpoints and indexes separately from canonical media.
Keep PostgreSQL and `STORAGE_ROOT` persistent across worker restarts.

All routes below use ordinary authenticated requests and the existing CSRF/origin
rules. Dataset reads require `metadata.providers.read`; mutations require
`metadata.providers.write`. Local imports also require `storage.read`. Workers
recheck current authority before reading sources and before activation.

1. `GET /api/v1/metadata/providers/open-library/datasets` lists registered
   descriptors, policy, active/available versions, update availability and the
   latest 20 versions (including the active version).
2. `PUT /api/v1/metadata/providers/open-library/datasets/catalog/configuration`
   replaces dataset settings. For example:

   ```json
   {
     "minFreeBytes": 1073741824,
     "maxDownloadBytes": 42949672960,
     "maxExpandedBytes": 429496729600,
     "maxIndexBytes": 107374182400,
     "maxRecords": 100000000,
     "retainDownload": false
   }
   ```

   Omitted fields use validated defaults. Optional `mirror` is a public HTTPS
   directory without credentials, query parameters or fragments. Open Library
   mirrors contain `ol_dump_latest.txt.gz`; MusicBrainz mirrors contain
   `<version>/release.tar.xz` and/or `<version>/recording.tar.xz`. Checksum discovery
   remains official. Private-network/HTTP mirrors are unsupported; use local
   imports for offline environments.
3. `POST /api/v1/metadata/providers/:key/datasets/:dataset/check` queues the
   registered update-check task. It reads only bounded manifests/headers. Poll
   `GET /api/v1/jobs/:id` and the dataset inventory for the available version.
4. `POST /api/v1/metadata/providers/:key/datasets/:dataset/import` queues download,
   verification and indexing for that checked version:

   ```json
   { "version": "<available.version>", "source": { "kind": "download" } }
   ```

   Open Library versions derive from Last-Modified; official downloads recheck
   that token. MusicBrainz uses LATEST and verifies the official SHA256SUMS entry.
   A configured mirror does not establish an authoritative version by itself.
5. For local import, place the dump inside a configured storage mount, including
   an external/read-only mount, and submit a root-relative source:

   ```json
   {
     "version": "my-filtered-2026-12-05",
     "source": {
       "kind": "local",
       "storageLocationId": "<configured-mount-UUID>",
       "relativePath": "datasets/catalog.txt.gz"
     },
     "sha256": "<optional-64-hex-expected-checksum>"
   }
   ```

   Omit `sha256` when unavailable. Filesystem paths never authorize access;
   source resolution uses the configured mount and shared traversal/symlink
   checks. Source files are copied, checked for concurrent changes and retained.
   Open Library does not supply a checksum through this selected discovery path:
   its computed SHA-256 proves staging consistency, not independent upstream
   verification. Supply an independently obtained checksum when available.
6. Cancel through `POST /api/v1/jobs/:id/cancel`. Resume the same durable version
   with `POST /api/v1/metadata/datasets/:versionUUID/retry`. A corrected source or
   changed parser needs a new import, not reuse of an incompatible checkpoint.
7. `DELETE /api/v1/metadata/datasets/:versionUUID` queues removal. Removal disables
   that version's lookups, then deletes index rows in bounded chunks and owned
   temporary files. It never deletes canonical metadata, protected user values,
   persisted candidate provenance or original imported files. Repeat removal if
   cancelled during cleanup. Removing a dataset never relaxes an offline policy.

Tasks are `metadata.dataset.check`, `metadata.dataset.import` and
`metadata.dataset.remove`. They use shared pg-boss execution, admission,
cancellation, attempt history and fencing. They are ready for future task
schedules; this wave adds no dataset-update scheduler or deferred enrichment.

## Retrieval and provider authoring

Provider PATCH accepts `retrievalPolicy`:

| Policy | Behavior |
|---|---|
| `local-cache-remote` (default) | Compatible local candidate, then fresh persistent cache, then permitted API |
| `local-cache` | Local candidate or fresh API-candidate cache; no outbound lookup |
| `local-only` | Local candidate only; a miss is `unavailable/local-miss` |
| `embedded-only` | No provider/dataset/cache lookup; existing embedded ingestion stays network-free |

A requesting context can tighten the configured policy, never relax it. Local
misses are not cached as upstream no-match. Local reads consume no remote API
admissions. Automatic metadata artwork acquisition also checks the winning
provider policy; offline providers do not initiate new remote cover fetches. Local candidates carry `$dataset` version, upstream and implementation
provenance plus normal `$provider` identity. They retain one vote for the same
upstream. Local candidates are not put in the remote cache, so activation/removal
does not expose stale dataset results through that cache.

Bundled providers declare `datasets: ProviderDataset[]` on the existing provider
contract. Each descriptor owns official release/checksum discovery, allowed
format, license/documentation, line parsing, selected fields, lookup keys and
lookup logic. Shared code owns files, limits, checkpoints, SQL persistence,
activation and tasks. `DatasetReader` offers bounded indexed `find`/`get`; plugins
receive no canonical write handle. Open Library uses bounded exact ISBN/title
matching; multiple candidate editions abstain instead of silently choosing one.
MusicBrainz requires a release/recording MBID; no new fuzzy music search is added.

## Recovery, resource limits and remaining work

Only one pending import per dataset can be reserved. Short indexing transactions
commit at most 100 records / about 2 MiB, including durable line checkpoints and
lookup keys. Individual lines are capped at 8 MiB and indexed records at 1 MiB.
Record/expanded/index/download quotas and staging free-space checks bound work.
Tar inspection accepts at most 32 ordinary entries, rejects traversal/links and
large unexpected companions, and writes no entry-controlled filesystem paths.
Decoder memory uses the existing reader limit; dataset decode/download deadlines
are 24 hours. No complete dump is loaded into memory.

Verified staged files survive interrupted indexing. Recovery rehashes them and
replays decompression to the committed line boundary, without repeating valid
record operations. Interrupted/unverified downloads restart from byte zero;
HTTP Range continuation remains outstanding. Failed/cancelled imports retain
checkpoints for retry, and the previous active version remains usable. Activation
switches the active pointer and version states in one fenced transaction.
Repeatable-read lookups see one complete dataset version during replacement.

Shared cache maintenance reconciles terminal task states and cleans stale owned
attempt files in bounded passes, excluding verified artifacts needed for retry.
Retained downloads are managed copies, independent of original source retention.
Logical index quotas do not measure physical PostgreSQL free space or WAL; the
operator must provision its database volume. Full dump scale, Linux Docker and
multi-architecture execution have not been validated by the small native Windows
fixtures. Automatic/notify update policies, byte-range download continuation,
complete catalog benchmarks, UI and full upstream format variants remain open.

## Validation evidence — 2026-12-05

Observed with Node 26.12.1, PostgreSQL 16.16, native Windows and isolated test
databases/storage. Provider/download HTTP responses were mocked; no production
dataset was downloaded. The tar.xz fixture used the actual configured 7-Zip
reader. Recovery terminated an actual pg-boss worker after a committed checkpoint,
expired its abandoned test lease, and restarted a worker against the same version.

Run selections with `node node_modules/vitest/vitest.mjs run --config
vitest.integration.config.ts <files>` or the corresponding unit config. Set
`DATABASE_URL` and `TEST_DATABASE_URL` to a fresh isolated test database. The worker
helper refuses databases whose names do not contain `test`.

| Selection / check | Observed result |
|---|---|
| `tests/metadata-datasets.test.ts` | 10/10: offline joined lookup, persisted dataset provenance, failed-update preservation, successful replacement, retained canonical values/null protection, cancellation/checkpoint replay, mirrors/checksums, actual gzip/tar.xz readers, unsafe entries, quotas, authorization, cleanup, original-source retention and killed-worker recovery |
| `tests/metadata-provider-infrastructure.test.ts` | 18/18: persistent cache and shared provider-control regressions, including actual separate processes |
| `tests/books-metadata-editor.test.ts` | 9/9: canonical editor, policy and authorization regressions |
| Final affected-pair rerun: `tests/metadata-ingest.test.ts tests/ingest-pipeline.test.ts` | 10/10, zero skips: protected-write races, canonical persistence, embedded cover extraction, actual pg-boss bulk refresh and zero provider calls from embedded ingestion |
| Unit selection: metadata-provider-policy, metadata-edition-safety, metadata-plugin-contract, providers/hardcover, providers/open-library, metadata-merge, metadata-sources, metadata-module-resolution, metadata-canonical | 51/51 across nine files, zero skips; includes the subsequent Hardcover mapping fix |
| Fresh migrations through 0081; 0079 → 0081 upgrade and repeated startup migrations | Passed; existing canonical title and offline retrieval policy preserved |
| Drizzle check and `scripts/check-migrations.mjs` | Passed, 82 journal entries |
| TypeScript checks for application, server and ingestion scripts; scoped ESLint; strict Prettier checks on task TypeScript | Passed |

The broader resumed integration run initially passed 46/47: direct metadata tests
left fixture-owned refresh jobs queued, which a later worker consumed during its
zero-provider-call assertion. Teardown now cancels only queued jobs referencing
that fixture's storage files; the affected pair passed with its assertions intact.
Post-run PostgreSQL inspection confirmed seven fixture refresh jobs cancelled and
zero fixture-owned jobs left queued.
Dataset staging was also isolated from shared seeded storage so cleanup cannot
remove another test's configured root. Earlier validation caught an overly strict
Open Library author-role schema; direct and nested references now both validate.
No tests were skipped or assertions weakened. These are targeted results, not a
full-suite or Linux Docker/multi-architecture validation claim.

## Maintenance update policies and activation

Dataset configuration supports `updatePolicy: manual | notify | automatic`; nonmanual configuration captures the authorized actor server-side and rechecks live provider administration before updates. `maintenance.metadata` uses shared budgets/circuits for checks and existing import jobs. Successful activation records durable eligible local-only enrichment work. See [maintenance behavior and tests](MAINTENANCE-IMPLEMENTATION.md).

## Administration Wave B — 2026-12-07

[Administration evidence](ADMINISTRATION.md#wave-b-functional-implementation) now exposes the registered Open Library/MusicBrainz lifecycle: official checks/downloads, HTTPS mirror configuration, authorized-root local archives, version integrity/checkpoint state, optional measured disk capacity, quotas, manual/notify/automatic policies, retained archive selection, shared task cancellation, eligible retry and inactive removal. Unknown disk size/space stays unknown rather than becoming a fabricated zero. Failed/cancelled-only retry is checked before dispatch. Failed updates retain the active valid version. Existing registered metadata maintenance schedules implement update policy; successful activation already records durable local-only enrichment work. Earlier manual-only/UI-pending statements are superseded for these implemented paths. Range continuation is implemented as described below; full-catalog sizing/benchmarks remain open.


## Interrupted HTTP continuation — 2026-12-09

The existing version source records an owned partial artifact and strong ETag/Last-Modified validator. Retry uses its actual file size and sends Range/If-Range only when a validator or expected SHA-256 allows integrity checking. A 206 must start at the saved offset with a consistent total/validator; a 200 safely truncates and starts again. No validator/checksum means a fresh owned artifact. Existing advisory ownership, live authorization, centralized outbound destination/redirect validation, cancellation, disk/download quotas, final full SHA-256 and atomic activation remain authoritative. Invalid ranges never activate. Published checksums remain optional evidence supplied by the upstream; none are invented.

The complete dataset suite covers interrupted download, ignored Range, invalid range, checksum failure, gzip/registered catalog parsing, indexing checkpoints, killed-worker recovery, quotas and protected active versions. Full-catalog import speed and disk sizing are separate acceptance.

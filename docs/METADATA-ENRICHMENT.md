# Automatic metadata enrichment

Stage 05 of the production ten-stage ingestion pipeline uses the shared provider
registry, candidate cache, activated datasets and reconciliation engine. It keeps
candidate/version evidence in its durable checkpoint. Canonical records are still
created only at verified publication. That transaction records one enrichment
intent per canonical subject and a durable `metadata.enrichment.apply` job. This
applies selected metadata through existing canonical services and search indexing;
it never schedules physical file writeback.

## Configuration

`GET /api/v1/metadata/enrichment` returns settings, persisted cycle status and
counts by module/state. `PUT /api/v1/metadata/enrichment/settings` accepts the
validated [shared settings contract](../src/shared/metadata-enrichment.ts).
These use existing metadata-provider read/write permissions. Defaults preserve
embedded-only ingestion and disable deferred cycles.

Each module has `mode`, `bulkThreshold`, `bulkMode`, `requiredIdentity` and
`desiredFields`. Required identity defaults to title; desired optional metadata
defaults to description. Field IDs must apply to the module. Existing canonical
writers determine which selected fields can be applied; edition-specific
provider evidence remains in metadata records rather than rewriting unrelated
editions. Review conflicts in the identity stage remain reviewable; missing
configured required identity blocks publication through the existing review flow.

| Mode | Acquisition |
|---|---|
| `embedded-only` | No provider, cache or dataset requests |
| `local-only` | Activated provider datasets; no remote HTTP |
| `local-cache` | Activated datasets then persistent candidates; no remote HTTP |
| `remote` | Datasets, cache, then permitted remote providers |
| `deferred-remote` | Datasets/cache during ingestion; optional remote work after publication |

Provider enablement, credentials, field priorities, edition compatibility, upstream
deduplication and configured provider retrieval restrictions remain authoritative.
An explicitly offline mode cannot be promoted by the bulk policy. Remote requests
use existing outbound authorization, request budgets, leases and circuit breakers.

Default bulk thresholds: Books/Comics 500; Audiobooks 250; Music 2,000;
Movies 100; TV 250; Podcasts/TTRPG 500. Bulk mode defaults to `deferred-remote`.
Counts are bounded at the threshold. An explicit batch or the same owner, library
and watched root's observed arrivals within one hour form the intake cohort.
Browser and watched arrivals share intake assignment. Policies/configuration are
snapshotted; the observed bulk decision is finalized before the first stage attempt.
Items already executing are not retroactively changed when more files arrive.
Thresholds never restrict ingestion eligibility or reset instance-wide budgets.

## Deferred execution

`metadata_enrichment_subjects` has one primary key per subject type/ID: Book
(including Comics/TTRPG), Audiobook, Music album, Movie, TV episode or Podcast
episode. Representations and duplicate files do not create separate requests.
Publication, ingestion and enrichment states are independent. States are
`not_required`, `pending`, `processing`, `completed`, `failed`, `disabled`.
Optional blanks do not prevent publication. Protected fields, including deliberate
null clears, count as settled and are rechecked under the canonical subject lock
immediately before persistence. User history, ownership and media files are untouched.

The existing worker checks the durable cycle intent each minute and at startup.
Each completed cycle chooses a new inclusive random delay of **31–150 minutes**.
The range is not configurable. `metadata_enrichment_control` persists the next
execution time and current run. Shared resource admission plus a PostgreSQL
advisory lock prevent overlapping instance-wide cycles. A restart resumes an
abandoned execution through existing job recovery; a terminal interrupted run
receives a fresh future delay. Downtime triggers at most one due cycle, never an
interval replay.

Cycles select at most four oldest eligible subjects per module, 32 total.
Recovery and reactivation queries are independently bounded. Each subject rechecks
authorization, current metadata, retained embedded evidence, datasets and cache
before remote access. A provider failure blocks further remote requests to that
provider during the cycle; persisted provider cooldown/budget/circuit controls also
apply across cycles and processes. Retry-After can extend subject eligibility.
Three actual retrieval/application attempts are allowed; temporary admission deferrals do not
consume attempts. Valid no-match is completed work, distinct from a failed request.
Unresolved work retains reasons and an authorized retry operation.

`interactiveReserve` in the existing provider policy reserves HTTP concurrency
and window/day budget for interactive work when the provider permits multiple
slots/requests. Defaults reserve one. Single-slot providers cannot preempt an
already active bulk request; their waiting admission remains interactive-first.

## Backend operations

- `POST /api/v1/metadata/enrichment/control`: `{ enabled?, paused? }`.
- `POST /api/v1/metadata/enrichment/run`: request a cycle; returns its job ID or
  null when disabled/paused. Repeated requests reuse the active run. Manual cycles
  still respect subject eligibility, retry bounds and provider limits.
- `GET /api/v1/metadata/enrichment/subjects?limit=50&after=book:ID`: bounded
  status/reasons and structured provider outcomes, without candidate payloads.
- `POST /api/v1/metadata/enrichment/subjects/:type/:id/retry`: checks canonical
  access, resets bounded attempts and queues shared application/reconciliation.

Disabling or pausing stops new cycle dispatch/subject admission; already completed
canonical work remains valid. It does not disable ordinary explicitly configured
remote ingestion or interactive refresh. No per-cycle notifications are emitted.
Dataset activation does not trigger full-library refresh. Pending work consults the
active dataset on its next eligible cycle; a separate activation-triggered local-only
drain remains outstanding (ING-13.16). No administration frontend is added here.

## Validation

Use fresh isolated PostgreSQL databases and mocked HTTP:

```sh
pnpm exec vitest run --config vitest.integration.config.ts tests/metadata-enrichment.test.ts
pnpm exec vitest run --config vitest.integration.config.ts tests/metadata-provider-infrastructure.test.ts tests/metadata-ingest.test.ts tests/ingest-pipeline.test.ts tests/job-execution.test.ts tests/jobs-handlers.test.ts
```

The enrichment fixtures exercise actual pg-boss ingestion/application/cycle jobs,
positive offline cache and activated-dataset lookup, bulk policies, no-match,
protected nulls (including an in-flight response race), canonical deduplication,
bounded fairness, source retention, and actual child-worker termination/restart
with stale canonical writes rejected. No full production dataset or live upstream
traffic is used. Runtime/environment and observed final counts are recorded in
[provider evidence](METADATA-PROVIDERS.md#automatic-and-deferred-enrichment-validation).

Remaining limitations: approval workflow, artist-level enrichment queue, artwork
download expansion or new canonical edition writers. Explicit retry/normal cycles
handle unresolved subjects. Large-library performance and Linux Docker/ARM64
execution are separate validation requirements; native Windows tests do not prove
those environments.

The earlier absence of activation-triggered local draining and end-of-import eligibility is superseded by shared maintenance and the contract below. Credential-scoped administrative authentication suspension is persistent; local/cache lanes remain available and explicit connection tests retain existing budgets/cooldowns. Unknown provider genres remain in source evidence/review suggestions until explicitly mapped, rather than entering automatic canonical genre values.

## End-of-import eligibility

A settled discovery-closed batch receives one retry eligibility pass for bounded failed optional enrichment. Eligibility never moves earlier than existing provider backoff or 31 minutes from the pass. No immediate dispatch or global cadence reset occurs. Activated local datasets may drain eligible local-only work separately. [Maintenance implementation](MAINTENANCE-IMPLEMENTATION.md).

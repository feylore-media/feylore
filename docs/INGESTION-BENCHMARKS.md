# Synthetic ingestion workloads and measurements

The workload tools are development/test infrastructure. They reuse the EPUB fixture builder and production ingestion handlers; they do not change production initialization or add to `seed_media`. Generated media must be outside the repository. No external collection is downloaded.

## Generate and remove workloads

PowerShell examples (use an appropriate local test volume):

```powershell
$Workload = Join-Path $env:TEMP 'feylore-workloads/epub-1000-42'
$Results = Join-Path $env:TEMP 'feylore-benchmark-results'
New-Item -ItemType Directory -Path $Results -Force
pnpm ingest:generate --preset 1000 --root $Workload --seed 42
pnpm ingest:generate --preset 50000 --estimate
```

Presets are **10, 100, 1000, 10000, 50000 and 100000**. Options include `--min-bytes`, `--max-bytes` (total chapter text, defaults 4096–65536), `--chapters` (maximum, default 8), `--depth` (default 2) and `--fanout` (default 10). XML metadata, deterministic identifiers, language, publisher, chapter counts, content lengths, navigation and SVG covers vary. ZIP timestamps are fixed. Identical configuration and dependency versions produce identical media and manifest bytes; database-generated canonical IDs deliberately remain opaque.

Each ten-item block includes distinct works, a separate edition, an exact duplicate, an additional representation, two ambiguous metadata candidates, one malformed publication and one unsafe archive. `manifest.jsonl` records relative paths, expected identity keys, edition/duplicate/representation relationships, ambiguous groups, intended outcomes, hashes and sizes. Exactly one member of an ambiguous pair should publish; the other must enter review. This expectation allows concurrent execution without assuming which worker wins.

The generator streams manifest records and produces one bounded publication at a time. It refuses nonempty directories, repository paths and insufficient conservatively estimated free space. Output has an ownership marker. To delete generated **input** media after inspection:

```powershell
pnpm ingest:generate --cleanup --root $Workload
```

Cleanup checks the marker, containment and every file's size/hash before deleting owned files. Changed media is retained and requires review. Keep reports outside the workload directory. Do not point cleanup at real media.

Default conservative estimates, before compression benefits:

| Items | Input media upper bound | Planning budget: input + managed copies + database allowance |
|---:|---:|---:|
| 10 | 0.74 MiB | 3.98 MiB |
| 100 | 7.42 MiB | 39.84 MiB |
| 1,000 | 74.22 MiB | 398.44 MiB |
| 10,000 | 742.19 MiB | 3.89 GiB |
| 50,000 | 3.62 GiB | 19.45 GiB |

These are planning allowances, not measured requirements for larger runs. The database allowance is 256 KiB/item; actual growth depends on attempts, indexes, artwork, archive entries and retention.

## Run against an isolated database

Create a fresh database named `feylore_bench_<name>` or `feylore_test_<name>` on a disposable PostgreSQL instance. Supply its connection through `DATABASE_URL`; never use a production URL. The harness rejects populated ingestion/user/book/job/storage tables. Migrations run normally. It creates only synthetic users, permission records and library/storage fixtures in that database.

```powershell
# DATABASE_URL points to the fresh isolated feylore_bench_1000 database.
pnpm ingest:benchmark --root $Workload --output "$Results/1000.json" --workers 2 --terminate --timeout 1200
```

Start with 10, then 100, then 1000 on separate fresh databases. `--runtime-root` selects the parent directory for a newly generated private managed-storage directory; default is the OS temporary directory. Results contain its exact `runRoot`. Source and managed destinations may be placed on independently selected test volumes. Default reports are written under the private runtime directory; explicit `--output` is preferable for retained evidence.

The workload is pre-staged from its manifest in individual bounded database writes, then actual production pg-boss handlers execute the ten-stage pipeline. This measures execution, not browser transport, watched-file stability delay or large-directory discovery. Each source is verified before registration. Effective policy is embedded-only with source preservation. Workers omit unrelated application sweeps, but use normal registry, admission, lease, fencing, storage, publication and cleanup services.

Every run pauses and resumes the batch and enqueues a real interactive search-index request. `--terminate` kills the process owning an active ingestion lease, restarts it and waits for normal lease expiration/recovery. It does not advance database clocks. Manifest verification checks source/destination bytes, canonical identity counts, membership uniqueness, ambiguous outcomes and durable stages. Failures cause a nonzero exit.

Metrics include wall throughput, first publication, per-worker/aggregate worker RSS, parent RSS, physical pg-boss queue entries, durable active ingestion window, database growth, filesystem temporary bytes, reserved temporary bytes, stage mean/p95 and recovery latency. Queue/progress samples are about 250 ms, worker memory 500 ms, temporary filesystem size about 2 s. Peaks are sampled, not exhaustive maxima. PostgreSQL RSS is not included. Wall time includes pause, interruption, lease recovery, independent cleanup and final correctness verification. Stage timing includes skips and abandoned attempts, so recovery waits can raise means.

Large runs require `--allow-large --prerequisite <previous-report>`: 10,000 requires a successful 1000 report; 50,000 requires a successful 10,000 report. Measured runtime must fit `--timeout`, and conservative free disk and available memory checks must pass. These gates do not establish production capacity.

To remove benchmark **output**, first preserve reports, shut down workers and drop the exact disposable database using your PostgreSQL administration connection. For runtime storage, inspect the ownership marker and verify the resolved target before removal:

```powershell
$report = Get-Content "$Results/1000.json" -Raw | ConvertFrom-Json
$target = [IO.Path]::GetFullPath($report.runRoot)
$owner = Get-Content (Join-Path $target '.feylore-benchmark-owner.json') -Raw | ConvertFrom-Json
if ($owner.kind -ne 'feylore-synthetic-benchmark' -or $owner.root -ne $target -or
    (Split-Path $target -Leaf) -notlike 'feylore-ingestion-bench-*') { throw 'Not an owned benchmark directory' }
# Confirm $target is the exact private test directory recorded in the report.
Remove-Item -LiteralPath $target -Recurse
# Separately: DROP DATABASE feylore_bench_1000 using the disposable PostgreSQL admin connection.
```

## Measurements — 2026-12-02

Windows x64 (10.0.26200), Intel Core Ultra 7 265KF, 20 logical CPUs, approximately 31.6 GiB RAM; Node 26.12.1, PostgreSQL 16.16, two worker processes, default 32-item ingestion window, four shared delivery slots and two library-resource slots. Source and managed output were on the local Windows volume. This was a shared development host; full-suite validation overlapped some runs. These are indicative measurements, not a release SLA or a dedicated low-resource-host test.

| Items | Wall seconds | Items/s | First publication | Peak worker RSS (each / aggregate) | Peak physical queue / ingestion window | Temporary files peak | DB growth | Recovery |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 25.53 | 0.39 | 1.94 s | 204.5 / 406.4 MiB | 2 / 9 | 0.09 MiB | 2.42 MiB | 15.73 s |
| 100 | 44.68 | 2.24 | 1.54 s | 210.5 / 403.9 MiB | 2 / 32 | 1.40 MiB | 5.18 MiB | 15.33 s |
| 1,000 | 368.35 | 2.71 | 1.51 s | 203.0 / 403.7 MiB | 2 / 32 | 1.56 MiB | 26.16 MiB | 15.09 s |

All source files and published bytes matched manifests. Expected outcomes were respectively 7/70/700 published items, 3/30/300 intentional review/rejections, and 5/50/500 canonical records and memberships. Every published item had all ten durable stages. All 7/70/700 independent cleanup jobs completed, with no failed cleanup jobs or retained temporary artifacts in these runs. Interactive indexing finished in 706/654/601 ms after enqueue. Parent peak RSS was 217.2/202.0/208.1 MiB. Each run verified a killed worker and subsequent lease recovery.

At 1000 items the largest normal stage mean was extraction (88 ms, p95 130 ms), followed by storage (39 ms, p95 55 ms) and publication (27 ms, p95 38 ms). Queue polling, two library-resource slots, per-item durable transactions and independent cleanup contribute to wall throughput. The 15-second lease dominates the small interrupted run. Raw compact measurements, including stage distributions, are in [the results file](benchmarks/ingestion-2026-12-02.json).

10,000 and 50,000 were **not generated or executed**. Linear projection from the measured 1000 run is about 61 minutes and five hours, beyond this validation's 20-minute per-workload budget. Neither projection proves large-library performance. Additional formats, remote providers/cache hit rates, UI responsiveness, dedicated low-memory hosts, physical cross-device/network storage and host-power-loss recovery remain unmeasured. Managed finalization now has a durably owned exclusive-copy fallback when hardlinks are explicitly unsupported; the earlier hardlink-only limitation is superseded by storage-independence acceptance. Native atomic no-replace rename and physical/network filesystem acceptance remain separate.

## Optional CI and instrumentation (2026-12-12)

Benchmarks are **not** part of routine PR checks. Use [`performance.yml`](../.github/workflows/performance.yml) via `workflow_dispatch` (one-shot; no default schedule). See [CI-EFFICIENCY.md](CI-EFFICIENCY.md).

Lightweight stage timing: [`stage-timing.ts`](../src/server/modules/ingest/stage-timing.ts) aggregates filesystem/external timing at checkpoint boundaries; detailed DB/lock sampling is opt-in (`FEYLORE_INGEST_TIMING_DETAIL=1`). Distinguish **item latency** from **sustained throughput**. The 2.71 items/s figure below is a mixed interrupted workload with lease recovery—not a clean inexpensive-ingestion SLA. Preset-specific baselines (discovery, reference, managed, grouping, enrichment, conversion, enhancement) remain requestable local/optional work.

## Repository validation

Performance optimization was stopped on 2026-12-03 in favor of cross-module adoption. No additional benchmark matrix, clean baseline, detailed query/CPU/I/O profile or throughput optimization was executed. The harness and recorded results remain available. The 2.71 items/s mixed interrupted run is an investigation baseline, not an acceptable V1 throughput target. Extraction, storage and publication have the largest measured stage times, but these measurements do not separate processor time from persistence or establish a dominant bottleneck. Queue delivery, admission limits, transaction counts, pool/lock waits, hashing and progress aggregation require profiling under representative cross-module workloads. Performance remains an unresolved V1 release requirement; the provisional 10–25 items/s lightweight target is unverified. CI efficiency work does not depend on closing that production target.

Full-suite commands used fresh isolated databases and `pnpm vitest run --reporter=default --reporter=json --outputFile=<outside-repository-report.json>`. An immutable temporary copy of `4048d01` provided the comparison baseline with the same dependencies and test environment.

- Baseline: 955 passed, nine failed, no skipped tests (964 total).
- Final full suite: 960 passed, eight failed, no skipped tests (968 total, 161 files).
- All four new workload/control tests passed. No new final failure names were introduced.
- Migration 0060→0061 preserved 18 ingestion items, 197 job records and 15 batches in the populated baseline database and repeated idempotently. Fresh migrations passed in every benchmark database.

Eight remaining failures predate this change: `audiobooks-import`, `ingest-duplicate`, `ingest-pipeline`, and both `ingest-upload` cases call the orchestrator without required execution ownership; `ingest-default-library` omits explicit ownership/destination; `ingest-failure` supplies an unstable/invalid source; `ingest-watcher` expects the former source-identity format. The baseline also failed the global metadata-provider spy in `ingest-filesystem` because unrelated queued metadata work was consumed; that isolation failure did not recur in the final run. These are existing ingestion test-contract/isolation defects, not unrelated domain failures and not a green full suite. Assertions were not weakened or excluded.

An intermediate new test shared the full-suite job backlog and failed its window count; it now creates its own migrated database and drops only that generated test database after closing workers/connections. The first two-worker benchmark exposed a queue-registration deadlock; shared registration is serialized. Scheduler shutdown now rejects late refill callbacks. Referenced ingestion attempts are protected from history pruning, while queue-history deletion retains application idempotency. `pnpm typecheck`, the ingestion scripts' TypeScript project and scoped ESLint are the accompanying checks.


## Functional-closure workload preparation — 2026-12-09

Run node --import tsx scripts/ingestion/prepare.ts --root <dedicated empty directory outside repository>. This prepares deterministic 100/1,000 EPUB sets, eleven valid content files spanning Books, Comics, Audiobooks, Music, Movies, TV, local Podcasts and enabled TTRPG, plus the existing Media Overlay preservation EPUB. workloads.json records source size/SHA-256, validated group declarations, expected canonical/File/Representation counts, source retention and nine workload definitions. All 1,112 source files were size/hash verified. Music expects one Representation per track; the mixed fixture therefore expects ten Representations. Preparation performs no imports or remote requests. Larger unique/mixed sets are definitions only; workload.ts --mix unique avoids intentional duplicate/review/failure cases, while the default mixed set preserves them. Existing manifest links/hash/expected outcomes support exact duplicate, edition, representation and intentional failure verification.

Grouped Music, mixed-module and external-reference definitions use existing source/library/group APIs and normal workers. They are prepared workloads, not a new automatic module runner or measured performance claim. Optional conversion uses only existing supported EPUB capability. Optional enhancement declares existing fixture/model/resource prerequisites; unavailable capability is an explicit outcome, not successful enhancement. Preserve the optional processor licensing/distribution gate.

The bundled enhancement fixture tests existing overlay preservation; it does not measure speech alignment. Heavy alignment needs an explicitly authorized paired narration fixture through the existing Storyteller acceptance contract and its model/resource prerequisites. No generated speech, new enhancement capability or large alignment run is implied.

The existing benchmark runner now records CPU models, filesystem capacity/type, fresh database state and effective policy, plus FEYLORE_BENCH_DEPLOYMENT and FEYLORE_BENCH_RESOURCE_LIMITS labels. Record exact Docker/host limits externally when unspecified; sampled RSS does not include PostgreSQL. The ten-item Linux smoke passed manifest verification (seven published including the exact duplicate, three intentional attention outcomes, five canonical Works and memberships, ten inputs verified), pause/resume and normal registered workers. This run overlapped regression activity and is correctness evidence only. No 100/1,000 import, larger benchmark, concurrency sweep or optimization was performed in this wave. Existing larger-run predecessor/resource gates are unchanged.

## Section 4.6 recovery checks

Two local runs used the mixed EPUB generator with seed 42, two workers, `--terminate`, a fresh PostgreSQL 16.10 database per run, Node 26.15 on Linux x64 and temporary memory-backed storage. Other test suites were active on the same host. The harness verified every item, including expected review cases. Both runs paused and resumed, recovered a terminated worker, preserved originals and finished cleanup with zero failures.

| Items | Published | Review | Canonical works | Wall time | First publication | Worker recovery | Interactive indexing job |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 7 | 3 | 5 | 23.79 s | 1.39 s | 15.70 s | 0.80 s |
| 100 | 70 | 30 | 50 | 70.23 s | 1.34 s | 15.14 s | 18.55 s |

The interactive metric measures enqueue to observed completion of a background search-index job. These runs cover pre-staged EPUB processing. Directory discovery, network storage and sustained capacity require separate measurements.

### Scale and recovery follow-up

Two four-worker runs used the same mixed generator, seed 42 and a fresh database per run. Both included pause and resume and a forced worker exit. Other tests shared the host, so these are recovery checks, not capacity targets.

| Inputs verified | Published including duplicates | Needs review | Unsupported | Canonical works | Elapsed | First publication | Recovery |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 700 | 100 | 200 | 500 | 324.87 s | 1.05 s | 15.06 s |
| 10,000 | 7,000 | 1,000 | 2,000 | 5,000 | 4,203.45 s | 1.08 s | 15.23 s |

The manifest verifier checked every input against its expected outcome. The 10,000-item run included 1,000 exact duplicates in the published count. All 7,000 cleanup jobs completed with no retained temporary artifacts. Four ingestion jobs recorded an expired lease, including the deliberately interrupted job. All four completed. The cause of the other three expiries is unconfirmed.

### Interactive indexing during ingestion

The benchmark now separates the initial queue wait, elapsed time from the first attempt to completion (including retries), and when polling observed completion. For the interrupted 1,000 and 10,000 runs, the database columns below were reconstructed from the stored job and execution timestamps. All times are milliseconds from a single indexing request per run.

| Inputs | Workers | Worker terminated | Queue wait | First attempt to completion | Total in database | Observed |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 100 | 2 | No | 580 | 49 | 629 | 781 |
| 100 | 2 | Yes | 89 | 26 | 115 | 263 |
| 1,000 | 4 | No | 669 | 178 | 847 | 1,133 |
| 1,000 | 4 | Yes | 251 | 17,395 | 17,646 | 17,905 |
| 10,000 | 4 | Yes | 147 | 25 | 172 | 270 |

In the slower 1,000-item run, the terminated worker held both an ingestion job and the indexing job. Its indexing lease expired after about 15 seconds. Another worker finished the retry in 52 ms. This explains the 17.9-second observation. The earlier 18.55-second observation lacks equivalent attempt evidence. Repeat on idle deployment hardware before changing queue priorities or lease settings.

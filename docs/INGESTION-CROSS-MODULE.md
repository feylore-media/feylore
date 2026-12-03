# Cross-module ingestion implementation evidence

## Publication-format milestone — 2026-12-03

The existing ten-stage orchestrator now admits the following inputs into managed Books publication. This is an incremental milestone; cross-module adoption remains unfinished.

| Input | Admission and metadata | Publication |
|---|---|---|
| EPUB | Existing bounded ZIP/OPF extraction | Existing Books WEM transaction |
| PDF | Header/trailer classification; explicit filename fallback | Books WEM; PDF representation |
| CBZ | Bounded ZIP inspection, streamed expansion/CRC verification; registered ComicInfo extraction when present, filename fallback otherwise | Book identity with Comics processing policy and naming; CBZ representation |
| MOBI/AZW3 | Bounded Palm record offsets and MOBI header inspection, supported compression/version checks; explicit filename fallback | Books WEM; original format representation |
| CBR | Bounded RAR inspection is unavailable; durable blocked validation with `capability_unavailable` | No canonical publication |

Admission is not full format conformance, DRM handling or reader support. MOBI/AZW3 fixtures exercise bounded containers, not reader rendering. PDF structure beyond header/trailer and page rendering are not certified by these checks. No conversion or enhancement was introduced. Unsupported embedded extractors record `embeddedMetadata=unavailable` and filename provenance; this is distinct from an extractor failure. ComicInfo raw series, numbering, language, publisher and identifier values survive in durable checkpoints. Canonical reconciliation of all these fields remains unfinished.

Implementation: [publication inspection](../src/server/modules/ingest/publication-formats.ts), [ComicInfo processor](../src/server/modules/ingest/processors/comic-info.ts), [bundled capabilities](../src/server/modules/ingest/bundled-capabilities.ts), [orchestration/publication](../src/server/modules/ingest/pipeline.ts), and [streaming archive verification](../src/server/modules/ingest/archive.ts). Source and destination verification, fencing, reservation, no-clobber finalization, publication and independent cleanup use the existing protocol. New formats preserve sources; opt-in retirement remains restricted to the established EPUB path. Content advisory locks supplement bibliographic locks to serialize exact bytes with different filenames.

Generic file GET/HEAD content routes now call [the file service membership guard](../src/server/modules/files/service.ts) for WEM-linked media. A general streaming permission alone cannot authorize another user's holding. Non-WEM files retain existing route policies; this does not establish complete authorization coverage for all artwork, podcast or reader-resource endpoints.

## Validation

Use a disposable PostgreSQL database with both `DATABASE_URL` and `FEYLORE_EXECUTION_TEST_URL` pointing to its generated test database. These commands launch actual pg-boss child processes and use private temporary filesystem roots:

```powershell
pnpm exec vitest run tests/ingestion-intake-safety.test.ts tests/ingestion-transfer-recovery.test.ts tests/job-execution.test.ts tests/ingestion-capabilities.test.ts tests/ingestion-workload.test.ts --reporter=dot
pnpm typecheck
pnpm exec tsc -p scripts/ingestion/tsconfig.json --noEmit
```

The intake cases cover all ten durable stages for the added formats, exact duplicate reuse, explicit metadata provenance and conversion/enhancement skips, original/destination bytes, authorized content streaming, ComicInfo extraction, concurrent CBZ duplicates across two workers, unavailable CBR inspection, mislabeled inputs, hostile CBZ paths/entities, and actual worker termination after finalization and after publication. Existing regression cases cover EPUB extraction interruption, identity/edition protections, cancellation, transfer collisions, disk exhaustion, permission changes, registration failure and stale execution owners. Lease-expiry acceleration in fault tests is test-only; these are correctness fixtures, not throughput measurements.

Final observed result: **72 passed, zero failed, zero skipped across five files**, 443.22 seconds, using isolated PostgreSQL 16.16 and real child workers on Windows. `pnpm typecheck`, the ingestion-script TypeScript project, scoped ESLint on all changed TypeScript files, and `git diff --check` passed. Initial new tests exposed an incorrect attempt-column name and byte-identical format fixtures; both were corrected. An intermediate run failed four new streaming assertions with HTTP 500; the independent access reproduction and final integrated run pass with the file-service guard in place. Assertions were not removed or weakened. The full repository suite was not rerun for this milestone; the prior full-suite failures remain documented in the benchmark evidence.

## Unfinished adoption and limitations

- Audiobook single/multifile publication and companions, Music albums/discs/tracks/artwork, Movie associated files, TV hierarchy/multipart publication, local Podcasts and TTRPG context have not been integrated into the durable final transaction. Existing module-specific registration methods perform incremental writes and must be adapted before use here.
- Group records exist, but coordinated group/companion execution and publication are unfinished. Directory adjacency alone must not authorize sibling files or establish a canonical identity.
- Configurable hashing exists for identity matching; external reference-only publication, standalone ZIP/RAR/7Z transport archives, additional bounded readers and full format-specific metadata reconciliation remain unfinished.
- Superseded module adapters remain until their transactional replacements and regression coverage are functional. There is one active durable orchestrator, currently using Books publication.
- Destination-local hardlink support is still required for safe no-clobber finalization. A hardlink-independent equivalent and physical cross-device/network-filesystem and host-power-loss validation remain outstanding V1 storage requirements. Source retention remains the default.
- Performance remains an unresolved V1 release requirement. No further benchmark matrices or throughput optimization were run; see [preserved benchmark results and limitations](INGESTION-BENCHMARKS.md).

These are remaining implementation and validation requirements, not claims of technical blockers or completed cross-module acceptance.

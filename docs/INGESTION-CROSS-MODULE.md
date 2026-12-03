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

## Single-file audiobook milestone — 2026-12-03

The later [approved inventory](file_formats.md) supersedes the unrestricted audio admission below. WAV, FLAC, AAC and OGG are not audiobook inputs. Positive real-worker fixtures now use MP3; other audio extensions remain eligible only for their approved modules. Historical WAV results below describe the previous implementation, not current approved support.

An explicitly configured audiobook destination now selects a persisted `audiobooks` policy and the registered `feylore.audio.tags` extraction capability in the same ten-stage loop. Signature checks admit MP3, MP4 audio (M4A/M4B), FLAC, Ogg/Opus, AAC and WAV containers; this milestone exercises a small valid PCM WAV with embedded RIFF tags, not exhaustive codec coverage. The existing audio-tag mapping is shared with the source-path parser; the pipeline does not create a provisional File to extract metadata. Covers are skipped during parsing; title fallback has explicit field provenance. Raw ASIN/tag evidence is retained, but ASIN-based manifestation matching remains open.

Canonical audiobook/WEM/representation/file, authors, narrators, genres, technical/tag metadata, owner membership, search content and publication state commit only after verified managed storage. Book and audiobook identity candidates are separated and scoped to the owner. Existing canonical metadata is preserved on duplicate reuse. Cleanup locks the applicable canonical record as well as registration links before touching filesystem artifacts. Live destination module/permissions are checked against the immutable intake snapshot. Sources remain preserved for these imports.

Browser clients can select an authorized library with `POST /api/v1/ingest/upload?targetLibraryId=<uuid>`; watched sources use their configured library. Omitted browser destination continues to choose the Books default. This adds no administration UI. Publication MIME types are recorded on the canonical File. Byte streaming uses the shared membership guard.

Four new real-worker cases cover watched tags and duplicate reuse, streaming browser intake, and termination after finalization and after publication. They use [the deterministic WAV builder](../tests/fixtures/audio/build-wav.ts), not production seed media. The focused run passed all four selected cases (37 unrelated cases were not selected). Existing audiobook API, search, media-model, playback-progress and download-authorization suites passed **22 tests across five files, zero skipped**, on a separate fresh isolated database.

After integration, the complete five-file shared regression command above passed **76 tests, zero failures and zero skips**, in 479.48 seconds. The separate audiobook regression command was `pnpm exec vitest run tests/audiobooks-api.test.ts tests/audiobooks-search.test.ts tests/audiobooks-media-model.test.ts tests/audiobooks-playback-progress.test.ts tests/downloads-audio-auth.test.ts --reporter=dot` (22 passed). Application and ingestion-script typechecks, scoped ESLint and whitespace checks passed. These are targeted results; no full-suite or additional performance matrix was run.

## Approved inventory integration — 2026-12-03

The [approved inventory](file_formats.md) now drives actual managed classification through `src/shared/media-formats.ts`. AZW and FB2 pass the ten-stage publication path; FB2 uses bounded XML and embedded metadata. Generic Palm/PDB/PRC/PalmDOC never become format IDs. MP3 fixtures replace the superseded audiobook WAV fixtures, and Opus/MP3 codec checks prevent a container/extension alone from certifying the required audio format. Existing Audio/Music registration services also enforce module eligibility when callers provide generic `audio` representation values. This does not move Music publication into the durable orchestrator yet.

Validation after the interruption:

- Shared format, intake, transfer/publication recovery, execution, capability and workload/control tests: **93 passed, zero failed, zero skipped across six files**, 536.64 seconds. This includes actual pg-boss workers and interrupted EPUB/CBZ/MP3 execution, AZW/FB2 publication, duplicate reuse, private byte access, rejected ungrouped associated files, and source preservation.
- Module eligibility plus existing Audio/Music API, media-model, search, playback, import and download-authorization suites: **34 passed, zero failed, zero skipped across nine files**, 19.07 seconds, on a separate fresh PostgreSQL database.
- Application and ingestion-script typechecks, scoped ESLint on changed TypeScript, and whitespace checks passed. JSON evidence was retained outside version control as `approved-inventory-final.json` and `approved-modules-final.json`.
- The interrupted run's completion output was unavailable and was not counted. PostgreSQL had also stopped; an initial replacement run failed database setup with `ECONNREFUSED` and is not passing evidence. PostgreSQL completed crash recovery before the final fresh-database runs. A combined ten-arrival rejection test exceeded 30 seconds; its cases were split with assertions intact rather than skipped or weakened.

Final shared command: `pnpm exec vitest run tests/ingestion-formats.test.ts tests/ingestion-intake-safety.test.ts tests/ingestion-transfer-recovery.test.ts tests/job-execution.test.ts tests/ingestion-capabilities.test.ts tests/ingestion-workload.test.ts --reporter=dot --reporter=json --outputFile=<external-report>`.

The separate command added `tests/ingestion-module-eligibility.test.ts`, `tests/music-ingest.test.ts`, `tests/music-media-model.test.ts` and `tests/music-api.test.ts` to the five audiobook regression files listed above. The full repository suite was not rerun. No benchmark matrix, performance optimization, conversion, enhancement, remote provider or additional media-format family was introduced.

## Grouped audiobooks and Music

Migration 0062 extends the existing durable groups; 0063 allows deletion of a canonical representation without deleting or blocking its intake history. Explicit owned declarations specify logical identity, required/optional members, roles and order. `POST /api/v1/ingest/groups` creates or append-extends a declaration; uploads select `groupId`. Watched intake uses a bounded `feylore-ingest.json` in the source directory. A directory alone grants neither membership nor permission. Each member has its own policy, ten stages, artifacts, destination reservation and cleanup. All source and destination permissions are rechecked at publication.

`publication: coordinated` is the default: required members must arrive and finish verified storage before a single fenced transaction creates the logical Work, representations, memberships, search and member publication checkpoints. No provisional canonical records are created. `publication: incremental` publishes available members after required discovery stabilizes; optional later tracks/companions join without repeating completed operations. Definitions are append-only; replacing a member observation or changing logical identity requires review. Groups are limited to 128 declared members.

Audiobooks retain a separate audiobook Work and one ordered multifile Representation. Music uses existing Artist, Album, disc/track and track Representation models, including standalone tracks. Embedded tags use registered capabilities; disc/track policy overrides define ordering. Associated artwork sets an absent, unprotected cover; sidecars remain associated resources and never independent Works. Matching is owner-scoped, distinguishes group byte equality from a shared chapter, preserves existing metadata, and routes weak/conflicting evidence to review. An interrupted member reuses its durable destination reservation even when another member has since established canonical identity. Superseded managed Audio/Music adapters have been removed; in-place scanning and domain services remain separate.

Final group/transport acceptance: **20 passed, zero failed, zero skipped across two files**, 234.05 seconds, with isolated PostgreSQL 16.16 and real pg-boss child workers on Windows. This includes deterministic concurrent audiobook and Music groups, stored provisional members reconciled after another group publishes, redundant transfer cleanup, explicit browser incremental groups, late artwork, authorized byte access, and termination after destination finalization, inside publication and after commit. The injection hook now distinguishes waiting-for-group checkpoints from committed publication. The combined duplicate/review test was split with assertions intact after exceeding 30 seconds.

The earlier eight-file shared run passed 106 tests and failed one new after-publication assertion because of that injection-hook error (683.41 seconds). It is not a passing full regression run. The separate existing Audio/Music API, model, playback, search, eligibility and download-authorization run passed **34 tests across nine files**, 19.10 seconds. Typechecks and scoped ESLint passed; full-suite validation and final shared regressions have not been rerun for this milestone.

## ZIP transport and derived-input recovery

Migration 0064 introduces artifact-backed derived items with authoritative parent/artifact foreign keys and a unique source artifact. ZIP intake uses the registered bounded reader and existing owned extraction protocol. Valid EPUB/CBZ publication containers may be members; nested transport archives remain forbidden. Every eligible child runs the ordinary ten stages. Explicit archive-local manifests establish Audio/Music groups; other eligible publications are independent. Unassociated companions and unknown/ineligible members have recorded exclusion reasons. A transport is a durable dispatch/reporting item, never a canonical media Work. Child registration and the parent's final checkpoint commit together.

The transport boundary admits at most 128 media/companion children and obeys live archive expansion, path-depth, entry and temporary-storage quotas. Original ZIPs are retained. Extraction artifacts are protected while any child remains unpublished; independent cleanup verifies the original archive and published destinations before removing owned staging. Every child rechecks the original watched authority as well as its artifact ownership and destination. Permission revocation enters review; owner-authorized group retry resumes the same items and policy snapshots. Repeated discovery does not clear review or dispatch rejected declarations as standalone media.

The 20-case acceptance run above includes normal ZIP grouping, termination during extraction and after durable child registration, source revocation/retry, traversal and nested transport rejection, and explicit `capability_unavailable` RAR/7Z outcomes. No RAR/7Z reader or executable is installed; those archives are retained without extraction. Commands: `pnpm exec vitest run tests/ingestion-groups.test.ts tests/ingestion-transport.test.ts --reporter=dot` with `DATABASE_URL` and `FEYLORE_EXECUTION_TEST_URL` pointing at an isolated test database. JSON evidence is retained outside version control as `group-transport-second.json`, `group-regression.json` and `group-modules.json`.

## Unfinished adoption and limitations

Approved-inventory integration adds a shared module/role registry to the actual classifier, AZW publication, bounded FB2 extraction and explicit unavailable/review outcomes for missing operations and ungrouped associated files. Generic Palm/PDB/PRC/PalmDOC inputs are not admitted. The validation fingerprint includes the inventory policy version; earlier admission checkpoints cannot silently bypass restrictions. An older in-flight transfer with a changed fingerprint requires review; published media is preserved. Live library module/context changes are checked before cached outcomes and under authorization locks. Full module adoption remains unfinished.

- Movie associated files, TV hierarchy/multipart publication, local Podcasts and TTRPG associated assets have not been integrated into the durable final transaction. Their remaining registration methods must be adapted before use here.
- Metadata-based automatic group heuristics and chapter/cue interpretation need further coverage; explicit group declarations currently provide the deterministic identity boundary. Embedded cover extraction remains separate from the implemented associated-artwork path.
- Configurable hashing exists for identity matching; external reference-only publication, RAR/7Z transport readers, metadata-based automatic grouping and full format-specific metadata reconciliation remain unfinished. ZIP media above the bounded child limit requires smaller imports.
- There is one active durable orchestrator supporting Books, single/multifile Audiobooks and Music. Remaining module adapters have not been adopted.
- Destination-local hardlink support is still required for safe no-clobber finalization. A hardlink-independent equivalent and physical cross-device/network-filesystem and host-power-loss validation remain outstanding V1 storage requirements. Source retention remains the default.
- Performance remains an unresolved V1 release requirement. No further benchmark matrices or throughput optimization were run; see [preserved benchmark results and limitations](INGESTION-BENCHMARKS.md).

These are remaining implementation and validation requirements, not claims of technical blockers or completed cross-module acceptance.

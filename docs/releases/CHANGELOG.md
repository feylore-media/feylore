# Feylore release changelog

Completed implementation passes and verification notes moved from the active backlog. Remaining acceptance and release-readiness work stays in `docs/todo.md` and the owning plans.

## Unreleased — completed passes

### CI stabilization — hosted acceptance open

- Fixed reported JSX, SQL lint baseline, UUID fixture and shelf-test rate-limit failures; added bounded ingestion media/storage diagnostics and hidden-file test artifact uploads.
- Nightly now runs the full non-Docker CI matrix and independently builds/tests an AMD64+ARM64 OCI candidate. Vulnerability findings are informational; secret findings and scanner errors block publication. After successful validation, the same digest-preserved artifact is published without rebuilding, with both tags, SBOMs and SLSA provenance checked.
- Updated GitHub Actions to Node 24-capable releases. Hosted CI and post-merge nightly acceptance remain pending; no hosted test counts, durations, image digests, or timeout cause are claimed. See [CI stabilization acceptance report](../ci-stabilization-acceptance.md).

### Books Module — Functional Completion & Design System Acceptance

- Hardened file-access authorization (`FileService.requireLibraryAccess`, `toPublic()` vs `toStoragePublic()`) across file metadata, content streaming (with private ETag caching), custom metadata, downloads, Movies, and TV; added regression tests (`tests/file-access-security.test.ts`).
- Extended the shared media/metadata model with Edition-scoped (`manifestation`) bibliographic resolution (`Manifestation → Expression → Work` field-specific inheritance without fabricating edition identifiers or technical facts), `creative_work_identifiers`, edition cover artwork, and Edition-scoped custom metadata fields (`entityType = "edition"`), plus global+module item custom-field PATCH support.
- Implemented historical representation lifecycle (`status`: `active | superseded | removed`, `removed_at`, `replaced_by_representation_id`, `historical_snapshot_json`) in the shared `RepresentationService`: privacy-safe removal impact previews, safe representation removal and replacement without deleting parent Editions/Works/unrelated representations/physical holdings, explicit storage-write revalidation for optional underlying file deletion, and strict non-migration of incompatible locators.
- Cached EPUB (including boolean `mediaOverlays`), PDF, CBZ/CBR, and MOBI/AZW3 technical metadata in `file_technical_metadata` during ingestion so Work detail requests never re-open archives.
- Replaced unbounded in-memory Books/Series/Genres collection loading with SQL-backed numbered pagination (`page`, `limit`, `total`, `totalPages`, deterministic tie-breaking, cursor compatibility) and batched enrichment (11 constant queries/page), validated against isolated 100k single-user and multi-user benchmarks (`docs/completed/books-module-acceptance/benchmark-100k.json`).
- Added shared UI 1.0 `Pagination` and `CoverStack` primitives (showcased in `/dev/ui`), expanded Solar icon registrations, resolved deprecated CSS token usage, and fixed button/tag icon inline alignment.
- Completed Books landing, Library grid/list/pagination/selection, Genres browsing, first-class Series browsing and detail (with independent user-scoped Favorites and `user_release_tracks` release tracking on Series and canonical People), Work detail Hero + dedicated Files & Editions tab, KOInsight-inspired History session analytics, and UI 1.0 forms across Metadata Editor, Journal, Rate & Review, and People.
- Final Acceptance Corrections: restored `BOOKS_READ` authorization for personal state (favorites, ratings, reviews, reading status/progress/history, journal, bookmarks, annotations, personal tags decoupled from `FILES_READ`, and release tracking) while keeping shared edits guarded behind `BOOKS_WRITE`; excluded `finished` and `abandoned` works from `Continue Reading` while preserving active rereads; and resolved responsive/visual issues across list markers, truncated filter labels, mobile Work/Series/Author heroes, rating control, and narrow Metadata Editor cards.
### Quick Import and Import Activity

- Added a global Add Media dialog with per-file logical destination routing, file transfer progress, durable follow-up activity links, and the existing physical-copy registration flow.
- Reconciled Add Media to Upload files and Physical copy tabs, embedding the existing registration form in the compact Feylore theme-token layout. The nonfunctional Scan code tab is withheld; settled desktop/mobile screenshots are included in the acceptance report.
- Kept Quick Import as the default fixed server-enforced policy while adding server-validated selection of compatible, authorized existing profiles through the same ingestion pipeline. Preset version snapshots, per-file destinations, mandatory pipeline stages and rejection of ad-hoc policy overrides are covered by API and browser tests.
- Added Import Activity with system-wide visibility under the existing `ingest.read` permission, server-advertised owner/admin recovery actions, distinct execution, issue, availability and compatibility fields, and separate administrator diagnostics.
- Preserved unresolved intake issues, surfaced durable failure classifications, prevented optional embedded-artwork registration failures from rolling back published media, and added targeted API/reporting tests.
- Acceptance used an isolated disposable PostgreSQL 16 database and Edge desktop/mobile runs. Mixed EPUB, audiobook, music and video uploads, destination selection, activity permissions, watched-folder, storage, physical-copy, administration-policy and transfer-recovery regressions passed. Typecheck, repository lint, changed-file formatting, migration consistency and production frontend build passed. The full repository formatting check reports 1,303 files needing formatting; original EPUB failure artifacts were absent, so their actual failed operation remains unconfirmed. SQL lint also needs the unavailable `pglast` parser. See [implementation and acceptance evidence](../completed/quick-import-activity.md); `ING-23.17` remains open for the unresolved acceptance gates.
- Add Media preset follow-up acceptance passed with a disposable PostgreSQL 16 database: 5 upload/preset API tests, 11 preset snapshot/reporting tests, 23 watched-folder/policy/physical-registration regressions, and Edge desktop/mobile browser acceptance. Manual physical-copy registration succeeded through the embedded form. A compatible mixed EPUB/MP3 profile was applied and snapshotted per file; availability latency was 4,331 ms. Quick Import separately records enhancement as skipped and queues no alignment job. The batch limit and Scan code integration remain active backlog requirements; original EPUB diagnosis, whole-repository formatting and unavailable SQL parser remain unresolved under `ING-23.17`. See [implementation and acceptance evidence](../completed/quick-import-activity.md).
- The accepted Add Media visual refinements passed Edge desktop/mobile acceptance: 736 px desktop dialog, Solar file/destination indicators, compact selected-file mobile drop area, and reachable primary action alongside the scrollable file-list region. Availability latency was 4,238 ms; updated settled screenshots and evidence are in the [implementation report](../completed/quick-import-activity.md).
- Reconciled Add Media and Import Activity review findings: added the versioned manifest handshake and per-file acceptance receipts, exact profile revision snapshots, exact declared group-member validation, and write-capability checks for logical destinations. Quick Import source preservation now applies to both supported browser-upload contracts. System-wide `ingest.read` can open item reports and attempts while canonical references and storage IDs remain viewer-holding scoped; cancellation recovery, latest-stage failure reporting and optional artwork warnings retain their durable semantics. Targeted upload, report, group, cancellation, artwork, physical-registration, web-unit and desktop/mobile browser checks passed. The broader storage suite found an unresolved Windows cleanup `EPERM`; native RAR/7z cases need the configured reader. `ING-23.17` stays active for those blockers and original EPUB diagnosis. See the [review reconciliation evidence](../completed/quick-import-activity.md).

### Themes foundation

- Reconciled appearance persistence with the authoritative contract, including animation preference and application font family identity.
- Established the declarative theme registry and contract with semantic tokens, allowlisted overrides, diagnostics, fallback behavior, and light/dark Feylore expressions.
- Added instance-default and personal theme selection through existing preference/configuration storage, plus a development-only monochrome alternate.

### Fonts 1.0

- Completed Waves A–D: shared font registry and storage, built-in/administrator/user fonts, font metadata and uploads, bounded validation, managed asset deduplication, controlled serving, provenance, quotas, administration, personal appearance settings, application typography, Readium integration, reader preferences, relayout protection, and safe fallback behavior.
- Completed integration coverage for permissions, malformed/oversized/unsupported/duplicate uploads, font families, concurrent uploads and quotas, shared availability, removal/disable/account deletion, and fallback behavior.
- Updated V1 scope, architecture, and administrator guidance; completed type, lint, formatting, migration, integration, and unit validation. Browser acceptance and managed backup/restore remain open in the backlog.

### Physical media

- Completed Wave B physical-book ownership and copy workflow for existing Works, including Manifestations, availability and copy filters, private copy attributes, and active-loan deletion safeguards.
- Completed Wave C Add Media/contextual registration, ISBN/title matching, provider confirmation, fileless references, lazy scanning, location suggestions, atomic copy retries, lending/return, and owner-scoped digital identity reconciliation.
- Added multiple independent physical copies per Work with Manifestation attributes, legacy-copy migration, per-copy CRUD, private detail presentation, and active-loan indicators.

## Unreleased — completed validation notes

- Investigated the ingest pipeline file-lock report through the registered worker path; the reported OS-level lock was not reproduced.
- Corrected targeted storage fixture isolation; selected storage, metadata, and ingest checks pass.
- Audited integration coverage, database selection, and database-unavailable skips; current results and remaining failures are recorded in the ingestion evidence.
- Reconciled the lint report: `pnpm lint` reports 23 warnings and zero errors.
- Verified the metadata-ingest canonical-title regression remains covered without exclusions.
- Rechecked typecheck, lint, production/Readium build, and migration checks; they pass with existing warnings.
- Validated disposable PostgreSQL 16 migration, Clubs, protected-file authorization, and spawned-worker audio ingest/recovery paths.
- Recorded the 2026-12-09 consolidated closure and 2026-12-11 Wave D reconciliation in `INGESTION-CROSS-MODULE.md`; these notes do not claim a green full-suite run.
- Verified the Books Module functional completion & design system acceptance pass (`docs/completed/books-module-acceptance.md`): `pnpm typecheck` (0 errors), `pnpm lint` (0 errors, 14 pre-existing Fast Refresh warnings), `pnpm db:check` (106 migrations validated), `pnpm build` (web + server clean), `pnpm test:unit:web` (29 files / 185 tests passed, 0 skipped), targeted PostgreSQL integration & security tests (11 files / 78 tests passed, 0 skipped), isolated 100k single-user & multi-user SQL pagination benchmarks (`docs/completed/books-module-acceptance/benchmark-100k.json`), and 42 authenticated production-build screenshots (desktop/mobile, dark/light, comfortable/compact) with zero layout overflow and visual inspection sign-off. `pnpm lint:sql` could not run locally because Windows Python lacks `pglast` (migration `0105` applied cleanly on fresh PostgreSQL 16).

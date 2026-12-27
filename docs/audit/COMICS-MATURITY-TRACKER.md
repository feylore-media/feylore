# Comics Maturity Tracker

**Status:** In progress; no wave accepted yet  
**Approved plan:** Comics Final Approved Module Maturity Plan (including webcomic discovery and shared publication subscriptions)  
**Baseline:** `fc468fa` remains an ancestor of the current `develop` checkout.

This tracker records implementation evidence. A row is not complete because a schema or screen exists; each wave requires its own behavior, authorization, persistence, tests, documentation and acceptance evidence. The cycle stops before TTRPG begins.

| Functional area | Implementation | Validation | Acceptance | Blocked / remaining |
|---|---|---|---|---|
| A — Works, series, numbering, ComicInfo, WEM and registration | Partial | Focused unit and Comics PostgreSQL tests passed | Open | Provider identities and creator reconciliation are implemented for supported sources. Broader catalog acceptance remains open. |
| B — Catalog, discovery, subscriptions, ownership and UI | Partial | Focused API/integration and permission tests passed | Open | Creator feed releases are available from series detail. Discovery is available from Comics navigation. Standalone pull-list views and broader catalog/device review remain. |
| C1 — Shared ReaderSession, image/PDF reading, preferences and progress | Partial | Focused adapter tests: 10 passed; preference tests: 2 passed | Open | Cover-aware spread alignment and five preference scopes are implemented. Wide-page half progression, dimension-aware spread detection, exact manual/automatic crop behavior, bounded configurable image prefetch/data saver, and authenticated device acceptance remain. |
| C2 — Archive operations, page corrections, ComicInfo write-back and original-format downloads | Partial | ComicInfo portability/XML merge tests and page-correction schema tests passed; no archive operation integration run | Open | XML merge now preserves unsupported nodes and attributes. Reversible managed-CBZ write-back, backup/restore, conversion, interrupted recovery, and page-correction/original-download end-to-end acceptance remain. |
| D — History, collected editions, continuation, Orders and statistics | Partial | Coverage unit and PostgreSQL integration passed; read/unread catalog filtering includes direct finish and reliable full collected-edition coverage. Comic detail now shows shared Order entries from accessible Shelves | Open | Reading-order-driven continuation and unique-publication statistics integration remain. |
| E — Shared publication subscriptions | Implemented | Focused checks passed | Accepted for generic feeds | Authenticated Podcast and Comics workflows verified with controlled publishers. |
| E — OPDS and portability | Open | Open | Open | Shared OPDS and remaining portability work stay open. |
| F — Cross-module integration, performance, security and visual refinement | Partial | Typechecks and focused tests pass; full suite has baseline failures recorded below | Open | Representative performance/security/device checks and full acceptance remain. |

## Current changes

- Comic files no longer need to be represented as Book Works in the Comics intake branch.
- Comic numbers retain a display label and sortable fractional/alphanumeric key.
- ComicInfo extraction includes issue metadata and page-level hints without decoding every page.
- ComicInfo v2 fields include alternate numbering, series groups, story arc numbers, cast/team/location/tag labels, notes, review, rating and page hints; supported metadata is attached to story arc membership and local tag records.
- The complete parsed ComicInfo structure is retained on the Comic Work as `comic_info_json`; normalized issue, date, creator, tag, arc and representation page-hint fields remain available to domain queries.
- ComicInfo Writer/Penciller/Inker/Colorist/Letterer/CoverArtist/Editor/Translator values create or reuse shared People and attach role-specific `person_credits` to Comic Works.
- Reading locator/anchor contracts can carry representation-scoped page evidence.
- Schema and source contracts recognize comic Works and Comics Club context.
- Initial list/detail API enforces per-user library membership and distinct Comics read permission.
- Responsive Comics Home/Library/issue detail and series detail screens are reachable through module navigation.
- Series listing and user-scoped follow/unfollow are backed by explicit follows and Comics write permission; provider searches show local matches only for visible library memberships.
- Archive page delivery routes are scoped to a comic Work and active representation and return canonical relative entry identifiers.
- PDF.js and image archive adapters open through Comics representation-scoped endpoints; page locators feed shared representation reading progress.
- Story-arc, follow, series relationship, genre, confirmed-missing-issue and collected-edition tables have API/UI workflows at varying depth; broader relationship management, coverage propagation and full collection acceptance remain open.
- Fileless local/physical reference creation and external-source-linked release creation are supported; exact provider identity deduplicates a release to one canonical Comic Work.
- Confirmed missing publications have series-scoped list/add/remove operations and series detail UI. They remain distinct from inferred numbering gaps and user ownership gaps; the current schema treats confirmed entries as shared catalog facts.
- Inferred gaps are calculated from the requesting user's locally visible, whole-number issue publications and rendered as explicitly unconfirmed; fractional/alphanumeric labels are excluded from this derivation.
- Comic ownership creates user-scoped shared `physical_holdings`, `physical_copies`, and `physical_copy_loans`; Comics detail can register copies, lend/return them, and remove copies while active loans block deletion.
- Comic detail uses the existing `user_planned_items` acquisition wishlist; confirmed publications with a resolved Work separately show a personal ownership gap when the user has neither a library membership nor a physical holding.
- The Comics reader is hosted by `ReaderSessionProvider` and `ReaderChrome` using injected work/representation identity, adapter creation, progress URLs and user-state routes. Image and PDF adapters implement paged/spread and continuous modes, LTR/RTL order, fit, zoom, brightness, contrast, grayscale, page gap, and scoped global/series/publication preferences; page locator and progress restoration use shared ReaderSession services. Per-page notes use shared annotation routes.
- Original files can be queued through the existing Downloads subsystem after Comics membership, Comics read and Downloads manage authorization. Archive page correction supports excluding pages and selecting a manual cover under Comics write permission; corrections are content-revision-scoped and the chosen cover is served through the authorized page route for detail artwork.
- A membership-scoped ComicInfo XML export emits escaped supported fields from the parsed metadata snapshot. A separate XML merge primitive preserves unsupported extension nodes and page attributes, but managed archive write-back and backup/restore are not implemented.
- Collected-edition coverage is computed per user from actual finished reading records. A full entry may derive read coverage from a finished collection, while partial/excerpt and unresolved entries cannot; derived coverage is not written to constituent Works or counted as a completion event.
- Continuous image and PDF modes use lazy page rendering and the shared ReaderSession locator/progress pipeline. The PDF path has a bounded scroll-render fallback when IntersectionObserver is unavailable.
- Fileless and ingested Comics Works enter shared search; result visibility and personal/catalog tags are membership-scoped. Home includes recent additions, finishes, favorites and a Comics shortcut when the module and Comics read permission allow it.
- Shared physical copies now store printing/variant description, grading authority/grade/certificate, acquisition source/time/price, location/condition, signing, copy number and private notes. Comics detail exposes these personal fields for copy registration and editing.
- Add Media checks now gate feed-backed/local Podcast creation, legacy Podcast acquisition, OPML subscription import and fileless Comic creation; following an existing accessible Podcast show uses `POST /podcasts/:slug/subscribe` and does not fetch or introduce another feed.
- Collected-edition contents can be listed, added and removed through membership-scoped APIs; the detail UI supports unresolved references. Resolved entries require the referenced comic to be in the user's library. Entries do not yet alter reading progress, stats or continuation.
- The official/primary provider capability and terms review is in [COMICS-PROVIDER-EVALUATION.md](./COMICS-PROVIDER-EVALUATION.md).

## Provider discovery and external releases

| Area | Implementation | Validation | Acceptance |
|---|---|---|---|
| AniList and MangaDex | Search, identifiers, creator credits, aliases, linked series, original destinations and MangaDex chapter subscriptions | Live bounded queries returned 10 AniList and 12 MangaDex results and 100 chapter entries. Controlled responses verified cache reuse, throttling, recovery and identity. | Authenticated desktop and mobile discovery passed with fixture data. No provider page downloads. |
| Metron | Individual request credentials, issue search/detail, publication runs, roles, arcs, store dates, CC BY-SA attribution and conditional detail requests | Fixture issue 2B passed. No personal token available for live validation. | Live acceptance open. No provider artwork imported. |
| Comic Vine | Blocked | Official API documentation disallowed access via robots.txt. Current access terms and rights remain unverified. | Open |
| Creator feeds | Explicit webcomic preview and existing source follow and release flows | RSS/Atom authorization and subscription regressions passed | Generic feed acceptance retained |
| Matching and personal state | Provider evidence and shared field policies, overrides, local cover choice, personal discovery wishes and explicit acquisition | PostgreSQL verified restricted visibility, preserved cover and description, linked People and two translations of chapter 1.5 resolving to one Work | Focused workflows passed. Broader Comics acceptance stays open. |

- Migration 0015 passed SQLFluff and Squawk. The SQL parser checked 16 migrations and 455 static statements. The migration journal check passed.
- Vitest passed 34 server unit tests, 66 media integration tests and 6 migration tests. Integration and browser checks used disposable PostgreSQL 16. Authenticated Edge at 1366 and 390 pixels verified search, wishlist changes, chapter links, acquisition and library detail using seeded provider cache entries.
- TypeScript and production builds passed. ESLint reported 18 warnings and no errors. Vite reported large chunks and an ineffective font-cache dynamic import.
- Discovery requests do not acquire media. New publications and release-source registration require Add Media. The worker records release metadata only. The latest 100 MangaDex releases are polled, and older chapters can be browsed on demand. Missing schedules are never inferred.

## Shared publication subscriptions

- Podcast and Comics sources share URL identity scoped by visibility, discovery, conditional requests, backoff and the existing worker queue. Each source has one domain binding. The sweep selects at most 20 due sources every 15 minutes and execution checks eligibility again.
- Series members can follow accessible sources and opt into alerts independently of Add Media. Registration and adding a public release as a fileless Work require Add Media. Private destinations stay private. Polling records release metadata without adding Comics to personal libraries.
- Authenticated API tests cover RSS, Atom, HTML alternate links, duplicate registration, concurrent polling, HTTP 304, failure recovery, publisher corrections, access restrictions, alerts and acquisition. Headless Edge verified Comics follow, alert persistence, source links and unfollow, plus saving Podcast preferences. Checks used fixtures without live publisher traffic.
- Focused Vitest runs on disposable PostgreSQL 16 passed 23 media integration and 6 migration tests. The server unit run passed 28 tests. Both TypeScript projects passed. ESLint reported 18 warnings and no errors. Migration 0014 passed SQLFluff and Squawk. SQL parsing and journal checks passed for all 15 migrations.

## Latest implementation and validation (2026-12-26)

- Cover-aware image/PDF spread and excluded-page navigation tests: 10 passed. Reader preference schema tests: 2 passed. This does not close C1; the remaining reader gaps are listed in its row.
- Both TypeScript checks passed after the reader adjustments. Targeted ESLint reported 0 errors and one `react-refresh/only-export-components` warning in `ReaderSessionContext.tsx`; the server typecheck passed after the XML merge addition.
- SQLFluff passes migrations 0003–0013. It needed only semantics-preserving layout and identifier cleanup plus 15 line-scoped RF04 annotations for valid PostgreSQL field names where RF04 conflicts with RF06. `pglast` parsed 14 migrations and 455 static SQL statements. `drizzle-kit check` passed.
- The migration integration suite passed 6 tests across 2 files against disposable PostgreSQL 16 (`feylore-comics-final-validation-20261226`, tmpfs, loopback-only). No user database was used.
- Windows Vite subprocess startup needs supported local process permissions; focused tests pass with those permissions. `pnpm` store locking can also fail in the sandbox, so direct project-local Node binaries were used for checks.
- Previously observed full-suite results remain: 83 server files / 536 tests passed with 1 unrelated Shelf predicate expectation failure; 28 web files / 186 tests passed with 2 unrelated settings navigation and scheduled music predicate failures. Those three cases have not yet been rechecked against the appropriate baseline in this cycle.
- Broader authenticated browser acceptance, representative archive formats and recovery, performance benchmarks, and external OPDS client acceptance remain open. No wave is accepted.

## Completion rule

Do not mark Comics mature or commit an acceptance-complete claim until all approved Waves A–F are implemented and the required validation evidence is recorded. In particular, migration validation does not replace isolated database integration tests; EPUB regression checks do not prove visual-format reader acceptance; protocol conformance does not establish real-client OPDS compatibility.

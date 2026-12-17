# Physical Media — Wave Tracking

Wave B is accepted at `2eb6084d81a735cf80ba9b8f02360682a5eb869b`. Wave C implementation uses its existing WEM, personal holding/copy, authorization, metadata, and ingestion boundaries. [PHYSICAL-MEDIA.md](./PHYSICAL-MEDIA.md) owns the current behavior and contracts.

## Waves A/B — accepted foundation

- [x] Permission registry, default role matrix, and administrator grants.
- [x] Personal physical-management preferences, independent layout/availability defaults, and preservation on disable.
- [x] User-scoped holdings, individual known/unknown-edition copies and attributes, per-copy CRUD, loan data and deletion safeguards.
- [x] Accessible-digital default, digital + physical, physical ownership, bounded All known media, composable filters and pagination.
- [x] Contextual existing-Work registration and personal copy details.
- [x] Targeted API/privacy, desktop/mobile, light/dark and keyboard validation.
- [ ] Wave F: realistic 1000+ holdings and broader accessibility acceptance.

## Wave C — registration, scanning, lending

### Follow-up and identity lifecycle

- [x] Reproduce and correct book detail metadata-fetch 404s for fileless Works; avoid requests before file availability and without write permission.
- [x] Correct physical-only detail 403 from relationship subject access. Preserve existing target visibility.
- [x] Settings page produced no failed resources in the isolated browser fixture; settings-only reported 404 was not reproduced.
- [x] Verify My physical collection includes physically owned Works with digital representations. Keep physical-exclusive filtering separate.
- [x] Preserve default accessible digital and All known media's membership + holding boundary.
- [x] Real-worker digital ingestion reconciles a unique owner-held physical Work using title/author evidence, preserves personal copy data, creates usable digital reader access, and does not auto-merge editions by ISBN. Ambiguity requires review.
- [x] New fileless Works create no Files, Representations, ingestion/conversion/overlay jobs, or other users' ownership.

### Add Media and registration

- [x] Keep upload/drag-and-drop/progress/ingestion behavior; independently gate digital upload and physical registration.
- [x] Share registration dialog, copy fields and atomic backend contract with contextual book action.
- [x] Local-first ISBN and title/author matching, including existing Manifestations and ISBN-10/13 equivalence.
- [x] Explicit enabled-provider lookup through shared infrastructure, candidate display and confirmation; provider failures leave manual entry usable.
- [x] Existing Work + existing/new/unknown edition; new reference and manual no-ISBN path with separate authorization.
- [x] Compact optional copy attributes, personal location suggestions, and independent multiple copies.
- [x] Persistent copy UUID retry protection, transactional creation/rollback, and concurrent submission coverage.
- [x] No unfinished import action or TTRPG expansion.

### Add Media scanning follow-up

- [ ] Integrate barcode and QR scanning through an Add Media Scan code tab, connecting decoded identifiers to existing physical registration and metadata identification. Keep the tab hidden until the complete flow is available; existing scanner foundation does not satisfy this integration requirement.

### Scanner

- [x] Independent lazy scanner; native detection with dynamically imported ZXing fallback.
- [x] ISBN normalization/checksums; EAN-13, UPC-A, QR decoding foundation; reject non-ISBN payloads and arbitrary URLs in Books.
- [x] Manual/keyboard-emulating scanner entry, rear-camera preference, selection and capability-gated torch.
- [x] Local frames, one-shot detection, stream cleanup, denied/unsupported fallback.
- [x] Document HTTPS/localhost requirement and unsecured-LAN manual registration, including UUID generation without secure-context randomUUID.
- [ ] Wave F: actual camera, EAN/UPC/QR decoding accuracy, camera switching/torch and cleanup on supported mobile hardware. Hardware was unavailable here; simulated/denied-browser checks do not prove this matrix.

### Lending, authorization and privacy

- [x] Per-copy checkout: borrower, date lent, optional expected return, short note; no borrower account required.
- [x] Active borrower/date/expected-return display, mark returned, retained private history and unchanged location.
- [x] Existing unique active-loan constraint, 409 concurrency conflicts, and active-loan deletion safeguards.
- [x] Backend revocation, independent reference/edition/upload permissions and cross-user privacy coverage.
- [x] No permission identifiers, role-grant changes or schema migrations in Wave C.

## Wave C validation — 2026-12-09

Disposable PostgreSQL 16 container on localhost with run-owned cloned databases and generated temporary media roots. Providers are deterministic fixtures; no live provider validation was performed.

- `pnpm exec vitest run --config vitest.unit.config.ts tests/isbn-registration.test.ts`: **15 passed**, no failures/skips.
- `TEST_DATABASE_URL=<disposable> pnpm exec vitest run --config vitest.integration.config.ts tests/physical-registration.test.ts tests/physical-holdings.test.ts tests/books-reader-progress.test.ts tests/books-reader-bookmarks.test.ts tests/startup-migrations.test.ts`: **44 passed**, no failures/skips, including provider failure, transaction rollback, concurrency and permission revocation.
- `TEST_DATABASE_URL=<disposable> pnpm exec vitest run --config vitest.integration.config.ts tests/ingest-pipeline.test.ts`: **4 passed**, no failures/skips, including real-worker physical → digital reconciliation and existing ingestion/metadata refresh paths.
- `TEST_DATABASE_URL=<disposable> pnpm exec vitest run --config vitest.integration.config.ts tests/books-api.test.ts tests/books-detail.test.ts tests/books-import.test.ts`: **11 passed**, no failures/skips. An outdated fileless-book assertion initially failed; it now positively verifies All known media and negatively verifies default accessible digital. Product availability behavior was preserved.
- `pnpm typecheck`: passed.
- `pnpm lint`: passed, **0 errors / 23 existing warnings** (Fast Refresh and an unused disable directive).
- `pnpm db:check`: passed; **92 migration journal entries**. No new schema changes. Startup migration tests cover fresh installation, populated repeat/concurrent startup, line-ending equivalence and changed-SQL rejection.
- `pnpm build`: production web/server build passed; existing large-chunk warnings remain. ZXing is in a separate lazy chunk. No Docker image/distribution build was run.
- `pnpm format:check`: passed after implementation/documentation formatting and temporary-file cleanup.
- OpenAPI: this repository has no OpenAPI generator/specification/check script; [API.md](./API.md) is updated, and the API contracts are exercised by integration tests.

### Browser evidence and limits

Headless Chromium, disposable authenticated fixtures; desktop 1280×720 and mobile 390×844, light and dark themes.

- Add Media local matching, edition confirmation, registration, independent copy details, manual no-ISBN fileless registration.
- Checkout, borrower/date display, return and retained history.
- Escape dismissal, focus return to the trigger, mobile overflow check and visual inspection.
- Camera-denied and missing-media-API fallback; manual entry with `crypto.randomUUID` deliberately unavailable.
- Corrected settings/book pages have no failed resource requests in the isolated fixture. Earlier browser runs uncovered a real focus-return defect, fixed using the shared Radix DialogTrigger; a rapid multi-navigation harness also hit the existing global rate limit. The final run is paced; application limits were preserved.
- Limited-permission mobile user: ISBN keyboard/Enter lookup, existing-edition registration without upload/reference/metadata permission; disabled-management and revoked-permission controls hidden ? passed. The final paced browser sequence completed with no failed resource responses.

Browser checks do not establish actual camera hardware compatibility, complete assistive-technology acceptance, a full regression suite, CI success or release readiness.

## Wave D — Goodreads CSV collection import (V1, in progress)

The implementation is in the current worktree and has not been committed.

### Implemented

- Source-specific Goodreads CSV parsing, normalized import contracts, fixture and common CSV-edge tests.
- Settings Imports page with metadata, ratings/reviews, reading history, shelves, journal notes, physical ownership, overwrite, and unmatched-record options.
- Authenticated multipart endpoint, bounded CSV limits, temporary staging, background task registration, worker cleanup, and aggregate task summaries that do not expose imported private text.
- Local-first Work/Manifestation identity matching, Goodreads source identity, fileless reference creation, and explicit unmatched physical registration.
- Reuse of existing rating/review, reading-history, journal, shelf, membership, metadata, physical-registration, and job services.
- Conservative ownership and personal-data overwrite defaults; source-stable occurrence, shelf, note, and physical-copy retry identifiers.
- Worker-side collection/reference/physical permission rechecks. Goodreads import does not require digital upload permission.
- Migration `0093_goodreads_import_staging.sql`.

### Validation completed so far

- `pnpm exec vitest run --config vitest.unit.config.ts tests/goodreads-csv.test.ts`: **4 passed**.
- `TEST_DATABASE_URL=<disposable> pnpm exec vitest run --config vitest.integration.config.ts tests/goodreads-import.test.ts`: **3 passed**. Covers local ISBN matching and metadata update, ratings/reviews, read occurrences, shelves, private notes, optional reported physical copies, repeated import, current-reading status without fabricated date/position, no digital-upload permission, and physical permission enforcement.
- `pnpm typecheck`: passed.
- `pnpm db:check`: passed; migration journal has **94 entries**.
- `DATABASE_URL=<disposable> pnpm db:migrate`: passed against a fresh disposable PostgreSQL 16 database; migration `0093` applied.

The first physical-copy assertion failed because the test used the intentionally disabled-by-default ownership option. The test was corrected to opt in and the focused integration run then passed. A first context initialization also exposed a task-resource registry conflict; the Goodreads task now uses a dedicated resource and the integration tests initialize successfully.

### Remaining before Wave D completion

- [ ] Run lint and relevant formatting checks.
- [ ] Perform authenticated desktop and mobile browser checks of Settings → Imports, upload/options, task status, and safe result summary. The currently shared browser page is still the earlier reading-history validation page.
- [ ] Add/verify HTTP-level permission tests for the upload route, unmatched physical registration, `to-read` mapping, and failed/skipped record reporting.
- [ ] Verify metadata override behavior and document which Goodreads metadata the current Books services cannot promote to canonical fields.
- [ ] Reconcile the remaining implementation/backlog references, review the final task diff, commit Wave D, and leave the worktree clean.
- [ ] Stop before Wave E.

## Approved remaining roadmap

- [ ] **Wave D:** Goodreads CSV is V1 and implemented in the current worktree; validation/commit remain pending. Additional import sources are deferred.
- [ ] **Wave E:** Universe, Order, Shelf and broader identity reconciliation. No ownership predicates or shared export expansion in Wave C.
- [ ] **Wave F:** final realistic 1000+ holding performance, broader accessibility/assistive technology, privacy/export, mobile hardware/browser and regression validation.
- [ ] **V2:** wishlist/acquisition, shared physical collections, managed locations, printable inventory labels, continuous inventory scanning, advanced collector features, lending automation and cross-domain ownership.

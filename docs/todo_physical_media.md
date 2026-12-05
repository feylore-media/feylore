# Physical Media & Personal Collections — Implementation Checklist

**Status**: Wave A validation complete; Wave B implementation is in place. See the validation and remaining-scope notes below.

**Reference**: [PHYSICAL-MEDIA.md](./PHYSICAL-MEDIA.md) — Architecture & Design

---

## Wave A: Identity & Authorization Foundation

**Goal**: Extend permission system and expose existing PhysicalHoldingService

**Acceptance**: Users can register physical copies via API; roles control permissions; existing features remain unchanged

### Phase 2: Permission Registry Extension

- [x] Add permissions to `src/shared/permissions.ts`:
  - `media.reference.create`
  - `media.physical.manage`
  - `media.import.collection`
  
- [x] Update `ROLE_PERMISSIONS` defaults:
  - Admin: all new permissions
  - Curator: `media.reference.create`, `media.physical.manage`, `media.import.collection`
  - Member: `media.physical.manage`
  - Kid: none
  
- [x] Add TypeScript type exports

### Phase 3: Instance Administration Role Matrix

- [x] Create migrations for new permissions and default role-permission mappings, including existing administrator roles.
- [x] Verify the existing administrator role matrix exposes the new permissions.
- [x] Add integration coverage for role grants and permission revocation.

### Phase 4: User Settings — Library View

- [x] Reuse `libraryView` and `librarySort`; store the physical-management toggle and availability default in the existing JSONB preference object.
- [x] Add GET/PATCH settings service contracts with independent defaults, partial updates, JSONB merge semantics, and invalid-value validation.
- [x] Add integration tests for defaults, partial updates, user isolation, persistence, invalid values, unrelated settings, and concurrent updates.

### Phase 4b: Authorization Middleware for Physical Features

- [x] Enforce `media.physical.manage` on physical copy mutations; keep reads scoped to the authenticated user.
- [x] Add unauthorized and revoked-permission coverage.

### Phase 5: PhysicalHoldingService Route Exposure

- [x] Expose ownership and copy APIs through the existing routes module.
- [x] Endpoint: `POST /api/v1/books/:slug/physical-holding` → register ownership of an existing Work
  - Input: `{ manifestationId?: uuid }`
  - Output: `{ holding: PhysicalHoldingPublic; created: boolean }`
  - Guard: `media.physical.manage`
  
- [x] Endpoint: `GET /api/v1/books/:slug/physical-holding` → fetch the user's holding
  - Output: `PhysicalHoldingPublic | null`
  - Guard: `books.read`
  
- [x] Endpoint: `GET /api/v1/books/:slug/physical-copies` → list the user's copies and active-loan status
  - Query params: `filter=physical_only|with_digital|all`, `sort=date_added|title`
  - Output: `{ items: PhysicalHoldingPublic[]; total: number }`
  - Guard: `books.read`
  
- [x] Add per-copy create, edit, and delete endpoints, plus ownership removal with active-loan safeguards.

### Phase 5b: Book Detail Integration

- [x] Return user-scoped holdings and actual Work Manifestations to the book detail surface.
- [x] Test actual Manifestation relationships and unknown-Manifestation copy support.

### Phase 6: Tests — Wave A

- [ ] Unit test: permission grant/revoke
- [ ] Integration test: register physical copy via API
- [ ] Integration test: ISBN scanning idempotency
- [ ] Integration test: authorization boundaries
- [ ] Integration test: settings persistence
- [ ] Regression test: existing book endpoints unchanged
- [ ] Type checking: `pnpm typecheck` passes
- [ ] Linting: `pnpm lint` passes

### Phase 7: Documentation

- [ ] Update [API.md](./API.md) with physical holdings endpoints
- [ ] Update [AUTHORIZATION.md](./AUTHORIZATION.md) with new permissions
- [ ] Update [PHYSICAL-MEDIA.md](./PHYSICAL-MEDIA.md) with implementation notes
- [ ] Add migration script notes to [DEVELOPMENT.md](./DEVELOPMENT.md)

### Wave A Acceptance Criteria

- [x] Audit complete and documented
- [x] Permission system and default role matrix include physical media permissions.
- [x] Ownership and copy routes are implemented and authorized.
- [x] ISBN identification API behavior remains covered by the existing tests.
- [x] Library View settings infrastructure and authorization boundaries are in place.
- [x] Focused integration tests, type checking, and linting pass.

---

## Wave B: User-Facing Features (Settings, Availability, Existing-Work Copies)

**Goal**: Enable users to view, filter, and organize physical holdings

**Blockers**: Wave A complete

### Phase 4: Library View Settings UI

- [x] Add a Library View tab using the existing user settings interface.
- [x] Keep layout and default availability independent; physical management defaults off.
- [x] Gate physical-management controls by `media.physical.manage`.
- [x] Preserve holdings, copies, and loans when physical management is disabled.
- [x] Persist preferences using existing settings and JSONB merge infrastructure.

### Phase 5: Library Query & Filter Foundation

- [x] Add the four availability modes and apply the user's default unless an explicit URL filter overrides it.
- [x] Apply user-scoped format, location, on-loan, and signed filters before totals and pagination.
- [x] Preserve one Work result per card, search, sort, pagination, and existing digital defaults.
- [x] Use batched/distinct query paths; do not fetch copies or loan histories per library card.

### Phase 6: Shelf Integration

- [ ] Physical ownership predicates for dynamic shelves. Not part of the approved Wave B implementation; do not expose personal copy data through shared shelf/export responses.

### Phase 7: Library UI Components

- [x] Add availability and composable physical filters to the existing Books filter surface.
- [x] Keep result totals and pagination aligned with the active filters.
- [x] Preserve the clean digital-only default experience.

### Phase 8: Tests — Wave B

- [x] Add integration coverage for availability modes, duplicate Work/copy behavior, search, sort, pagination, totals, format/location/loan/signed filters, and user isolation.
- [ ] Validate realistically populated 1000+ holding performance and responsiveness.

### Wave B Acceptance Criteria

- [x] Settings, defaults, and user-scoped availability behavior are implemented.
- [x] Physical filters are composed with search/sort/pagination and do not duplicate Work cards.
- [x] Existing digital-only behavior remains the default.
- [x] Validate settings and book detail at desktop/mobile sizes in light/dark themes; check keyboard dialog dismissal/focus return and physical filtering/copy flows.
- [ ] Validate realistically populated 1000+ holding performance.

### Wave B: Existing-Work Copy Management

- [x] Add authorized Register physical copy action to the existing book contextual menu.
- [x] Support existing Manifestations and unknown Manifestations; create no digital assets or ingest jobs.
- [x] Show the user's copies, attributes, and active-loan status on the existing book detail page.
- [x] Support independent copy edits/removals and protect active-loan copies, holdings, and Works from deletion.
- [x] Add integration coverage for copy registration, editing, deletion, unknown editions, active-loan protection, and disabling management without data loss.

---

## Later Proposal: ISBN / Barcode Identification

Existing-Work copy registration is implemented in Wave B above. New physical identity creation through Add Media, ISBN lookup, camera scanning, and QR labels are not part of this Wave B request and are not authorized by it.

### Add Media / Scanner Proposal

- [ ] Update "Add Media" modal to have tabs:
  - Upload digital files (existing)
  - Any future physical identity workflow requires a separate product decision.

### Phase 8: Barcode & QR Scanning Component

- [ ] Create reusable scanner component: `src/web/components/scanner.tsx`
- [ ] Features:
  - Camera access via getUserMedia API
  - EAN-13 (ISBN-13) support
  - UPC-A support
  - QR code support (for future Feylore-generated labels)
  - Manual ISBN entry fallback
  - Camera selection (front/rear on mobile)
  - Flashlight toggle
  - Local frame processing (no server round-trip per frame)
  
- [ ] Error handling:
  - Camera denied → show manual entry
  - No camera device → show manual entry only
  - Parsing error → indicate invalid barcode
  
- [ ] Lazy load scanner dependencies (ZXing or native BarcodeDetector)
- [ ] Mobile-first design
- [ ] HTTPS required warning for self-hosters
- [ ] Test: barcode detection accuracy

### ISBN Lookup & Edition Selection (Proposal)

- [ ] Endpoint: `GET /api/v1/isbn-lookup?isbn=...` → return candidates
  - Returns: list of (Work, Manifestations) for user to choose from
  - If multiple Works match: show disambiguation UI
  - If single manifestation: auto-select
  
- [ ] UI: show book title, author, edition details
- [ ] Allow user to override edition (or leave unknown)
- [ ] Idempotency: repeated scans return existing holding

### Scanner / ISBN Tests (Proposal)

- [ ] Scanner: valid barcode → registration
- [ ] Scanner: repeated scan → idempotent
- [ ] Scanner: invalid barcode → error handling
- [ ] ISBN lookup: found → show candidates
- [ ] ISBN lookup: not found → option to create reference-only or skip
- [ ] Manual entry: manual ISBN flow works
- [ ] Camera: permission denied → fallback to manual
- [ ] Mobile: scanner usable on small screen

These acceptance items are future proposals only. They are not Wave B completion criteria.

---

## Later Proposal: Collection Import (Goodreads + History)

Collection import and history import are outside the current Wave B request and are not authorized here.

### Phase 9: Goodreads CSV Parser

- [ ] Create: `src/server/modules/imports/goodreads-parser.ts`
- [ ] Parse CSV columns:
  - Book Id, Title, Author, ISBN13
  - Date Read, Date Added
  - Exclusive Shelf (reading status)
  - My Rating, Read Count, Owned Copies
  - Custom Bookshelves, Private Notes
  
- [ ] Validate:
  - ISBN normalization (remove hyphens, uppercase)
  - Handle empty ISBN (Excel-encoded `=""`)
  - Detect encoding and line endings (Windows/Unix)
  
- [ ] Output: normalized record array
  - `{ title, authors: [], isbn13?, rating?, readDates: [], customShelves: [], ownedCopies, review?, note? }`
  
- [ ] Test: parse example CSV (provided fixture)
- [ ] Test: malformed CSV handling (quoted fields, multiline reviews)

### Phase 10: Import Matching & Reconciliation

- [ ] Service: `src/server/modules/imports/import-service.ts`
- [ ] Steps:
  1. Parse Goodreads CSV
  2. For each record: search existing Works by ISBN or title+author
  3. If found: match to existing Work/Manifestation
  4. If not found: offer (1) create reference-only, (2) register physical, (3) skip
  5. Build dry-run preview with conflicts and unmatched
  
- [ ] Conflict handling:
  - Multiple candidate Works for same ISBN
  - Duplicate entries in Goodreads export
  - Ambiguous title/author match
  
- [ ] Authorization checks:
  - User must have `media.import.collection` to proceed
  - Each matched Work checked against `books.read` / `books.write`
  - Reference creation requires `media.reference.create`
  - Physical registration requires `media.physical.manage`

### Phase 11: Import Preview & Execution

- [ ] Endpoint: `POST /api/v1/imports/goodreads/preview`
  - Input: CSV file upload
  - Output: `{ matched: [], unmatched: [], conflicts: [], canProceed }`
  - No database changes (dry-run only)
  
- [ ] Endpoint: `POST /api/v1/imports/goodreads/execute`
  - Input: `{ previewId, resolutions: { [itemId]: action } }`
  - Actions: `create_reference`, `register_physical`, `skip`
  - Output: `{ jobId: string }`
  - Guard: appropriate permissions
  
- [ ] Endpoint: `GET /api/v1/imports/:jobId/status`
  - Output: `{ status, progress, errors, created: { works, holdings }, imported: { history, shelves, ratings } }`

### Phase 12: Import Job Processing

- [ ] Job handler: `src/server/modules/jobs/handlers/import-goodreads.ts`
- [ ] Steps:
  1. Lock import record (prevent concurrent executions)
  2. For each resolved item:
     - Create Work if not found (if `create_reference` action)
     - Register holding if not found (if `register_physical` action)
     - Create Manifestation if ISBN + not found
  3. Post-processing:
     - Create custom shelves if authorized
     - Import reading history if `media.import.history` permission
     - Import ratings if authorized
  4. Record import metadata for idempotence
  5. Handle errors gracefully (partial success)
  
- [ ] Idempotence: re-running same import with same records doesn't duplicate
- [ ] Error recovery: failed items can be retried
- [ ] Rollback: if critical error, undo changes (or leave partial state with clear error)

### Phase 13: Reading History & Ratings Import

- [ ] If `Date Read` present: create reading session or activity record
- [ ] If `My Rating` present: create book rating (if authorized)
- [ ] If `My Review` present: attach to rating as note
- [ ] Do NOT infer "To Read" shelf as ownership intent
- [ ] Preserve Goodreads Book ID for future reconciliation

### Phase 14: Custom Shelves Import

- [ ] Parse `Bookshelves` column (custom user-created shelves)
- [ ] Create Feylore shelves with same names
- [ ] Add imported works to shelves based on `Bookshelves with positions`
- [ ] Guard: requires `shelf.publish` or `shelves.write`

### Phase 15: Tests — Wave D

- [ ] Parser: example CSV → normalized records
- [ ] Parser: malformed CSV → error message
- [ ] Matching: ISBN → Work found
- [ ] Matching: ISBN → no Work → preview shows unmatched
- [ ] Matching: title+author → fuzzy match (or exact only?)
- [ ] Idempotence: re-import same CSV → no duplicates
- [ ] Authorization: permission revoked → operation denied
- [ ] Partial import: some items fail → others succeed + report failures
- [ ] History import: reading dates → activity records created
- [ ] Ratings import: ratings → review records created
- [ ] Shelves import: custom shelves created + membership assigned

### Wave D Acceptance Criteria

- [ ] Goodreads CSV parsed correctly
- [ ] Dry-run preview shows matches, unmatched, conflicts
- [ ] Import execution creates Works, Manifestations, Holdings as resolved
- [ ] Reading history imported (dates recorded)
- [ ] Ratings imported with notes
- [ ] Custom shelves created and populated
- [ ] Idempotent: re-import doesn't duplicate
- [ ] Authorization enforced per action
- [ ] Error handling: partial import succeeds with error report

---

## Deferred Extensions

- [ ] Wave C lending interaction: checkout/return UX. Existing active-loan status and deletion safeguards are implemented; no lending workflow is added in Wave B.

### Managed Locations (V2 proposal)

- [ ] Hierarchy support (e.g., "Bookcase > Top Shelf > Poetry")
- [ ] Bulk relocation tools
- [ ] Storage inventory

### Advanced Import Sources (proposal)

- [ ] OpenLibrary export
- [ ] Libby/OverDrive history
- [ ] Other sources (pluginized)

### Wishlist (V2; out of Wave B scope)

---

## Validation Strategy

### Unit tests
- ISBN normalization
- Permission checks
- Idempotence (repeated operations)
- Edge cases (null manifestions, missing data)

### Integration tests
- End-to-end: register physical → verify holdinglest
- End-to-end: import CSV → verify works, holdings, shelves
- Authorization: permission revoked → operation denied
- Cross-user isolation: user A cannot see user B's holdings

### Full-suite tests
- Regression: existing book workflows unchanged
- Performance: large library (1000+ holdings) with pagination
- Database: migrations clean on fresh and upgraded databases
- Build: `pnpm typecheck`, `pnpm lint` pass
- UI (desktop/mobile): responsive, accessible

### Manual acceptance scenarios (from plan)

- [ ] A digital-only user experiences no physical clutter
- [ ] A member can register physical books without upload permission
- [ ] User cannot create global identities without appropriate permission
- [ ] Two users own different copies of same edition (private)
- [ ] User owns multiple copies of one edition
- [ ] Physical book registered without ISBN
- [ ] Lending record created for user without Feylore account
- [ ] Goodreads import works against empty library
- [ ] Re-importing same CSV doesn't duplicate holdings
- [ ] Universe with 100+ unavailable works doesn't clutter default view
- [ ] Upload EPUB later → existing Work identity preserved
- [ ] Disabling physical management → holdings not deleted
- [ ] Role permission revoked → API denies operation
- [ ] Existing digital media behavior unchanged

---

## Documentation Updates

- [ ] [PHYSICAL-MEDIA.md](./PHYSICAL-MEDIA.md) — Architecture
- [ ] [API.md](./API.md) — Endpoint specifications
- [ ] [AUTHORIZATION.md](./AUTHORIZATION.md) — Permission matrix
- [ ] [DEVELOPMENT.md](./DEVELOPMENT.md) — Setup and testing
- [ ] [V1-SCOPE.md](./V1-SCOPE.md) — Update with physical media inclusion
- [ ] [todo.md](./todo.md) — Add cross-reference to physical media work

---

## Sign-Off

**Audit completed by**: Architecture Review  
**Date**: 2026-12-04  
**Status**: Wave A and Wave B implementation complete; targeted desktop/mobile, light/dark, keyboard, filtering, and copy-management browser checks are complete. Realistically populated 1000+ holding performance and broader accessibility validation remain.

**Next review**: Wave B review before any later proposal is started.

---

## Notes & Open Questions

1. **Lending feature timing**: Should lending be in V1 (Wave C) or deferred to V2?
2. **Shared physical collections**: Support household/group ownership in V1 or later?
3. **Managed locations**: Hierarchy support in V1 or simple free-text locations?
4. **Import sources**: Goodreads only or multi-source from start?
5. **QR scanning for Feylore-generated labels**: Deferred or included?

Document decisions as approvals are finalized.

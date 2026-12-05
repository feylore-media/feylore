# Physical Media & Personal Collections — Implementation Checklist

**Status**: Phase 0 audit complete; pending approval before Wave A

**Reference**: [PHYSICAL-MEDIA.md](./PHYSICAL-MEDIA.md) — Architecture & Design

---

## Wave A: Identity & Authorization Foundation

**Goal**: Extend permission system and expose existing PhysicalHoldingService

**Acceptance**: Users can register physical copies via API; roles control permissions; existing features remain unchanged

### Phase 2: Permission Registry Extension

- [ ] Add permissions to `src/shared/permissions.ts`:
  - `media.reference.create`
  - `media.physical.manage`
  - `media.physical.lend` (placeholder for future)
  - `media.ownership.external`
  - `media.import.collection`
  - `media.import.history`
  
- [ ] Update `ROLE_PERMISSIONS` defaults:
  - Admin: all new permissions
  - Curator: `media.reference.create`, `media.physical.manage`, `media.import.collection`, `media.import.history`
  - Member: `media.physical.manage`
  - Kid: none
  
- [ ] Add TypeScript type exports

### Phase 3: Instance Administration Role Matrix

- [ ] Create migration: add new permissions to `permissions` table with descriptions
- [ ] Create migration: seed default role-permission mappings
- [ ] Update admin UI route/documentation to reference physical media permissions (if applicable in V1)
- [ ] Verify existing admin permission grant/revoke logic works for new permissions
- [ ] Add test: verify role combination grants work correctly
- [ ] Add test: verify permission revocation is enforced

### Phase 4: User Settings — Library View

- [ ] Add `libraryViewPreferences` to `userPreferences` JSONB schema (optional structure)
- [ ] Extend `user_preferences` migration (if structure change needed) or use JSONB directly
- [ ] Create settings service method: `getLibraryViewPreferences(userId)` and `setLibraryViewPreferences(userId, prefs)`
- [ ] Preferences include:
  - `showPhysicalMedia` (boolean, default false)
  - `defaultPhysicalSort` (string)
  - `physicalOnlyView` (boolean, default false)
- [ ] Add test: preferences persist and default correctly

### Phase 4b: Authorization Middleware for Physical Features

- [ ] Create guard function: `requirePermission(user, 'media.physical.manage')`
- [ ] Apply to all physical holdings routes (created in Wave A Phase 5)
- [ ] Add test: unauthorized user receives 403 on physical routes
- [ ] Document authorization requirements in API spec

### Phase 5: PhysicalHoldingService Route Exposure

- [ ] Create routes file: `src/server/routes/books/physical-holdings.ts`
- [ ] Endpoint: `POST /api/v1/books/:bookId/holdings` → register physical copy
  - Input: `{ manifestationId?: uuid }`
  - Output: `{ holding: PhysicalHoldingPublic; created: boolean }`
  - Guard: `media.physical.manage`
  
- [ ] Endpoint: `GET /api/v1/books/:bookId/holdings` → fetch user's holding for work
  - Output: `PhysicalHoldingPublic | null`
  - Guard: `books.read`
  
- [ ] Endpoint: `GET /api/v1/holdings?filter=&sort=` → list user's holdings (paginated)
  - Query params: `filter=physical_only|with_digital|all`, `sort=date_added|title`
  - Output: `{ items: PhysicalHoldingPublic[]; total: number }`
  - Guard: `books.read`
  
- [ ] Endpoint: `POST /api/v1/holdings/by-isbn` → register by ISBN
  - Input: `{ isbn: string }`
  - Output: `{ holding: PhysicalHoldingPublic; created: boolean }`
  - Guard: `media.physical.manage`
  - Error handling: ISBN normalization, not-found, ambiguous matches
  
- [ ] Endpoint: `DELETE /api/v1/books/:bookId/holdings` → unregister
  - Guard: `media.physical.manage`
  
- [ ] Add OpenAPI/Swagger documentation for new endpoints

### Phase 5b: Book Detail Integration

- [ ] Update book detail response to include user's holding status
- [ ] Update book detail response to include manifestation list (for edition selection)
- [ ] Add test: detail view shows holding and edition options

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
- [ ] Permission system extended with new physical media permissions
- [ ] Default role matrix includes physical media permissions (Curator, Member)
- [ ] PhysicalHoldingService routes implemented and authorized
- [ ] ISBN lookup working via API
- [ ] Settings infrastructure ready for library view toggles
- [ ] Authorization checks prevent unauthorized access
- [ ] Existing features (books, metadata, ingestion) remain unchanged
- [ ] All tests passing; no regressions
- [ ] Type checking and linting clean

---

## Wave B: User-Facing Features (Shelves, Filters, Settings UI)

**Goal**: Enable users to view, filter, and organize physical holdings

**Blockers**: Wave A complete

### Phase 4: Library View Settings UI

- [ ] Settings page: "Library" tab (new)
- [ ] Toggle: "Enable physical media management" (depends on `media.physical.manage` permission)
- [ ] When enabled: settings for default view (digital-only, physical-only, combined)
- [ ] When disabled: holdings preserved but all UI hidden
- [ ] Save to user preferences
- [ ] Test: settings toggle controls visibility

### Phase 5: Library Query & Filter Foundation

- [ ] Update `BookService.listLibrary()` to support ownership filters:
  - `availableDigitally: boolean`
  - `userOwnsPhysical: boolean`
  - `excludeDigital: boolean`
  
- [ ] Query optimization: avoid N+1 on holdings lookup
- [ ] Add indexes if needed: `(user_id, work_type, work_id)` on `physical_holdings`
- [ ] Pagination support (cursor-based or offset)

### Phase 6: Shelf Integration

- [ ] Update shelf membership evaluator to handle physical ownership rules
- [ ] Rule operator: `userOwnsPhysical` (boolean)
- [ ] Support dynamic shelves like "My Physical Books"
- [ ] Update shelf export to exclude personal data

### Phase 7: Library UI Components

- [ ] Update library view: add filter controls (digital-only, physical-only, all)
- [ ] Update library count badges to reflect selected filter
- [ ] Update book card: show ownership indicator (badge or icon)
- [ ] Responsive: filters work on mobile

### Phase 8: Tests — Wave B

- [ ] Integration test: filter queries return correct results
- [ ] Performance test: large library (1000+ holdings) with pagination
- [ ] Shelf membership: rules evaluate correctly
- [ ] Mobile responsive: filters work on small screens

### Wave B Acceptance Criteria

- [ ] Settings UI toggles physical media visibility
- [ ] Library filters work (digital-only, physical-only, combined)
- [ ] Ownership indicator visible on book cards
- [ ] Dynamic shelves can group physical holdings
- [ ] Performance acceptable for large collections
- [ ] Mobile experience functional

---

## Wave C: Registration & Scanning (Add Media Window)

**Goal**: Enable users to register physical copies from existing media and via scanning

**Blockers**: Wave A complete

### Phase 7: Add Media Window Architecture

- [ ] Update "Add Media" modal to have tabs:
  - Upload digital files (existing)
  - Register physical media (new)
  - Import collection (new, deferred to Wave D)
  
- [ ] Tab visibility based on permissions:
  - Upload: `books.write` (or media-specific)
  - Register: `media.physical.manage`
  - Import: `media.import.collection`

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

### Phase 9: ISBN Lookup & Edition Selection

- [ ] Endpoint: `GET /api/v1/isbn-lookup?isbn=...` → return candidates
  - Returns: list of (Work, Manifestations) for user to choose from
  - If multiple Works match: show disambiguation UI
  - If single manifestation: auto-select
  
- [ ] UI: show book title, author, edition details
- [ ] Allow user to override edition (or leave unknown)
- [ ] Idempotency: repeated scans return existing holding

### Phase 10: Register Physical from Existing Media

- [ ] On book detail page: add "Register physical copy" to overflow menu
- [ ] Modal: "Register Physical Copy"
  - Scan ISBN / enter ISBN / search by title+author
  - Edition selection (optional)
  - Confirm & register
  
- [ ] Response: "Physical copy registered" with optional quick-add for location/condition (Wave B+)

### Phase 11: Tests — Wave C

- [ ] Scanner: valid barcode → registration
- [ ] Scanner: repeated scan → idempotent
- [ ] Scanner: invalid barcode → error handling
- [ ] ISBN lookup: found → show candidates
- [ ] ISBN lookup: not found → option to create reference-only or skip
- [ ] Manual entry: manual ISBN flow works
- [ ] Camera: permission denied → fallback to manual
- [ ] Mobile: scanner usable on small screen

### Wave C Acceptance Criteria

- [ ] Scanner component functional (barcode + QR)
- [ ] ISBN lookup works; candidates displayed
- [ ] Register physical copy from book detail works
- [ ] Repeated scans are idempotent
- [ ] Mobile camera access functional
- [ ] Manual ISBN entry available
- [ ] Error handling graceful

---

## Wave D: Collection Import (Goodreads + History)

**Goal**: Enable users to import personal collections from Goodreads

**Blockers**: Wave A complete; Wave B/C helpful but not blocking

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

## Wave E: Advanced Features (Deferred to V2)

### Multiple Copies & Attributes (Phase B — future)

- [ ] Schema: `physical_copies` table with condition, location, copy number, etc.
- [ ] Service: `PhysicalCopyService` with CRUD
- [ ] Routes: manage individual copies
- [ ] UI: show multiple copies per work

### Lending (Phase B — future)

- [ ] Schema: `lending_records` table
- [ ] Service: check-out/check-in workflow
- [ ] Borrower management (name optional, Feylore user optional)
- [ ] History preservation
- [ ] (Deferred: notifications, due dates, auto-return reminders)

### Managed Locations (Phase B — future)

- [ ] Hierarchy support (e.g., "Bookcase > Top Shelf > Poetry")
- [ ] Bulk relocation tools
- [ ] Storage inventory

### Advanced Import Sources

- [ ] OpenLibrary export
- [ ] Libby/OverDrive history
- [ ] Other sources (pluginized)

### Wishlist (Phase V2 — not Wave E scope)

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
**Status**: ✅ Ready for Wave A approval

**Approval required from**: Product Owner, Engineering Lead

---

## Notes & Open Questions

1. **Lending feature timing**: Should lending be in V1 (Wave C) or deferred to V2?
2. **Shared physical collections**: Support household/group ownership in V1 or later?
3. **Managed locations**: Hierarchy support in V1 or simple free-text locations?
4. **Import sources**: Goodreads only or multi-source from start?
5. **QR scanning for Feylore-generated labels**: Deferred or included?

Document decisions as approvals are finalized.

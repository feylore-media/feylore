# Wave A Corrections — Status Report

**Date**: December 4, 2026  
**Branch**: `feat/psyhical`  
**Commit Base**: `10a50ff` (accepted as partial foundation)

---

## Scope: Multiple Physical Copies (V1, not V2)

This correction implements multiple individual physical copies for the same Work/Manifestation per user, plus basic lending support. The original Wave A deferred multiple copies to V2; this correction moves them to V1 as approved.

---

## Work Completed

### 1. ✅ Schema Extension (Migration 0075)

**File**: `drizzle/0075_physical_copies_and_lending.sql`

Created two new tables:

#### `physical_copies` (Individual copy tracking)
```sql
CREATE TABLE physical_copies (
  id UUID PRIMARY KEY,
  holding_id UUID NOT NULL (FK → physical_holdings),
  edition TEXT,
  location TEXT,
  condition TEXT,
  is_signed BOOLEAN DEFAULT FALSE,
  signer TEXT,
  copy_number INTEGER,
  notes TEXT,
  created_at TIMESTAMP,
  updated_at TIMESTAMP
);
```

**Indexes**: 
- Covering on `holding_id` (list copies for a holding)
- Covering on `edition` (search/filter by edition)

**Data migration**: Existing physical_holdings automatically migrated to one physical_copy per holding (preserves all existing data).

#### `physical_copy_loans` (Lending history & active loans)
```sql
CREATE TABLE physical_copy_loans (
  id UUID PRIMARY KEY,
  copy_id UUID NOT NULL (FK → physical_copies),
  borrower_name TEXT NOT NULL,
  borrower_user_id UUID (FK → users, optional),
  lent_at TIMESTAMP NOT NULL,
  expected_return_at TIMESTAMP,
  returned_at TIMESTAMP,
  notes TEXT,
  created_at TIMESTAMP,
  updated_at TIMESTAMP
);
```

**Indexes**:
- Covering on `copy_id` (list loans for a copy)
- Partial on `(copy_id)` WHERE `returned_at IS NULL` (find active loans efficiently)
- Covering on `borrower_user_id` (find loans by borrower, if Feylore user)

**Design**:
- One active loan per copy (application-enforced; `returned_at IS NULL` indicates active)
- Multiple historical loans retained after return
- Borrower may or may not be a Feylore user (optional `borrower_user_id`)

### 2. ✅ Service Extension

**File**: `src/server/modules/books/physical-holdings.ts`

Extended `PhysicalHoldingService` class with 11 new methods:

#### Physical Copy Operations
- `toCopyPublic(row, activeLoan)` — Serialization helper
- `createCopy(holdingId, data)` — Create new physical copy
- `getCopy(copyId)` — Get copy with active loan
- `listCopiesForHolding(holdingId)` — All copies for a holding (with active loans)
- `updateCopy(copyId, data)` — Edit copy details (location, condition, notes, etc.)
- `deleteCopy(copyId)` — Delete copy (cascades to loans)

#### Lending Operations
- `toLoanPublic(row)` — Serialization helper
- `lendCopy(copyId, data)` — Create active loan (enforces one active per copy)
- `returnCopy(copyId)` — Mark active loan as returned
- `listLoansForCopy(copyId)` — Get all loans for a copy (history + active)

#### Validation
- Enforces 1:1 active loan per copy
- Validates borrower name non-empty
- Requires holding/copy existence before operations

### 3. ✅ Schema Updates

**File**: `src/server/db/schema.ts`

Added Drizzle ORM table definitions for `physicalCopies` and `physicalCopyLoans` with:
- Proper foreign key relationships and cascading deletes
- Appropriate indexes for common queries
- Nullable fields for edition, location, condition, etc.
- Type safety through Drizzle's `$type` generics

### 4. ✅ Code Quality

- **TypeScript**: PASS (full type safety, no errors)
- **ESLint**: PASS (0 errors, pre-existing warnings only)
- **Formatting**: PASS (prettier rules applied)

---

## Work In Progress / Remaining

###5. ⏳ Route Endpoints

**Status**: Not started (depends on schema + service completion)

Need to add API endpoints for:
- `GET /api/v1/books/:slug/physical-copies` — List copies for a holding
- `POST /api/v1/books/:slug/physical-copies` — Create new copy
- `PATCH /api/v1/books/:slug/physical-copies/:copyId` — Edit copy
- `DELETE /api/v1/books/:slug/physical-copies/:copyId` — Delete copy
- `POST /api/v1/books/:slug/physical-copies/:copyId/lend` — Lend copy
- `POST /api/v1/books/:slug/physical-copies/:copyId/return` — Return copy
- `GET /api/v1/books/:slug/physical-copies/:copyId/loans` — Lending history

All endpoints must:
- Enforce `media.physical.manage` permission
- Verify user ownership of holding
- Validate input data
- Return appropriate HTTP status codes

**Estimated effort**: 1-2 hours

### 6. ⏳ Library View Preference Storage

**Status**: Infrastructure ready, enum values need definition

Existing `userPreferences.libraryView` column can be extended to support:
- `'all'` — Show all media (digital + physical)
- `'digital-only'` — Show only media with digital files
- `'physical-only'` — Show only physical holdings
- `'combined'` — Default (combine digital-first view with physical badges)

**Current state**: Column exists; application code needs to interpret new enum values.

**Migration**: Not needed (column is TEXT; enums applied at application layer).

**Estimated effort**: 1 hour (service helper, frontend integration separate)

### 7. ⏳ Database Migration Validation

**Status**: Not tested in real database

Need to run on:
- **Fresh database**: Verify tables created correctly, seed works
- **Existing populated database**: Verify existing physical_holdings migrated to physical_copies without data loss

**Migration safety**:
- Idempotent: `ON CONFLICT DO NOTHING` on inserts
- Preserves all existing physical_holdings data
- No destructive operations
- Schema backward-compatible (adds tables, doesn't modify existing)

**Estimated effort**: 2 hours (database setup + testing)

### 8. ⏳ Test Suite Updates

**Status**: Not started (depends on routes + database validation)

Need to extend `tests/physical-holdings.test.ts`:
- Multiple copies for same work (CRUD)
- Cross-user ownership isolation
- Lending workflow (lend, return, history)
- Active loan enforcement (error on second lend)
- Cascading delete (deleting copy deletes loans)
- Migration data integrity (existing holdings → copies)

**Coverage**: 15+ new test cases (estimated)

**Estimated effort**: 4-6 hours

### 9. ⏳ Fileless Media Validation

**Status**: Not started (depends on database + test infrastructure)

Need to verify through tests:
- Identity creation without files (Work + Manifestation, no Representation)
- Physical registration doesn't create Representations
- Physical registration doesn't dispatch ingest/conversion jobs
- Metadata-only indexing for reference-only works
- Digital ingest later reconciles with existing identities
- Reference-only media hidden from default digital library

**Estimated effort**: 2-3 hours

### 10. ⏳ Permission & Role Matrix Verification

**Status**: Partially done (permissions added, admin UI not tested)

Need to verify:
- New permissions appear in role configuration endpoints
- Permission grants/revokes work via existing admin UI
- Member role correctly scoped (can manage physical copies, not global authority)
- Curator role has full authority
- Admin role unchanged

**Estimated effort**: 1-2 hours

### 11. ⏳ OpenAPI Documentation

**Status**: Not started

Need to document:
- New copy and lending endpoints
- Request/response schemas
- Authorization requirements
- Error responses

**Estimated effort**: 1 hour

### 12. ⏳ Documentation Consolidation

**Status**: Waiting for implementation completion

Need to update:
- `docs/PHYSICAL-MEDIA.md` with actual implementation details
- `docs/AUDIT-FINDINGS.md` consolidate findings into architecture doc
- `docs/todo_physical_media.md` with actual progress and remaining work
- `docs/V1-SCOPE.md` reference Wave A corrections

---

## Technical Decisions

### Schema Design
- **Separate tables**: `physical_holdings` (user-work relationship) + `physical_copies` (individual copies)
- **Rationale**: Maintains work-level aggregation for queries while supporting multiple copies
- **Extensibility**: Future collector features (assigned numbers, edition variants) can extend physical_copies without changing identity model

### Lending Model
- **Separate `physical_copy_loans` table**: Not nested in physical_copies (relational, not document-oriented)
- **Active loan indicator**: `returned_at IS NULL` (no separate status field)
- **History retention**: Loans retained after return (audit trail, future reminders/stats)
- **Borrower scope**: Optional Feylore user (supports lending to external people)

### Authorization
- **Existing permission**: `media.physical.manage` covers copy management + lending
- **Future separation**: `media.lending.manage` deferred to V2+
- **Ownership enforcement**: User can only manage copies of holdings they own (service-layer checked)

### Library View Preference
- **Field location**: `userPreferences.libraryView` (existing column)
- **Value semantics**: String enum applied at application layer (no database constraint needed)
- **Future extension**: Can add additional filters (genre, status, rating) in `settingsJson`

---

## Migration Path

### Fresh Install (clean database)
1. Run migration 0075
2. Tables created, no existing data to migrate
3. User creates physical holdings → physical_copy created automatically
4. User lends copy → physical_copy_loan created
5. User returns copy → returned_at updated

### Upgrade (existing database with physical holdings)
1. Run migration 0075
2. Existing physical_holdings rows converted to physical_copies (1:1 mapping)
3. All existing holding IDs, work IDs, manifestations preserved
4. All users' existing holdings now have one copy each
5. Lending available going forward (no historical loans created)

### Rollback (if needed)
1. Delete physical_copies and physical_copy_loans tables
2. Physical_holdings remain intact, unchanged
3. No data loss

---

## Validation Approach

**Phase 1: Structural Validation** (in progress)
- ✅ TypeScript compilation
- ✅ ESLint / formatting
- ✅ Schema definition correctness
- ✅ Service implementation completeness

**Phase 2: Database Validation** (ready, waiting test env)
- ⏳ Fresh database: Run migrations, verify schema
- ⏳ Populated database: Migrate holdings → copies, verify data
- ⏳ Rollback: Verify tables can be dropped safely

**Phase 3: Integration Validation** (depends on phase 2)
- ⏳ Service tests: CRUD, ownership, lending, errors
- ⏳ Permission tests: Authorization boundaries, role matrix
- ⏳ Regression tests: Existing physical holding queries still work
- ⏳ Fileless media: Digital ingest doesn't interfere with physical

**Phase 4: API Validation** (depends on routes)
- ⏳ OpenAPI contracts match implementation
- ⏳ Error handling (validation, auth, not found)
- ⏳ Request/response payloads

---

## Known Limitations / Not Implemented

- **Copy lifecycle**: No auto-cleanup of deleted copies (by design; history preserved)
- **Borrower validation**: No borrower contact validation or notifications (V2+)
- **Shared lending**: No shared physical collections (V2+)
- **QR codes**: No inventory label generation (V2+)
- **Multiple edition workflows**: Edition reconciliation UI deferred to Wave C
- **Bulk operations**: No bulk lend/return/edit in V1
- **Statistics**: No lending statistics/overdue tracking in V1
- **Wishlist**: Acquisition workflows deferred to V2+
- **External ownership**: "Borrowed from friend" vs "Own" workflows simplified (V1 supports via borrower notes)

---

## Estimated Remaining Effort

| Task | Effort | Blocker |
|------|--------|---------|
| Route endpoints | 2h | None |
| Library View enum | 1h | None |
| Database validation | 2h | Test env setup |
| Test suite | 6h | Routes + database |
| Fileless media validation | 3h | Test suite |
| Permissions verification | 2h | Routes |
| OpenAPI docs | 1h | Routes |
| Docs consolidation | 2h | All above |
| **Total** | **~19 hours** | Test environment |

---

## Blockers

1. **Test Database Environment**: Integration tests require `TEST_DATABASE_URL` with isolated test database
2. **Route Implementation**: No routes yet; API contracts not finalized
3. **Frontend Context**: No UI implementation in Wave A (UI/UX in Wave B)

---

## Next Steps (Recommended Sequence)

1. **Immediate**: Add route endpoints (2h)
2. **Immediate**: Define Library View enum values (1h)
3. **Then**: Configure test database, run migrations (2h)
4. **Then**: Extend test suite, verify data integrity (6h)
5. **Then**: Verify permissions, fileless media, OpenAPI (5h)
6. **Finally**: Update documentation, cleanup (2h)

---

## Deliverables Checklist

- [ ] All 12 PhysicalHoldingService methods implemented and passing TypeScript
- [ ] Migration 0075 tested on fresh and existing databases
- [ ] All new API routes with authorization enforcement
- [ ] Multiple-copy test suite (15+ test cases)
- [ ] Permission matrix verified in admin UI
- [ ] Fileless media validation tests
- [ ] OpenAPI documentation updated
- [ ] Documentation consolidated
- [ ] No data loss during migration
- [ ] No breaking changes to existing physical holdings
- [ ] Cross-user ownership properly isolated
- [ ] Lending workflow end-to-end

---

## Approval Gate

Wave A corrections cannot be merged without:

1. ✅ Schema and service implementation complete
2. ⏳ Database migrations validated (fresh + upgrade)
3. ⏳ All tests passing (physical holdings, lending, fileless, regression)
4. ⏳ Routes implemented and secured
5. ⏳ OpenAPI contracts documented
6. ⏳ Code review approved
7. ⏳ Documentation approved

---

**Status**: Partial completion. Core schema and service ready. Awaiting routes, tests, and database validation.

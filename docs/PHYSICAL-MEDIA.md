# Physical Media & Personal Collections — Architecture & Design

## Status

**Phase:** 0 — Architecture Audit (Complete)
**Recommendation:** Proceed to Wave A with approved architecture

---

## 1. Audit Findings

### 1.1 Existing Infrastructure & Reusability

#### Foundation already implemented:

- **Physical Holdings table** (`0044_physical_holdings.sql`): Foundation created but minimally exposed; supports user-scoped ownership of book Works with optional edition (`manifestationId`). Single-copy model (one holding per user+work) with idempotent registration.
- **PhysicalHoldingService** (`src/server/modules/books/physical-holdings.ts`): Comprehensive service with ISBN scanning, edition reconciliation, ownership marking, and digital-availability filtering. Ready for expansion.
- **Work/Edition/Manifestation model**: Fully established. `creativeWorkExpressions` associates to Works; `creativeWorkManifestations` associate to Expressions with external ID support (ISBN-13, ISBN-10, ASIN). Separation of concerns correctly implemented.
- **Representation model**: Cleanly separated from WEM; can reference a Manifestation or be standalone. Never creates files for physical holdings.
- **Library membership** (`library_memberships` table): Polymorphic design using `targetType` + `targetId`; reusable for physical media.
- **Role-based authorization**: Mature permission registry with per-role grants and multi-role union. Schema: `roles` → `role_permissions` → `permissions`.
- **User preferences** (`user_preferences` table): Already supports `libraryView` and `librarySort`. Extensible `settingsJson` JSONB column for feature-specific preferences.
- **Domain-specific modules**: Books, Audiobooks, Music, Movies, TV each own their domain logic without coupling. Ingest pipeline is domain-aware.

#### Reusable infrastructure for all media:

- **Metadata provider registry** (`src/server/modules/metadata/registry.ts`): Plugin system for external metadata sources (Goodreads, Wikidata, etc.). Extensible without duplicating infrastructure.
- **Shelves** (`src/server/modules/shelves/`): Cross-domain collection model with rule evaluation, manual membership, and visibility controls. Ready for ownership filters.
- **Orders** (`src/server/modules/orders/`): Shared portable sequences supporting unresolved references. Framework exists for Universes, Clubs, and future imports.
- **Search indexing** (`src/server/modules/search/`): PostgreSQL FTS-based entity search with domain awareness. No full-text publication search (intentionally excluded from V1).
- **Jobs system** (`pg-boss`): Mature background job framework with `src/server/modules/jobs/registry.ts`. Used for ingest, metadata fetching, artwork processing.
- **Activity & audit**: Separated concerns. Activity is user-visible; audit is admin/security. Both reusable across domains.
- **Downloads**: User/device-local cache management independent of file identity or representation.

---

### 1.2 Assumptions to Challenge

#### Media without digital files

**Current state**: Physical holdings can exist without representations/files. When a holding is registered without an explicit manifestation, `manifestationId = null` and no Representation row is created.

**Risk**: Fileless media may inadvertently flow into conversion, playback, or file-serving pipelines.

**Mitigation**:
- Explicitly guard all file-processing entry points with availability checks.
- Job registry must reject missing-file scenarios gracefully.
- File-serving authorization endpoints must return 404 or 403, never attempt fallback discovery.

#### User-to-media relationships

**Current state**: Library membership is global-object-focused (user owns a Work). Physical holdings are user+work scoped. Existing checks focus on `can(user, permission)` rather than resource-level authorization.

**Risk**: Conflicting models if ownership is later scope-restricted (e.g., per-library or per-collection).

**Decision**: Ownership and preferences remain user-global in V1. Per-collection/per-library physical scoping is deferred to V2.

#### Digital-first defaults

**Current state**: Library views default to digital media. Physical holdings must be opt-in.

**Verification**: User preferences include `libraryView` (default: "grid") and `librarySort` (default: "title"). When physical management is disabled (permission revoked or feature toggle off), holdings are preserved but hidden.

---

### 1.3 Permission Naming & Registry

#### Current permission structure

File: `src/shared/permissions.ts`

**Naming pattern**: `domain.action` or `domain.resource.action`
- `books.read` / `books.write`
- `shelf.publish` (singular noun)
- `metadata.providers.read` / `metadata.providers.write`
- `activity.read.own` / `activity.read.all`

**Recommended physical media permissions**:

| Permission | Description | Current in System |
|-----------|-------------|------------------|
| `media.reference.create` | Create global reference-only Works without digital files | ❌ New |
| `media.physical.manage` | Register and edit personal physical copies | ❌ New |
| `media.physical.lend` | Manage personal lending records (V1 future) | ❌ New |
| `media.ownership.external` | Record personal external ownership (non-physical) | ❌ New |
| `media.import.collection` | Import personal collection data (Goodreads, etc.) | ❌ New |
| `media.import.history` | Import consumption and reading history | ❌ New |

**Reuse existing permissions**:
- `books.write` already grants authority to create/edit book metadata when authorized by instance.
- File streaming and reading remain under `files.stream` / `files.read`.
- Shelf publication uses existing `shelf.publish`.

#### Role defaults

**Admin**: All permissions (unchanged)
**Curator**: New permissions: `media.reference.create`, `media.physical.manage`, `media.import.collection`
**Member**: New permissions: `media.physical.manage`
**Kid**: No physical management permissions

**Migration strategy**: Existing curator/member grants remain. New permissions default to curator only. Admins can customize per-role.

---

### 1.4 Goodreads CSV Fixture Analysis

File: `docs/references/goodreads_library_export.csv`

**Columns** (23):
- Book Id, Title, Author, Author l-f, Additional Authors
- ISBN, ISBN13
- My Rating, Publisher, Binding, Number of Pages, Year Published, Original Publication Year
- Date Read, Date Added
- Bookshelves, Bookshelves with positions, Exclusive Shelf
- My Review, Spoiler, Private Notes
- Read Count, Owned Copies

**Key observations**:

1. **ISBN handling**: Both ISBN and ISBN13 columns present; some values enclosed in `=""..."""` (Excel escaping). Requires normalization.
2. **Shelves**: "Bookshelves with positions" (e.g., `to-read (#39)`) retains user's internal ordering. Can be mapped to custom shelves post-import.
3. **Exclusive Shelf**: Values like `to-read`, `currently-reading`, `read`. Maps naturally to reading status (Feylore uses `reading_status` or similar).
4. **Read Count & Owned Copies**: Numeric fields indicating reading history and ownership. Read Count ≠ ownership intent.
5. **Date Read / Date Added**: ISO dates for history import.
6. **Reviews & Notes**: Free-text fields; "My Review" can become a rating note; "Private Notes" becomes personal metadata.
7. **Missing ISBN handling**: About 50% of test rows have empty ISBN fields (`="""`). Physical registration must support edition-unknown scenario.

**Import strategy**:
- Goodreads Book Id → preserved in `person_provider_identifiers` for future deduplication.
- ISBN → Normalize and query existing manifestations in Feylore.
- Unmatched → Offer: (1) create reference-only Work, (2) register physical ownership, (3) skip.
- Read Count > 0 → Record reading activity; do not treat as ownership.
- Owned Copies > 0 → Confirm explicit physical ownership.
- Custom shelves → Create Feylore shelves if authorized.

---

### 1.5 Universe, Order, and Shelf Integration

#### Current state

- **Universes** (via Shelves with `shelf_kind = 'universe'`): Cross-domain groupings with rule membership and manual overrides.
- **Orders**: Portable, revisioned sequences with entry-level `targetType` + `targetId` and resolution states (`resolved`, `ambiguous`, `unresolved`, `unavailable`).
- **Shared Orders contract**: Supports unresolved references; resolution is deferred and idempotent.
- **Club schedules**: Pin specific Order revisions and reference entry IDs.

#### Physical media implications

- **Universe membership**: Can include Works with no local digital files. `mediaOrderResolution` already supports `unavailable` state.
- **Custom shelves**: Can group physical holdings via rule engine (e.g., "my physical copies of mysteries").
- **Privacy**: Universe and Order exports must exclude personal ownership, locations, notes, lending status.
- **Reconciliation**: When a digital file is later uploaded for a referenced Work, existing identity remains stable. No duplicate works created.

#### Decision

No schema changes required for Universe/Order/Shelf integration. Existing polymorphic design handles physical items.

---

### 1.6 Global Media Deletion & Orphan Cleanup

#### Current behavior

- Deleting a book Work cascades delete to holdings, expressions, manifestations, representations, files.
- Orphan files (not linked to any representation) are cleaned up asynchronously.
- Deleting a representation cascades delete to files, but only if no other representation references them (need to verify: may require deduplication table).

#### Physical media risk

**Risk**: Deleting a Work deletes all user holdings for that Work.

**Decision**: Acceptable trade-off. Physical holdings are user-scoped and optional. If a Work is removed from the instance, associated holdings are cleared. Users are notified if holdings are affected (see deletion preview UX).

**UI mitigation**: Deletion preview shows "This work has 5 holdings across 2 users. Deleting will remove all physical records."

---

### 1.7 Existing Digital Ingestion

#### Current model

1. **Storage scan** → discover files
2. **Ingest pipeline** → extract metadata, create/reconcile Works
3. **Metadata resolution** → query providers (Goodreads, OpenLibrary, etc.)
4. **Publication** → finalize Work, Expression, Manifestation, Representation

**Key file**: `src/server/modules/ingest/domain-processor.ts`

#### Physical registration requirement

Physical registration must NOT invoke ingest pipeline:
- No file scanning
- No conversion/normalization jobs
- No artifact generation
- No edition-discovery processing

Instead:
- Query existing Works by ISBN/title/author
- Create reference-only Work if authorized and unmatched
- Create Manifestation if edition identified
- Register holding without Representation/files

**Entry point**: New `PhysicalMediaService.registerFromIsbn()` or `registerManual()` calls existing metadata resolution WITHOUT file processing.

---

### 1.8 Migration & Backward Compatibility

#### Fresh installations

- Migrations run before app startup (explicit step).
- System seed initializes roles and default permissions.
- No sample physical holdings created (data remains clean).

#### Populated database upgrade

- `0044_physical_holdings.sql` already exists; no breaking changes expected.
- New permissions inserted into `permissions` table.
- Existing role-permission mappings unchanged.
- New permissions default to unassigned; admins must explicitly grant.

#### Schema stability

- `physicalHoldings` table is locked by constraint (`work_type` ∈ `['book']`). Extending to other domains requires migration.
- `userPreferences` JSONB is unversioned; feature flags should be explicit (e.g., `{ "physicalMediaEnabled": true }`).

---

## 2. Architectural Decisions

### 2.1 Multiple Copies Support

**Current**: One holding per (user, work) — idempotent registration.

**Future**: Phase 2 adds `physical_copies` table referencing `physical_holdings` with per-copy attributes (condition, location, copy number, lending status).

**Rationale**: V1 simplicity; Wave A provides foundation. Users with multiple copies can be supported in Wave B without breaking existing holdings.

---

### 2.2 Lending Architecture

**Future**: `lending_records` table with borrower name, date lent, expected return, and status.

**V1 scope**: Basic structure prepared; lending feature deferred to Wave C.

**Key principle**: Lending is personal recordkeeping, not borrower participation. Borrowers do not need Feylore accounts.

---

### 2.3 Metadata Provenance & User Overrides

**Existing**: `metadata_field_provenance` and `field_overrides` tables support per-field locks and provenance tracking.

**Physical media**: User-provided attributes (location, notes, condition, copy number, signed-by) are stored separately and never auto-refreshed. Distinct from imported Goodreads metadata.

**Decision**: Create domain-specific tables rather than over-generalizing metadata provenance.

---

### 2.4 Privacy & Export

**Principle**: Owned copies, lending, locations, and personal notes must never appear in shared Universe/Order exports.

**Implementation**:
- `Orders.export()` and `Universes.export()` filter out personal data via authorization check.
- Shared exports include only bibliographic identity and global metadata.

---

## 3. Schema Extensions (Proposed)

### 3.1 Immediate (Wave A — Foundation)

**New tables**: None. Existing `physical_holdings` is sufficient for Phase 2.

**Modified**: `permissions`, `user_preferences`, role defaults

### 3.2 Wave B — Multiple Copies & Attributes

```sql
CREATE TABLE physical_copies (
  id UUID PRIMARY KEY,
  holding_id UUID NOT NULL REFERENCES physical_holdings(id) ON DELETE CASCADE,
  copy_number INT,
  condition TEXT,  -- 'mint', 'fine', 'very_good', 'good', 'fair', 'poor'
  location TEXT,
  signed BOOLEAN DEFAULT false,
  signed_by TEXT,
  personal_note TEXT,
  acquisition_date DATE,
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now()
);

CREATE TABLE lending_records (
  id UUID PRIMARY KEY,
  copy_id UUID NOT NULL REFERENCES physical_copies(id),
  borrower_name TEXT NOT NULL,
  borrower_user_id UUID REFERENCES users(id),
  date_lent DATE NOT NULL,
  expected_return DATE,
  date_returned DATE,
  note TEXT,
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now()
);
```

### 3.3 Wave D — Collection Import & History

```sql
CREATE TABLE import_records (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id),
  source TEXT NOT NULL,  -- 'goodreads', etc.
  source_identifier TEXT,  -- e.g., Goodreads export filename
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE imported_work_identities (
  id UUID PRIMARY KEY,
  import_id UUID NOT NULL REFERENCES import_records(id),
  source_identifier TEXT,
  feylore_work_id VARCHAR(6) REFERENCES books(id),
  resolution_status TEXT,  -- 'matched', 'reference-created', 'skipped'
  conflict_note TEXT
);
```

---

## 4. API Contract Sketch

### Physical Holdings Endpoints (Wave B+)

```
POST   /api/v1/books/:bookId/holdings
       { manifestationId?: string }
       → { holding: PhysicalHoldingPublic; created: boolean }

GET    /api/v1/books/:bookId/holdings
       → PhysicalHoldingPublic | null

GET    /api/v1/holdings?filter=physical_only&sort=date_added
       → { items: PhysicalHoldingPublic[]; total: number }

DELETE /api/v1/books/:bookId/holdings

PATCH  /api/v1/holdings/:holdingId/copies/:copyId
       { condition, location, signedBy, … }
```

### Collection Import Endpoints (Wave D)

```
POST   /api/v1/imports/goodreads/preview
       FormData: file
       → { conflicts: [], unmatched: [], canProceed: boolean }

POST   /api/v1/imports/goodreads/execute
       { previewId, resolutions: { [workId]: action } }
       → { jobId: string }

GET    /api/v1/imports/:importId/status
       → { status: 'running' | 'completed' | 'failed', progress, … }
```

---

## 5. Frontend Architecture (Deferred Detailed Design)

### Core features (by Wave)

| Wave | Frontend | Backend | 
|------|----------|---------|
| A | Settings tabs (Library View feature flag) | Permissions, role matrix |
| B | Library filters (physical-only, by location) | Filter queries, shelf membership |
| C | Register physical from book detail | ISBN lookup, barcode scanning |
| D | Import preview & conflict UI | Goodreads parser, reconciliation |

---

## 6. Testing Strategy

### Unit / integration tests

- PhysicalHoldingService ISBN normalization and idempotency
- Multiple-copy ownership scenarios
- Edition reconciliation
- Authorization checks
- Privacy (export filtering)

### Full-suite validation

- Physical holdings survive metadata refresh
- Holdings survive book deletion (preview warning shown)
- Large library performance (pagination, filtering)
- Cross-user isolation
- Goodreads CSV import with malformed data

---

## 7. Outstanding Decisions Requiring Approval

1. **Lending feature timing**: Include in V1 (Wave C) or defer to V2?
2. **Shared physical collections**: Support household/group ownership in V1 or defer?
3. **Managed locations hierarchy**: Support folder-like organization (e.g., "Bookshelf > Top Shelf > Books") in V1 or defer?
4. **Other import sources**: Support only Goodreads in Wave D or add OpenLibrary, Libby, etc.?
5. **QR scanning for Feylore-generated labels**: In-scope for V1 continuous scanning or deferred?

---

## 8. Recommended Implementation Sequence

### Wave A: Identity & Authorization Foundation
- Extend permission registry
- Add role matrix defaults
- Add Library View setting
- Expose existing PhysicalHoldingService via routes

### Wave B: User-Facing Features
- Settings UI (Library View toggle)
- Library filters (digital-only, physical-only, combined)
- Shelf integration (ownership filters)
- Dashboard counts

### Wave C: Registration & Scanning
- Add Media window extensions
- ISBN lookup and validation
- Barcode/QR scanning component (lazy-loaded)
- Register physical from existing media

### Wave D: Collection Import
- Goodreads CSV parser
- Shared import reconciliation framework
- Preview & conflict UI
- Idempotent job processing
- History import (reading dates, ratings)

### Wave E: Advanced Features (V2)
- Multiple copies & lending
- Managed locations
- Wishlist
- Advanced collector features

---

## References

- [AUTHORIZATION.md](./AUTHORIZATION.md) — permission model and role matrix
- [MEDIA-MODEL.md](./MEDIA-MODEL.md) — Work/Expression/Manifestation and Representation definitions
- [src/server/modules/books/physical-holdings.ts](../src/server/modules/books/physical-holdings.ts) — existing implementation
- [docs/references/goodreads_library_export.csv](./references/goodreads_library_export.csv) — example fixture

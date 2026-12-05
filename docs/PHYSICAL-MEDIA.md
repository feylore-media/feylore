# Physical Media & Personal Collections — Architecture & Design

## Status

**Status:** Wave A and Wave B implementation are in place; see [todo_physical_media.md](./todo_physical_media.md) for verified coverage and remaining work.
**Scope:** Physical book copies of existing Works. Copy registration creates no digital Representation, File, or ingestion job.

---

## 1. Audit Findings

### 1.1 Existing Infrastructure & Reusability

#### Foundation already implemented:

- **Physical Holdings table** (`0044_physical_holdings.sql`): Stores user-scoped ownership of book Works with optional `manifestationId`. One holding per user+Work groups one or more physical copies; a copy may have an unknown Manifestation.
- **PhysicalHoldingService** (`src/server/modules/books/physical-holdings.ts`): Comprehensive service with ISBN scanning, edition reconciliation, ownership marking, and digital-availability filtering. Ready for expansion.
- **Work/Edition/Manifestation model**: Fully established. `creativeWorkExpressions` associates to Works; `creativeWorkManifestations` associate to Expressions with external ID support (ISBN-13, ISBN-10, ASIN). Separation of concerns correctly implemented.
- **Representation model**: Cleanly separated from WEM; can reference a Manifestation or be standalone. Never creates files for physical holdings.
- **Library membership** (`library_memberships` table): Polymorphic design using `targetType` + `targetId`; reusable for physical media.
- **Role-based authorization**: Mature permission registry with per-role grants and multi-role union. Schema: `roles` → `role_permissions` → `permissions`.
- **User preferences** (`user_preferences` table): Already supports `libraryView` and `librarySort`. Extensible `settingsJson` JSONB column for feature-specific preferences.
- **Domain-specific modules**: Books, Audiobooks, Music, Movies, TV each own their domain logic without coupling. Ingest pipeline is domain-aware.

#### Reusable infrastructure for all media:

- **Metadata provider registry** (`src/server/modules/metadata/registry.ts`): Plugin system for external metadata sources (Goodreads, Wikidata, etc.). Extensible without duplicating infrastructure.
- **Shelves** (`src/server/modules/shelves/`): Cross-domain collection model with rule evaluation, manual membership, and visibility controls. Physical ownership predicates are not implemented by Wave B.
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
- **Custom shelves**: Existing shelf rules do not yet include physical ownership predicates.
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

**Decision**: Work deletion removes associated holdings after its deletion preview; it is blocked while any associated copy has an active loan. Individual copy and holding deletion are also blocked while a copy is on loan.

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

Physical registration of an existing Work must NOT invoke the ingest pipeline:
- No file scanning
- No conversion/normalization jobs
- No artifact generation
- No edition-discovery processing

Instead:
- Select the existing Work from its contextual book action.
- Select one of that Work's existing Manifestations or leave it unknown.
- Register a copy with optional format and personal attributes.
- Register no Representation or Files and dispatch no ingestion/conversion jobs.

Creating a new reference-only Work, ISBN camera scanning, and new-media registration are outside Wave B.

---

### 1.8 Migration & Backward Compatibility

#### Fresh installations

- Migrations run before app startup (explicit step).
- System seed initializes roles and default permissions.
- No sample physical holdings created (data remains clean).

#### Populated database upgrade

- `0044_physical_holdings.sql` already exists; no breaking changes expected.
- Migrations `0074`–`0078` add permissions, copy and per-copy Manifestation fields, the active-loan uniqueness constraint, and administrator grants.
- Migration `0075` creates one copy for every existing holding. Migration `0077` backfills each copy's Manifestation from its holding.
- Curator/member grants and existing custom role grants are preserved; the new physical permissions are assigned by the existing defaults, including the non-editable administrator role.
- A disposable populated pre-0074 upgrade was validated through the normal migration runner; the existing holding, owner, custom grant, unrelated preferences, and Manifestation association survived.

#### Schema stability

- `physicalHoldings` table is locked by constraint (`work_type` ∈ `['book']`). Extending to other domains requires migration.
- `userPreferences` JSONB is unversioned; feature flags should be explicit (e.g., `{ "physicalMediaEnabled": true }`).

---

## 2. Architectural Decisions

### 2.1 Multiple Copies Support

**Current**: One holding per (user, Work), grouping independently managed copies. Each copy may have its own optional Manifestation, format, edition, location, condition, signed/signer attributes, copy number, and notes. Legacy holdings are migrated to one copy each.

---

### 2.2 Lending Architecture

**Current**: Existing loan records and active-loan uniqueness remain available. Wave B displays active-loan state and prevents deleting a loaned copy, its holding, or its Work. The checkout/return user interaction remains Wave C.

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

## 3. Implemented Schema and Preferences

### 3.1 Holdings, copies, and permissions

`physical_holdings` remains the user+Work ownership relationship. `physical_copies` stores individual copies and their private attributes; `physical_copy_loans` stores lending records. The copy's `manifestation_id` is nullable and independent for each copy.

Migrations `0074`–`0078` extend permission grants and copy schema without replacing Works or the Work → Expression → Manifestation identity layer. Disabling physical management changes visibility and controls only; it does not delete holdings, copies, or loans.

### 3.2 Library View preferences and availability

Layout (`grid`/`list`) and sort preferences continue to use the existing `user_preferences` columns. Physical-management enablement and the default availability are independent settings in `settings_json`; writes merge individual JSON keys so concurrent and unrelated preferences survive.

Availability modes are `accessible-digital`, `accessible-digital-and-physical`, `physical-only`, and `all`. The default is accessible digital. “All” means Works known through the user's library memberships or personal physical holdings, not every global Work. Physical availability and copy filters are user-scoped and applied before result counts and pagination. Books are the first complete implementation; no TTRPG expansion is included.

Physical filters include format, location, on-loan, and signed status. They compose with search, sorting, and pagination. Library cards remain Work-level and do not fetch each copy or loan separately.

---

## 4. API Contract Sketch

### Physical Holdings Endpoints

```
POST   /api/v1/books/:slug/physical-holding
       { manifestationId?: string }
       → user-scoped holding

GET    /api/v1/books/:slug/physical-copies
       → user's copies with active-loan status

POST   /api/v1/books/:slug/physical-copies
       → create another copy for an existing holding

PATCH  /api/v1/books/physical-copies/:copyId
DELETE /api/v1/books/physical-copies/:copyId
DELETE /api/v1/books/:slug/physical-holding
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

### Implementation status

| Wave | Frontend | Backend | 
|------|----------|---------|
| A | Complete | Permissions, role matrix, ownership/copy APIs |
| B | Implemented; responsive browser validation complete; large-library validation remains | User-scoped availability and copy CRUD |
| C | Lending interaction remains for Wave C, outside this checkpoint | Existing active-loan data and safeguards remain |
| Later / unapproved | No current commitment | Scanning, reference creation via Add Media, collection import |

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
- Active loans block copy, holding, and Work deletion
- Large library performance (pagination, filtering)
- Cross-user isolation

---

## 7. Scope Boundaries

- Wave B registers copies only for existing book Works. It does not create physical-only Works or new Manifestations.
- ISBN camera scanning, QR scanning/labels, new-media registration through Add Media, Goodreads import, wishlist/acquisition workflows, shared physical collections, lending notifications, and structured location hierarchies are not part of Wave B.
- Lending interaction may be considered in Wave C. Wave B only shows existing active-loan state and enforces deletion safeguards.
- Books are the first complete implementation. Do not expand TTRPG or add cross-domain physical ownership without a separate approved scope.
- Dynamic shelf ownership predicates are not implemented. Shared shelf/order responses must not expose personal copy attributes.

## 8. Implementation Sequence

### Wave A: Identity & Authorization Foundation — Complete
- Permission registry and role matrix
- Library View preference API
- Ownership, copy, and loan data foundations

### Wave B: Existing-Work Physical Copies — Implemented
- Library View settings and availability filtering
- Physical format, location, active-loan, and signed filters
- Registration and individual-copy editing on existing book surfaces
- Desktop/mobile, light/dark, keyboard, and dialog checks completed; 1000+ holding performance remains

### Wave C: Lending Interaction — Not Implemented
- Checkout/return user interface, if separately approved

Scanning, Add Media physical-identity creation, collection import, wishlist, and shared ownership remain unapproved proposals.

Physical multiple-copy management is V1 and is implemented in Wave B. Optional collector extensions remain subject to separate scope approval.

---

## References

- [AUTHORIZATION.md](./AUTHORIZATION.md) — permission model and role matrix
- [MEDIA-MODEL.md](./MEDIA-MODEL.md) — Work/Expression/Manifestation and Representation definitions
- [src/server/modules/books/physical-holdings.ts](../src/server/modules/books/physical-holdings.ts) — existing implementation
- [docs/references/goodreads_library_export.csv](./references/goodreads_library_export.csv) — example fixture

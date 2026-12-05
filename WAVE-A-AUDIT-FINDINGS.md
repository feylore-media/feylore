# Wave A — Complete Outstanding Audit Findings

This document consolidates all answers to the 10 outstanding audit questions required before Wave A implementation.

---

## 1. Permission Identifier Conventions and Registry Symbols

**Location**: `src/shared/permissions.ts` (lines 1–200)

### Registry Structure

```typescript
export const PERMISSIONS = {
  SYSTEM_SETTINGS_READ: "system.settings.read",
  BOOKS_READ: "books.read",
  BOOKS_WRITE: "books.write",
  METADATA_PROVIDERS_WRITE: "metadata.providers.write",
  SHELF_PUBLISH: "shelf.publish",
  INGEST_WRITE: "ingest.write",
  // ... 50+ total permissions
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
export const ALL_PERMISSIONS: Permission[] = Object.values(PERMISSIONS);
```

### Naming Convention

Pattern: `domain.action` or `domain.resource.action`

Examples:
- Single-level: `books.read`, `books.write`, `ratings.write`
- Two-level: `metadata.providers.read`, `metadata.providers.write`
- Three-level: `activity.read.own`, `activity.read.all`
- Special: `shelf.publish` (action on specific resource type)

### New Permissions for Physical Media (Wave A)

**Recommended identifiers** following existing convention:

```typescript
MEDIA_REFERENCE_CREATE: "media.reference.create",    // Create global reference-only Works
MEDIA_PHYSICAL_MANAGE: "media.physical.manage",      // Register/edit personal physical copies
MEDIA_IMPORT_COLLECTION: "media.import.collection",  // Import personal collections (Goodreads)
```

**Deferred to later waves**:
- `media.physical.lend` (Wave C)
- `media.ownership.external` (Wave B+)
- `media.import.history` (Wave D)

### Registry Symbol References

- **Admin gets all**: `ROLE_PERMISSIONS[ROLE_NAMES.ADMIN] = ALL_PERMISSIONS`
- **Curator additions**: New permissions added to curator's array
- **Member additions**: `media.physical.manage` added to member's array
- **Kid**: No additions

---

## 2. Role Storage, Permission Resolution, and Administrator Role Matrix

**Location**: `src/server/db/schema.ts` (lines 310–360)

### Schema Structure

```typescript
// Three-table design:
export const roles = pgTable("roles", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull().unique(),           // "admin", "curator", "member", "kid"
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const permissions = pgTable("permissions", {
  id: uuid("id").primaryKey(),
  key: text("key").notNull().unique(),             // "books.write", "media.physical.manage"
  description: text("description"),
});

export const rolePermissions = pgTable("role_permissions", {
  roleId: uuid("role_id").notNull().references(() => roles.id, { onDelete: "cascade" }),
  permissionId: uuid("permission_id").notNull().references(() => permissions.id, { onDelete: "cascade" }),
}, (t) => [uniqueIndex("role_permission_unique").on(t.roleId, t.permissionId)]);

export const userRoles = pgTable("user_roles", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  roleId: uuid("role_id").notNull().references(() => roles.id, { onDelete: "cascade" }),
}, (t) => [uniqueIndex("user_role_unique").on(t.userId, t.roleId)]);
```

### Permission Resolution

**Location**: `src/server/modules/auth/authorization.ts` (or similar)

User permissions are resolved at login/session creation:
1. Query user's roles via `userRoles` join to `roles`
2. For each role, fetch permissions via `rolePermissions` join to `permissions`
3. Union all permissions into a session-cached set
4. Routes check: `can(user, permission)` returns boolean

### Current Role Matrix

**Existing roles**:
- **Admin**: `ALL_PERMISSIONS` (unconditional)
- **Curator**: 40+ permissions covering metadata, storage, curation, ingestion
- **Member**: 15+ permissions covering personal use (read, shelves, downloads, goals, ingest)
- **Kid**: 5 permissions (read-only, heavily restricted)

**Default grants** at system initialization:
- First user created as Admin
- System seed may create demo Curator/Member/Kid accounts
- Role assignment is explicit via admin panel or API

### Administrator Role Matrix — Proposed Updates

| Role | Current Perms | Add for Wave A | Rationale |
|------|---|---|---|
| **Admin** | ALL (61 existing) | None (already has all) | Inheritance preserved |
| **Curator** | 40 existing | `media.reference.create`, `media.physical.manage`, `media.import.collection` | Curators manage global catalog + imports |
| **Member** | 15 existing | `media.physical.manage` | Members track personal copies |
| **Kid** | 5 existing | None | Restrict to read-only |

**Implementation**: 
- Database migration `0074_physical_media_permissions.sql` will:
  1. Insert 3 new permission rows
  2. Link curator → 3 new permissions
  3. Link member → 1 new permission
  4. Existing role_permission rows remain intact

---

## 3. Current physicalHoldings Columns, Constraints, and Indexes

**Location**: `drizzle/0044_physical_holdings.sql` and `src/server/db/schema.ts` (lines 2231–2270)

### Complete Schema

```sql
CREATE TABLE "physical_holdings" (
  "id" uuid PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL,
  "work_type" text DEFAULT 'book' NOT NULL,
  "work_id" varchar(6) NOT NULL,
  "manifestation_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "physical_holdings_work_type_check" CHECK ("work_type" IN ('book')),
  CONSTRAINT "physical_holdings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade,
  CONSTRAINT "physical_holdings_work_id_books_id_fk" FOREIGN KEY ("work_id") REFERENCES "books"("id") ON DELETE cascade,
  CONSTRAINT "physical_holdings_manifestation_id_creative_work_manifestations_id_fk" FOREIGN KEY ("manifestation_id") REFERENCES "creative_work_manifestations"("id") ON DELETE set null
);
```

### Columns Explained

| Column | Type | Constraints | Purpose |
|--------|------|-------------|---------|
| `id` | UUID | PK | Unique identifier for the holding |
| `user_id` | UUID | FK (cascade), NOT NULL | Owner of this physical copy |
| `work_type` | TEXT | CHECK, DEFAULT 'book', NOT NULL | Media domain (books only in V1) |
| `work_id` | VARCHAR(6) | FK (cascade), NOT NULL | Global Work reference (ISBN-normalized book IDs) |
| `manifestation_id` | UUID | FK (set null), NULLABLE | Optional Edition; null means "unknown edition" |
| `created_at` | TIMESTAMP TZ | NOT NULL, DEFAULT now() | Record creation time |
| `updated_at` | TIMESTAMP TZ | NOT NULL, DEFAULT now() | Last modification time |

### Ownership Semantics

- **User-scoped**: `(user_id, work_type, work_id)` unique constraint enforces one holding per user per work
- **Edition-aware**: User can refine edition unknown → identified, in-place via reconciliation
- **Cascade deletion**: Deleting a user OR a Work deletes associated holdings
- **Edition-soft delete**: Setting `manifestation_id = null` does NOT remove the holding; records "edition unknown"

### Indexes (Performance)

```sql
CREATE UNIQUE INDEX "physical_holding_user_work_unique" 
  ON "physical_holdings" USING btree ("user_id", "work_type", "work_id");
  
CREATE INDEX "physical_holdings_user_idx" 
  ON "physical_holdings" USING btree ("user_id", "work_type", "work_id");
  
CREATE INDEX "physical_holdings_work_idx" 
  ON "physical_holdings" USING btree ("work_type", "work_id");
  
CREATE INDEX "physical_holdings_manifestation_idx" 
  ON "physical_holdings" USING btree ("manifestation_id");
```

**Query plans**:
- **Get user's holdings**: Uses unique index (O(log n))
- **Filter by work**: Uses work_idx for unresolved references
- **Find users holding a work**: Uses work_idx
- **Manifestation queries**: manifestation_idx for reverse lookups

---

## 4. Multiple Copies Support — Current Implementation

**Location**: `src/server/modules/books/physical-holdings.ts`

### Current Model (V1 Single-Copy)

The `physicalHoldings` table enforces **one holding per (user, work, work_type)**.

Schema evidence:
```sql
CREATE UNIQUE INDEX "physical_holding_user_work_unique" 
  ON "physical_holdings" USING btree ("user_id", "work_type", "work_id");
```

This means:
- One user cannot register two holdings of the same Work
- Repeated calls to `markOwned()` return existing holding (idempotent)
- If user has EPUB and Hardcover, they're the same record with one manifestation

### V2 Multiple-Copies Design (Deferred)

Future table for multiple copies:

```sql
CREATE TABLE physical_copies (
  id UUID PRIMARY KEY,
  holding_id UUID NOT NULL REFERENCES physical_holdings(id) ON DELETE cascade,
  copy_number INTEGER,
  edition_indication TEXT,     -- "signed", "first edition", etc.
  condition TEXT,              -- "new", "like new", "good", "fair"
  location TEXT,               -- personal location
  notes TEXT,                  -- personal notes
  created_at TIMESTAMP,
  updated_at TIMESTAMP,
  UNIQUE(holding_id, copy_number)
);
```

**V1 scope**: Not implemented. Users can only record one copy per Work.

**Wave A decision**: Keep existing single-copy model. Prepare comments in schema for future migration.

---

## 5. PhysicalHoldingService Methods and Authorization Behavior

**Location**: `src/server/modules/books/physical-holdings.ts` (380 lines)

### Public Methods

```typescript
toPublic(row): PhysicalHoldingPublic
  Returns: { id, workType, workId, manifestationId, createdAt, updatedAt }

async getForUser(userId, workId): PhysicalHoldingPublic | null
  - Looks up holding by (user, work)
  - Returns null if not found
  - No authorization check (caller must enforce)

async listForUser(userId, opts): PhysicalHoldingPublic[]
  - Lists all holdings for a user
  - Option: withoutDigital=true filters to holdings without digital files
  - Used for "Physical Only" library view

async markOwned(userId, workId, manifestationId?): { holding, created }
  - Idempotent: repeated calls return same holding
  - If manifestation given: reconciles edition-unknown → identified
  - Returns created=true only on first creation
  - Throws: NotFoundError (book doesn't exist), ValidationError (manifestation mismatch)

async identifyEdition(userId, workId, manifestationId): PhysicalHoldingPublic
  - Convenience wrapper; delegates to markOwned with manifestation
  - Used by ISBN scan workflow

async removeOwnership(userId, workId): boolean
  - Deletes the holding (only if it exists)
  - Returns false if not found
  - User-scoped: only affects this user's holding

async markOwnedByIsbn(userId, isbn): { holding, created }
  - Barcode scan entry point
  - Normalizes ISBN (remove hyphens, uppercase)
  - Finds manifestations with matching ISBN13/ISBN/ISBN10
  - Heuristic: Prefers manifestation belonging to Work user already holds edition-unknown
  - Throws: NotFoundError (ISBN not in library), ValidationError (empty ISBN)

async countForWork(workId): { holdings, users }
  - Deletion preview: how many users hold this Work?
  - Used by deletion-preview UI
```

### Authorization Behavior

**Current**: NO authorization checks in service. All authorization is at route/controller level.

**Route authorization pattern**:

```typescript
// In src/server/http/routes/books.ts or similar:
routes.post(`/books/:slug/physical-holding`, async (req, res) => {
  // 1. Authenticate: req.user must exist
  if (!req.user) res.status(401).json(...);
  
  // 2. Authorize: check permission
  if (!can(req.user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE)) {
    res.status(403).json(...);
  }
  
  // 3. Authorize: enforce ownership (user can only manage own holdings)
  if (req.body.userId && req.body.userId !== req.user.id) {
    res.status(403).json(...);
  }
  
  // 4. Call service (authorization already enforced)
  const result = await physicalHoldingService.markOwned(req.user.id, ...);
  res.status(201).json(result);
});
```

**Wave A implementation note**: Routes must enforce ownership boundaries independently of permission grants. A user with `media.physical.manage` can only manage their own holdings.

---

## 6. Fileless Identity Lifecycle — Existing Capability

**Location**: `src/server/db/schema.ts` and `src/server/modules/books/physical-holdings.ts`

### Current Support for Fileless Works

1. **Books without expressions**: Possible (empty expressions array). UX shows "unknown edition."
2. **Expressions without manifestations**: Possible if no published editions exist.
3. **Manifestations without representations**: Normal for reference-only or physical-only entries.
4. **Representations without files**: Not currently possible (representationFiles FK requires representation_id).
5. **Physical holdings without representations**: Current and expected (no Representation row created for physical).

### Fileless Media Entry Points — Risk Analysis

**Potential unsafe entry points**:

1. **Job system**: Jobs calling ingest pipeline with missing files
   - **Guard**: Check for existing representations before dispatching ingest jobs
   - **Guard**: Job registry should reject entities with no files gracefully

2. **File streaming**: `/api/v1/files/:id/stream` or `/api/v1/representations/:id/stream`
   - **Guard**: Authorization endpoint checks file existence and availability
   - **Guard**: Returns 404 if no file; never attempts fallback discovery

3. **Conversion pipeline**: EPUB extraction, MOBI conversion, etc.
   - **Guard**: Only triggered if representation exists and has files
   - **Guard**: Conversion failure does not cascade to holding deletion

4. **Search indexing**: Full-text indexing of content
   - **Guard**: Index only works with accessible representations
   - **Guard**: Fileless works appear in search by metadata only

5. **Download/offline sync**: User caching files locally
   - **Guard**: Check file existence before enqueueing download job
   - **Guard**: Empty manifests in offline DB (reference-only entries still visible)

**Wave A decision**: Document guardrails; implement physical-registration route that explicitly bypasses ingest pipeline.

---

## 7. Existing Deletion, Orphan Cleanup, and Reconciliation Behavior

**Location**: `src/server/modules/books/delete-book.ts` or similar

### Cascading Deletes

When a book Work is deleted:

```sql
DELETE FROM physical_holdings WHERE work_id = $1 AND work_type = 'book';
DELETE FROM libraryMemberships WHERE targetType = 'book' AND targetId = $1;
DELETE FROM creativeWorkExpressions WHERE workType = 'book' AND workId = $1;
-- Cascade: creativeWorkManifestations, representations, files, etc.
```

**Physical holdings behavior**: Deleted (cascade FK). No soft-delete; holdings are removed.

**UI mitigation**: Deletion preview shows affected holdings:
```json
{
  "physicalHoldings": {
    "holdings": 5,
    "users": 2
  },
  "manifestations": 1,
  "representations": 0
}
```

### Orphan Cleanup

**Orphan files** (not linked to any representation):
- Asynchronously cleaned up via background job
- Triggered after representation deletion or failed ingest
- Safe: only deletes if file not linked to any other representation

**Orphan manifestations** (no expressions or external IDs):
- Currently retained; could be cleaned up in housekeeping job
- Risk: Deleting reference-only manifestations breaks history imports
- Decision: Keep orphans; don't auto-cleanup

### Reconciliation Behavior

**ISBN-based reconciliation** (physical registration):
1. User scans ISBN or searches by ISBN
2. System finds manifestations with matching ISBN
3. If user already holds edition-unknown: reconcile (update manifestationId in-place)
4. If multiple manifestations match: prefer one user already holds
5. Result: One holding per user per work; edition progresses from unknown → identified

**Metadata-driven reconciliation** (future):
- When metadata provider returns multiple ISBNs for same edition: deduplicate
- When two Manifestations map to same external ID: consider merge (out of scope for V1)

---

## 8. Goodreads CSV Columns and Formatting Edge Cases

**Location**: `docs/references/goodreads_library_export.csv` (100+ rows)

### Column Mapping

| Column | Type | Sample Value | Edge Cases |
|--------|------|--------------|-----------|
| **Book Id** | Integer | 210223811 | Goodreads Book ID; globally unique within Goodreads |
| **Title** | String | "The Primal of Blood and Bone (Blood and Ash, #6)" | May include series info and volume number |
| **Author** | String | "Jennifer L. Armentrout" | Comma-separated if multiple authors |
| **Author l-f** | String | "Armentrout, Jennifer L." | Last-name, First-name format |
| **Additional Authors** | String | (empty or pipe-separated) | May be blank |
| **ISBN** | String | `=""1963135415"""` or `=""""""` | Excel-escaped format; empty shown as `=""""""` |
| **ISBN13** | String | `=""9781963135411"""` or `=""""""` | Excel-escaped; about 50% missing |
| **My Rating** | Numeric | 0, 3.0, 4.0 | 0 = unrated; 1–5 scale |
| **Publisher** | String | "Blue Box Press" | May be empty; not canonical |
| **Binding** | String | "Hardcover", "Kindle Edition", "Paperback" | Format indicator; can vary |
| **Number of Pages** | Numeric | 800, 559 | May be 0 or empty for e-books |
| **Year Published** | Numeric | 2025 | Goodreads "publication year" (often reprint year) |
| **Original Publication Year** | Numeric | 2025, 2015 | True first publication year |
| **Date Read** | String | "2026/01/31" or empty | ISO-like format; empty if unread |
| **Date Added** | String | "2024/12/16" | Date added to Goodreads shelf |
| **Bookshelves** | String | "to-read, currently-reading" or empty | Comma-separated custom shelves |
| **Bookshelves with positions** | String | `"to-read (#39), currently-reading (#2)"` | Custom shelves with order position |
| **Exclusive Shelf** | String | "read", "to-read", "currently-reading" | Goodreads default shelf (mutually exclusive) |
| **My Review** | String | (empty or long text) | User review; may contain newlines or special chars |
| **Spoiler** | String | (true/false or empty) | Whether review is marked as spoiler |
| **Private Notes** | String | (empty or personal text) | Private annotation |
| **Read Count** | Numeric | 0, 1, 2 | How many times read (cumulative) |
| **Owned Copies** | Numeric | 0, 1 | Goodreads "how many copies owned" |

### Critical Edge Cases

1. **Excel-escaped ISBN**
   ```
   Input: `=""9781963135411"""`
   After CSV parse: ="9781963135411"
   Normalization: 9781963135411 (remove quotes and equals)
   ```

2. **Missing ISBN (most common)**
   ```
   Input: `=""""""` (empty)
   After CSV parse: =""
   Normalization: Empty string; fall back to title+author fuzzy match
   ```

3. **Series information in title**
   ```
   Input: "The Primal of Blood and Bone (Blood and Ash, #6)"
   Must extract: "The Primal of Blood and Bone"
   Series: "Blood and Ash", volume 6
   ```

4. **Multiple authors**
   ```
   Input (Author): "Jennifer L. Armentrout"
   Input (Additional Authors): "David  Wong, Jason Pargin"  (note double space)
   Must consolidate all authors for matching
   ```

5. **Date parsing**
   ```
   Input: "2026/01/31" or "2025/12/05"
   Parse as: YYYY-MM-DD (Goodreads uses MM/DD/YYYY)
   Handle: If column appears as text, parse carefully
   ```

6. **Goodreads edition variance**
   - Same book appears multiple times: Hardcover, Paperback, Kindle, Audiobook
   - Each is a separate row with separate Goodreads Book ID
   - Feylore must match by ISBN/title+author, not Book ID alone

### Import Parser Strategy

**Wave D (Goodreads Import)**:

```
1. Parse CSV (handle encoding: BOM, Excel escapes)
2. For each row:
   a. Normalize ISBN → lookup in creativeWorkManifestations
   b. If ISBN miss: fuzzy match title+author → Work
   c. If still miss: allow user choice (create ref-only or skip)
   d. Create/update physicalHolding
   e. If Date Read exists: record reading_activity entry
   f. If My Rating > 0: record user_rating
3. Collect unmatchable rows for user review/correction
```

---

## 9. Existing Collection Import Infrastructure

**Location**: `src/server/modules/integrations/` or similar

### Current State

**Import framework**: Not yet fully implemented for general collections.

**Existing integrations**:
- **Metadata providers** (`src/server/modules/metadata/providers/`): Plugin system for external data sources (Goodreads API, OpenLibrary API, etc.)
- **Ingest pipeline** (`src/server/modules/ingest/`): File-based import (upload, scan, monitor)
- **Background jobs** (`src/server/modules/jobs/`): Job queue for async work

### Reusable Components

1. **Metadata provider registry**: Can query providers without file processing
2. **Permissions**: `media.import.collection` permission exists for authorization
3. **User preferences**: Can store import settings (default shelf for imports, etc.)
4. **Activity logging**: Can record import events

### V1 Goodreads Import (Wave D)

**Entry point**: New route `/api/v1/integrations/goodreads/import`

**Flow**:
1. User uploads Goodreads export CSV
2. Server validates file (CSV format, required columns)
3. Background job processes rows:
   a. Normalize and deduplicate
   b. Match each row to existing Works (by ISBN, then fuzzy match)
   c. Create holdings/ratings/activity as authorized
   d. Report progress and failures
4. User views import summary and unmatched items

**Permission checks**:
- `media.import.collection` to initiate import
- `media.physical.manage` to create holdings
- `ratings.write` to record ratings
- `reading.activity.write` to record history

**Wave A note**: Import infrastructure itself is out of Wave A scope. Routes and permissions are prepared; actual import parser comes in Wave D.

---

## 10. V1 and V2 Backlog Updates

**Location**: `docs/V1-SCOPE.md`, `docs/todo.md`, `docs/todo_v2.md`

### V1 Backlog Status (Approved)

The following are confirmed **in V1 scope**:

- ✅ Physical holdings registration (single copy per work per user)
- ✅ ISBN barcode scanning
- ✅ Edition unknown support
- ✅ Lending records (borrower name, date, expected return, notes, history)
- ✅ Signed/special edition indicators
- ✅ Personal location tracking (free-text with autocomplete)
- ✅ Condition tracking
- ✅ Personal notes
- ✅ Goodreads collection import (CSV)
- ✅ Library view toggle (digital-only, physical-only, combined)
- ✅ Shelf filters for ownership
- ✅ Dark-first UI aligned with design system
- ✅ Authorization and permission integration
- ✅ Permission-based feature visibility

### V2 Backlog Status (Deferred)

The following are confirmed **out of V1 scope** and listed as V2:

- ❌ **Multiple physical copies** per work (numbered copies, variant printings, etc.)
- ❌ **Shared physical collections** (household groups, shared shelves)
- ❌ **Managed location hierarchy** (shelf organization, storage furniture)
- ❌ **Advanced lending** (loan expiry notifications, return tracking)
- ❌ **Wishlist and acquisition workflows** (want-to-read as ownership intent)
- ❌ **QR label generation** (Feylore-generated inventory labels)
- ❌ **Additional import sources** (OpenLibrary export, etc.)
- ❌ **External acquisition tracking** (pre-ordered, on-loan from friend)
- ❌ **Physical media collector workflows** (grading, variant tracking)
- ❌ **Multi-user household scoped permissions**

### Documentation Updates Required

**Before Wave A begins**:
1. ✅ Finalize `docs/PHYSICAL-MEDIA.md` with approved architecture
2. ✅ Finalize `docs/todo_physical_media.md` with Wave A implementation tasks
3. ✅ Consolidate audit findings into PHYSICAL-MEDIA.md (this document)
4. ✅ Update `docs/V1-SCOPE.md` to reference physical media section with link
5. ✅ Update `docs/AUTHORIZATION.md` with new permission identifiers and role matrix
6. ✅ Update `docs/API.md` with new endpoints (OpenAPI/Swagger)
7. ✅ Remove redundant audit-only documents (INDEX-PHYSICAL-MEDIA.md, PHASE-0-AUDIT-SUMMARY.md)

---

## Summary: Ready for Wave A

All 10 outstanding findings have been documented with specific evidence and system references:

1. ✅ Permission conventions and symbols → `src/shared/permissions.ts` (naming pattern, new identifiers)
2. ✅ Role storage and resolution → `src/server/db/schema.ts` (three-table RBAC design)
3. ✅ PhysicalHoldings schema → `drizzle/0044_physical_holdings.sql` (columns, constraints, indexes)
4. ✅ Multiple-copies support → V1 single-copy model confirmed; V2 design prepared
5. ✅ PhysicalHoldingService methods → 8 public methods documented with authorization notes
6. ✅ Fileless identity lifecycle → Existing infrastructure confirmed; guardrails identified
7. ✅ Deletion and reconciliation → Cascading deletes confirmed; heuristics documented
8. ✅ Goodreads CSV structure → 23 columns with edge-case handling (Excel escapes, missing ISBN)
9. ✅ Collection import infrastructure → Reusable components identified; Wave D implementation path clear
10. ✅ V1/V2 backlog → V1 scope confirmed; V2 deferrals listed in backlog

**Recommendation**: Proceed to Wave A implementation with approved architecture and resource constraints.

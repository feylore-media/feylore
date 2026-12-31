# User Privacy & Data Ownership

This document explains how Feylore owns, stores, shares, retains, and deletes personal user records across **Journal, Progress, Consumption History, Reviews, Ratings, Bookmarks, Annotations, and Social Projections**.

> **Important Scope Note:** This document distinguishes application-level authorization guarantees from direct self-hosted infrastructure and database access. Administrators with operating-system or PostgreSQL access to the self-hosted server can technically inspect stored rows unless encrypted at rest by the operator. Application permissions do not defend against a hostile host operator.

---

## 1. Personal Data Ownership

The following records belong strictly to the authenticated user (`user_id`):

- **Journal entries** (notes, quotes, highlights — both Work-linked and standalone)
- **Bookmarks & annotations** (including migrated podcast bookmarks)
- **Ratings & reviews** (simple, advanced template-based, and cross-media reviews)
- **Progress observations & exact resume positions**
- **Consumption occurrences** (first reads/watches/listens and repeats)
- **Consumption sessions & active intervals** (including manual entries and corrections)
- **Derived statistics facts** (`user_stat_facts`)

### Library Permissions vs. Personal Ownership

- **No library-mutation permission is required** for personal consumption or expression. Any authenticated user who can view a Work can create, edit, and delete their own progress, occurrences, sessions, bookmarks, annotations, quotes, Journal entries, ratings, and reviews for that Work.
- **Standalone Journal entries and existing personal history** are inherent to the authenticated account (`requireAuth` + expected-account verification) and require neither media-domain write capabilities nor a separate personal-activity capability.
- **Owner-only mutation boundary:** Other users — including curators, library editors, and moderators exercising ordinary library permissions — **cannot** modify or delete another user's personal records.

---

## 2. Three-Level Visibility Model

Shareable personal content uses three primary visibility levels:

| Level | Audience on Local Instance | Eligible for Federation? |
| --- | --- | --- |
| **`private`** | Only the record owner | **Never** (enforced by database `CHECK` constraint and `ContentAudiencePolicyService`) |
| **`followers`** | Owner + eligible local followers (`user_follows`), excluding bidirectional blocks and disabled accounts | Only when instance federation, user consent, record opt-in, and `FederationPolicyService` all permit |
| **`app`** | Owner + eligible authenticated users on the local Feylore instance, excluding bidirectional blocks and disabled accounts | Only when instance federation, user consent, record opt-in, and `FederationPolicyService` all permit |

- **`app` does not mean public internet or federation.**
- **No individually selected user audiences** are implemented for personal Journal records.
- **Following does not expose private history:** Following another user never grants access to private consumption history, sessions, device metadata, or exact resume positions.

### Default Visibility Preferences

Users can configure default visibility by content type via `PATCH /api/v1/journal/preferences` so routine actions do not require choosing visibility every time:

| Content Type | Initial Default |
| --- | --- |
| Notes, bookmarks, highlights, annotations, quotes | `private` |
| Ratings and reviews | `app` |
| Detailed progress, sessions, personal consumption history | `private` |
| Federation (`federate_enabled`) | `false` (disabled) |

---

## 3. Federation Consent Boundary

Federation is an **independent opt-in distribution setting** (`federate_enabled`), never a mutually exclusive visibility level. Operational cross-server federation transport is **not** implemented in this cycle; the authorization boundaries exist today and fail closed unless all of the following pass:

1. Instance setting `federation.enabled` is explicitly `true` (factory default: `false`).
2. User consent `users.federation_enabled` is explicitly `true`.
3. Record visibility is `followers` or `app` (**never `private`**).
4. Record `federate_enabled` is explicitly `true`.
5. `FederationPolicyService.evaluateOutbound()` returns `{ allowed: true }`.

---

## 4. Clubs & Universes

- **Clubs** are membership-scoped shared spaces. Content created in or deliberately shared into a Club inherits the Club's membership, spoiler, revocation, and federation policies. There is no separate `club` personal visibility level on Journal entries. Joining a Club never exposes a member's private Journal, bookmarks, or detailed consumption history.
- **Universes** are enhanced Shelves and inherit existing Shelf access and publication policies. Universe pages project eligible community reviews, ratings, and shared quotes for their Works subject to each source record's own visibility.

---

## 5. Blocking, Mentions & Spoiler Protection

- **Bidirectional blocking (`user_blocks`):** Blocked users cannot see each other's `followers` or `app` records in social projections, Work detail community feeds, or mention notifications.
- **Fail-closed mentions (`MentionService`):**
  - `private` Journal entries **never** persist `user_mentions` rows, emit `mention.created` notifications, or disclose user existence via autocomplete.
  - Changing a shared entry back to `private` or deleting it immediately deletes its `user_mentions` records.
  - `followers` entries restrict mentions to eligible followers; `app` entries restrict to eligible non-private, non-blocked local users.
- **Spoiler protection:** Records marked `spoiler_protected = true` carry optional `spoiler_boundary_json` evaluated via the shared `LocatorService` and suppress excerpts in notifications.

---

## 6. Post-Revocation & Media-Removal Integrity

Personal history tables (`representation_progress`, `consumption_occurrences`, `consumption_sessions`, `user_reviews`, `journal_entries`, `user_bookmarks`, `user_annotations`) avoid destructive `ON DELETE CASCADE` links to representations, files, manifestations, or books in migrations `0025`–`0027` (active once legacy tables are dropped in `0028`).

Each personal record retains a sanitized **`work_snapshot_json`** (`title`, `subtitle`, `mediaType`, `workType`, `workId`, `creators`, `releaseYear`, `identifiers`) containing **no file paths, file IDs, or stream URLs**. When a user loses library access or a file/representation is removed:

- They retain full read, edit, visibility-change, and deletion access to their own historical records rendered from the snapshot.
- Restricted catalog details, cover endpoints, reader routes, and playback URLs remain blocked (`403`/`404`).

---

## 7. Data Retention, Correction, Deletion & External Deduplication

- **Correction:** Editing a session saves an immutable copy of original values in `original_values_json` and sets `provenance = 'corrected'`. Editing historical sessions does not overwrite current resume positions or erase historical completions.
- **Reversible dismissal:** Dismissing a session (`POST /api/v1/sessions/:id/dismiss`) excludes it from totals and removes its deterministic `user_stat_facts` row while remaining restorable.
- **Permanent deletion:** `DELETE /api/v1/sessions/:id` hard-deletes the session, cascades its intervals, and deletes its `user_stat_facts` row. For externally sourced records, only a minimal anonymized deduplication marker (`user_id`, `record_kind`, `source_type`, `connection_id`, `external_record_id`) is retained in `external_sync_tombstones` — zero personal text, notes, or titles remain.
- **External credentials:** Third-party sync clients (KOSync, OPDS, gPodder, OpenSubsonic) use revocable `client_app_credentials`, never primary account passwords. Revoking a credential immediately rejects further requests (`401`).

---

## 8. Known Limitations

- Migrations `0025`–`0027` have passed `pnpm db:check` and server typechecking, but live PostgreSQL execution and populated upgrade verification have **not yet run** in this environment (see [JOURNAL-MATURITY-TRACKER.md](audit/JOURNAL-MATURITY-TRACKER.md)).
- Full profile/home/social UI projections and operational cross-server federation transport are deferred outside this cycle.
- Self-hosted instance administrators with direct server/database access are outside the application authorization boundary.

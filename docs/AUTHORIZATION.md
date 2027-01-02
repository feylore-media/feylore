# Feylore Authorization

## Principles

1. **Server-side authorization is authoritative.** UI hiding is not security.
2. **Permission-based, never role-name checks.** Code calls `can(user, permission, resource?)`. Never `if (role === 'admin')`.
3. **Multi-role union.** Effective grants = union of all assigned role permissions.
4. **Resource-level checks** where needed (files, shelves, user-owned data).

## Default roles

| Role    | Purpose                                  |
| ------- | ---------------------------------------- |
| Admin   | Full system administration               |
| Curator | Library curation, scans, metadata config |
| Member  | Personal library use                     |
| Kid     | Restricted consume-only access           |

First-run user receives **Admin**. New users default to **Member**.

Admin UI **may warn** when Kid is combined with Admin. Foundation does **not** block the assignment or special-case authorization for role combinations.

The **admin** role always has all permissions via seed. Its permission mappings cannot be modified through the API.

## Permission catalog

Permissions are string keys. Roles grant permissions; features check permissions.

### System

| Permission              | Description            |
| ----------------------- | ---------------------- |
| `system.settings.read`  | View system settings   |
| `system.settings.write` | Modify system settings |
| `audit.read`            | View audit log         |

### Users

| Permission           | Description           |
| -------------------- | --------------------- |
| `users.read`         | List/view users       |
| `users.write`        | Create/update users   |
| `users.roles.assign` | Assign roles to users |

### Roles & permissions

| Permission    | Description                     |
| ------------- | ------------------------------- |
| `roles.read`  | List roles and permissions      |
| `roles.write` | Modify role-permission mappings |

### Libraries & storage

| Permission        | Description              |
| ----------------- | ------------------------ |
| `libraries.read`  | View libraries           |
| `libraries.write` | Manage libraries         |
| `storage.read`    | View storage locations   |
| `storage.write`   | Manage storage locations |
| `storage.scan`    | Trigger scans            |

### Files

| Permission     | Description         |
| -------------- | ------------------- |
| `files.read`   | View file metadata  |
| `files.stream` | Stream file content |

### Fonts

| Permission       | Description                                                                 |
| ---------------- | --------------------------------------------------------------------------- |
| `fonts.manage`   | Administer instance fonts, policy, disable/remove (admin)                   |
| `fonts.upload`   | Upload fonts when instance policy `userUploadsEnabled` is true (member/curator) |

Selecting fonts for personal application or reader preferences requires authentication only. Upload permission is independent of selection.

### Jobs

| Permission     | Description  |
| -------------- | ------------ |
| `jobs.read`    | View jobs    |
| `jobs.enqueue` | Enqueue jobs |
| `jobs.cancel`  | Cancel jobs  |

### Metadata & integrations

| Permission                 | Description                         |
| -------------------------- | ----------------------------------- |
| `metadata.providers.read`  | View provider registry (no secrets) |
| `metadata.providers.write` | Configure providers                 |
| `metadata.formatting.read` | View metadata formatting vocabulary and language settings |
| `metadata.formatting.write` | Manage genres, tags, aliases, and language representation |
| `integrations.read`        | View integrations (no secrets)      |
| `integrations.write`       | Configure integrations              |

### Shelves

| Permission      | Description             |
| --------------- | ----------------------- |
| `shelves.read`  | View accessible shelves |
| `shelves.write` | Create/edit own shelves |
| `shelf.publish` | Make shelf public       |

### Downloads & devices

| Permission         | Description          |
| ------------------ | -------------------- |
| `downloads.manage` | Manage own downloads |
| `devices.manage`   | Manage own devices   |

### Activity

| Permission          | Description                      |
| ------------------- | -------------------------------- |
| `activity.read.own` | View own activity                |
| `activity.read.all` | View all users' activity (admin) |

### Notifications

| Permission            | Description                                          |
| --------------------- | ---------------------------------------------------- |
| `notifications.read.own` | Read, mark read/seen, and configure own notifications |
| `notifications.send`  | Publish system-wide announcements (admin only)       |

## Default role grants

### Admin

All permissions.

### Curator

`libraries.*`, `storage.read`, `storage.scan`, `files.read`, `files.stream`, `jobs.read`, `jobs.enqueue`, `metadata.providers.read`, `metadata.providers.write`, `metadata.formatting.read`, `metadata.formatting.write`, `shelves.*`, `shelf.publish`, `activity.read.own`, `notifications.read.own`, `downloads.manage`, `devices.manage`

### Member

`files.read`, `files.stream`, `shelves.read`, `shelves.write`, `activity.read.own`, `notifications.read.own`, `downloads.manage`, `devices.manage`

### Kid

`files.read`, `files.stream`, `shelves.read`, `activity.read.own`, `notifications.read.own`, `downloads.manage`, `devices.manage`

(No admin, metadata provider secrets, integrations, or shelf.publish unless separately granted.)

## Shelf authorization

- **Private:** only the owner can view and edit.
- **Shared:** all authenticated users with `shelves.read` can view; only the owner can edit. Requires `shelf.publish` to create or switch to shared.
- **Collaborative:** all authenticated users with `shelves.read` can view; the owner and users in `shelf_grants` with `canEdit = true` can edit. Only the owner manages the editor list via `/shelves/:id/grants`.
- **Scope:** shelves are global or domain-scoped (`books`, `movies`, etc.). Scope controls eligible membership and where the shelf appears in module UI.
- **Membership:** manual (`shelf_items`) and rule-derived (`membership_expression`) are distinct; rule evaluation respects per-subject field applicability on global shelves.

## CSRF

Cookie sessions require Origin/Referer validation on POST/PATCH/DELETE/PUT. Same-origin production deployment assumed.

## Activity vs audit

- **Activity events:** user-facing; privacy-controlled visibility.
- **Audit events:** admin/security; separate retention policy.

Never use one for the other.


### Ingestion reports and exceptions

Ingestion report/list/export endpoints require `ingest.read` and submitting-user/batch ownership. Retry and acknowledgement require `ingest.retry` and ownership; existing reprocessing also requires `ingest.write`, with system settings write authority for policy overrides. Destination discovery requires system settings read and owned intake. Group operations keep their existing owner checks. Canonical references require the corresponding user holding. Notification sources reload current permissions, suppress inaccessible holdings and never treat configured recipient IDs as a grant of private report access. See [reporting evidence](INGESTION-REPORTING.md).


## Shared task administration

Task catalog, schedules, history, diagnostics and exports require `jobs.read`. Shared configuration and manual dispatch require `system.settings.write`, `jobs.enqueue` and any task-specific permission; execution controls additionally require `jobs.cancel`. The legacy generic enqueue/retry endpoints also require system-settings write. Domain-specific operations retain their own authorization. Stored schedule actors are rechecked for active status and task permission at reconciliation/claim; module/capability disablement blocks new applicable work. Control/configuration actions are audited. Ingestion reports retain ownership checks through their own endpoints. See [shared task implementation](TASK-SCHEDULING-IMPLEMENTATION.md).

## Maintenance report privacy

Global maintenance report/export, backup list and policy read require both `jobs.read` and `system.settings.write`; policy writes also require `jobs.enqueue`. Manual maintenance tasks require system settings administration plus normal enqueue authorization. Notification recipients must still be active and possess both report permissions. Unattended dataset policy captures and rechecks provider administration authority. [Maintenance permissions](MAINTENANCE-IMPLEMENTATION.md).

## Wave A administration boundaries

Module previews/applies and instance timezone require current system settings read/write respectively. Mount detail/removal additionally require storage read/write. Existing storage edit/registration permission remains storage.write; scan/task controls retain their own execution grants. Runtime intake and canonical commit recheck active module and source/destination processing enablement; disablement preserves normal existing reads. Registered operation configuration also validates declared capability grants before save. [Evidence](ADMINISTRATION-WAVE-A.md).

## Wave C operations and extension boundaries

Observations, structured event search/export and retention reads require `jobs.read`. Retention writes additionally require `system.settings.write` and `jobs.enqueue`; execution actions retain their existing task-specific grants. Bundled plugin/integration inventory and impact reads require `integrations.read`; availability writes additionally require `integrations.write` and `system.settings.write` and are audited. Mandatory integrity/conformance/publication gates cannot be disabled through plugin availability.

Personal Connections requires authentication and always uses the session user ID. Token save/removal retains the existing `books.write` boundary; credentials are never returned to either personal or administrator inventory. Instance disablement blocks posting without deleting private credentials, reviews or history; a user can still remove their local credential. Metadata lookup credentials remain in Metadata. [Lifecycle and diagnostic semantics](ADMINISTRATION-WAVE-C.md).


## Wave D account and role administration

[Access safety and deletion boundaries](ADMINISTRATION-WAVE-D.md#account-and-permission-boundaries) are enforced in the owning services under a shared transaction lock. Active current grants bound both the actor’s ability to manage a target account and the new permissions they can grant. Creating the existing default Member with users.write remains supported; other assignment requires users.roles.assign. The last active account with the complete effective permission catalog cannot be demoted through account/role mutations. Built-in Admin permissions are immutable; built-in roles cannot be removed. Custom role creation/edit/removal uses roles.write; assignment choices can be read with users.roles.assign without granting role-catalog access.

Disabling revokes sessions and requests cooperative actor-owned cancellation; password replacement revokes sessions. Existing sessions and queued tasks reread authority. No immediate arbitrary long-I/O kill is promised. Retained/shared references block account deletion; no personal content or credentials are included in impact output. Audit reads/exports require audit.read independently of jobs.read. Update reads require system.settings.read; settings/manual checks require system.settings.write and jobs.enqueue. These are existing permission definitions, not a new ACL model.

## Physical book registration and lending

Wave C adds no permission identifiers or default grants. Existing-Work registration and identifier/candidate lookup require `books.read` and `media.physical.manage`; creating a fileless global reference additionally requires `media.reference.create`, while creating shared edition metadata requires `books.write`. Digital upload separately requires `ingest.write`. Managing copies does not grant any global metadata authority.

Locations, copy attributes, borrower details, loan notes and history remain owner-scoped. Checkout/return uses `media.physical.manage` plus copy ownership. Current backend grants are checked on every request, including after role revocation. Disabling physical-management preferences does not delete records. See [PHYSICAL-MEDIA.md](./PHYSICAL-MEDIA.md) for current contracts and [todo_physical_media.md](./todo_physical_media.md) for evidence.

## OPDS reader access

OPDS uses revocable, protocol-specific app passwords through the existing account client-credentials API. HTTP Basic must be protected by HTTPS outside local testing. Keep the password out of catalog URLs. The application accepts neither a browser session alone nor a primary password for catalog access. Revocation is available under Settings > Connections.

The Comics contributor requires the enabled module and Comics read capability. Every request checks the credential and current account permissions. Work membership applies to search, artwork, acquisition, pages and progression, including cached pages. Personal shelves and supported owned orders require Shelves read. Original files require Downloads manage. Covers, manifests and page delivery require Files stream. Progression additionally requires enabled personal sync, and writes require Comics write. No OPDS route introduces media or grants library membership. Add Media is independent of these reading permissions.

Comic series, publication and representation reader-preference routes require Comics read and accessible library membership; representation preferences also verify that the representation is active and belongs to that accessible Comic. Preference rows remain private to the authenticated user. Global and Comics preferences are personal settings and do not modify canonical publication metadata or page corrections.

Comic reading state on a shared Order is resolved for the viewing user and only for their accessible Comic memberships. The Comics continuation endpoint first applies shared Order visibility, then skips unavailable or unresolved entries without returning target metadata. Collected-edition substitution requires the user to own/access the collected edition and have a readable representation. Derived coverage and its Stats projection are user-scoped; public Stats do not include private live coverage.

## Adding media and following existing sources

Introducing new media through feed subscription, feedless Podcast creation, OPML subscription import, or fileless Comic creation requires the existing Add Media capability (`ingest.write`) in addition to the owning domain's write permission. Following or unfollowing an already accessible Podcast source and changing personal playback/reading state do not require `ingest.write`. Copy ownership and permitted organization remain under their existing permissions. Backend checks are authoritative; UI controls mirror them.

## Challenges & Achievements boundaries (Wave 0)

| Permission | Description | Default Roles |
| --- | --- | --- |
| `challenges.read` | View accessible challenges, create personal (`private`) challenges, and participate (join, leave, accept/decline invites, track own progress) | Admin, Curator, Member, Kid |
| `challenges.write` | Create and manage public, shared, and Club challenges and invites | Admin, Curator, Member |

- **Personal participation vs. creation:** Joining/leaving accessible challenges, accepting/declining invitations, and creating personal (`private`) challenges require `challenges.read` (not `challenges.write`, `goals.write`, or admin privileges). `Kid` accounts hold `challenges.read` so personal challenges and achievements are available subject to existing account restrictions, while public/social/Club challenge creation requires `challenges.write` (and `clubs.canModerate` for Clubs).
- **Club challenges & Club achievements:** Creating or managing a Club-scoped challenge or Club achievement definition requires Club moderator/owner status (`clubs.canModerate(clubId, userId)`), never global `clubs.write` alone.
- **Private challenge visibility:** Private challenges are visible only to their creator, active participants, and users with a `pending` invite (declining an invite revokes access immediately). `system.settings.write` does **not** grant silent read access to another user's private challenges. Bidirectional `user_blocks` block visibility, invites, and participation.
- **Goal candidate drill-down:** `GET /api/v1/goals/:id/candidates` is restricted to the goal owner or an active participant (scoped strictly to the requester's own records).

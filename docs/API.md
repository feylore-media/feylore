# Feylore API Conventions

Base path: `/api/v1`

## Request / response

### Success

```json
{ "data": { ... } }
```

### Paginated

```json
{
  "data": [ ... ],
  "page": { "nextCursor": "...", "prevCursor": null }
}
```

### Error

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable message",
    "details": {}
  }
}
```

## HTTP status codes

| Code | Use               |
| ---- | ----------------- |
| 200  | Success           |
| 201  | Created           |
| 202  | Job enqueued      |
| 204  | No content        |
| 400  | Bad request       |
| 401  | Unauthenticated   |
| 403  | Forbidden         |
| 404  | Not found         |
| 409  | Conflict          |
| 422  | Validation failed |
| 429  | Rate limited      |

## Authentication

Session cookie (`feylore_session`): httpOnly, SameSite=Lax, Secure in production.

State-changing requests require valid Origin/Referer (CSRF protection).

## OPDS external readers

In Settings > Connections > External Client App Passwords, select OPDS, name the reader and generate a password. Copy the displayed username and one-time password into the reader's Basic authentication fields. Use HTTPS and configure APP_URL with the externally reachable origin. Without it, links are server-relative. In ComicCatcher, add a feed with Basic authentication and one of the following catalog URLs.

| Reader contract | Catalog path | Behavior |
|---|---|---|
| [OPDS 1.2](https://specs.opds.io/opds-1.2.html) | `/api/opds/v1` | Atom navigation, OpenSearch, acquisition and [PSE](https://anansi-project.github.io/docs/opds-pse/specs/v1.2) for uniform JPEG, PNG or GIF archives |
| [OPDS 2.0](https://specs.opds.io/opds-2.0.html) | `/api/opds/v2` | JSON navigation, templated search, acquisition, Divina manifests and compatible Progression clients |

Follow catalog links from the root. Comics supports 16 works per page, title search, series runs, publication types, recent additions, continuation, unread, personal shelf entries and resolved entries in owned current reading orders. Reference-only works use related HTML links in Atom and HTML navigation in JSON. The work identifier remains stable across representations. Original CBZ, CBR, CB7 and PDF links support HEAD and single byte ranges. Image streaming uses corrected, zero-based page numbers. Mixed image types can use the Divina reading order. PDF is acquisition only.

The [Readium Progression proposal](https://github.com/opds-community/drafts/discussions/67) is an extension. Follow the JSON publication link with relation `http://www.cantook.com/api/progression` for the chosen representation. GET returns 204 without a mapped position. PUT `application/vnd.readium.progression+json` with an ISO modified timestamp, device id and name, and a locator using the page href and MIME type from readingOrder. The optional position is one-based. A totalProgression of 1 indicates completion. An explicit completed flag is supported. Newer intentional rewinds can reopen progress. A stale update returns 409 with current progress. Fetching pages or an original never writes activity. PSE lastRead is a resume hint only.

## Comics archive management

Open Manage archive on a Comics detail page to preview and export ComicInfo, apply shared virtual page corrections, write managed CBZ metadata or restore a saved version. Canonical metadata edits never trigger file writes.

Managed CBR and CB7 can create a CBZ alternative through the existing conversion queue. The configured 7-Zip 26.06 or newer reader is required. No RAR output is offered. Conversion verifies each member, preserves image bytes and keeps the same manifestation. Virtual corrections remain independent of embedded content.

Write-back publishes a validated immutable file and atomically switches the representation link. Original files remain registered for restoration. A durable reservation identifies interrupted output for cleanup on retry. Ten saved versions are allowed before additional writes are disabled. External and read-only storage cannot be modified here.

Preview, XML export, status and queue endpoints are under `/api/v1/comics/:comicId/representations/:representationId/archive`. POST accepts `archiveAction` (write, restore or convert) and the preview token. Publication requires Comics write, Files stream, Ingest write, Storage write and Jobs enqueue, plus membership. Worker execution rechecks current access and storage policy. Downloads remain independently authorized.

Reorder, rotation, exclusion, split, cover, crop and solo-page corrections are representation-scoped. Entry evidence and content revision support bookmark and progress restoration. Verified conversion lineage shares canonical progress. Ambiguous evidence produces a reader error requiring review.

## Comics discovery

Under `/api/v1`, `GET /comics/discovery` returns personal discovery wishes and source capabilities. `POST /comics/discovery` accepts a provider, query and action. Search, detail, chapters and wishlist actions require Comics read access. Metron uses a personal bearer token supplied in the POST body. Do not put credentials in URLs. `POST /comics/discovery/preview` reads a bounded RSS or Atom preview without registration.

Identify an accessible publication with the identify action. Read or edit its source evidence through `GET` or `PATCH /comics/:ref/evidence`. Edits require Comics write and protect the specified fields. Acquisition and new chapter subscriptions also require Add Media. The server resolves selections against provider results. Existing source follows and alerts use the series feed endpoints.

## Comics reader and collection

Comic reading endpoints require an accessible Comics library membership and the corresponding Comics permission. `GET /comics/:comicId/representations/:representationId/pages` returns a bounded page manifest; `GET .../pages/:pageIndex` streams one authorized page. `PUT .../page-corrections` requires `comics.write` and accepts excluded page indices and a manual cover index. `POST .../download` requires `comics.read` plus `downloads.manage` and enqueues the representation's original files. `GET /comics/:ref/next` returns the next accessible unread publication in the same series; `GET /comics?view=continue` returns accessible Comics with unfinished progress for Home and the Comics library. Reading progress, activity, bookmarks and annotations use the shared representation/user-state contracts. Fileless Comic creation and new Podcast source acquisition additionally require Add Media (`ingest.write`); following an already accessible Podcast show does not.

`GET /api/v1/comics/:ref/comicinfo.xml` exports the supported ComicInfo v2 metadata snapshot for a Comics library member. It requires `comics.read` and library membership, escapes values as XML, and emits fields represented by the stored parsed snapshot.

Reader preference routes use the shared versioned user preference store: `GET|PUT|DELETE /api/v1/comics/:ref/reader-preferences` for a publication, `/api/v1/comics/:ref/representations/:representationId/reader-preferences` for a digital representation, and `/api/v1/comic-series/:ref/reader-preferences` for a visible series. They require `comics.read`, validate library and representation access, are user-scoped, and do not require Add Media or catalog write access. The reader merges global, Comics, series, publication and representation values in that order; session scope is temporary.

Collected-edition entry responses include derived `readingCoverage` and `coverageSource`. Only a finished, user-accessible collected edition with `full` coverage derives a constituent read indicator; partial/excerpt and unresolved entries do not. Derived status is recalculated from the current mapping and does not write constituent reading records, sessions, pages or duration. `GET /orders/:id` includes user-scoped Comics reading and availability state on accessible entries. `GET /orders/:id/comics/next?entry=:stableEntryId` returns the next eligible Comic, skips optional entries by default, skips current direct or derived completion, and may substitute an accessible digital collected edition. Its original Order entry id is retained for the reader's next continuation request. Unavailable and unresolved entries are not resolved or acquired by this endpoint.

Comics completions and actual reread occurrences appear in the Comics Stats tab. A reliable full collected-edition mapping contributes one live unique-publication completion for the owner when no direct completion exists; changing or removing that mapping changes the projection without creating or deleting a reading fact. Reading duration comes only from recorded reading activity. Page totals are not inferred from progress jumps or page corrections.

See [AUTHENTICATION.md](./AUTHENTICATION.md) for OIDC configuration, recovery policy, and account linking.

## Pagination

Cursor-based. Query: `?cursor=...&limit=50` (default limit 50, max 100).

## Filtering and sorting

Per-endpoint allowlists only. Unknown filters rejected.

## Versioning

URL prefix `/api/v1`. Breaking changes require new major version.

## Foundation endpoints

| Method                | Path                                                                                        | Description                                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET                   | `/health`                                                                                   | Health check                                                                                                                                                                                                    |
| GET                   | `/auth/setup-required`                                                                      | Whether first-run setup is required                                                                                                                                                                             |
| GET                   | `/auth/methods`                                                                             | Enabled auth methods (`internal`, `oidc`, `recovery`, `passwordReset`)                                                                                                                                          |
| POST                  | `/auth/setup`                                                                               | First-run admin creation                                                                                                                                                                                        |
| POST                  | `/auth/login`                                                                               | Login (optional `deviceId`; server verifies ownership)                                                                                                                                                          |
| POST                  | `/auth/logout`                                                                              | Logout                                                                                                                                                                                                          |
| GET                   | `/auth/me`                                                                                  | Current user + permissions + `hasPassword` + `theme` + self profile                                                                                                                                             |
| PATCH                 | `/auth/me`                                                                                  | Update display name, locale, bio, avatar, visibility, `profileJson` (self)                                                                                                                                      |
| GET                   | `/auth/me/profile`                                                                          | Self profile detail (self)                                                                                                                                                                                      |
| PATCH                 | `/auth/me/username`                                                                         | Change username (self; rate-limited)                                                                                                                                                                            |
| POST                  | `/auth/me/avatar`                                                                           | Upload avatar image (multipart; self)                                                                                                                                                                           |
| GET                   | `/profiles/:username`                                                                       | Public profile by username (authenticated; visibility-filtered)                                                                                                                                                 |
| GET                   | `/profiles/:username/full`                                                                  | Viewer-aware profile (links, follows, obsessions, artifacts, appearance; authenticated; `/settings/privacy` authoritative)                                                                                      |
| GET                   | `/profiles/:username/card`                                                                  | Lightweight identity card for hover/focus previews (userId, username, displayName, avatar, pronouns, truncated bio, followerCount, viewerIsFollowing; same visibility gate as `/full`; no activity data)        |
| GET/PATCH             | `/profiles/me` + `/profiles/me/extended`                                                    | Extended self profile (pronouns, banner, appearance, guestbook pref)                                                                                                                                            |
| POST                  | `/profiles/me/banner`                                                                       | Upload banner image (multipart; self)                                                                                                                                                                           |
| GET/POST/PUT          | `/profiles/me/links`, `/profiles/me/links/:linkId`, `/profiles/me/links/reorder`            | Extensible profile links (presentation-time provider icons)                                                                                                                                                     |
| POST/DELETE           | `/profiles/:username/follow`                                                                | Idempotent follow/unfollow (no self-follow)                                                                                                                                                                     |
| GET                   | `/profiles/:username/followers`, `/profiles/:username/following`                            | Follow lists (visibility-filtered)                                                                                                                                                                              |
| GET/POST/PATCH/DELETE | `/profiles/me/obsessions`, `/profiles/me/obsessions/:id`, `/profiles/me/obsessions/reorder` | Up to 3 ordered obsessions (Work/Person/Series/Shelf/Club; no user-state side effects)                                                                                                                          |
| GET/POST/PATCH/DELETE | `/profiles/me/artifacts`, `/profiles/me/artifacts/:id`, `/profiles/me/artifacts/reorder`    | Composable artifacts (`obsessions`, `favorites`, `favorite-quote`, `currently-reading`, `recent-five-star`, `favorite-person`, `shelf-preview`, `club`, `recent-activity`, `stats`); visibility is shown/hidden |
| GET/POST              | `/profiles/:username/guestbook`                                                             | Guestbook list/post (enable/disable pref; no threads)                                                                                                                                                           |
| PATCH/DELETE          | `/profiles/guestbook/:entryId`                                                              | Edit own entry; delete own or own-guestbook entry                                                                                                                                                               |

Identity shown in lists and social surfaces is conveyed as user summary objects (`userId`, `username`, `displayName`, `avatar`, optionally `pronouns` and `cosmetics`) so clients can render styled display names (`ProfileName`) without extra lookups. `cosmetics` carries the persisted name-style draft (e.g. `usernameColor`/`usernameStyle`; see `@shared/profile-cosmetics`), is omitted when `null`, and is normalized server-side via `normalizeProfileCosmetics`. It appears on user-summary DTOs across profiles (`/auth/me` self profile, followers/following/card/guestbook entries), clubs (members, invites, mentions, topics, posts, quotes, feed actors, presence, experience participants, selection nominators), and shelves (editors, editor search).
| POST | `/auth/password` | Change or set password (self) |
| GET | `/auth/sessions` | List active sessions (self) |
| DELETE | `/auth/sessions/:id` | Revoke a session (self) |
| DELETE | `/auth/sessions?others=true` | Revoke all sessions except current |
| POST | `/auth/password-reset/request` | Request password reset email (always 200) |
| POST | `/auth/password-reset/confirm` | Complete password reset with token |
| GET | `/auth/oidc/login` | Start OIDC login (redirect) |
| GET | `/auth/oidc/callback` | OIDC callback (redirect) |
| POST | `/auth/oidc/link` | Start OIDC account linking |
| DELETE | `/auth/oidc/link` | Unlink OIDC identity |
| GET | `/auth/identities` | List linked OIDC identities (self) |
| GET/POST | `/users` | User management (admin) |
| GET | `/users/:id` | User detail (admin) |
| PATCH | `/users/:id` | Update user (admin) |
| POST | `/users/:id/disable` | Disable or enable user (admin) |
| DELETE | `/users/:id` | Delete user (`confirm: true` in body) |
| PUT | `/users/:id/roles` | Replace user roles (`users.roles.assign`) |
| GET | `/roles` | List roles with permissions |
| GET | `/roles/:name` | Role detail with permissions |
| PUT | `/roles/:name/permissions` | Update role permissions (`roles.write`) |
| GET | `/permissions` | List permissions |
| GET/POST/PATCH/DELETE | `/libraries` | Library destinations (content type, policies, storage); `organizationPolicy.derivativeStorageLocationId` explicitly authorizes managed derivatives for reference-only intake |
| POST | `/libraries/:id/scan` | Library index scan (does not create ingest items) |
| POST | `/libraries/:id/validate` | Validate library storage mount |
| GET | `/storage/locations` | Mounted storage registrations (includes `rootPath`, `hashEnabled`, runtime `health`) |
| PATCH | `/storage/locations/:id` | Update registration name, root or watcher setting; kind/hash settings are not exposed by this patch contract |
| POST | `/storage/locations` | Register an already-mounted path; optional `hashEnabled` defaults true and may be false only for `external`/`read_only` mounts |
| POST | `/storage/scans` | Enqueue storage scan (legacy; prefer library scan) |
| GET | `/ingest/items` | List ingest items (durable state) |
| GET | `/ingest/items/:id` | Ingest item detail |
| POST | `/ingest/items/:id/retry` | Retry failed/needs_attention item (same row) |
| POST | `/ingest/upload` | Streaming multipart intake; optional `?targetLibraryId=<uuid>` selects an authorized managed module destination; omitted destination uses the default Books library. External/read-only media uses owned watched intake in place. |
| GET | `/ingest/upload-limits` | Browser upload limits |
| GET | `/ingest/indexed` | List eligible owned source and library pairs. With `rootId`, list up to 50 unassociated files. Use `q` for a literal path substring and pass `next` as `after` for another page. |
| GET/POST/PATCH/DELETE | `/ingest/roots` | Ingest source configuration (`DELETE` removes watch config, not files) |
| GET/HEAD | `/files/:id` | File metadata / stream |
| GET | `/files/:id/content` | File stream with Range support |
| GET/POST | `/jobs` | List (`?type=`, `?status=`, `?limit=`, `?cursor=`) / enqueue jobs |
| GET | `/jobs/:id` | Job status |
| POST | `/jobs/:id/cancel` | Cancel job |
| GET/POST/PATCH/DELETE | `/shelves` | Shelf CRUD (`?scope=` filter on GET) |
| GET/PUT/POST/DELETE | `/shelves/:id/grants` | Editor management (owner) |
| GET | `/shelves/:id/scope-preview` | Scope change incompatible items preview |
| GET | `/users/search?q=` | User search for shelf editors (`shelves.write`) |
| GET/POST/PATCH/DELETE | `/clubs` | Club CRUD |
| POST | `/clubs/:id/join` | Join public club (`clubs.write`) |
| POST | `/clubs/:id/leave` | Leave club (`clubs.write`) |
| GET | `/clubs/:id/members` | List club members |
| PATCH/DELETE | `/clubs/:id/members/:userId` | Update/remove member role |
| POST/GET/DELETE | `/clubs/:id/invites` | Club invite management |
| POST | `/clubs/invites/:token/accept` | Accept club invite |
| GET | `/clubs/:id/feed` | Club activity feed |
| GET/POST | `/clubs/:id/topics` | List / create club topics |
| GET/PATCH | `/clubs/:id/topics/:topicId` | Topic detail / pin / close |
| POST/DELETE | `/clubs/:id/topics/:topicId/posts` | Create post / delete post |
| POST | `/clubs/:id/topics/:topicId/posts/:postId/reactions` | Toggle reaction |
| GET | `/clubs/:id/overview` | Aggregated overview tab payload (`checkIn`, `work`, `discussionAnchors`, `activePoll`, `quotes`, `viewerProgress`) |
| GET | `/clubs/:id/check-in` | Check-in summary for current schedule occurrence |
| POST/DELETE | `/clubs/:id/schedule/occurrences/:occurrenceId/check-in` | Toggle member check-in (`clubs.write`) |
| GET | `/clubs/:id/discussion-anchors` | Default prioritized discussion anchors (`?limit=`, default 5) |
| GET | `/clubs/:id/discussion-anchors/all` | All occurrence anchors + general topics |
| POST | `/clubs/:id/schedule/occurrences/:occurrenceId/discussion` | Lazy-create topic for an occurrence (`clubs.write`) |
| GET/POST | `/clubs/:id/works` | List / associate works with club |
| GET | `/clubs/:id/works/current` | Current work detail for viewer |
| PATCH/DELETE | `/clubs/:id/works/:workId` | Update / remove club work |
| GET | `/clubs/:id/schedule` | Current, upcoming, and past schedule |
| GET/POST | `/clubs/:id/schedules`| List / create consumption schedules |
| PATCH/DELETE | `/clubs/:id/schedules/:scheduleId` | Update / delete schedule |
| GET | `/clubs/:id/polls` | List polls (moderator; draft/review workflow) |
| GET | `/clubs/:id/polls/active` | Active poll for members (or `null`) |
| GET | `/clubs/:id/polls/:pollId` | Poll detail with options and vote state |
| POST | `/clubs/:id/polls` | Create poll draft (`clubs.write`) |
| POST | `/clubs/:id/polls/:pollId/discover` | Run candidate discovery (`clubs.write`) |
| POST | `/clubs/:id/polls/:pollId/options` | Add manual poll option (`clubs.write`) |
| DELETE | `/clubs/:id/polls/:pollId/options/:optionId` | Remove poll option (`clubs.write`) |
| POST | `/clubs/:id/polls/:pollId/publish` | Publish poll (`clubs.write`) |
| POST | `/clubs/:id/polls/:pollId/votes` | Cast or change vote (`clubs.write`) |
| POST | `/clubs/:id/polls/:pollId/close` | Close poll (`clubs.write`) |
| POST | `/clubs/:id/polls/:pollId/apply-result` | Set winning option as current work (`clubs.write`) |
| GET | `/clubs/:id/quotes` | Overview quotes (`?limit=`, book clubs only) |
| GET | `/clubs/:id/quotes/all` | All club quotes (book clubs only) |
| GET | `/clubs/:id/quotes/shareable-annotations` | Viewer annotations eligible to share (book clubs only) |
| POST | `/clubs/:id/quotes` | Share quote (`clubs.write`, book clubs only) |
| DELETE | `/clubs/:id/quotes/:quoteId` | Delete own quote or moderate (`clubs.write`) |
| GET/POST/DELETE | `/downloads` | Download management |
| GET/PATCH/DELETE | `/devices` | Device list, register, revoke |
| GET/PATCH | `/devices/:id` | Device detail; rename / `settingsJson` |
| PUT | `/devices/:id/state` | Upsert device-specific `stateJson` |
| GET | `/search` | Entity and tag search. Prefix the query with `#` (URL-encoded as `%23`) or `tag:` to search tags alone. |
| GET | `/search/tags` | Supply `type` and `id` for an accessible item’s labels or use optional `q` for up to 60 visible labels and distinct item counts. Combine up to eight comma-separated tag terms in a tag-only search. |
| GET | `/clubs/:id/resources` | Accessible campaign publications in section order. Optional `q` matches a title or section before pagination by `offset`. |
| PUT | `/search/tags` | Replace your private tags on a library result. Send `type`, `id` and `tags`. An empty array clears the labels. |
| PATCH | `/search/tags` | Change private labels. Send `name` and `action`. Add or remove with `add` or `remove` and 1–100 `items` containing `type` and `id`. Use `rename` with `replacement` to rename or merge, or `delete` to remove the label across accessible items. Returns `data.changed`. |
| GET | `/home` | Personalized home feed (aggregated) |
| GET/PUT/DELETE | `/home/layout` | Per-user Home widget layout (`settings_json.homeLayout`) |
| GET | `/activity` | User activity (own) |
| GET | `/audit` | Audit log (admin) |
| GET/PATCH | `/metadata/providers` | Provider registry with descriptors (no secrets on GET) |
| POST | `/metadata/providers/:key/test` | Test provider connection |
| GET | `/metadata/enabled-modules` | Enabled media modules for metadata settings |
| GET | `/metadata/settings` | Metadata settings per enabled module |
| PATCH | `/metadata/settings/:moduleId/priorities` | Update field source priorities |
| PATCH | `/metadata/settings/:moduleId/matching` | Update matching rules |
| GET/POST/PATCH/DELETE | `/metadata/formatting/custom-fields` | Custom metadata field definitions (`?mediaModule=&entityType=`) |
| PUT | `/metadata/formatting/custom-fields/reorder` | Reorder fields within scope |
| GET | `/metadata/formatting/custom-fields/modules` | Enabled media modules for custom fields |
| GET/PATCH | `/books/:slug/custom-fields` | Book custom field values |
| GET/PATCH | `/books/series/:id/custom-fields` | Book series custom field values |
| GET/PATCH | `/files/:id/custom-fields` | File custom field values |
| GET/PATCH | `/metadata/formatting/settings` | Language representation settings (`metadata.formatting.*`) |
| GET | `/metadata/formatting/terms` | Genre/tag vocabulary tree (`?kind=genre\|tag`; genres optionally filter with `&mediaType=books\|audiobooks\|movies\|tv\|music\|podcasts\|ttrpg`) |
| GET | `/metadata/formatting/terms/search` | Search terms and aliases (`?kind=&q=`) |
| POST/PATCH/DELETE | `/metadata/formatting/terms` | Vocabulary CRUD |
| PUT | `/metadata/formatting/terms/:id/aliases` | Set aliases for a term |
| GET | `/metadata/formatting/suggestions` | Open formatting suggestions |
| GET | `/metadata/formatting/suggestions/similar` | Similar canonical terms for a value |
| POST | `/metadata/formatting/suggestions/:id/resolve` | Resolve suggestion (`accept_alias`, `assign_existing_term`, `ignore`) |
| GET | `/modules/enabled` | Enabled media modules for authenticated navigation |
| GET/PATCH | `/admin/system/modules` | Enabled media modules (`system.settings.*`) |
| GET | `/instance` | Public installation profile (display name, defaults, branding URLs, decorative-animation policy) |
| GET | `/instance/logo` | Public custom logo (404 when unset) |
| GET | `/instance/favicon` | Public custom favicon (404 when unset) |
| GET/PATCH | `/admin/system/configuration` | Installation general settings (`system.settings.*`) |
| GET/PATCH | `/admin/system/appearance` | Installation branding and decorative-animation policy (`system.settings.*`) |
| POST/DELETE | `/admin/system/appearance/logo` | Upload or reset installation logo |
| POST/DELETE | `/admin/system/appearance/favicon` | Upload or reset installation favicon |
| GET/PATCH | `/integrations` | Integration config (no secrets on GET) |
| GET/PATCH | `/settings/reader` | User reading preferences (progress sync) |
| GET/PATCH | `/settings/playback` | User playback preferences (progress sync) |
| GET/PATCH | `/settings/appearance` | User theme, decorative-motion and application font preferences |
| GET/PUT | `/settings/reader/typography` | Server-synced reader typography (revisioned) |
| GET | `/fonts` | Active instance font registry (grouped personal / built-in / instance) |
| POST | `/fonts/uploads` | Multipart font upload (admin, or user when policy allows) |
| GET | `/fonts/builtin/:checksum` | Public immutable built-in font face |
| GET | `/fonts/faces/:faceId` | Authenticated uploaded font face (ETag / private cache) |
| GET/DELETE | `/fonts/my-contributions` | Personal upload provenance management |
| GET/PATCH | `/admin/fonts/policy` | Font upload quotas and instance default application font |
| GET | `/admin/fonts` | Administrator font inventory with provenance |
| PATCH/DELETE | `/admin/fonts/families/:id` | Rename, disable, remove (built-ins protected from removal) |
| GET | `/admin/fonts/families/:id/impact` | Preference counts before disable/remove |
| GET/PUT/DELETE | `/books/:slug/reader-preferences` | Extensible per-book reader preference overrides |
| GET/PATCH | `/settings/privacy` | User privacy preferences (activity visibility) |
| GET | `/representations/:id/playback` | Authorized playback manifest (stream URLs) |
| GET/PUT | `/playback/progress` | Listening/watching progress (temporal locator) |
| GET | `/playback/history` | Recent listening history for current user |
| POST | `/presence/start` | Start presence session (`reading` via reader `start/touch/end`; `listening`/`watching` via player `start/heartbeat/end`) |
| POST | `/presence/touch` | Reader engagement touch (`sessionId`, optional `metadata`) |
| POST | `/presence/heartbeat` | Player heartbeat while media is playing (`sessionId`, optional `metadata`) |
| POST | `/presence/end` | End a presence session (`sessionId`) |
| GET | `/presence/me` | Own resolved presence + active sessions |
| GET | `/profiles/:username/presence` | Viewer-aware resolved presence (profile visibility + presence prefs enforced server-side; `null` when nothing qualifies) |
| GET/PATCH | `/settings/presence` | Own presence preferences (`enabled`, `visibility`, `readerEnabled`, `playerEnabled`) |
| GET/PATCH | `/admin/system/presence` | Presence policy (`system.settings.read/write`): `enabled`, `readingRecencyHours` (default 48), `playbackDisconnectMinutes`, `pausedPlaybackGraceMinutes` |

No Books, Music, TV, or other media domain endpoints in Foundation.

## Media identity (Work entities)

Domain Work entities (Books today; Audiobooks, Movies, TV, etc. in future passes) expose two distinct identifiers:

| Field        | Role                                                                                                             |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| `id`         | Immutable 6-character internal identity (`^[a-z0-9]{6}$`). Stable for client state, foreign keys, and mutations. |
| `slug`       | Persisted public routing identifier. Unique within the media domain table (e.g. `books.slug`).                   |
| `slugStatus` | `pending` or `canonical`.                                                                                        |

Public book routes use `:slug`, not `:id`. Resolution is `WHERE slug = $ref` — pending imports temporarily use their internal `id` as `slug` until metadata assigns a canonical slug.

API responses include all three fields. Title changes after `slugStatus === canonical` do not change the slug.

## Books endpoints

| Method                | Path                                    | Permission                   | Description                                                                                                                                   |
| --------------------- | --------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| GET                   | `/books`                                | `books.read`                 | Paginated library books (`q`, `author`, `series`, `genre`, `favorite`, `physicalOwned`, `physicalWithoutDigital`, `view`, `sort`, `cursor`)   |
| POST                  | `/books`                                | `books.write`                | Create book (Work + default WEM shell). Returns `{ id, slug, slugStatus }`.                                                                   |
| GET                   | `/books/physical-holdings`              | `books.read`                 | Current user's physical holdings (`withoutDigital=true` for holdings without a digital representation)                                        |
| POST                  | `/books/physical-holdings/by-isbn`      | `media.physical.manage`                | Legacy ISBN ownership endpoint; interactive registration uses candidate confirmation through physical-registration                          |
| GET                   | `/books/authors`                        | `books.read`                 | Authors in user's library                                                                                                                     |
| GET                   | `/books/series`                         | `books.read`                 | All series                                                                                                                                    |
| POST                  | `/books/import`                         | `books.write`                | Enqueue association for file IDs (`202`)                                                                                                      |
| GET                   | `/books/:slug`                          | `books.read`                 | Book detail with WEM tree, user state, and current user's `physicalHolding` (null when not physically owned)                                  |
| PATCH                 | `/books/:slug`                          | `books.write`                | Update canonical fields                                                                                                                       |
| DELETE                | `/books/:slug`                          | `books.write`                | Delete book Work (removes every user's physical holding for the Work)                                                                         |
| GET                   | `/books/:slug/deletion-preview`         | `books.write`                | Deletion confirmation summary (files, manifestations, physical holdings/users, Journal data, reviews, relationships)                          |
| GET/POST/PATCH/DELETE | `/books/:slug/physical-holding`         | `books.read` / `media.physical.manage` | Current user's physical holding (GET null when unowned; POST marks owned edition-unknown; PATCH identifies edition; DELETE removes ownership) |
| POST                  | `/books/:slug/membership`               | `books.write`                | Ensure library membership                                                                                                                     |
| PUT                   | `/books/:slug/authors`                  | `books.write`                | Replace authors                                                                                                                               |
| PUT                   | `/books/:slug/genres`                   | `books.write`                | Replace genres                                                                                                                                |
| PUT                   | `/books/:slug/series`                   | `books.write`                | Set series membership                                                                                                                         |
| PATCH                 | `/books/:slug/metadata`                 | `books.write`                | Adopt/lock canonical field via `MetadataCanonicalService` (`field`, `value`, optional `sourceKey`)                                            |
| PATCH                 | `/books/:slug/metadata/fields`          | `books.write`                | Bulk edit canonical fields from metadata editor (records Feylore provenance, locks fields)                                                    |
| GET                   | `/books/:slug/metadata/editor`          | `books.read`                 | Metadata source comparison matrix (tier-grouped imported vs providers)                                                                        |
| DELETE                | `/books/:slug/metadata/:field`          | `books.write`                | Clear field override (unlock)                                                                                                                 |
| POST                  | `/books/:slug/metadata/fetch`           | `books.write`                | Enqueue provider metadata refresh job                                                                                                         |
| POST                  | `/books/:slug/metadata/reextract`       | `books.write`                | Re-extract imported file metadata and re-merge non-overridden fields                                                                          |
| GET/POST/DELETE       | `/books/:slug/relationships`            | `books.read` / `books.write` | Creative work relationships                                                                                                                   |
| GET/PUT               | `/books/:slug/favorite`                 | `books.read` / `books.write` | User favorite                                                                                                                                 |
| GET/PUT               | `/books/:slug/rating`                   | `books.read` / `books.write` | User rating                                                                                                                                   |
| GET/PUT               | `/books/:slug/progress`                 | `books.read` / `books.write` | Work-primary reading progress (derived); PUT requires `representationId`                                                                      |
| GET/PUT               | `/representations/:id/reading-progress` | `books.read` / `books.write` | Representation-scoped reading progress                                                                                                        |
| GET/PUT               | `/reading-progress`                     | `books.read` / `books.write` | Query or upsert by `representationId` or `workType`+`workId`                                                                                  |
| POST                  | `/representations/:id/reading-activity` | `books.write`                | Record atomic reading activity (session grouping server-side)                                                                                 |
| GET                   | `/reading-activity`                     | `books.read`                 | List reading activity                                                                                                                         |
| GET                   | `/reading-sessions`                     | `books.read`                 | List reading sessions                                                                                                                         |
| GET/PATCH             | `/reading-sessions/:id`                 | `books.read` / `books.write` | Session detail / end session                                                                                                                  |

See [READING-PROGRESS.md](READING-PROGRESS.md) for architecture and conflict rules.
| GET | `/books/:slug/history` | `books.read` | User history events |
| GET/POST/DELETE | `/books/:slug/bookmarks` | `books.read` / `books.write` | Reader bookmarks |
| GET/POST/PATCH/DELETE | `/books/:slug/annotations` | `books.read` / `books.write` | Reader annotations |
| GET | `/books/:slug/shelves` | `books.read` | Shelves containing this book |
| GET | `/representations/:id/publication/manifest` | `books.read` | EPUB Readium manifest |
| GET | `/representations/:id/publication/resource` | `files.stream` | EPUB resource (`?path=`) |
| GET | `/files/unassociated` | `storage.read` | Files not linked to representations |

### Physical book registration and lending

Wave C uses existing personal holding/copy services, global Books/WEM identity, and enabled metadata providers. No permission identifiers or migrations are added. See [PHYSICAL-MEDIA.md](./PHYSICAL-MEDIA.md) for payload limits and availability semantics.

| Method | Path | Permission | Behavior |
| --- | --- | --- | --- |
| POST | `/books/physical-registration/search` | `books.read` + `media.physical.manage` | Local ISBN/title/author candidates first; explicit `providers: true` uses enabled shared providers. No identity mutations. |
| GET | `/books/physical-registration/locations` | Same | Current user's location suggestions. |
| POST | `/books/physical-registration` | Same; additionally `media.reference.create` for `reference`, `books.write` for `newEdition` | Atomically creates a copy of an existing Work or new fileless reference; copy UUID prevents duplicate retries. 201 created / 200 replay. |
| GET/POST | `/books/:slug/physical-copies` | `books.read` / `media.physical.manage` | Owner's copies / add another copy. |
| GET/PATCH/DELETE | `/books/physical-copies/:copyId` | Owner + read/manage | Owner's copy attributes; active loans prevent deletion. |
| POST | `/books/physical-copies/:copyId/lend` | Owner + `media.physical.manage` | Borrower name, optional ISO `lentAt`, expected return and note. Concurrent checkout returns 409. |
| POST | `/books/physical-copies/:copyId/return` | Same | Close active loan and retain history. |
| GET | `/books/physical-copies/:copyId/loans` | Owner + `books.read` | Private loan history. |

New registration creates no digital files, representations or ingestion work. Digital upload separately requires `ingest.write`. The legacy holding mutation endpoints require `media.physical.manage` (their reads require `books.read`). `availability=physical-only` includes owned Works that also have digital copies; `physicalWithoutDigital=true` is the exclusive filter. All known media remains limited to the user's library memberships and holdings.

## Audiobooks endpoints

Audiobooks are a separate Work domain from Books. Listening progress uses the shared playback API (`/playback/progress`), not book-style `/progress` routes.

| Method          | Path                              | Permission                             | Description                                                                                                              |
| --------------- | --------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| GET             | `/audiobooks`                     | `audiobooks.read`                      | Paginated library audiobooks (`q`, `author`, `narrator`, `series`, `genre`, `favorite`, `view`, `sort`, `cursor`)        |
| POST            | `/audiobooks`                     | `audiobooks.write`                     | Create audiobook Work + default WEM shell                                                                                |
| GET             | `/audiobooks/authors`             | `audiobooks.read`                      | Authors in user's library                                                                                                |
| GET             | `/audiobooks/narrators`           | `audiobooks.read`                      | Narrators in user's library                                                                                              |
| GET             | `/audiobooks/series`              | `audiobooks.read`                      | All audiobook series                                                                                                     |
| POST            | `/audiobooks/import`              | `audiobooks.write`                     | Enqueue ingest for audio file IDs (`202`)                                                                                |
| GET             | `/audiobooks/:slug`               | `audiobooks.read`                      | Detail with WEM tree (manifestation ASIN, derived representation runtime) and user state                                 |
| PATCH           | `/audiobooks/:slug`               | `audiobooks.write`                     | Update canonical fields                                                                                                  |
| DELETE          | `/audiobooks/:slug`               | `audiobooks.write`                     | Delete audiobook Work                                                                                                    |
| POST            | `/audiobooks/:slug/membership`    | `audiobooks.write`                     | Ensure library membership                                                                                                |
| PUT             | `/audiobooks/:slug/authors`       | `audiobooks.write`                     | Replace authors                                                                                                          |
| PUT             | `/audiobooks/:slug/narrators`     | `audiobooks.write`                     | Replace narrators                                                                                                        |
| PUT             | `/audiobooks/:slug/genres`        | `audiobooks.write`                     | Replace genres                                                                                                           |
| PUT             | `/audiobooks/:slug/series`        | `audiobooks.write`                     | Set series membership                                                                                                    |
| PATCH           | `/audiobooks/:slug/metadata`      | `audiobooks.write`                     | Set field override (user metadata)                                                                                       |
| GET/POST/DELETE | `/audiobooks/:slug/relationships` | `audiobooks.read` / `audiobooks.write` | Related book Works (`related_edition`)                                                                                   |
| GET             | `/books/:slug/related`            | `books.read`                           | Bounded Related projection (`groups=semantic,people,series,representations`; default `semantic`; `limit` 1–50, `cursor`) |
| GET             | `/audiobooks/:slug/related`       | `audiobooks.read`                      | Bounded Related projection (`groups=semantic,people,series,representations`; default `semantic`; `limit` 1–50, `cursor`) |
| GET/PUT         | `/audiobooks/:slug/favorite`      | `audiobooks.read` / `audiobooks.write` | User favorite                                                                                                            |
| GET/PUT         | `/audiobooks/:slug/rating`        | `audiobooks.read` / `audiobooks.write` | User rating                                                                                                              |
| GET             | `/audiobooks/:slug/history`       | `audiobooks.read`                      | Listening history                                                                                                        |
| GET             | `/representations/:id/playback`   | `audiobooks.read`                      | Audio playback manifest (also used for other domains)                                                                    |

**Progress:** `GET/PUT /playback/progress?subjectType=audiobook&subjectId=...`

## Podcasts

| Method | Path                                            | Permission       | Description                                                     |
| ------ | ----------------------------------------------- | ---------------- | --------------------------------------------------------------- |
| GET    | `/podcasts`                                     | `podcasts.read`  | User's subscribed shows                                         |
| GET    | `/podcasts/discover`                            | `podcasts.read`  | Instance catalog (play without subscribe)                       |
| GET    | `/podcasts/continue-listening`                  | `podcasts.read`  | Episodes with in-progress playback                              |
| POST   | `/podcasts/subscribe-feed`                      | `podcasts.write` + `ingest.write` | Introduce a public or private feed and subscribe               |
| POST   | `/podcasts/subscribe`                           | `podcasts.write` + `ingest.write` | Legacy feed acquisition endpoint                                |
| POST   | `/podcasts/import`                              | `podcasts.write` + `ingest.write` | Import indexed podcast files                                    |
| POST   | `/podcasts/local`                               | `podcasts.write` + `ingest.write` | Create a feedless local show                                    |
| POST   | `/podcasts/opml/import`                         | `podcasts.write` + `ingest.write` | Introduce feed subscriptions from OPML                          |
| DELETE | `/podcasts/:slug/subscribe`                     | `podcasts.write` | Unsubscribe                                                     |
| GET    | `/podcasts/:slug`                               | `podcasts.read`  | Show detail + recent episodes                                   |
| GET    | `/podcasts/:slug/episodes`                      | `podcasts.read`  | Paginated episodes                                              |
| GET    | `/podcasts/:slug/episodes/:episodeSlug`         | `podcasts.read`  | Episode detail + `prepareStatus`                                |
| POST   | `/podcasts/:slug/episodes/:episodeSlug/prepare` | `podcasts.read`  | Ensure enclosure fetched; returns `representationId` when ready |

**Progress:** `GET/PUT /playback/progress?subjectType=podcast_episode&subjectId=...`

UI routes: `/audiobooks/podcasts`, `/audiobooks/podcasts/:slug`, `/audiobooks/podcasts/:slug/:episodeSlug`.

## Music

| Method  | Path                                     | Permission                   | Description                                                                             |
| ------- | ---------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------- |
| GET     | `/music/albums`                          | `music.read`                 | Paginated library albums (`q`, `artist`, `genre`, `favorite`, `view`, `sort`, `cursor`) |
| POST    | `/music/albums`                          | `music.write`                | Create album + library membership                                                       |
| GET     | `/music/artists`                         | `music.read`                 | Artists in user's library                                                               |
| GET     | `/music/genres`                          | `music.read`                 | Genres in user's library                                                                |
| POST    | `/music/albums/import`                   | `music.write`                | Enqueue ingest for audio file IDs (`202`)                                               |
| GET     | `/music/playlists`                       | `music.read`                 | User playlists                                                                          |
| GET, PUT | `/music/queue` | `music.read` | Read or replace the signed-in account’s queue. Send `X-Feylore-Expected-User-Id`. PUT accepts `{queue:{ids,index}}` with up to 500 ordered representation UUIDs and a zero-based index. Send `{queue:null}` to clear. |
| POST    | `/music/playlists`                       | `music.write`                | Create playlist                                                                         |
| GET     | `/music/playlists/:slug`                 | `music.read`                 | Playlist detail with tracks                                                             |
| PATCH   | `/music/playlists/:slug`                 | `music.write`                | Update playlist metadata                                                                |
| DELETE  | `/music/playlists/:slug`                 | `music.write`                | Delete playlist                                                                         |
| POST    | `/music/playlists/:slug/tracks`          | `music.write`                | Add track to playlist                                                                   |
| DELETE  | `/music/playlists/:slug/tracks/:trackId` | `music.write`                | Remove track from playlist                                                              |
| PUT     | `/music/playlists/:slug/reorder`         | `music.write`                | Reorder playlist tracks                                                                 |
| GET     | `/music/artists/:slug`                   | `music.read`                 | Artist detail with accessible albums                                                    |
| GET     | `/music/tracks/:trackId`                 | `music.read`                 | Track detail + user state                                                               |

Indexed imports (`POST /books/import`, `/audiobooks/import`, `/music/albums/import`) accept `{ fileIds: UUID[], targetLibraryId?: UUID }`. Omitted destinations use the configured module default; missing/disabled or module-incompatible destinations are rejected. The shared service verifies access to every File and an enabled watched source owned by the initiator and assigned to that destination before dispatching any item. Indexed Files do not establish filesystem authority by themselves. Sources without an owned watched registration must use ordinary authorized browser intake or explicit source registration. Actual processing, policy snapshots, grouping and publication run through the registered workers. Movie/TV indexed imports retain their required explicit destination and use the same service.
| GET     | `/music/albums/:slug`                    | `music.read`                 | Album detail with tracks and user state                                                 |
| PATCH   | `/music/albums/:slug`                    | `music.write`                | Update album metadata                                                                   |
| DELETE  | `/music/albums/:slug`                    | `music.write`                | Delete album                                                                            |
| POST    | `/music/albums/:slug/membership`         | `music.write`                | Ensure library membership                                                               |
| PUT     | `/music/albums/:slug/artists`            | `music.write`                | Replace album artists                                                                   |
| PUT     | `/music/albums/:slug/genres`             | `music.write`                | Replace album genres                                                                    |
| PATCH   | `/music/albums/:slug/metadata`           | `music.write`                | Set field override (user metadata)                                                      |
| GET/PUT | `/music/albums/:slug/favorite`           | `music.read` / `music.write` | User favorite                                                                           |
| GET     | `/music/albums/:slug/history`            | `music.read`                 | Listening history                                                                       |
| GET     | `/music/albums/:slug/playback`           | `music.read`                 | Track playback manifests for album                                                      |
| GET     | `/music/albums/:slug/tracks`             | `music.read`                 | Album track list                                                                        |
| POST    | `/music/albums/:slug/tracks`             | `music.write`                | Create track on album                                                                   |
| DELETE  | `/music/albums/:slug/tracks/:trackSlug`  | `music.write`                | Delete track                                                                            |

**Progress:** `GET/PUT /playback/progress?subjectType=track&subjectId=...`

UI routes: `/music`, `/music/albums/:slug`, `/music/artists/:slug`, `/music/tracks/:trackId`.

## Creative identity (People)

Shared canonical identity for authors, narrators, artists, cast/crew, and other creative entities. Entity type is `person` \| `group` \| `organization`. Global profile route is `/people/:slug`.

Author, narrator, and artist associations on books, audiobooks, and albums resolve names into canonical People entities and write `person_credits` (role-scoped, e.g. `author`, `narrator`, `artist`). Book/audiobook detail responses expose `peopleId` and `peopleSlug` per author/narrator for `/people/:slug` links. Contextual grids filter by role.

| Method            | Path                                          | Permission        | Description                                                                                                                           |
| ----------------- | --------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| GET               | `/people`                                     | `books.read`      | Paginated canonical entities (`page`, `size`, `sort`, `letter`, `entityType`)                                                         |
| GET               | `/people/:slug`                               | `books.read`      | Canonical profile (bio, photo, credits grouped by target type, relationships, provider identifiers)                                   |
| GET               | `/people/:slug/metadata/editor`               | `books.read`      | Person metadata editor payload (canonical field rows with values/provenance, enabled provider columns, links, identifiers, providers) |
| PATCH             | `/people/:slug/metadata`                      | `people.write`    | Set one canonical field, optionally adopting a provider value via `sourceKey` (locks the field)                                       |
| PATCH             | `/people/:slug/metadata/fields`               | `people.write`    | Bulk set of `{ fieldId, value }` entries (empty/null clears scoped fields)                                                            |
| PATCH             | `/people/:slug/metadata/lock`                 | `people.write`    | Lock or unlock a canonical field (`{ fieldId, lock }`)                                                                                |
| DELETE            | `/people/:slug/metadata/:field`               | `people.write`    | Unlock a field: clear override and provenance                                                                                         |
| POST              | `/people/:slug/metadata/fetch`                | `people.write`    | Enqueue evidence-only person metadata fetch (`202` returning `jobId`; existing active job is reused)                                  |
| POST              | `/people/:slug/photos/adopt`                  | `people.write`    | Download a portrait URL into managed storage (`{ url, sourceKey? }`)                                                                  |
| DELETE            | `/people/:slug/photos`                        | `people.write`    | Remove the managed portrait                                                                                                           |
| PATCH             | `/people/:slug/identity`                      | `people.write`    | Edit identity fields (name, sortName, alternateNames, bio, pronouns, personalUrl, birth/death dates and places)                       |
| GET               | `/people/:slug/links`                         | `books.read`      | List person links                                                                                                                     |
| POST/PATCH/DELETE | `/people/:slug/links[/:linkId]`               | `people.write`    | Add, update, or remove a person link                                                                                                  |
| POST/DELETE       | `/people/:slug/identifiers[/:provider]`       | `people.write`    | Add or remove a provider identifier (e.g. Wikidata QID)                                                                               |
| GET               | `/people/:slug/duplicates`                    | `books.read`      | Duplicate candidates (name/sort-name matching with credit counts)                                                                     |
| POST              | `/people/:slug/merge`                         | `people.write`    | Merge `duplicatePeopleId` into this person (credits, links, identifiers, metadata, provenance moved; source row deleted)              |
| DELETE            | `/people/:slug/credits/:targetType/:targetId` | `people.write`    | Remove a credit (optional `role` query param)                                                                                         |
| GET               | `/books/authors/people`                       | `books.read`      | Canonical entities with book `author` credits (ordered grid)                                                                          |
| GET               | `/audiobooks/authors/people`                  | `audiobooks.read` | Canonical entities with audiobook `author` credits                                                                                    |
| GET               | `/audiobooks/narrators/people`                | `audiobooks.read` | Canonical entities with audiobook `narrator` credits                                                                                  |
| GET               | `/music/artists/people`                       | `music.read`      | Canonical entities with album `artist` credits                                                                                        |
| GET               | `/movies/people/list`                         | `movies.read`     | Canonical entities with movie cast/crew credits                                                                                       |

UI routes: `/people`, `/people/:slug/edit`, `/people/:slug`, `/books/authors`, `/audiobooks/authors`, `/audiobooks/narrators`, `/music/artists/people`, `/movies/people/list` (the legacy `/books/authors/people`, `/audiobooks/narrators/people` URLs redirect to the rebuilt grids).

Responses are paginated `{ items, pagination, availableLetters }` with `PeopleEntityCard` items for grids, and a full `PeopleEntityProfile` for `/people/:slug`.

Person metadata editing follows the same interaction model as the Book metadata editor: current Feylore value, per-provider values, provenance, and per-field locks, with three states (stored in Feylore, fetched from provider, fetched-but-not-applied). Fetches are evidence-only — provider records never auto-merge into the person row. The fetch job type is `metadata.person.fetch` (`JOB_TYPES.PERSON_METADATA_FETCH`) and the first provider is Wikidata (auto-enabled, no configuration required).

## Movies

| Method           | Path                                        | Permission                     | Description                                                                   |
| ---------------- | ------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------- |
| GET              | `/movies`                                   | `movies.read`                  | Paginated library movies (`q`, `genre`, `favorite`, `view`, `sort`, `cursor`) |
| POST             | `/movies`                                   | `movies.write`                 | Create movie + library membership                                             |
| GET              | `/movies/genres`                            | `movies.read`                  | Genres in user's library                                                      |
| POST             | `/movies/import`                            | `movies.write`                 | Enqueue ingest for video file IDs (`202`)                                     |
| GET/POST         | `/movies/collections`                       | `movies.read` / `movies.write` | List or create collections                                                    |
| GET/PATCH/DELETE | `/movies/collections/:slug`                 | `movies.read` / `movies.write` | Collection detail CRUD                                                        |
| POST             | `/movies/collections/:slug/movies`          | `movies.write`                 | Add movie to collection                                                       |
| DELETE           | `/movies/collections/:slug/movies/:movieId` | `movies.write`                 | Remove movie from collection                                                  |
| PUT              | `/movies/collections/:slug/reorder`         | `movies.write`                 | Reorder movies in collection                                                  |
| GET              | `/movies/people/:slug`                      | `movies.read`                  | Person detail with filmography                                                |
| GET              | `/movies/:slug`                             | `movies.read`                  | Movie detail with representations and user state                              |
| PATCH            | `/movies/:slug`                             | `movies.write`                 | Update movie metadata                                                         |
| DELETE           | `/movies/:slug`                             | `movies.write`                 | Delete movie Work (representations removed; other movies unaffected)          |
| POST             | `/movies/:slug/membership`                  | `movies.write`                 | Ensure library membership                                                     |
| PUT              | `/movies/:slug/genres`                      | `movies.write`                 | Replace genres                                                                |
| PUT              | `/movies/:slug/credits`                     | `movies.write`                 | Replace cast/crew credits                                                     |
| PATCH            | `/movies/:slug/metadata`                    | `movies.write`                 | Set field override (user metadata)                                            |
| GET/PUT          | `/movies/:slug/favorite`                    | `movies.read` / `movies.write` | User favorite                                                                 |
| GET/PUT          | `/movies/:slug/rating`                      | `movies.read` / `movies.write` | User rating                                                                   |
| GET              | `/movies/:slug/playback`                    | `movies.read`                  | Playback manifest for primary video representation                            |

**Progress:** `GET/PUT /playback/progress?subjectType=movie&subjectId=...`

UI routes: `/movies`, `/movies/browse`, `/movies/:slug`, `/movies/collections/:slug`, `/movies/people/:slug`.

## TV

| Method           | Path                                               | Permission             | Description                                                                  |
| ---------------- | -------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------- |
| GET              | `/tv/shows`                                        | `tv.read`              | Paginated library shows (`q`, `genre`, `favorite`, `view`, `sort`, `cursor`) |
| POST             | `/tv/shows`                                        | `tv.write`             | Create show + library membership                                             |
| GET              | `/tv/genres`                                       | `tv.read`              | Genres in user's library                                                     |
| POST             | `/tv/import`                                       | `tv.write`             | Enqueue ingest for video file IDs (`202`)                                    |
| GET/PATCH/DELETE | `/tv/shows/:slug`                                  | `tv.read` / `tv.write` | Show detail CRUD                                                             |
| POST             | `/tv/shows/:slug/membership`                       | `tv.write`             | Ensure library membership                                                    |
| GET/PUT          | `/tv/shows/:slug/favorite`                         | `tv.read` / `tv.write` | Show favorite (not episode-level)                                            |
| GET/PUT          | `/tv/shows/:slug/rating`                           | `tv.read` / `tv.write` | Show rating (not episode-level)                                              |
| GET/POST         | `/tv/shows/:slug/seasons`                          | `tv.read` / `tv.write` | List or create seasons                                                       |
| GET              | `/tv/shows/:slug/s/:seasonNumber`                  | `tv.read`              | Season detail with episodes and progress                                     |
| GET              | `/tv/shows/:slug/s/:seasonNumber/e/:episodeNumber` | `tv.read`              | Episode detail (`sortOrder` query optional)                                  |
| GET              | `/tv/episodes/:id/playback`                        | `tv.read`              | Playback manifest for episode representation                                 |
| GET | `/tv/episodes/:id/next` | `tv.read` | Returns the next authorized episode manifest or null when no playable successor exists. |
| GET/POST         | `/tv/live/playlists`                               | `tv.read` / `tv.write` | List or create Live TV playlists                                             |
| POST             | `/tv/live/playlists/:id/sync`                      | `tv.write`             | Sync M3U playlist (`202`)                                                    |
| PUT | `/tv/live/channels/:id/favorite` | `tv.read` | Set your personal channel favorite using a boolean `favorite` field. List and detail return the current value. |
| GET              | `/tv/live/playlists/:id/channels`                  | `tv.read`              | Channels in playlist                                                         |
| GET              | `/tv/live/channels/:id`                            | `tv.read`              | Channel detail                                                               |
| GET              | `/tv/live/channels/:id/playback`                   | `tv.read`              | Live stream manifest (`sessionMode: persistent`)                             |

**Episode progress:** `GET/PUT /playback/progress?subjectType=tv_episode&subjectId=...` (shared playback API only).

UI routes: `/tv`, `/tv/browse`, `/tv/shows/:slug`, `/tv/shows/:slug/s/:season`, `/tv/shows/:slug/s/:season/e/:episode`, `/tv/live`, `/tv/live/:channelId`.

## File streaming contract

Authorization occurs **before** opening the underlying file. Errors never expose filesystem paths.

### HEAD `/files/:id/content`

Returns headers only after authorization: `Content-Type`, `Content-Length`, `Accept-Ranges: bytes`, `ETag`.

### GET `/files/:id/content`

- Full body: `200 OK` with `Content-Length`, `Content-Type`, `Accept-Ranges`, `ETag`
- Range: client sends `Range: bytes=start-end`
  - Valid: `206 Partial Content` with `Content-Range: bytes start-end/total`
  - Invalid: `416 Range Not Satisfiable`
- Conditional: `If-None-Match` / `If-Modified-Since` → `304 Not Modified` when applicable

`Content-Type` from server-detected type, not client-provided.

## Processing administration

Per-module ingest policy is stored in `system_settings` under `processing.policies`. Policy is keyed by `ProcessingModuleId`: `books`, `comics`, `movies`, `tv`, `audiobooks`, `podcasts`, `music`.

Each `ModuleProcessingPolicy` includes:

- `metadataProcessingEnabled`
- `titleTemplate` / `pathTemplate` (separate title vs folder templates)
- `fileOperations`: `renameFiles`, `organizeIntoLibrary`
- `conversion`: `enabled`, `target` (`epub-3.3` for books only; comics default to disabled)
- `readAlong`: books only (`enabled`)
- `originalRetention`: `enabled`, `archiveFormat` (`tar.gz`), `archiveDestinationIntent` (`originals` | `archive`)

Destination mounts are resolved from storage intent (not stored as `storageLocationId` in policy).

| Method | Path                                     | Permission              |
| ------ | ---------------------------------------- | ----------------------- |
| GET    | `/processing/modules`                    | `system.settings.read`  |
| GET    | `/processing/policies`                   | `system.settings.read`  |
| GET    | `/processing/policies/:moduleId/preview` | `system.settings.read`  |
| PATCH  | `/processing/policies/:moduleId`         | `system.settings.write` |

`GET /processing/policies` and `GET /processing/modules` return enabled modules with resolved destination, capabilities, and effective policy.

## Background jobs

Enqueue: `POST` → `202 Accepted` with `{ "data": { "jobId": "..." } }`.

Poll: `GET /jobs/:id`.

Cancel: `POST /jobs/:id/cancel` (queued or cooperative running cancel).

## Home

`GET /home` returns a single aggregated feed for the authenticated user. Section limits are enforced server-side (continue rails: 12 each; recently added/finished/favorites: 12; activity: 8; shelves: 6). Empty sections return `[]`.

### Home layout

Per-user widget layout is stored under `user_preferences.settings_json.homeLayout` using atomic key-scoped JSONB writes (unrelated preference keys are preserved).

| Method | Behavior |
| --- | --- |
| `GET /home/layout` | Returns a usable layout plus `source` (`server` \| `default` \| `incompatible`) and `storage` (`absent` \| `valid` \| `incompatible`). Absent and incompatible keys yield the application default for display; incompatible values are preserved until replace or reset. |
| `PUT /home/layout` | Body `{ layout, mode?: "replace" \| "create-only" }`. Default `replace` upserts the key. `create-only` sets the key only when absent and returns `{ created, storage, source, layout }` (on conflict, returns the existing layout without overwriting). |
| `DELETE /home/layout` | Removes the preference key and returns the application default with `storage: "absent"`. |

Response shape (`HomeResponse`):

```json
{
  "data": {
    "isEmpty": false,
    "sections": {
      "continueReading": [],
      "continueListening": [],
      "recentlyPlayedMusic": [],
      "recentlyAddedAlbums": [],
      "recentlyAdded": [{ "domain": "book", "item": {} }],
      "recentlyFinished": [],
      "favorites": [],
      "recentActivity": [],
      "shelves": [{ "shelf": {}, "coverFileIds": [], "itemCount": 0 }],
      "shortcuts": [{ "key": "search", "href": "/search" }],
      "recommendations": []
    }
  }
}
```

`isEmpty` is `true` only when no meaningful library/activity state exists across content sections (not merely zero memberships). Public shelves owned by other users do not prevent the welcome state; only the current user's own shelves count toward `isEmpty`. `recommendations` is reserved for a future provider and is always `[]` in V1.

## Book ratings and reviews

The five-step modal uses `GET /books/:slug/review/config` and `GET /books/:slug/review`. Both require Books read permission and access to the book. Configuration reports external account authorization for the current user.

`PUT /books/:slug/review` saves a draft with optional `coreValues`, `genreValues`, `trajectory`, `recommendation`, `finalRating`, `summary`, and `review`. Omitted fields retain their values; explicit `null` clears nullable fields. `finalRating` is nullable in drafts and uses the existing 1–10 rating range. Draft saving recalculates `suggestedRating` without replacing `finalRating` and sets status to `draft`, including when editing a previously completed review.

`PUT /books/:slug/review/finalize` explicitly completes the review with a final rating. `POST /books/:slug/review/external/:providerKey` is a separate, explicit operation requiring a completed review and the user's configured provider connection. `DELETE /books/:slug/review` removes the review. These mutations require Books write permission and access to the book. Saving or navigating the modal never implicitly posts externally.

## Activity feed

`GET /activity` returns the authenticated user's events. Cursor pagination: `?cursor=<ISO8601>&limit=50` (max 100). Response includes `page.nextCursor` when more results exist.

## Notifications

All notification endpoints require `notifications.read.own` (all roles except none). `POST /admin/notifications` requires `notifications.send` (admin only). Full design: [NOTIFICATIONS.md](NOTIFICATIONS.md).

`GET /notifications?cursor=&limit=&type=` returns the authenticated user's notifications, most recent first. `type` filters by a stable notification type key (e.g. `club.mention`). Cursor pagination uses ISO 8601 `createdAt`; `page.nextCursor` is present when more results exist.

`GET /notifications/unread-count` returns `{ data: { count } }`.

`POST /notifications/:id/read` marks a notification read (and seen). `POST /notifications/:id/seen` marks it seen. Both 404 when the notification does not belong to the user. `POST /notifications/read-all` marks all notifications read and returns `{ data: { updated } }`.

`GET /settings/notifications` returns notification settings: `{ data: { preferences: [{ type, category, enabled, emailEnabled }], paused, emailAvailable } }`. `enabled` is the In-app toggle; `emailEnabled` opts a type into email delivery and defaults to false; `emailAvailable` reports whether the server's SMTP channel is configured (server capability, not user state). `paused` is the global delivery pause. `PATCH /settings/notifications` accepts a partial body — `{ preferences: [{ type, enabled?, emailEnabled? }] }`, `{ paused: boolean }`, or both. Each preference item must set at least one of `enabled`/`emailEnabled`; the whole body must set at least one of `preferences`/`paused`; unknown types are rejected. Returns the same `{ data: { preferences, paused, emailAvailable } }` shape.

`POST /admin/notifications` publishes a system announcement. Body: `{ title, body?, target: "admins" | "users" }`. `admins` delivers to users with administrator access; `users` delivers to every user.

Notification emails are sent asynchronously through the `notification.email` pg-boss job (`POST /admin/notifications` and other sources enqueue only when the recipient has `emailEnabled` for the type and `SMTP_*` is configured).

## Achievements

Definition management has no HTTP surface by design: definitions are created through the owning feature (Goals own their `completed` achievement today; Challenges and Clubs can register their own sources later). Full design: [ACHIEVEMENTS.md](ACHIEVEMENTS.md).

When the Achievements feature module is disabled, every endpoint below returns 404 and profile surfaces hide the section; stored definitions and grants are retained.

`GET /achievements/me?limit=&offset=` returns the authenticated user's earned achievements, oldest first, with `{ data: { items, total } }`. `GET /achievements/me/recent?limit=` (default 10, max 100) returns newest first for compact surfaces. `GET /achievements/me/count` returns `{ data: { count } }`. `GET /achievements/me/definitions/:definitionId` returns the user's grant of one definition, or 404 when unearned.

Profile surfaces: `GET /profiles/:username/achievements?limit=&offset=`, `GET /profiles/:username/achievements/recent?limit=`, `GET /profiles/:username/achievements/count`, and `GET /profiles/:username/achievements/definitions/:definitionId`. All require the viewer to see the target profile (private profiles 404); grants whose source is not visible to the viewer (e.g. a private goal, or a private club once Clubs own achievements) are excluded from lists, counts, and single-grant lookups. The viewer profile view (`GET /profiles/:username/full`) includes `recentAchievements` (up to 6, source-visibility filtered; `[]` when the module is disabled).

## Search

`GET /search?q=...&types=book&cursor=...` returns entity matches. Book results include `slug` and `href` for navigation. Audiobook results use `href: /audiobooks/{slug}`. Music results use `href: /music/albums/{slug}`, `/music/artists/{slug}`, or `/music/tracks/{trackId}`.

## Clubs revision foundation

The incremental Club Read and Selection Round endpoints, authorization rules, migration behavior and current implementation boundary are documented in [CLUBS-REVISION-IMPLEMENTATION.md](CLUBS-REVISION-IMPLEMENTATION.md). Existing Club endpoints remain available during migration.

Clubs reading surfaces: GET `/clubs/:id/library`, GET `/clubs/:id/reads/:readId/experience`, POST `/clubs/:id/reads/:readId/check-in` (`{checkedIn:boolean}`). See [Clubs implementation checkpoint](CLUBS-REVISION-IMPLEMENTATION.md).

Club administration: PATCH `/clubs/:id/defaults` (owner or delegated moderator) persists reading duration and future Selection Round defaults; GET `/clubs/:id` includes those defaults only for administrators. GET `/upcoming` returns a domain-neutral dated-event shape, currently populated by authorized Club events for the global Upcoming section. `POST /clubs/:id/schedules` accepts `eventKind: "final_discussion"` for a one-time schedule linked to a Club Read; other occurrences remain check-ins. New Selection Round creation copies the then-current defaults, and the worker sweeps persisted deadlines after restart.

Clubs Discussions: GET `/clubs/:id/topics/index?clubReadId=...&cursor=...&quoteCursor=...&unread=true` returns bounded structural groups (50 topic summaries) and shared passages (20), with independent `nextCursor` and `nextPassageCursor`. Without a read ID it includes General and the active read. POST `/clubs/:id/topics` accepts optional `clubReadId`, structural `mediaLocation`, `sourceAnnotationId`, `sharedQuoteId` or canonical `readerLocator`; the authenticated member owns the new discussion. POST `/clubs/:id/quotes` accepts explicit owned annotation or manual text, optional read/location and canonical reader locator. DELETE `/clubs/:id/quotes/:quoteId` unshares without changing the source Journal or deleting linked discussions. All content routes project protected text on the server. See [the implementation checkpoint](CLUBS-REVISION-IMPLEMENTATION.md) for exact rules and snapshot lifecycle.


### Ingestion reports

[Publication reporting](INGESTION-REPORTING.md#authorized-reports-and-export) documents the owned batch/item report, bounded stage history, JSON/CSV page export, authorized destination discovery and bounded exception acknowledgement endpoints. Existing item and batch operations now enforce submitting-user ownership in addition to ingest permissions. Export excludes paths, credentials and raw checkpoints; other users, including administrators, cannot read a private intake by ID.


## Task administration

`/task-platform` exposes registered definitions, versioned settings, schedules, history, durable attempt diagnostics, workers, preset preview/edit/apply and bounded diagnostic export. Schedule creation uses POST `/task-platform/schedules`; edits use PUT `/task-platform/schedules/:id` with revision. Preview is POST `/task-platform/schedules/preview`; run now is POST `/task-platform/schedules/:id/run`. Manual definition dispatch is POST `/task-platform/definitions/:task/run` with validated payload/configuration. Controls are POST `/task-platform/executions/:id/control` with action `pause`, `resume`, `stop` or `cancel`; results acknowledge acceptance and a reason, including queued-only cancellation restrictions.

List queries support task, cursor and limit (1-100); history additionally supports status/run and failures, diagnostics supports run/failures. Exports contain one bounded redacted attempt page and a next cursor. Writes use current permissions, task eligibility and optimistic revisions. See [scheduling contracts and time semantics](TASK-SCHEDULING-IMPLEMENTATION.md).

Wave C adds history filtering by `parent`, delivery identity, retry eligibility/time and child links, plus effective schedule availability/overlap and previous retained outcome/duration. `GET /task-platform/observations` returns a cached, timestamped observation with explicit historical sample/window limits and unavailable metrics.

`GET /task-platform/operational-logs` accepts `severity`, `component`, `since`, `until`, `run`, UUID `cursor` and `limit` (1–100). `/operational-logs/export` returns one redacted page with continuation metadata and `private, no-store`; `/operational-logs/retention` supports GET/PUT for validated `days` and `maxRows`. Existing `/task-platform/logs` and `/export` continue to expose durable attempts, independently of operational retention. [Semantics, authorization and storage bounds](ADMINISTRATION-WAVE-C.md).

`GET /admin/plugins` projects registered bundled capabilities; `GET /admin/plugins/:id/impact` returns a preview token; PUT `/admin/plugins/:id` accepts `{enabled, token}` and rejects stale previews, unknown implementations and mandatory-gate disablement. Provider/stage/task settings retain their existing owners. There is no executable upload/install endpoint.

`GET /admin/integration-catalog` projects registered implemented account operations without personal credentials; PUT `/:key` changes existing instance availability through Ratings settings. `GET /account/connections` returns only the authenticated user's connection state. Existing `/reviews/external/credentials` POST and `/:providerKey` DELETE remain the personal credential operations. Ingestion retries reject an item while a live execution owner is still draining and reject duplicate concurrent retries; grouped intake continues to use its owning group retry operation.

## Shared maintenance APIs

`GET/PUT /api/v1/task-platform/maintenance/policy` reads/saves revisioned policy; `GET .../backups` lists bounded creation/verification receipts; `GET .../reports/:id` and `.../reports/:id/export` return authorized bounded maintenance reports. Lists accept existing limit/cursor contracts (max 100); exports page explicitly. Public data excludes storage paths, credentials and raw errors. See [contracts and operations](MAINTENANCE-IMPLEMENTATION.md).

## Wave A administration contracts

Module changes use POST `/api/v1/admin/system/modules/preview` followed by PATCH `/api/v1/admin/system/modules` with the reviewed token; auto-save is superseded. Mount GET `/storage/locations/:id/detail`, GET `.../impact` and DELETE `.../:id` expose authorized impact-guarded registration removal. Mount edits accept `revision`. General and module-policy reads expose content tokens; updates accept `expectedToken`. GET/PUT `/admin/system/timezone` use the task-platform revision. PUT `/ingest/upload-limits` changes only the persisted browser file-count policy. [Full ownership and behavior](ADMINISTRATION-WAVE-A.md).


## Wave D administration endpoints

All paths below use `/api/v1`; [authorization and safety details](AUTHORIZATION.md#wave-d-account-and-role-administration) remain authoritative.

| Endpoint | Public contract |
| --- | --- |
| `GET /users` | `q`, `status`, `role`, UUID `cursor`, `limit` (1–100); `{data,nextCursor}`. Existing personal `/users/search` is unchanged. |
| `GET /users/:id` | Safe account summary, effectivePermissions, hasPassword, oidcIdentityCount, concurrency token. |
| `GET /users/:id/impact` | Deletion-blocked boolean and preserve/disable policy; no private content. |
| `GET /users/role-options` | Grantable role names/descriptions for authorized role assignment; no catalog-administration grant. |
| `PATCH /users/:id`, `POST /users/:id/disable`, `PUT /users/:id/roles`, `DELETE /users/:id` | Existing lifecycle contracts plus optional current account token; delete still requires confirm=true. |
| `POST /roles` | Validated custom name, nullable description and existing permission keys; cloning submits a copied document. |
| `GET /roles/:name/impact` | Current token, assignedUsers, builtIn. |
| `PUT /roles/:name/permissions` | Existing permissions array plus optional current role token. |
| `DELETE /roles/:name` | Current token and confirm=true; unused custom roles only. |
| `GET /audit`, `GET /audit/export` | actor UUID, exact action/resource/outcome, ISO UTC since/until, UUID cursor, limit 1–100; `{data,nextCursor}`. Export includes continuation header and redacted page only. |
| `GET /admin/system/version` | Shared installed build identity; source/development and unknown fields are explicit. |
| `GET /admin/system/updates` | Installed build, effective revisioned settings and retained check observation. |
| `PUT /admin/system/updates` | Current revision/token, stable/prerelease, notifications, scheduleEnabled, scheduleTrigger, cron/timezone and optional intervalMinutes. Uses shared schedule validation and returns current settings. |
| `POST /admin/system/updates/check` | HTTP 202 with shared durable run ID, including coalesced pending instance check. |

Stale tokens return 409. Authorization/privilege ceilings are authoritative even when older clients omit optional access-edit tokens. Update settings require their current token. Security audit and access responses are private/no-store; ordinary operational log retention cannot erase security audit. Release check failure details are safe classifications, never raw upstream bodies.

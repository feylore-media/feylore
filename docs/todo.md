# Feylore — V1 Development Backlog



**Updated:** 2026-12-26



**Development version:** 0.1.2 (last reported)  

**Product authority:** [V1-SCOPE.md](./V1-SCOPE.md) · **Design:** [DESIGN-SYSTEM.md](./DESIGN-SYSTEM.md)  

**Future:** [todo_v2.md](./todo_v2.md) · **Technical deferrals:** [deffered_scopes.md](./deffered_scopes.md)



V1 is not yet a working end-to-end product. Reader implementation is outstanding. This backlog combines implementation, defect repair and acceptance verification; unchecked does not mean absent code. Existing checked tasks below are historical reported completions, not fresh verification. No release dates are assigned. Reconcile with the repository and feature specifications before implementation.

### Comics maturity cycle — in progress

The approved Comics cycle is tracked in [COMICS-MATURITY-TRACKER.md](audit/COMICS-MATURITY-TRACKER.md) and [CAPABILITY-MATRIX.md](audit/CAPABILITY-MATRIX.md). Dedicated Works, ComicInfo extraction/export, numbering, membership-scoped catalog and initial UI, physical holdings, wishlist/ownership gaps, page delivery/corrections, shared ReaderSession, downloads, shared reading state, and derived collected-edition coverage have partial implementation. Image/PDF scrolling and global/series/publication reader preference inheritance now have focused coverage. Shared subscriptions, provider discovery, standalone pull-list views, reversible archive write-back/conversion, full coverage/order integration, OPDS, and acceptance remain open. No wave is accepted yet; complete Waves A–F and stop before TTRPG.



### UI 1.0 stabilization checkpoint — 2026-12-14



The numbered UI foundation and source adoption Waves A?E are substantially implemented. Do not restart general UI migration. Authenticated production runtime acceptance has begun; exact commands, evidence and remaining route/theme/playback/scale checks are in [UI-1.0-ACCEPTANCE.md](./UI-1.0-ACCEPTANCE.md). An isolated Docker PostgreSQL environment and built production app now work. Focused Music/Podcast API pagination tests pass (9 tests, 0 skipped), and authenticated album/artist plus Home captures exist. Home responsive correction is provisionally accepted; final Home acceptance is deferred. One local audiobook playback succeeds; Music/Podcast playback and large-library benchmarks remain open. Preserve all unchecked Wave A functional/accessibility checks and subsequent domain acceptance below.



Current module maturity roadmap order (2026-12-29):
1–6. Core Platform, Comics, Music, Podcasts, Movies, Television (prior cycles).
7. TTRPG — Deferred as an independent media domain (future support retained via Books publication metadata, specialized metadata parsers, System-associated Shelves, Campaign Clubs, and eventual Esiana integration; no destructive removal or schema drops).
8. Books — Active joint maturity & acceptance cycle ([BOOKS-MATURITY-TRACKER.md](audit/BOOKS-MATURITY-TRACKER.md)).
9. Audiobooks — Active joint maturity & acceptance cycle ([AUDIOBOOKS-MATURITY-TRACKER.md](audit/AUDIOBOOKS-MATURITY-TRACKER.md)).
10. People
11. Shelves
12. Universes
13. Clubs
14. Journal — Accepted (`2d2a0f6b`).
15. Social — Accepted (Wave S7 UX refinement & acceptance): email-first auth, display names + hidden 4-digit discriminators (shown only for collision disambiguation or account settings), deterministic `/u/:handle` resolution, directional following & mutual friendships, layered presence & expiring custom status, direct & group messaging with polls/reactions/replies/spoilers/expansion to Clubs, shared comments replacing Guestbook, resolved recommendations & unified invitations, contextual `WorkSocialContextSection` across all 7 media detail pages, and `clubs-revision-api` regression fixes.
16. Profiles — Verified & Accepted (Module 16 Final Experience & Acceptance: 24-widget catalog reconciled, raw `customCss` retired in migration `0033` and replaced with structured profile themes/avatar frames/background patterns/reset controls, Guestbook retired into shared `SocialCommentService`, `featured-friends` Top 8, visitor-initiated `soundtrack` without autoplay, `custom-note`, `journal-highlights` & multi-domain Comics/Podcasts integration, canonical `user_stat_facts` summary, privacy-filtered Shared Interests & Media Preferences, Social recommendation concurrency & target resolution verified, `65/65` PG16 integration tests, `799/799` unit tests, and 5-persona authenticated Blossom/Dark/Light responsive browser acceptance with `37 ms` p95 `/full` API latency; see [PROFILES.md](PROFILES.md) and [todo_identity_profiles_settings.md](todo_identity_profiles_settings.md)).

**Deferred Application-Wide UI Refinement Pass (recorded at Module 15 Social closeout):**
- Address broader visual polish concerns across the application in a dedicated UI refinement pass rather than ad-hoc module changes: visual flatness, insufficient surface hierarchy, boxy controls, typography scale/contrast, depth/elevation, and micro-interaction polish.

Historical UI 1.0 module order (2026-12-14): Books/Audiobooks, Music/Podcasts, Movies/TV, Shelves/Universes/TTRPG, personal/social, Settings/Administration, then Home. The Home density control is retired; grid scale is deferred. Keep all earlier Wave A validation gaps open until demonstrated.



The browser script was narrowed to a production-built shell/Home smoke; it is not the Wave A–E acceptance suite. `/dev/ui` and isolated browser fixtures remain component verification only. Source-level scalability risks remain in this backlog's **Cross-domain collection scalability** section and are not measured performance results. Missing V1 behavior remains with owning feature sections; UI 1.0 does not close the reader/Media Overlay/TTS, personal Journal, Photos, or admin dashboard/status gaps.



## Administration milestone and next functional handoff



[Administration architecture](ADMINISTRATION.md), [stable administration backlog](todo_admin.md) and [Wave D evidence](ADMINISTRATION-WAVE-D.md) now reconcile ADMIN-00 through ADMIN-17 individually. Supported access, security audit and informational updates join Waves A–C. The [consolidated functional handoff](ADMINISTRATION-WAVE-D.md#remaining-functional-handoff) lists ingestion/metadata/task gaps separately from performance, compatibility, image/distribution and release acceptance. Music-import HTTP 403 is corrected through owned indexed intake; Linux backup/verification/restore passes, while native Windows backup remains a documented platform limitation. Dashboard/Status remain intentional placeholders. Consolidated functional verification now uses fresh per-file databases and the normal full test selection; actual results and limits are recorded in INGESTION-CROSS-MODULE.md. Large-library optimization and unrelated feature work remain outside this milestone.



## 1. Release priorities



- [ ] Establish a real Books vertical slice: install → import or catalog physical book → browse/search → open EPUB → read → resume → history.
  - [ ] **Outstanding Platform Defect (Next Cycle):** Global IP rate limit (`200 req/min` in `src/server/http/app.ts`) triggers `429 Too Many Requests` on bootstrap endpoints (`/api/v1/auth/me`, `/api/v1/instance`, `/api/v1/presence/*`) during rapid authenticated navigation or full-page reloads from a single IP; separate authenticated/bootstrap read traffic from unauthenticated/mutation rate limits (`ADR-06`).
  - [ ] Reader CSP security review (`NODE_ENV=production`): `productionContentSecurityPolicy` (`script-src 'self'` / `base-uri 'self'`) currently blocks Readium Web's `blob:` navigator script inside `readium-navigator-iframe`, keeping `/read/book/:slug` on `"Opening book..."` in production builds; design a scoped sandbox/origin strategy without weakening application-wide `script-src 'self'`.
  - [ ] User-facing documentation updates in the separate documentation repository (Files & Editions, edition bibliographic inheritance, representation lifecycle, Series & Release Tracking, History analytics).

- [ ] Complete shared pipeline, reader, account fixes and operational visibility before treating UI polish as release readiness.

- [ ] Complete remaining media, organization, social and administration workflows; run production-style validation.

- [ ] Resolve scope decisions recorded below and update V1-SCOPE.md before implementing disputed changes.



## 2. Existing active initiatives — 0.1.2



### 2.1 Repository maintenance



- [x] Adopt revised agent and design guidance; reconcile competing references.

- [x] Reconcile active documentation references and distinguish implementation from verification.

- [x] Review CI, nightly and stable release workflows; eliminate redundant validation and obsolete preview paths.

- [ ] Ensure isolated test databases and no temporary test exclusions.

- [ ] Eliminate database fallbacks and silent database-unavailable skips in automated validation; many tests use `DATABASE_URL` or default local databases, and `vitest.config.ts` aliases test URLs to it. Require explicit disposable test databases, deterministic fixtures and cleanup; verify full-suite coverage.

- [x] Preserve mandatory release validation, multi-architecture distribution and installation assets in workflow definitions.

- [x] Update draft release notes with implemented deployment, migration and demo seed work.



### 2.2 Lightweight Intake & Processing (Closed — 2026-12-24)

The legacy 10-stage mandatory ingestion pipeline (`IngestPipelineService`, 10 legacy tables, `CapabilityRegistry`, and `todo_ingestion.md`) has been retired and replaced by lightweight intake (`src/server/modules/intake/`), domain-owned registration (`*/registration.ts`), independent optional processing (`src/server/modules/media-processing/`), consolidated pre-release baseline migrations, and `ADR-05` idle worker optimization. See [INGESTION-CLEANUP-TRACKER.md](./audit/INGESTION-CLEANUP-TRACKER.md) for final benchmarks, test dispositions, and verified acceptance evidence.

- [x] Retire mandatory 10-stage ingestion pipeline and replace with lightweight intake + domain-owned registration (`ADR-04`).
- [x] Separate optional metadata enrichment, conversion, alignment, and organization operations from registration.
- [x] Optimize idle server/worker DB churn (`ADR-05`, `< 1 tx/s` sustained idle) and consolidate pre-release baseline migrations (`ADR-11`).
- [x] Consolidate and reduce ingestion test portfolio (`ADR-10`) and verify 100-EPUB + 10,000-file workloads.
- [ ] Complete remaining Tasks & Jobs platform requirements (`todo_tasks.md`) as part of upcoming module maturity cycles.



**Discovery and identification**



- [ ] Define a shared ingest lifecycle and durable state contract using existing ingest records where appropriate.

- [ ] Unify watched roots, browser uploads and manual import entry points.

- [ ] Keep in-place library scanning distinct from ingestion; scans must not create ingest items or move source files.

- [ ] Identify supported file types, classify media and group related files/directories.

- [ ] Handle incomplete transfers, repeated discovery, unsupported files and ambiguous classification.

- [ ] Define domain processor capabilities and supported formats; document actual support by media type.



**Metadata and decisions**



- [ ] Extract embedded and path-derived metadata with provenance.

- [ ] Match existing Works and provider candidates; preserve canonical metadata and user overrides.

- [ ] Define confidence and manual-review behavior without inventing certainty.

- [ ] Detect duplicate files, representations and candidate Works without conflating their identities.

- [ ] Provide explicit duplicate resolution and destination selection.

- [ ] Define per-media processing policies and safe defaults.



**Processing and commit**



- [ ] Establish configurable logical stages and domain-specific processing hooks.

- [ ] Support optional conversion/normalization, including existing EPUB behavior.

- [ ] Provide naming and organization templates with safe path resolution.

  Functional organization/storage/retention milestone implemented with targeted worker and administration evidence. See [owning requirements and remaining acceptance](INGESTION-STORAGE-POLICIES.md).

- [ ] Implement or verify copy → verify → commit → retire-source behavior; never remove source data before successful commit.

- [ ] Preserve read-only/external storage and existing user organization.

- [ ] Make retries idempotent; recover interrupted processing and prevent duplicate file-location records.

- [ ] Define cancellation, retry and reprocessing semantics, including partial failures.

- [ ] Trigger artwork, indexing and relevant events after successful commit.



**Operational UI**



- [ ] Provide an ingest queue with meaningful stage, status and progress information.

- [ ] Provide needs-attention review, candidate selection and duplicate resolution.

- [ ] Provide actionable failure details, retry and appropriate bulk actions.

- [ ] Expose ingest roots, processing policies and organization settings in administration.

- [ ] Separate user-facing ingest activity from low-level job diagnostics.

- [ ] Verify authorization, upload safety, filesystem boundaries and recovery behavior.



**First-pass boundary:** prioritize a reliable shared lifecycle and end-to-end Books workflow. Extend other existing processors through the same contracts where feasible; do not claim full media coverage without verification. Full cross-domain format coverage remains V1 follow-up. No arbitrary executable pipeline plugins in this pass.



### 2.3 UI 1.0 — shared interface foundation



Follow DESIGN-SYSTEM.md. Improve existing interfaces incrementally rather than replacing the entire frontend.



Numbered foundation waves 0–6 are established implementation work. Lettered domain waves are application adoption and regression-validation passes; do not rebuild the foundation. Current implementation and adoption dispositions are recorded in [UI-1.0-RECONCILIATION.md](./UI-1.0-RECONCILIATION.md). Capture browsing, detail, settings and administration references immediately before their respective migrations.



Established UI 1.0 foundations: React Aria Components, Radix Colors, Feylore semantic tokens and theme registry, Solar, Fonts 1.0, CSS Modules, Feylore Motion Registry, React Grid Layout behind the Feylore Widget Registry/layout contract, advanced shared components, `/dev/ui`, server-backed account-scoped Home layout persistence, and incremental TanStack Query / TanStack Virtual adoption described in [UI-1.0-RECONCILIATION.md](./UI-1.0-RECONCILIATION.md). Do not introduce Tailwind, Radix Themes, React Spectrum, Storybook or a competing animation library. Themes 1.0 (~10 themes, admin install, plugins) and individual feature widgets (§2.5) remain separately tracked.



- [x] Document the initial cross-frontend component and CSS inventory, reconciliation alternatives, and UI 1.0.1–1.0.9 roadmap.

- [x] Approve design direction and reconcile DESIGN-SYSTEM.md, including the multi-theme architectural direction.

- [x] Approve React Aria, Radix Colors, Motion Registry and React Grid Layout direction; formalize stack, semantic color families, advanced kit responsibilities, widget ownership split and Product Character amendments in DESIGN-SYSTEM.md, UI-1.0-RECONCILIATION.md and this backlog (Wave 0).

- [x] Establish `/dev/ui` as the development gallery surface; expand it rather than introducing Storybook.

- [x] Wave 1 foundation: dependency audit, bundle baseline, add React Aria Components and Radix Colors, evaluate React Grid Layout go/no-go (**GO**, `react-grid-layout@2.4.0`), define kit/motion/widget ownership boundaries; remove unused Radix packages after confirmation.

- [x] Wave 2 visual foundations: map Radix palettes to semantic roles; status/indicator kit; motion registry and login particle generalization; theme-aware widget surface chrome; expand `/dev/ui` (including motion).

- [x] Wave 3 interactive primitives: Aria-backed Button/SearchField/Checkbox/Switch; Dialog migrated off Radix; FormField/FormSection/RepeatableField/NumberField; Menu/Popover/Tooltip; widget edit toolbar/config; `/dev/ui` expanded.

- [x] Wave 4 media collections and Home: Home RGL widget board with edit/save/cancel/reset, local persistence, density control, and representative native widgets; existing shelf DnD and virtualization retained.

- [x] Wave 5 advanced and secondary: accessible DataTable (core); comparison and complex form patterns; reuse widget foundation on Stats; admin/settings migration.

- [x] Wave 6 acceptance: stabilize theme/motion/layout contracts with explicit diagnostics; cross-theme a11y/perf; login personality after motion extraction; UI 1.0.9 closeout (checklist in UI-1.0-RECONCILIATION.md; remaining AT/visual deep audit and Themes 1.0 remain separate).

- [x] UI 1.0 final closeout: server-backed per-user Home layout with local migration/validation/reset; lazy HomeWidgetBoard/DataTable/UiPreview; bundle re-measure (485.38 kB gzip main vs 461.91 baseline); docs reconciled. Live authenticated browser/AT/large-library runs remain opt-in via `scripts/verify-ui10-acceptance.mjs` when an isolated instance is available.

- [x] UI 1.0 PR architecture corrections: atomic `settings_json` key writers; account-scoped Home layout cache/migration; create-only migration + incompatible preservation; browser-cache failures separated from server success.

- [x] Reconcile current UI 1.0 capabilities with historical Wave 0 stack statements; classify adoption guidance and record the current TanStack Query/Virtual boundaries.

- [x] Preference cache consistency: account-scoped `feylore-theme` / visual theme caches; instance defaults when logged out; device OS/reduced-motion preserved; Postgres atomicity + home-layout API validation on disposable PG16 (12 passed); appearance-cache unit tests.

- [x] PR #62 CodeRabbit follow-up: WidgetGrid drag handle + commit-on-drag/resize-stop; Button native onClick path; Dialog asChild single-fire; widget vertical overflow; acceptance auth/theme waits; density/a11y/form quick wins.

- [ ] Home widget per-breakpoint edit/persist (DTO `breakpoints` unused by WidgetGrid; responsive clamps no longer overwrite canonical `items`, but full breakpoint editing remains deferred).

- [ ] DEV-only Blossom theme identity remains gallery/local-only; server allowlists correctly reject persistence (intentional — not a production theme).

- [x] Complete source-level per-interface adoption audit for UI 1.0 Waves A–E and retain route dispositions/findings in [UI-1.0-RECONCILIATION.md](./UI-1.0-RECONCILIATION.md). Remaining theme distribution/contrast and behavioral gaps stay with Themes 1.0 and acceptance work.

- [ ] Complete theme persistence validation across devices and measure startup flashing; authenticated browser checks cover reload, new session, instance default, user override, system/light appearance and unavailable cached identity. Versioned token validation and third-party diagnostics remain incomplete.

- [x] Complete the requested Home/shell and domain source-adoption review for UI 1.0; defer changes to Home design until actual default/customized production screenshots are reviewed. Accessibility and cross-theme acceptance remains open below and in [UI-1.0-ACCEPTANCE.md](./UI-1.0-ACCEPTANCE.md).

- [ ] Complete safe local asset slots and theme-aware branding; verify all theme selection and fallback paths in the application.

- [x] Capture isolated Books browsing references before the initial toolbar migration.

- [x] Capture Book detail before the initial shared identity composition change; capture desktop and mobile after in three appearances.

- [x] Continue Book detail migration onto shared Work tab nav, StatusIndicator/Tag, MediaProgress and Button/ButtonLink actions (overview hero + not-found); journal/metadata/history tab depth remains open.

- [ ] Validate Book detail reader actions, journal and metadata interactions beyond the shared hero/tab composition.

- [x] Wave A application adoption: migrate Books and Audiobooks paginated browse reads, detail and journal reads to account/permission-scoped TanStack Query; pass cancellation signals; retain URL-backed filters and local playback/reader/selection/drag state. Apply existing VirtualizedGrid/List only after 100 loaded items. Creator pages retain bounded page-batched counts. See route dispositions and limits in [UI-1.0-RECONCILIATION.md](./UI-1.0-RECONCILIATION.md).

- [x] Wave A core-media adoption: Movies and TV browse, detail, movie collections, TV seasons and episodes use the shared account/permission-scoped QueryClient with request cancellation; existing cursor contracts, route composition and playback state remain. Movies and TV browse grids use the established virtual grid only above 100 loaded items. Source-level backend scalability issues and browser acceptance remain separate below.

- [x] Wave A query/collection regression coverage: verify account, permission and filter key isolation; scoped Books/Movie collection invalidation; shared next-cursor termination; and the 100/101 item virtualization threshold. This is contract/unit evidence, not database pagination or browser focus/scroll acceptance.

- [ ] Wave A Movies/TV authenticated browser acceptance: exercise filter/sort/cursor pages, thresholded grids, focus and artwork layout, detail favorite/rating invalidation, season/episode navigation, persisted watch-progress refresh/continue state, playback/settings/subtitles, mobile shell and themes. Do not claim acceptance from source migration or unit checks.

- [ ] Wave A Books/Audiobooks authenticated browser acceptance — active, partial: production Edge captured full-shell Books grid/list, detail and Journal, audiobook browse/creator/detail, and desktop/mobile dark/light references. Search/sort/selection mode, favorite, rating, Journal note, and real audiobook play/pause/resume/seek were exercised. The ambiguous identity recovery flow is now implemented and a database-backed regression verifies authenticated resolution of a second valid EPUB into a separate representation under the selected Work; the retained Gutenberg import has not yet been resolved in-browser. Reader returned “This EPUB could not be opened” for the generated sample. Readium manifest deserialization passes, but resource delivery and navigator loading remain undiagnosed. EPUB cover files were recognized by extraction but not attached automatically; one representative cover was adopted through the supported metadata API. Actual EPUB reading, bookmarks/annotations, shelf/physical ownership, populated mobile/light retry, alternate production palette, pagination boundaries, threshold focus/scroll, touch, text enlargement and screen-reader checks remain open. See `UI-1.0-ACCEPTANCE.md` and ignored local evidence in `tests/visual-baseline/ui10-books-audiobooks/`.

- [x] Add explicit per-item ingestion identity resolution for ambiguous same-title Books/Audiobooks. Candidate Works are filtered to importing-user access, decisions are permission-checked and revalidated before publication, and confirmation is idempotent. Database-backed integration covers a real EPUB retry and verifies that the selected Work gains a distinct expression/representation rather than file or bibliographic identity being merged. Browser interaction with the retained acceptance Gutenberg item is still part of the open acceptance task above.

- [ ] Books/Audiobooks collection scalability and DB acceptance remain open; see the consolidated cross-domain collection scalability backlog below.

- [ ] Books and Audiobooks series collections currently lack bounded pagination. Add/consume an appropriate bounded contract before expanding large collections; do not compensate by loading all records or virtualizing an unbounded response.

- [ ] Book Journal bookmark, annotation and entry list contracts currently return full collections. Measure representative size and add bounded retrieval if library usage demonstrates need; retain locator and editor ownership.

- [x] Share responsive search and filter dialogs across Books, Audiobooks, Movies and TV, retaining domain query contracts and shelf drag handles.

- [x] Apply shared identity composition to audiobook, movie and TV show detail; share accessible card progress presentation across the four libraries.

- [x] Capture Wave A browsing/detail desktop and mobile references in dark, light and alternate themes; exercise filter dismissal/focus return, sorting, detail favorites and TV episode navigation in isolated fixtures.

- [ ] Finish Wave A interaction coverage: real playable media, TV seasons/episodes, movie collections/editions, audiobook secondary actions, touch dragging, contextual menus and comprehensive keyboard/contrast checks. Fixture playback checks currently cover failed manifests only.

- [x] Wave B initial shared audio presentation: move music album search/sort onto the shared browsing toolbar; reuse a common dense audio row for music tracks and podcast episodes while leaving queue and episodic playback ownership in their domains; add representative audio rows to `/dev/ui`; replace music/player legacy ink and paper token aliases; separate mobile playback, navigation and selection surfaces.

- [x] Wave B bounded collection consumers: artist server-side filter/sort/limit/offset cursor; podcast show consumes its existing episode cursor; albums keep the existing cursor client contract. Targeted API pagination/isolation tests added; execution requires an explicit disposable `TEST_DATABASE_URL`.

- [x] Wave B incremental server-state foundation: QueryClient lifecycle and policy, account/permission query scopes, transition cancellation/removal, request signals, bounded cache and targeted podcast/favorite invalidation. Added account-key and retry-policy unit coverage. Playback, reader, auth and widget editing remain outside the query cache.

- [x] Wave B shared audio rows and conditional virtualization: common track/episode row; TanStack Virtual above 100 loaded entries for tracks, artists and podcast episodes, with overscan, dynamic measurement and focused-row retention. Small lists remain ordinary lists. Browser scroll, focus and memory benchmarks remain acceptance work.

- [x] Wave B visual adoption: shared creator grid/list presentation with consistent artwork fallbacks and page-batched credit counts; artist grid uses the people collection, artist list remains virtualized; albums now share the responsive layout selector with a dense square-art list view. Photo browsing routes and domain detail ownership remain unchanged.

- [x] Refine `AudioItemRow` with optional marker/artwork, inline playback state, duration, progress and composed actions; music uses compact Solar play/pause/queue controls with accessible names. Responsive wrapping and focus styling are in place; large-text and assistive-technology validation remains open.

- [x] Home stabilization: use the historical mockup as composition guidance while retaining the current shell/branding and server-backed widget layout. Collapse the populated default Continue sections into one cross-domain rail, keep media sections transparent, and retain Activity/Upcoming as Home-owned contextual widgets. Correct stale React Grid Layout widths across responsive column transitions with breakpoint-aware layout persistence and content-height reflow. Authenticated production shell screenshots now include deterministic local covers; the bounded browser smoke reports no horizontal overflow at 390, 768, 1024, 1280 or 1440 px. Evidence and limits are in `UI-1.0-ACCEPTANCE.md`; return for visual review after the intervening module reviews as the final cross-domain integration checkpoint.

- [ ] Wave B Music/Podcasts authenticated acceptance: the production-built app and isolated PostgreSQL are available. Books/Audiobooks have an active partial pass and one public-domain audiobook playback succeeds. Music/Podcasts still need artist/album/detail, podcast show/episode, theme, viewport, queue and interaction captures plus local track/podcast playback. Do not infer Wave B acceptance from shared audiobook playback.

- [ ] Music and Shelves/Universes collection scalability remain open; see the consolidated cross-domain collection scalability backlog below.

- [ ] Wave B playback, performance and accessibility acceptance: verify player/sidebar/mobile navigation/selection/dialog stacking, safe-area spacing, artwork, expanded queue operations, keyboard/screen-reader announcements, virtualization focus retention, and successful playback in browser. Run representative 10k/100k large-library measurements. Preserve Wave A functional, performance and accessibility gaps above.

- [x] Wave C adoption — Shelves and Universes: adopt account-scoped TanStack Query loading for shelf lists, shared grid/list collection presentation, React Aria tabs, and grid/list mixed Book/Movie shelf item presentation while preserving membership, rule sorting, access and manual ordering. Create/edit invalidates the owning account's shelf query scope.

- [x] Wave C adoption — TTRPG: move existing domain filters into the shared responsive browsing toolbar; retain the bounded server cursor and filter semantics; add grid/list presentation and virtualize only after 100 loaded items.

- [ ] Wave C acceptance: verify shelf/universe visibility, mixed Book/Movie details and ordering, dialog/editor permissions, keyboard/pointer/touch reorder and TTRPG search/filter/cursor/layout/focus against an authenticated app and representative data. Browser/API/database limitations remain those recorded for Wave B.

- [ ] Wave D carried limits (current status): supported domain adapters, exact Book Series/Movie Collection saved predicates, cloning, artwork and basic Universe discovery are implemented in Waves D1–D5. Photo/TTRPG identity decisions, saved-view parity outside Books/Movies, remaining domain bulk-action UI and Wave E acceptance remain open. Do not recast V1 hierarchy or cloning as V2 or a visual-only gap; see [SHELF-WAVE-E0-RECONCILIATION.md](./SHELF-WAVE-E0-RECONCILIATION.md).

- [x] Wave D adoption — Goals and Activity: use the shared accessible `MediaProgress` presentation for goal cards, previews and detail; expose current/target values to assistive technology. Activity keeps its user-scoped cursor API and now presents a retryable load error instead of silently rendering an empty feed on request failure. Authenticated interaction and screen-reader acceptance remains open.

- [x] Wave D route-level adoption audit: classify Clubs, Calendar, Activity/ingest/notifications, Book Journal, Goals/Challenges, profile achievements, Statistics and social surfaces in [UI-1.0-RECONCILIATION.md](./UI-1.0-RECONCILIATION.md). Retain route/API-owned domain behavior; `BookJournalPage` is not the standalone personal Journal feature. Outstanding behavioral and accessibility acceptance remains separate below.

- [ ] Wave D V1 personal/social acceptance: standalone personal Journal is still missing (see §4.7); authenticate Clubs, Calendar, Activity, Goals/Achievements and Stats across permissions, privacy, keyboard/touch and mobile layouts. Do not fabricate feed entries or widen event sources.

- [x] Wave E incremental adoption: Settings Library physical-management control and maintenance backup/integrity toggles use shared React Aria Switch; ingestion report exception filter uses shared Checkbox, and bounded report polling pauses while hidden and ends when the selected batch completes. Settings, admin permissions and operational APIs retain their existing ownership and persistence.

- [x] Wave E source audit: route families, shared component adoption, administrative safeguards, cursor limits, active/visible polling and remaining native/domain-specific interfaces are recorded in [UI-1.0-RECONCILIATION.md](./UI-1.0-RECONCILIATION.md). No bulk query migration, backend contract change or unbounded collection loading was introduced.

- [ ] Wave E acceptance: verify user and instance settings persistence/isolation, admin permission boundaries and destructive confirmations, ingestion stage/retry/deferred/terminal states, downloads/import cancellation and recovery, mobile form/table layout, keyboard/focus and theme behavior in an authenticated application. Current source audit does not constitute browser acceptance or production load testing.

- [ ] Add an efficient library API contract for collection and filtered-result totals; do not load every record to compute counts.

- [x] Complete Books browsing source migration across existing filters/views, URL-backed query state, bounded pages and conditional virtualization. Authenticated filtering, selection, focus and responsive behavior remain acceptance work above.

- [ ] Replace the Books browsing drag handles without losing drag-to-shelf behavior; a handle-free prototype reached the drop target but did not complete the drop in the browser fixture, so the existing handle was retained pending investigation.

- [x] Capture a minimum viable isolated shell and Home reference with populated and empty states at desktop and mobile sizes.

- [ ] Capture browsing, details, settings, administration and interaction states as those interfaces are migrated.



- [x] Inventory shared components and duplicated interaction patterns (Wave 1 audit).

- [ ] Consolidate buttons, icon buttons, inputs, selects, toggles and other form controls.

- [ ] Consolidate menus, popovers, dialogs, tooltips and feedback states.

- [x] Implement status/indicator kit (badge, status indicator, tag, filter chip, counter) with Soft/Solid/Outline/Dot variants; status selector, availability and presence remain for later waves.

- [x] Establish advanced DataTable, comparison, form-section/repeatable-field and related management patterns.

- [x] Establish Motion Registry, decorative slots and transform layering relative to layout/virtualization (initial effects; schema refinement continues).

- [x] Establish Widget Surface and Widget Registry contracts; persist Feylore-owned layouts (not React Grid Layout internals) — Home RGL integration completed in Wave 4.

- [ ] Reuse artwork containers, metadata rows, section headings and progress indicators.

- [ ] Standardize filter bars, selection toolbars and contextual actions.

- [ ] Review CSS ownership, semantic tokens and Solar Icons usage.

- [ ] Refine application shell, sidebar and Home against approved design direction.

- [ ] Improve library browsing and detail-page composition while preserving domain-specific layouts.

- [ ] Review mobile, keyboard, touch, light/dark, reduced-motion and accessible interaction states.

- [ ] Define visual reference states for Shell, Home, Library and a representative Detail page against the approved mockup; retain Blossom login as personality reference.

- [ ] Remove or migrate superseded CSS and components as each area moves to UI 1.0.



### 2.4 Themes 1.0



Native capabilities first; design extension contracts that can later support plugins. This expands the original V1 theme boundary and requires corresponding scope documentation. **Independent of Fonts 1.0.** UI 1.0 completes the shared contract and reference theme foundation; approximately ten built-in themes and plugin distribution remain Themes 1.0 work.



- [x] Reconcile `tests/theme-persistence.test.ts` with the authoritative appearance contract, including `animationPreference` (and later `applicationFontFamilyId`).

- [x] Define an initial declarative theme contract and registry using existing semantic tokens (`src/web/theme/registry.ts`, `THEME_CONTRACT_VERSION`, allowlisted overrides, diagnostics).

- [x] Register the default Feylore theme with light and dark expressions (`themes/feylore.css`) plus a DEV-only monochrome alternate.

- [x] Support instance default theme identity and personal selection through existing preference/config JSON (browser multi-device validation still open under UI 1.0).

- [x] Expand the contract for full semantic/status/motion/layout roles, inheritance of optional roles and explicit fallback diagnostics (UI 1.0 Waves 2–6; Themes 1.0 still expands built-in theme count).

- [ ] Plan approximately ten built-in themes separately from UI 1.0 and define safe future plugin-theme distribution and compatibility.

- [ ] Support administrator-managed theme installation, validation, preview and removal.

- [ ] Provide reset and safe fallback behavior for missing or invalid third-party themes.



First pass: declarative theme values, not arbitrary CSS/JavaScript execution, a marketplace or a full visual theme editor. Themes may select registered motion effects and bounded parameters; they must not supply executable animation code or override widget permissions/data access.



### 2.4b Fonts 1.0



Shared, self-hosted instance font registry. Independent of Themes 1.0 and the plugin engine. Owning doc: [FONTS.md](./FONTS.md).



#### Wave A — Registry and storage



- [x] Review existing appearance preferences, asset storage, typography tokens and Readium font integration.

- [x] Reconcile `tests/theme-persistence.test.ts` with the authoritative appearance response contract, including `animationPreference`.

- [x] Establish a shared instance font registry with stable family and face identities.

- [x] Support built-in, administrator-uploaded and user-uploaded fonts.

- [x] Support static and variable fonts, including weight, style and variation metadata.

- [x] Support WOFF2, WOFF, TTF and OTF uploads.

- [x] Support multi-file uploads and automatic grouping of compatible font faces (within a batch only; no merge into built-ins or by name alone).

- [x] Reuse existing managed asset storage and content-hash deduplication (with contribution provenance).

- [x] Validate and sanitize font content with bounded resource consumption (structural validation + fontkit metadata worker; OTS deferred).

- [x] Serve fonts through controlled, cacheable asset endpoints (public built-ins; authenticated uploaded faces).

- [x] Preserve upload provenance independently of account lifetime (contributor FK set null; no name snapshot).

- [x] Bundle a small, licensed, self-hosted collection (7 OFL families; Cartisse and NV Legible Next skipped — see [assets/fonts/LICENSING.md](../assets/fonts/LICENSING.md)).

- [x] Preserve system font and glyph fallbacks; remove runtime Google Fonts requests.



#### Wave B — Administration and permissions



- [x] Provide an administrator-managed instance font collection.

- [x] Allow administrators to upload, preview, rename display labels, disable and remove fonts.

- [x] Provide an administrator-controlled user font upload permission, disabled by default.

- [x] Make validated uploaded fonts available to all instance users.

- [x] Keep upload permission independent from font selection permission.

- [x] Enforce configurable file size, upload count, per-user and instance storage limits (bundled fonts excluded from quotas).

- [x] Display font storage consumption and upload provenance to administrators.

- [x] Display affected preference counts before disabling or removing fonts.

- [x] Provide safe removal and fallback behavior.

- [x] Preserve shared fonts when an uploader's account is deleted.

- [x] Protect built-in fonts from normal administrative removal.

- [x] Provide licensing and shared-availability guidance during upload.



#### Wave C — Personal appearance and application typography



- [x] Add a personal Fonts section to appearance settings.

- [x] Allow permitted users to upload fonts directly from personal settings.

- [x] Prioritize personal uploads in font selectors.

- [x] Group fonts into personal uploads, built-in fonts and other instance fonts.

- [x] Provide searchable font selection and lazy-loaded typography previews.

- [x] Support an administrator-defined instance application font default.

- [x] Support independent personal application font preferences.

- [x] Integrate application fonts with existing semantic typography tokens (`--font-ui` / `--font-display` only).

- [x] Preserve appropriate monospace, icon and specialized control typography.

- [x] Support reset to inherited defaults.

- [x] Load only active font families and required faces.

- [x] Preserve responsive layouts, accessibility and existing appearance preferences.



#### Wave D — Readium and Books integration



- [x] Expose the shared font registry to the existing Readium integration.

- [x] Support personal reader font preferences independently of application typography.

- [x] Preserve publisher typography as an explicit reader option.

- [x] Support optional per-book font overrides (extensible preferences JSON).

- [x] Support regular, bold, italic and variable font faces.

- [x] Persist reader font preferences across sessions and devices (server-synced with safe local migration).

- [x] Preserve reading locators during typography changes and repagination (relayout guard).

- [x] Preserve bookmark, annotation, highlight and media overlay behavior (overlays not stopped on typography change).

- [x] Provide safe fallback for unavailable fonts and missing glyphs.

- [x] Preserve reader isolation and content security policies (same-origin font URLs).

- [x] Keep publication-embedded fonts separate from the shared instance registry.



#### Wave E — Acceptance and documentation



- [x] Test administrator and ordinary user upload permissions (integration tests).

- [x] Test malformed, oversized, unsupported and duplicate uploads (unit + registry tests).

- [x] Test static, variable and multi-face font families (validation + builtins).

- [x] Test concurrent uploads and quota enforcement (registry service + advisory locks).

- [x] Test shared availability and independent personal selection.

- [x] Test font removal, disabling, account deletion and fallback behavior.

- [ ] Test application typography across desktop, mobile, light and dark appearances (browser).

- [ ] Test Readium pagination, chapter navigation, locators and media overlays (browser).

- [ ] Verify that inactive fonts are not downloaded unnecessarily (browser).

- [ ] Verify that font previews do not eagerly load the entire collection (browser).

- [ ] Verify managed asset backup and restoration.

- [x] Update V1 scope, architecture documentation and administrator guidance.

- [x] Complete type, lint, formatting, migration, integration and unit validation (browser checks outstanding).



#### Explicitly deferred



- Plugin-provided fonts and plugin distribution contracts.

- Remote font repositories and external font URL imports.

- Font federation and community distribution.

- Automatic extraction of publication-embedded fonts into the shared registry.

- Font conversion, subsetting and advanced optimization.

- Custom font stacks and arbitrary typography CSS.

- Independent heading and per-module application fonts.

- PDF and CBZ typography customization.

- Server-side OTS WASM sanitization.

- Cartisse and NV Legible Next bundling pending verified redistribution/WOFF2 artifacts.



### 2.5 Statistics widgets 1.0



Reuse the existing statistics fact store, aggregation services and visibility rules. Do not build a parallel analytics system.



**Ownership split:** UI 1.0 (§2.3) owns the shared widget foundation — responsive layout engine integration (React Grid Layout preferred), widget registry contract, shared container, layout editing/persistence, configuration primitives, theme/motion integration, accessibility/resource limits and representative native widgets. This section owns statistics calculations and individual statistics widgets. Social, calendar, club, goals and wishlist widgets remain with their feature owners.



- [ ] Consume the UI 1.0 shared widget registry, configuration schema and supported surfaces/sizes (do not define a parallel registry).

- [ ] Reuse statistics query contracts with date-range and media-domain filters.

- [ ] Extract existing statistics visualizations into reusable widgets where appropriate.

- [ ] Provide initial widgets for completions, consumption time, activity over time, genres and media distribution where authoritative data exists.

- [ ] Support per-user widget selection, ordering, visibility and configuration through the shared foundation.

- [ ] Integrate widgets into Stats first; expose selected widgets on Home and profiles where appropriate.

- [ ] Enforce viewer-aware privacy and source visibility before aggregation.

- [ ] Provide accessible charts, loading, empty and unavailable states.

- [ ] Preserve a useful default layout without requiring customization.



First pass: built-in widgets and bounded configuration, not a free-form dashboard builder or third-party executable widgets.



### 2.6 Release readiness — when feature scope is complete



- [ ] Resolve confirmed regressions and assess outstanding validation failures.

- [ ] Run normal full CI with no exclusions.

- [ ] Verify clean and demo installation behavior and supported upgrade path as affected by changes.

- [ ] Verify production distribution, security checks and installation documentation.

- [ ] Finalize release notes and obtain explicit publication approval.



## 3. Known defects and validation debt



Historical 0.1.2 suite results (884 passed, two failed, eight skipped) are superseded by the consolidated closure baseline and corrections in [current evidence](INGESTION-CROSS-MODULE.md#consolidated-functional-closure--2026-12-09). No database-unavailable skip or development database fallback remains in the normal test selection.



- [ ] Investigate the duplicate file-location constraint and verify retry/concurrency invariants. Worker-owned serial duplicate ingest passes, but the constraint failure was not reproduced and concurrent retry behavior remains unverified.

- [ ] Finish production browser smoke after the login response fix: the deep-link/API boundary, login endpoint, PWA manifest and registration assets respond correctly, and the CSP-blocked inline theme/PWA scripts were externalized. A post-fix authenticated UI render, live service-worker registration and offline-cache behavior remain unverified because the browser client disconnected.



Do not expand unrelated feature tasks into blanket defect remediation. Record new confirmed failures here and distinguish local environment failures from application regressions.



**Consolidated closure, 2026-12-09:** the normal Linux integration selection completed with 972 passed, 33 failed and 0 skipped (1,005 tests). Twenty-five failed cases have subsequent whole-file correction evidence: 20 missing-reader environment cases, one backup test timeout, three legacy provider/intake fixture contracts and one first-administrator RBAC fixture assumption. This is not a rerun claiming a green full suite. Eight unrelated failures remained: `books-api` create/list (1), `books-search` (5), `home-api` continue reading (1), and `theme-persistence` (1). [Commands, corrections and evidence](INGESTION-CROSS-MODULE.md#consolidated-functional-closure--2026-12-09).



**Wave D reconciliation, 2026-12-11 (CI restructure):** docs and production agree that default Books list/search and Home continue-reading use accessible digital (membership + usable Representation + `representation_files`). No product visibility rules were changed. Evidence:



- `books-api` create/list: already asserted metadata-only create is hidden from the default list and visible with `?availability=all` ([tests/books-api.test.ts](../tests/books-api.test.ts)).

- `books-search` (5) and `home-api` continue reading (1): fixtures now attach file-backed Representations via `createAccessibleBookRepresentation` ([tests/helpers/book-representation.ts](../tests/helpers/book-representation.ts)); empty Representations remain available for non-accessible cases.

- `theme-persistence` (1): expectations include required `animationPreference: "follow-instance"`.



CI partition and workflow work continues in [todo_ci.md](todo_ci.md).



## 4. Product completion checklist



### 4.1 Foundation, deployment and scale



- [ ] Verify clean production install, migrations, upgrades, backup/restore guidance, configuration and health checks.

- [ ] Verify pg-boss durability, worker restart recovery, bounded concurrency, cancellation, retry and progress; use structured correlated logging without secrets.

- [ ] Adopt or verify React Query and React Virtual for bounded fetching and large collections; measure rather than assume performance.

- [ ] Create opt-in realistic demo seeds, approximately ten legally redistributable samples per supported file type/module; avoid unrealistic mount proliferation.

- [ ] Build reproducible stress fixtures for 100k+ books and 100k+ music items, plus mixed ingest of 50k books and 1k movies; measure memory, query latency, queue throughput and recovery. Record dataset licensing and hardware.

- [ ] Verify storage policies, scan versus ingest distinction, file authorization and representation-safe deletion.



### 4.2 Identity, settings and navigation



- [x] Fix account/profile save; verify validation, persistence and errors. (**verified**: Fixed `PATCH /auth/me` & `/auth/me/username` `permissions` Set serialization, `SettingsProfilePage` preserving explicit `null` on clear, structured Zod `fieldErrors` extraction in `api.ts`, `avatarFileId`/`bannerFileId` IDOR guards, form-level saving/error states, and `AuthProvider` refresh on login/setup. Verified via `tests/auth-account.test.ts` (10/10), `tests/user-profiles.test.ts` (5/5), `tests/profile-platform.test.ts` (16/16), and Playwright browser acceptance on `/settings/account` and `/settings/profile`.)

- [x] Complete login/logout, password change/recovery strategy, OIDC configuration and linking/unlinking, sessions/devices and role permissions. (**verified** for local auth, sessions/devices, RBAC, password change, admin diagnostics and mocked-IdP OIDC integration; **partially verified** for live external IdP/SMTP operator flows which require external infrastructure. Fixed login non-enumeration 401, case-insensitive emails, OIDC `return_to` open-redirect guard, OIDC link session binding/preservation & `/settings/account` redirects, reserved username exclusion, SSRF IPv4-mapped/CGNAT/multicast/redirect-limit hardening, OIDC logout redirect wiring, password-change rate limit & other-session revocation, disabled-account reset rejection, personal roles & permissions overview, `GET /api/v1/admin/system/auth` diagnostics, and decoupled sessions/devices management. Verified via `tests/oidc.test.ts` (9/9), `tests/auth-account.test.ts` (10/10 incl. negative authz), `tests/user-lifecycle.test.ts` (9/9), `tests/rbac-bootstrap.test.ts` (2/2), `tests/identity-settings-security.test.ts` (9/9), and browser acceptance.)

- [x] Finish personal settings for account, appearance, playback, reading, downloads, privacy, language and notifications. (**verified**: Added `/settings/playback` and `/settings/downloads`, decoupled `PlaybackSettings` from reading sync and wired all fields into `PlaybackProvider`/`VideoPlayer` runtime consumers, removed unconsumed dead privacy/device controls so all exposed settings have active consumers, wired `/settings/reader` to server-synced `/settings/reader/typography` with line height & margins, fixed `ReaderChrome` font-mode labels, added live application font refresh and visual-theme cache clearing, added nullable "follow instance default" language preference & Crowdin-ready `en-GB`/`fr`/`de` scaffolding, localized/filtered notifications, and fixed per-provider token state in `/settings/connections`. Verified via `tests/auth-account.test.ts`, `tests/library-settings.test.ts` (4/4), `tests/theme-persistence.test.ts` (1/1), `tests/notifications.test.ts` (21/21), `tests/presence.test.ts` (9/9), `tests/stats-api.test.ts` (8/8), and desktop/tablet/mobile browser acceptance across all 13 settings pages.)

- [x] Implement profile avatar upload, crop, preview and safe storage; finish responsive profile presentation. (**verified**: Added magic-byte + header dimension validation (`src/server/security/image-upload.ts`), EXIF-stripping canvas `AvatarCropDialog` with zoom/pan/keyboard controls & live multi-size preview, avatar & banner delete/cleanup endpoints, authorization-aware `/profiles/:username/avatar` & `/banner` delivery with `?v=` cache busting, banner upload UI, fixed `.profileArtifact--*` CSS Modules grid class mismatch, Goals tab reachability, duplicate Stats rendering, minimal hero overlap, and narrow-viewport wrapping. Verified via `tests/identity-settings-security.test.ts`, `tests/web/identity-settings-navigation.test.ts` (12/12), `tests/profile-platform.test.ts` (16/16), and desktop/tablet/mobile browser acceptance on `/settings/account`, `/settings/profile`, and `/users/:username`.)

- [x] Add the enabled People landing page and sidebar entry; keep it hidden when the People module is disabled. (**verified**: Enforced module enablement on `GET /api/v1/people` and `GET /api/v1/people/:slug`, sidebar entry, and `/people` route; verified via `tests/people-credits.test.ts` (9/9) and live Admin → Modules toggle in browser acceptance.)

- [x] Create custom 404 and appropriate disabled-module, forbidden and unavailable states. (**verified**: Added UI 1.0 `StatusPage`, `NotFoundPage`, `ForbiddenPage`, `DisabledModulePage`, `UnavailablePage`, `AppErrorBoundary`, `ModulesProvider`, `RequireModuleEnabled`, `ModuleDisabledError`/`ServiceUnavailableError`, nested & root `*` 404 routes, and fixed `metadataProviders`/`metadataFormatting`/`stage06` admin route guard IDs. Verified custom 404, 403 forbidden, disabled-module, V2 unavailable, and 503 rate-limit unavailable states in authenticated browser acceptance.)

- [x] Disable Photos and TTRPG by default; retain opt-in V1 TTRPG support. Do not expose unfinished Photos as functional. (**verified**: Registered `ttrpg` as an opt-in V1 feature module off by default in `FEATURE_MODULE_IDS` with API (`GET /api/v1/ttrpg/publications`), Search, Home, shelf, club, and route guards plus live Admin → Modules toggle refresh while preserving existing data on disable; removed Photos from nav & shelf scopes, routed `/photos` to an explicit V2 unavailable notice, and kept Photos non-enableable in Admin → Modules. Verified via `tests/system-modules.test.ts` (7/7), `tests/auth-account.test.ts`, `tests/ingestion-local-domains.test.ts` (20/20), `tests/disabled-module-storage.test.ts` (1/1), `tests/home-api.test.ts` (8/8), `tests/books-search.test.ts` (9/9), and browser acceptance.)
- [ ] Photo domain carry-forward for Shelf D1: establish canonical photo Work/library identity and viewer authorization before exposing Photos as functional. Current private people imagery is not a photo Work; do not create a Shelf-specific substitute identity.

- [x] Review page-specific settings and distinguish personal preferences from instance configuration. (**verified**: Connected Audiobooks/Music/TTRPG/Shelves/Universes browse pages to `/settings/library` default layout, account-scoped all `localStorage` and in-memory reader/playback/admin-sidebar caches with logout/switch clearing, removed duplicate `profileVisibility` from Account settings, and surfaced inherited instance defaults/overrides across Appearance, Language, Privacy, and Metadata personal settings. Verified account switch & preference isolation in browser acceptance and `tests/application-config.test.ts` (18/18), `tests/user-preference-json-atomicity.test.ts` (7/7).)

> **Next initiative (Phase 0 planned):** Maturity, visual profile editor, multi-provider OIDC + live IdP/SMTP acceptance, grouped settings IA, and rich activity presence are scoped in [todo_identity_profiles_settings.md](./todo_identity_profiles_settings.md) and [AUTHENTICATION.md](./AUTHENTICATION.md), [SETTINGS.md](./SETTINGS.md), [PROFILES.md](./PROFILES.md), [PRESENCE.md](./PRESENCE.md).



### 4.3 Books and physical library



- [ ] Verify book browsing, authors, series, editions, genres, artwork, identifiers, collections and metadata editing.

- [ ] Complete Files & Editions: resolved bibliographic fields, technical file facts, custom metadata values and safe replace/remove representation actions.

- [ ] Finalize Wave D Goodreads CSV collection import and its validation/commit; implementation evidence and remaining checks are in [todo_physical_media.md](./todo_physical_media.md). Wave E Universe/Order/Shelf reconciliation and Wave F 1000+ holding performance, broader accessibility, privacy and regression acceptance remain outstanding. Lending notifications and shared ownership remain outside V1.

- [ ] Verify related audiobook enrichment in both directions and independent deletion.

- [ ] Keep import entry points domain-appropriate; do not add a generic import wizard/dashboard. Goodreads CSV has a built-in Settings import for V1; additional media-list sources remain V2.

- [ ] Verify supported formats, conversion policy, embedded metadata and sidecar behavior; do not equate ingest support with reader support.



### 4.4 Reader — implementation required



- [x] Add personal Work-level reading status, distinct read occurrences, concurrent native/manual positions, and standalone or locator-linked private journal entries without changing representation-level progress or session semantics. See [READING-PROGRESS.md](./READING-PROGRESS.md).

- [ ] Inspect READER.md and existing code; identify reusable infrastructure, then implement actual EPUB reading rather than treating reader as verification-only.

- [x] Reader production CSP recovery (authenticated Edge, 2026-12-15): add only blob frame/style permissions, retaining Helmet script/eval/event restrictions. Readium sizing, resume spine mapping, TOC directory/fragment handling, locator reporting and control click propagation are corrected. Actual two-chapter and full recovered Gutenberg publications render. Browser checks cover chapter navigation, bookmarks, persisted Highlight/annotation navigation, preferences without navigator remount, exact chapter-two reload resume, a 70-second bounded session and cleanup; hostile publication script/event/external-beacon and anonymous-resource regression checks remain executable in `scripts/acceptance/reader-production-acceptance.mjs`. This closes the specific CSP/rendering blocker, not complete Reader or UI acceptance. See `READER.md` for the SPA policy and trust boundary.

- [x] Verify a real playable Media Overlay excerpt through the authenticated production reader. Correct standard Web Publication `alternate` links, normalized overlay resource matching, text-fragment navigation and local media object-URL CSP permission. Script and remote-origin restrictions remain enforced; see `READER.md`.

- [x] Correct reader percentage-to-scale conversion, explicit light/sepia text after dark appearance, and keyboard activation through existing React Aria press behavior. Production mobile checks measure real 80–200% glyph scaling and keyboard/pointer page movement; retain broader publisher and assistive-technology acceptance below.

- [ ] Continue Reader acceptance with additional publishers/layouts, precise long-publication positions, keyboard/touch/AT coverage and full progress/occurrence/Journal behavior. Coarse spine-start locators do not establish exact page counts or length-weighted publication percentages.

- [x] Retain ten distinct, labelled two-part audiobook excerpts with public-domain text/cover provenance and actual installed-voice metadata. Production browser checks cover personal chapter creation/seek/navigation and completion persistence. This does not verify embedded MP4 chapter extraction; see the release blocker below.

- [x] Resolve embedded MP4 chapter ingestion: existing runtime FFprobe extracts all 22 chapters from ten ordinary M4Bs plus the fast-start variant with bounded/cancellable execution, ordered timestamps and duration limits. Owned metadata reprocessing updates technical chapters on the same File/Work; actual player navigation and personal override preservation are verified separately. Fixtures remain intact; see the current acceptance closure and ingestion backlog.

- [x] Verify retained real audiobook resume and expanded speed control in production Edge: native playback resumed at ~53s after pausing at ~51s and full reload; 1.25× updates the native playback rate. Correct speed/sleep accessible names, theme seek accent and mobile player width (390px, clearing bottom navigation). Remaining multi-chapter/completion, representative audiobook corpus, broader player/detail visual and accessibility acceptance stay open.

- [x] Expand ordinary Books review content: 24 distinct Gutenberg EPUBs imported through the review member's Add Media workflow, for 27 Books total; each cover adopted through the supported metadata API. Provenance/checksums and bounded preparation/import/artwork scripts are retained. Administrator's 105 threshold fixtures remain separate. Finish distinct audiobook corpus, series/ownership/user-state matrix and the outstanding visual findings before accepting the module batch.

- [ ] Implement authorized file opening, reader navigation/TOC, pagination or scrolling, responsive controls and independent typography/preferences.

- [ ] Implement representation-independent locators, Readium locator integration and EPUB CFI preservation where available; persist, restore and recover positions.

- [ ] Implement bookmarks, highlights/annotations, explicit quote and Journal workflows; keep private content private and support explicit Club sharing.

- [ ] Implement and verify EPUB Media Overlays and read-aloud against reader specification; integrate overlay generation with pipeline where supported.

- [ ] Verify offline download/open/read/resume, reconnect and same-user cross-device progress; handle missing files and changed editions.

- [ ] Test actual reading end to end on mobile and desktop; PDF/CBZ rendering remains V2 unless scope changes.



### 4.5 Shelves, relationships and discovery



**Wave A implementation record (2026-12-15):** Shelf add/remove/reorder now
validate Work subject types and the requesting account's domain-level access;
for Books this includes either library membership or a private physical
holding. Effective membership filters stored references through the viewer's
accessible media before returning IDs or provenance. Dynamic rules use the
viewer's personal state. Removing a manually included rule match now records a
local exclusion, and exclusions suppress direct entries as well as rule
matches. The existing database description column is now exposed through the
Shelf API/editor/detail view. An optional bounded page query contract was added
to `GET /shelves/:id/items` while retaining the legacy array response. This is
not yet a scalable evaluator: the current service still resolves all matching
membership before slicing. Shelf detail resolves Books, Movies, Audiobooks and
Albums through their existing domain services; other supported Work types
remain unresolved or have parent-aware access gaps.
Club-scoped visibility remains a V1 requirement but was deferred from this
Wave A pass by user direction; current modes remain private/shared/collaborative.
Regression coverage was added to `tests/shelves.test.ts` and `tests/unit.test.ts`.

**Wave A validation update (2026-12-15):** Disposable PostgreSQL API runs now
pass for `tests/shelves.test.ts` and `tests/physical-holdings.test.ts` after
aligning Shelf Book access with the existing Books authorization contract:
either the viewer's library membership or that viewer's private physical
holding. Physical-only books participate in shared-shelf discovery and dynamic
viewer-state evaluation without exposing the holding to other accounts. The
Shelf tests verify IDs and titles, membership sources, sorted detail and page
metadata omit inaccessible subjects; denied add/remove/reorder operations leave
membership and order unchanged; re-adding a manually excluded rule match clears
its exclusion and restores both sources. The two API files passed 46 tests with
no failures or skips. `tests/unit.test.ts` passed 14 tests. Server and web
typechecks, changed-file ESLint, Prettier, `scripts/check-migrations.mjs` (98
journal entries), and the production web build passed. The web build retains
the existing large-chunk and ineffective dynamic-import warnings. An
authenticated Edge smoke passed on desktop and iPhone-sized mobile for editor
description, dynamic membership, removal/exclusion, explicit re-add, shared
viewer visibility, and no horizontal overflow; temporary captures were written
under `%TEMP%` and are not repository artifacts. See the Wave A matrix and
recursive query notes in [universes.md](./universes.md).

**Wave B implementation and validation (2026-12-15):** Added the indexed
`shelf_relationships` parent-child association with relationship-specific sort
order. Attach, detach, move, reorder and delete preserve independent Shelf
membership, ownership, grants and Orders. A shared PostgreSQL advisory
transaction lock serializes hierarchy mutations with nesting-limit updates;
cycle and maximum-path depth checks run under that lock. The setting defaults
to two edges and accepts one through four; lowering it does not remove existing
edges, but new mutations must satisfy the active limit. Effective membership
uses one recursive authorized-path traversal, set reads for direct inclusions
and local exclusions, and one batched candidate/fact query for all descendant
rules. Local exclusions apply per Shelf path; an alternate accessible route
continues to contribute membership, and explicit re-add clears the local
exclusion. Scope checks apply at every Shelf boundary. Direct/effective views
and relationship navigation are wired into the existing Shelf UI.

Wave B verification: `tests/shelves.test.ts` and
`tests/application-config.test.ts` passed against disposable PostgreSQL (47
tests, no skips), including cycle/depth checks, concurrent opposite-edge
mutations, multiple parents, overlapping paths, exclusion/re-add, scope
filtering, inaccessible private descendants, relationship ordering, detach and
child-preserving deletion. The final run recorded five traversed paths in
4.48 ms via one recursive SQL statement (small deterministic fixture, not a
large-library benchmark). Server and web typechecks, changed-file ESLint,
Drizzle snapshot validation, 99-entry migration validation and the production
web build passed. The server production TypeScript build passed. Server unit
tests passed all 488 tests after moving the nesting default to the full-config
schema so partial updates remain partial. Authenticated Edge desktop and
mobile smoke passed Shelf description, shared visibility presentation,
attach, effective/direct switching, ordering, inherited exclusion,
child-membership preservation, explicit re-add and mobile overflow checks.

Migration `0101_shelf_hierarchy.sql` is additive. Fresh migration was exercised
by the API integration fixture; a populated upgrade retained existing Shelves
and direct membership while installing the relationship table. The live
database-generated snapshot was checked with `drizzle-kit check`; generation
was avoided because the generator stopped at unrelated existing metadata
rename/create prompts. The recursive resolver intentionally retains path rows
to preserve per-path exclusions and scope; high-branching graphs can increase
path count despite the four-edge bound and require Wave E large-library
measurement. Candidate facts are set-read once and dynamic expressions no
longer issue per-candidate field queries, but matching candidates are still
evaluated/materialized in application memory. Wave C now compiles supported
Shelf rule fields in PostgreSQL and pages effective results/counts in the
database; broader domain-filter integration and performance limits are recorded
in the Wave C evidence below.

Wave B's four base reads were replaced for bounded Shelf page requests by one
recursive visible-path read, one reachable-Shelf expression read and one
set-based membership/count/page SQL statement. Rule-bearing descendants are
compiled into that set query, not evaluated by repeated per-candidate queries.
Legacy unbounded list endpoints retain the earlier resolver for compatibility.

Photo/TTRPG identity and access decisions, saved-view parity beyond Books and
Movies, remaining domain bulk-action UI and Wave E performance/release
acceptance remain outstanding V1 work. Supported domain adapters, Club-scoped
visibility, cloning, artwork and basic Universe discovery have D1–D5 evidence
below and in [SHELF-WAVE-E0-RECONCILIATION.md](./SHELF-WAVE-E0-RECONCILIATION.md).
No V2 mirroring or Shelf-driven ingestion policy was introduced.

**Wave D5 — basic Universe discovery (2026-12-16):** the Universe directory is
bounded, searchable across supported names/descriptions, deterministic and
viewer-aware for artwork. A reusable Work-detail component presents accessible
direct, dynamic and inherited Shelf/Universe membership plus reliably resolved
current associated Order entries. Reverse discovery uses the indexed direct
reference path and batched target-only dynamic predicates, then authorized
ancestor traversal with scope, local exclusions, alternate paths, viewer state
and deduplication. It fails closed for Photo/TTRPG and does not imply media
access from an Order. See [universes.md](./universes.md) for tests, preliminary
query/plan measurements and desktop/mobile browser evidence. These are not Wave
E performance acceptance results. Dedicated Universe presentation remains in
[todo_universes.md](./todo_universes.md).

The detail endpoint's legacy no-page response remains unbounded for compatibility. The Shelf UI now uses the bounded page contract; see the Wave C record below.

**Wave C implementation and validation (2026-12-15):** Shelf expressions now
compile to parameterized PostgreSQL predicates against one viewer-scoped
candidate/fact relation. Nested AND/OR groups, Books/Movies metadata, relative
date windows, viewer-specific favorites/progress, accessible-media filtering,
availability and private physical-copy predicates are supported. Existing
manual inclusions and local exclusions remain independent of rule membership.
Invalid/deprecated saved rules fail closed while manual membership remains
usable. The Rule Builder exposes supported operators and date controls;
unknown legacy fields remain visible as unsupported and can be removed without
silently broadening results.

Effective Shelf pages now use a recursive authorized-path query plus set-based
metadata/rule SQL, with deterministic database sorting, stable subject identity
tie-breakers, offset cursor pages and a database count. The legacy no-page APIs
remain for compatibility; the Shelf detail UI requests bounded pages and
resolves presentation only for returned rows. PostgreSQL still examines the
accessible candidate set to compute dynamic predicates/counts. Hierarchy path
rows are preserved for boundary scopes, local exclusions and alternate paths.

Save view as shelf is wired into Books and Movies browse views where active
filters map to supported Shelf rules. It previews an accessible count and
sample, supports static snapshot or dynamic rules, retains domain/sort state,
excludes transient page/selection state, and creates static membership with one
complete `INSERT … SELECT`. Wave D1 adds exact stable-ID Book Series and Movie
Collection predicates. Existing browse services still own their domain-specific
filter semantics; TV, Music and Podcast browse filters are not advertised as
saved-view predicates until their semantics are represented accurately.

Evidence: `tests/shelves.test.ts` passed 30/30 PostgreSQL API tests, including
static snapshot, dynamic reevaluation, viewer-specific shared rules, private
media isolation, hierarchy rollup, exclusions, sorting/counts/pagination and a
bounded page benchmark at 1k/10k/100k accessible Movie references with two
overlapping child dynamic rules. `tests/unit.test.ts` passed 16/16, including
nested expression compilation and relative-date validation. One preliminary
run returned 50-item responses of 7,783/7,784/7,785 bytes with application
heap deltas of 834,608/761,232/742,168 bytes and RSS deltas of
131,072/0/208,896 bytes at 1k/10k/100k. After `ANALYZE`, endpoint/database
membership-query timings were 56.67/44.25 ms, 315.40/308.12 ms, and
3,025.98/3,016.72 ms respectively. This single run is preliminary and requires
repeatable Wave E benchmarks. Candidate query count stays constant as subjects
grow; it does not issue one query per candidate. Migration validation passed (99 journal entries); no
Wave C migration was needed. Production frontend/server builds passed with the
existing large-chunk and ineffective dynamic-import warnings. Authenticated
Edge smoke passed desktop dynamic-view creation/editing, description and
relative-date controls, plus mobile static-snapshot creation, preview counts,
saved membership and no horizontal overflow. Reproduction:
`scripts/acceptance/shelf-wavec-browser.mjs` against an isolated local app.

Wave D1 subject resolution is domain-backed for Books, Movies, Audiobooks,
Albums, Music Tracks and Artists, TV Shows and Episodes, and Podcasts and
Episodes. Track/Artist access derives from the viewer's accessible Albums;
episode access derives from its accessible parent show. Presentation uses
existing artwork and navigation contracts. Photo and TTRPG remain unresolved:
the current photo model is private person imagery rather than library Works,
and TTRPG publications are user-scoped contexts over Books rather than a
separate Work identity. Their references are retained but fail closed and are
not presented. Carry these blockers in the Photos and TTRPG owning domain
sections above; do not invent parallel identity or metadata models. Cross-domain
support is not accepted as complete. Shelf
descriptions use the
existing database column and are wired through the public contract and editor;
the existing icon setting remains the supported appearance control. Custom
Wave D4 adds uploaded, authorized media-selected and bounded automatic artwork;
authenticated browser acceptance and final validation evidence are recorded in
[universes.md](./universes.md). Club-scoped visibility is implemented in Wave
D2; independent Shelf/Universe cloning is implemented in Wave D3. Basic
Universe discovery stays open.

- [x] Wave A membership contract: preserve direct inclusions, exclusions and rule membership; enforce account isolation and accessible-subject privacy for implemented domains. Club-scoped visibility is implemented in Wave D2; Photo/TTRPG identity blockers remain with their owning domain backlogs.

- [x] Wave A cross-domain and query foundations for supported domains: domain-backed access, presentation and viewer-authorized artwork/navigation are implemented for Books, Movies, Audiobooks, Albums, Tracks, Artists, TV Shows/Episodes and Podcasts/Episodes. Photo has no Photo Work identity or access service; TTRPG remains a user/library context over canonical Books. Both fail closed pending owner-domain and release-scope decisions. Wave C/D5 add bounded forward/reverse contracts; release-scale performance remains E3. Current evidence and blockers: [SHELF-WAVE-E0-RECONCILIATION.md](./SHELF-WAVE-E0-RECONCILIATION.md).

- [x] Wave C Shelf query implementation: compile supported expressions and hierarchy membership with viewer-scoped PostgreSQL predicates, per-path scope/exclusion checks, deterministic database sorting, bounded pages and database counts; present only returned refs. Broader cross-domain filter parity and controlled large-library release benchmarks remain open.

- [x] Wave D0 preliminary query investigation: captured and inspected 100k `EXPLAIN (ANALYZE, BUFFERS)` plans; removed repeated root-local references from descendant path expansion and made candidate facts depend on active rules/sorts. One post-change no-EXPLAIN run returned 50/100k results in 1,069.89 ms (1k: 21.17 ms; 10k: 124.18 ms), with 7,785-byte 100k response. The single run is preliminary; full count/evaluation still spills. Plan details and caveats are in [universes.md](./universes.md).

- [ ] Remaining Shelf foundations and access: resolve Photo V1 scope and TTRPG canonical Book/context semantics; complete exact saved-view filter parity and remaining domain bulk-action UI. Do not add Shelf-specific identities. Supported adapters and D4 artwork are implemented; Photo/TTRPG do not count as complete cross-domain support. See [SHELF-WAVE-E0-RECONCILIATION.md](./SHELF-WAVE-E0-RECONCILIATION.md).

- [ ] Membership and actions: add/remove media from library and Work views; support membership in multiple shelves, bulk actions, and drag/drop/manual ordering for static shelves. Support configurable sorting for dynamic shelves and prevent duplicates. Distinguish direct, rule-derived and inherited membership. Handle deleted, unavailable and inaccessible media without leaking details.

- [x] Shelf hierarchy (Wave B): indexed parent-child association supports multiple parents and independent edge ordering. Attach, detach, move, reorder, safe deletion, cycle prevention and transactional depth constraints use the shared advisory lock; the administrator limit defaults to two edges and accepts one through four without deleting existing edges on lowering. Recursive membership deduplicates subjects across paths, applies boundary scope/exclusions, retains alternate paths/provenance and filters inaccessible descendants. Evidence: targeted PostgreSQL tests and desktop/mobile browser acceptance in the §4.5 Wave B record. Large-library benchmarks remain Wave E.

- [x] Save library view as shelf (supported Books/Movies filters): preview count/sample; choose full accessible static snapshot or dynamic expression; retain domain and sort; omit transient state. Stable Book Series and Movie Collection IDs were added in D1. Filter parity and Save view UI for other domains remain open; see [SHELF-WAVE-E0-RECONCILIATION.md](./SHELF-WAVE-E0-RECONCILIATION.md).

- [x] Shelf cloning (Wave D3): the bounded preview/clone endpoints create private independent Shelf or Universe identities, copy accessible direct references and exclusions plus supported rule/configuration/appearance, and optionally clone the accessible descendant graph and associated Orders in one transaction. Dynamic definitions are copied without evaluating their full membership; inherited membership, inaccessible local refs, grants, Club associations, external parents and user state are not copied. Source Orders and pinned Club schedule revisions remain unchanged. PostgreSQL regression coverage is in `tests/shelves.test.ts`; browser/build/release validation is recorded in [universes.md](./universes.md). D4 now preserves uploaded artwork by shared immutable asset reference. Photo/TTRPG identity, saved-view parity, domain bulk-action UI and Wave E performance acceptance remain open.

- [x] Shelf artwork (Wave D4): shared Shelf/Universe appearance supports icon-only, uploaded JPEG/PNG/WebP, viewer-authorized media selection, bounded automatic member covers and reset/fallback. Uploaded files use managed shared storage; clone references are independent and asset cleanup retains files while referenced. Retrieval rechecks Shelf access and underlying media access. Batch automatic artwork uses set-based hierarchy/membership queries and resolves only bounded representatives. Tests cover authorization/revocation, Club visibility, inaccessible descendants/media, clones and cleanup; populated-upgrade and fresh migrations pass. Final browser, build, lint and test evidence plus a preliminary multi-Shelf query sample are recorded in [universes.md](./universes.md). Existing file infrastructure has no shared per-user quota contract; D4 uses managed storage and a 10 MiB upload bound without adding a parallel quota system.

- [x] Basic Universe discovery and contextual Shelf/Order integration (Wave D5): bounded directory and supported Work-detail membership/Order discovery are implemented and validated. This is not dedicated Universe acceptance. Preserve membership and shared data during kind conversion; Orders never determine membership. Dedicated presentation, metadata and enhanced Orders remain in [todo_universes.md](./todo_universes.md).

- [ ] Wave E0–E4: use [SHELF-WAVE-E0-RECONCILIATION.md](./SHELF-WAVE-E0-RECONCILIATION.md) for current requirement status, cross-domain filter compatibility, unbounded consumers, benchmark protocol and proposed dependency plan. E0 is documentation-only; E1 functional blockers and E2 query migration are not started. E3 must repeat controlled 1k/10k/100k plans/latency and optional 500k stress; E4 performs release acceptance. D0's 100k post-change sample remains preliminary; exact-count/full candidate work still spills.

- [ ] Resolve Audiobook and TTRPG specialized-shelf boundaries before changing identity models; preserve canonical Works, Series and factual relationships.

- [ ] Verify People credits, typed one-hop Related projections, visibility, bounded pagination and counts.

- [ ] Implement global search, command palette, domain qualifiers including person:, ranking, filtering and permission-aware results.

- [ ] Define full-text boundary (catalog metadata versus indexed publication contents), implement approved indexing with access filtering and deletion/reindex behavior; assess storage and scale.

### 4.6 Media domains and playback



See [playback and import notes](PLAYBACK.md) for supported formats, import steps, offline limits and user controls. The [review guide](MEDIA-REVIEW.md) lists validation steps and device checks. The domain checklists below remain open until the full workflows are verified.



- [x] Select and submit indexed files in Add Media with source, destination and format checks.

- [x] Load downloaded audio and video one part at a time and release superseded object URLs.

- [x] Add, edit, browse and combine personal tag filters with account-scoped results.

- [x] Add spoken sleep timers, music shuffle, repeat and explicit device queue saving.

- [x] Support personal Live TV favorites and campaign title and section filters.

- [x] Bulk edit private tags and rename, merge or delete across accessible items.

- [x] Resume interrupted downloads, repair missing files and load authorized offline captions.

- [x] Add per-show podcast retention controls and automatic checks while the app is running.

- [x] Add chapter navigation, end-of-chapter sleep and account music queue snapshots.

- [x] Schedule eligible songs on the Web Audio clock and offer cancellable TV autoplay.

- [x] Refresh visible channel guides and bound automatic stream recovery.

- [ ] Verify physical mobile background playback, lock screen controls, interruptions and browser storage eviction.

- [ ] Verify alternate audio and subtitle compatibility across clients, offline companion handling and live stream recovery.

- [x] Verify indexed imports, watcher discovery and single-member ZIP, RAR5 and 7z imports for all listed audio/video combinations and TTRPG EPUB and PDF fixtures.

- [x] Check offline reload, missing media, recovery and account invalidation in Chromium.

- [ ] Exercise large mixed media libraries, actual filesystem notifications and multi-file archives on deployment storage.



- [ ] Verify shared audio/video playback: play/pause, seek, queue, current item, history, progress/resume and mobile/background behavior. UI 1.0 Books/Audiobooks acceptance verified one real M4B audiobook through play, pause/resume, progress and keyboard seek; queue, reload resume, mobile/background behavior and Music/Podcast playback remain open. See [UI-1.0-ACCEPTANCE.md](UI-1.0-ACCEPTANCE.md#books-and-audiobooks-acceptance--active-checkpoint-2026-12-14).

- [ ] Complete Audiobooks: narrators, series, metadata, artwork, search, ratings/favorites, listening history and offline playback; preserve independent identity and temporal position.
- [ ] Complete final Books/Audiobooks visual review after the acceptance closure. Centered reading/core playback are provisionally accepted; embedded chapters, transient bootstrap recovery, visible synchronized highlighting, complete-passage fixtures and compact shared audio presentation have targeted evidence. Consolidated shared AT/touch checks, alternate application-theme coverage and broader owning-domain workflows remain open. See [UI-1.0-ACCEPTANCE.md](UI-1.0-ACCEPTANCE.md#books-and-audiobooks-acceptance-closure--2026-12-15). Stop before Music/Podcasts; Home stays deferred.

- [ ] Complete Podcasts within audio: feeds, shows, episodes, subscriptions, metadata, artwork, playback, progress/history, downloads and offline use; verify feed safety.

- [x] Complete Music (Waves 1–5 + final refinement pass accepted & closed): artists, release groups (default collapsing + individual editions), releases/pressings, multi-disc albums, canonical recordings, dedicated track browsing, physical holdings + manual physical listens, duplicate-safe playlists (Up/Down reorder, M3U8/XSPF), persistent queue + Save Queue as Playlist, Full Player with live synced lyrics, OS Media Session, ReplayGain, bounded gapless playback (`<= 96 MiB` aggregate retained + in-flight PCM with `<audio>` fallback), optional FFmpeg transcoding, MusicBrainz/Cover Art Archive/LRCLIB, OpenSubsonic (`/rest/*`) with revocable app passwords & library isolation, ListenBrainz/Last.fm personal scrobbling (independent `scrobble`/`now_playing` consent), Smart Shelves, Music Goals, Clubs, and UI 1.0 desktop/tablet/mobile polish. See [MUSIC-MATURITY-TRACKER.md](./audit/MUSIC-MATURITY-TRACKER.md) for reconciled limitations (manual Last.fm session-key entry, unverified third-party OpenSubsonic clients, unverified credentialed ListenBrainz/Last.fm, live MusicBrainz HTTP 503 during probe, deferred Discogs/AcoustID, and shared Stats/Calendar/Social/cross-device handoff follow-ups).

- [x] Complete Movies (Waves 1–6 + UX redesign accepted at `585c4aa`): cast/crew, collections, creative editions vs. technical representations, physical ownership, metadata, artwork, user-owned simple & advanced ratings, favorites, watch history, playback/transcoding, and UI 1.0 desktop/tablet/mobile polish.

- [x] Complete TV (Waves 1–6 + UX redesign accepted at `585c4aa`): show/season/episode hierarchy, alternate episode orders, specials, metadata, artwork, series/episode ratings, favorites, Continue Watching & Next Up, playback/progress, history, and UI 1.0 desktop/tablet/mobile polish.

- [ ] Complete Live TV under TV: channels, metadata, discovery, live playback and supported EPG/schedules.

- [ ] Complete TTRPG opt-in: classification, system/publisher/edition, resource sections, campaign assignment and ordering, Club context; PDF remains a format, not a domain.
- [ ] TTRPG identity/access carry-forward for Shelf D1: specify canonical publication identity and user/context authorization independently from Books before adding a Shelf adapter. Current user-scoped Book contexts are not independent Work identities; do not create a Shelf-specific substitute.

- [ ] Verify manual import, in-place scan and automated ingestion per domain against the [audited format matrix](todo_ingestion.md#module-and-format-matrix).



### 4.7 Home, activity, personal state and statistics



- [ ] Complete personalized Home: continue reading/listening/watching, recently added/finished, favorites, recent activity and shortcuts; no fake recommendation data.

- [ ] Implement user-scoped activity events and UI with privacy controls; separate personal consumption activity, ingest state and admin audit logs.

- [ ] Verify per-user favorites, ratings, progress, completion, history, bookmarks and downloads across domains; metadata refresh must not overwrite them.

- [x] Complete Module 19 (Stats): Wave 0 retired `user_stat_facts` (migration `0035`), wired `/api/v1/u/:handle/stats`, timezone-aware aggregation, overlap-safe duration, mixed-scale rating normalization, and strict non-owner privacy filtering. Waves 19.5–19.9 completed the expanded 322-widget capability catalog (`src/shared/stats-widgets.ts`: 28 Overview, 50 Books, 38 Audiobooks, 34 Comics, 46 Music, 40 Movies, 34 TV, 30 Podcasts, 21 active + 1 deferred `stats.live_tv.scheduled-vs-actual` Live TV), customizable `WidgetGrid` (`StatsWidgetBoard`, `/api/v1/stats/layout`, searchable picker, auto-suppression), extended UI 1.0 chart primitives (`StatsExtendedCharts.tsx` showcased on `/dev/ui`), batched `computeStatsExtendedMetrics`, >2,000-session SQL rollup parity, `Consumption | Collection | Recap` views, URL-persisted Hardcover-style date & metadata filters, D-9 shared 4-tab `StatsNavShell`, live Home `feylore.stats.summary`/`feylore.stats.domain` widgets, Profile `yearly-wrapped-summary` Recap year link, and D-3/D-4 unified per-module rating modes (`disabled | simple | advanced` with `10_point_whole`, Fiction/Nonfiction CAWPILE inference & toggle, forward-only `user_rating_events`, independent `user_experience_attributes`, migration `0037`). Verified via `tests/module19-acceptance.test.ts` (6/6), `tests/user-ratings-system.test.ts` (2/2), `tests/stats-widgets-catalog.test.ts` (2/2), 100k music 2-year benchmark (`p95 = 90.5 ms`, `8x concurrent wall = 70.9 ms`), and headless Chrome across Blossom/Dark/Light × Full/Reduced/Off motion.

- [x] Complete Goals with domain metrics, finish/consume/progress, periods, shared rules and distinct counts; unknown sensitive metadata remains unknown. (**verified**: Module 17 `ConsumptionCandidateService`, `resolveGoalPeriodWindow`, `tests/goals-api.test.ts` 4/4, and authenticated browser acceptance — see [GOALS.md](./GOALS.md).)

- [x] Complete Module 18 (Challenges & Achievements): Verified & Accepted across Waves 18.1–18.4 (`0036_module18_challenges_achievements_and_taxonomy.sql`, shared `mood`/`theme`/`country` taxonomy with user-override preservation, `distinct_per_objective` pinning, manual/organizer verification, collaborative & Order-based Quests, templates/revisioning & YAML/JSON portability, D-2 soft revocation & collectible `/achievements` UI, opt-in competition & immediate withdrawal, Calendar/Home/Profile integration, `82/82` PG16 integration tests with `20.0 ms` p95, `799/799` unit tests, and 54/54 authenticated browser checks).

- [ ] Complete standalone personal Journal and real quote entities or explicitly approve a narrower boundary.

- [ ] Complete public/private profiles and basic sharing/rating visibility; verify viewer-aware stats and activity.



### 4.8 Clubs, Calendar and notifications



- [x] Verify general, book, video/watch and TTRPG Club contexts, membership, invites, roles, settings, moderation and persistent discussion. (Verified general, book, audiobook, podcast, and video/watch contexts; TTRPG remains deferred per design.)

- [x] Complete Club Read occurrences/rereads, current read, schedules/check-ins, spoiler-safe anchors and explicit Journal/quote sharing.

- [x] Complete Selection Rounds: nominations, external candidates, immutable snapshots, voting periods, simple/ranked/random selection, auditable results and recoverable transitions.

- [x] Review Club Library label as Past Reads for book context; use domain-appropriate history labels and preserve queued/shared-work semantics where distinct.

- [x] Complete completed-read wrap-ups, member reading presence, derived Club stats and permission-gated defaults.

- [x] Verify watch/listen session launch within existing playback boundary; no advanced synchronized parties required. (Shared `PlaybackPartyService` via SSE + REST verified for video watch parties; audio listening parties deferred to V2.)

- [x] Implement canonical Calendar/Upcoming for Club and other approved V1 events, including occurrence timing and visibility, plus Wishlist/Following/iCalendar/Reminders in Module 20 ([CALENDAR.md](./CALENDAR.md)).

- [ ] Implement basic notification infrastructure for V1 events, mentions/invites and preferences; verify privacy and deduplication.



### 4.9 Administration and operations



- [ ] Replace placeholder Dashboard, Status, Book Conversion, Integrations and Audit Log with working surfaces.

- [ ] Review common Pipeline header for Operations and Conversion; expose ingest, scan, jobs, conversion, metadata, artwork/overlay and indexing with distinct semantics.

- [ ] Provide page-specific admin settings, module-specific settings and permission-gated sections; review shared module capability/settings contract.

- [ ] Verify user CRUD/disable/delete, roles, assignments, libraries, storage, ingest roots, scan/job controls and global configuration.

- [ ] Complete metadata provider configuration, integration adapters, health, audit records, confirmations and bulk actions; no direct DB editing required.

- [ ] Verify provenance, provider matching, canonical overrides, refresh, artwork and domain-specific metadata coverage; resolve deferred write-back and enrichment boundaries.



### 4.10 Cross-cutting acceptance and release



- [ ] Verify PWA installation, responsive navigation, downloads, device-aware cache/removal and offline reading/playback across supported domains.

- [ ] Verify i18n English fallback, en-GB, French/German structure and Crowdin workflow without AI-generated translations.

- [ ] Audit accessibility, keyboard/touch, loading/empty/error/offline states and light/dark themes.

- [ ] Run full isolated CI, security regression tests, real production-style installation and upgrade, mixed-media stress and end-to-end workflows; no silent skips.

- [ ] Require each enabled V1 module to pass import/catalog, browse/search, applicable consumption, user state and administration workflows before release.

- [ ] Obtain explicit release approval; distinguish private demo versions from V1 readiness.



## 5. Existing verification debt (retained)



Reconcile against the repository before implementation. Some requirements may already have partial or complete implementations.



### Platform and administration



- [ ] Complete metadata provider configuration, integrations and operational status surfaces.

- [ ] Complete scan/processing management, administrative audit log, dangerous-action confirmations and bulk operations.

- [ ] Improve admin-facing error reporting and system health information.

- [ ] Complete general user preferences and device-specific settings/state UI where needed.

- [ ] Review account, reading, playback, downloads and notification settings completeness.



### Library, metadata and search



- [ ] Complete Shared Orders acceptance: validate fresh and populated migrations, desktop/mobile editing, large-order pagination/performance and cross-user resolution isolation. Automatic metadata-generated publication/release orders remain unimplemented.

- [ ] Extend reliable ingest coverage to remaining supported media domains after Ingest 1.0.

- [ ] Complete People search indexing and `person:` qualifier support.

- [ ] Finish relationship authorization, domain and performance verification.

- [ ] Review metadata provider coverage, canonical overrides, provenance and artwork behavior.

- [ ] Review Live TV schedule/EPG and channel discovery support.

- [ ] Complete TTRPG scope through the approved specialized-shelf architecture.



### Clubs and personal experience



- [ ] Reconcile remaining Club work-selection metadata filters with the revised Selection Rounds implementation.

- [ ] Support Club-launched watch/listen sessions within the existing playback boundary; no advanced synchronization implied.

- [ ] Complete TTRPG campaign Club context.

- [ ] Define and implement standalone personal Journal scope; existing annotations and explicit Club sharing are not a complete Journal.

- [ ] Complete activity privacy, limited rating visibility and sharing controls.

- [ ] Verify profile viewing and privacy boundaries; existing profile routes are not proof of complete authorization.

- [x] Complete remaining Goals consumption/progress candidate providers and meaningful metrics where supported. (**verified**: Unified `ConsumptionCandidateService` across Goals and Challenges covering Books, Comics, Audiobooks, Movies, TV, Live TV, Podcasts, and Music, including `active_days` and `streak_days`.)

- [ ] Ensure unknown sensitive creator metadata remains unknown; never infer it silently.

- [x] Complete Module 18 (Challenges & Achievements) feature waves & acceptance (see [CAPABILITY-MATRIX.md](./audit/CAPABILITY-MATRIX.md) & [EVALUATION-CONTRACT.md](./EVALUATION-CONTRACT.md)).

- [ ] Preserve Achievement grants, provenance and visibility; richer showcase remains future work unless approved.



### Reading, playback and offline



- [ ] Implement the reader against READER.md; verify Media Overlays, read-aloud and locator recovery after implementation.

- [ ] Review playback progress, resume, mobile/background behavior and representation independence.

- [ ] Improve download and offline UX, cache management and device-aware behavior.

- [ ] Review PWA installation, mobile navigation and offline reading/playback flows.



### Security, privacy and identity

- [x] Correct audiobook detail serialization to match `AudiobookDetail.files`: exclude storage-relative paths, location identifiers and other internal File fields. Database API regression verifies the exact allowed keys.

- [x] Resolve transient bootstrap/auth recovery: bounded single-flight requests, cancellation, status-specific recovery and Retry-After handling preserve account state on 403/429/network/temporary-server errors; only confirmed 401 expiry or explicit logout clears authentication. Production browser failures/recovery and unit regressions verify bounded attempts and stale-account cancellation. Existing rate limits, appearance account checks and authorization remain intact.



Security is a release concern throughout development, not a final cosmetic pass.



- [ ] Verify secure session lifecycle, invalidation/revocation, CSRF, cookie and security headers.

- [ ] Verify authorization matrix, object-level access, cross-user isolation and admin permission boundaries.

- [ ] Verify authentication and sensitive endpoint rate limits.

- [ ] Verify SSRF, remote resource validation and integration boundaries.

- [ ] Verify filesystem containment, symlinks/junctions, secure uploads and archive handling.

- [ ] Review sensitive information exposure, secrets, logging and administrative audit events.

- [ ] Verify privacy defaults, activity visibility, sharing and user-data deletion behavior.

- [ ] Maintain security regression coverage and production configuration review.



### Quality and accessibility



- [ ] Review large-library pagination, indexing, query bounds and job/scan concurrency.

- [ ] Audit accessibility, keyboard navigation, touch and responsive layouts across primary flows.

- [ ] Audit loading, empty, error, offline and permission-denied states.

- [ ] Review translation infrastructure and external translation workflow for French/German; do not generate translation content automatically.

- [ ] Complete V1 production readiness review when the product scope is actually complete.



### Cross-domain collection scalability



This is the owning performance backlog for bounded media and shelf collections. The findings below are source reviews unless an evidence record explicitly says measured; client virtualization is not evidence that database work, application materialization or payloads are bounded.



- [ ] Establish representative PostgreSQL workloads, including >100,000 music tracks and large Books/Audiobooks/Movie/TV libraries. Record request/query counts, response bytes, initial and next-page latency, filter/sort latency, server/client memory, mounted rows, scroll behavior, pagination correctness, and account-scoped cache behavior. Existing database/browser execution blockers and unverified claims remain tracked by the UI acceptance items above.

- [ ] Books and Audiobooks: list services load candidate memberships/work rows, apply filters and sort in application memory, then slice pages; list-item enrichment performs multiple per-item queries. Series collections are unpaged. Book Journal bookmark, annotation and entry endpoints return complete collections. Add stable, bounded server-side filtering, sorting and pagination with page-batched enrichment and preserve library membership/visibility semantics.

- [ ] Music: album browsing materializes memberships/IDs and filters/sorts in application memory before slicing; artist sorting performs per-candidate lookups. Album and playlist detail load all tracks. Add bounded, deterministic database pages and page-batched enrichment; keep complete playlist/queue actions independent of current visible page.

- [ ] Podcasts: keep show episode browsing on its existing cursor contract; benchmark representative long-running shows and verify cursor, cache and page-batched enrichment. Do not expand backend scope or turn episodic playback into a music queue.

- [ ] Movies and TV: movie/show listing materializes all memberships and matching works before slicing; page enrichment performs per-item reads, with each TV show row additionally loading every episode. Movie collection detail returns all members. TV show detail loads all show episodes and season detail loads/enriches all season episodes. Bound these surfaces as data demonstrates, while preserving complete-work actions and ordered episode/season semantics.

- [x] Shelves/Universes bounded page contract: the Shelf UI and paged endpoint use set-based recursive membership, database sorting/counting and bounded presentation resolution. A full accessible candidate/fact relation may still be constructed/evaluated before page slicing; capture and review plans at 100k, then Wave E controls performance acceptance. The legacy `getUnifiedMembership` and no-page detail endpoint remain unbounded for compatibility; identify consumers and migrate them to bounded retrieval or complete-collection batch contracts before V1 acceptance.

- [ ] Adopt a shared collection-loading contract where service boundaries allow: authorization, filtering, deterministic ordering and pagination in the database; stable cursor semantics; bounded application materialization; page-batched rather than per-row enrichment; bounded response payloads; efficient totals/filter aggregation; bounded client cache and rendering. Define totals independently of loading every record. Keep full-collection exports, queue/order operations and batch actions correct independently of which page is visible.

- [ ] Review high-cardinality search and candidate filters (several domain list services cap provider results at 200) for completeness and indexed server-side behavior. Do not silently change visibility rules or use client filtering of partial candidate sets.



## 6. Scope decisions and technical deferral reconciliation



- [x] Physical ownership and multiple-copy management are V1; Wishlist and release-driven acquisition/calendar workflows are V2. See [V1-SCOPE.md](./V1-SCOPE.md) and [PHYSICAL-MEDIA.md](./PHYSICAL-MEDIA.md).

- [x] V1 Shelf §4.5 functional completion (Waves D–E) and performance/UI/release acceptance (Wave E) completed and verified — see [SHELVES-MATURITY-TRACKER.md](./audit/SHELVES-MATURITY-TRACKER.md). Includes core non-disableable platform infrastructure, Unified Shelf UX, narrowly scoped V1 Live Mirroring (`0020_shelf_mirrors.sql`), canonical People/Comics/Audiobooks/Podcasts/Books reconciliation, cross-domain rules/Saved Views/bulk selection across all 7 active media domains (Photos and TTRPG excluded safely from active scopes), bounded Home/Club/Directory/Order consumers (`0021_shelf_performance_indexes.sql`), `< 200 ms` p95 100k/5k/1M scale benchmarks, UI 1.0 compliance, and authenticated production browser acceptance across desktop/tablet/mobile in dark and light themes. The dedicated Universe roadmap is tracked in [todo_universes.md](./todo_universes.md); fictional Shared Timelines and dependent integrations are V2. See [universes.md](./universes.md).

- [ ] Resolve full-text content scope, specialized shelves, theme/font/widget expansion. External executable plugins are V2.

- [ ] Reconcile every historical deferral in deffered_scopes.md against V1 requirements; do not interpret pass deferral as product deferral.

- [ ] Review missing video metadata enrichment, TV scan processor, EPUB cover embedding, tag write-back, podcast streaming/cache and technical detail APIs against actual supported workflows.

- [ ] Establish V1 native extension contracts for declarative themes, pipeline insertion hooks and metadata parsers; external executable plugins are V2. Review federation prerequisites in V1 only where needed to avoid incompatible identity, privacy or Club boundaries; federation itself is V2.

- [ ] Update V1-SCOPE.md to reflect approved ownership and other decisions; correct stale implementation order and references to V2 sections.



## 7. Backlog maintenance



- Keep release priorities at the top; move completed items into release notes or feature documentation.

- Record acceptance criteria in the relevant feature specification when a task becomes substantial.

- Track defects with reproduction and verification status rather than accumulating stale test logs.

- Do not mark a feature complete solely because a schema, endpoint or screen exists.

- Do not silently change V1 scope or assign future release dates.

- Preserve the historical tracker separately; it is not active implementation authority.



## 8. Public documentation coverage



- [ ] Migrate verified V1 workflows into the public Starlight documentation repository, covering media modules, ingestion, metadata, shelves, Universes, Orders, physical ownership, reading history, journals, playback, Clubs, goals, administration, deployment, and user preferences.

- [ ] Replace feature-page placeholders only after checking the owning routes, services, tests, and acceptance evidence; mark experimental, in-development, and planned behavior explicitly.

- [ ] Capture non-sensitive desktop and mobile screenshots for Home, library browsing, reader, playback, administration, and interaction states from isolated fixtures.

- [ ] Reconcile public documentation pages when implementation or V1 scope changes; keep the public coverage report current.

- [ ] Complete application-side OpenAPI route-contract migration as a separate V1 workstream before publishing generated endpoint reference pages. Do not hand-author or infer endpoint schemas in the docs repository.





## Consolidated remaining-work handoff — 2026-12-09



1. **Functional blockers:** use the remaining functional-boundary row in [todo_ingestion.md](todo_ingestion.md#consolidated-functional-disposition--2026-12-09) and actual unresolved regression evidence. General approval/bulk identity correction/dependency workflows, managed no-hash transfer and configurable missing-content removal remain owning V1 work; no unsafe automatic behavior was invented. Supported manual review/refresh, reference-only storage and source/history preservation remain usable.

2. **Performance/scalability:** ING-23, TASK-16 scale/low-resource tests, full catalog sizing, broader subject coalescing and ADMIN-17.10. Reproducible workloads are prepared; only ten-item correctness smoke executed.

3. **Deployment/platform:** native Windows backup, physical/network filesystem and power-loss matrices, clean production image and supported architecture acceptance. Linux backup/restore now passes in disposable Docker tooling.

4. **Security/release:** exhaustive authorization/SSRF/filesystem review, distribution licensing for optional processors, image scans/SBOM/provenance, clean/demo install and release CI remain separate. No release/tag/push/publication.

5. **Explicit V2:** executable marketplace/plugins, wizard UI, automatic upgrades, federation and unsupported social integrations retain their approved deferrals. Dashboard and Status remain intentional placeholders.

6. **Unrelated V1 product:** reader/Media Overlay playback/TTS, broader playback/offline/PWA, shelf/campaign/Club/product completion and accessibility remain in their owners. Successful ingestion is not reader/player completion.

## Deferred Cross-Module Refinements (Recorded at Universes Closeout)

- **Search maturity:** Implement global `universe:` and `shelf:` search qualifiers, followed by removal of redundant local Universe directory and collection search inputs.
- **Shelves / Universes:** Consolidate Shelf and Universe creation/editing components.
- **Home / Universes:** Evaluate reusing Home widget configuration controls for Universe presentation editing.

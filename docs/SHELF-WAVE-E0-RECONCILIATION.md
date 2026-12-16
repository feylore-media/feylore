# Shelf Wave E0 reconciliation and closure plan

**Date:** 2026-12-16  
**Repository baseline:** `236a39a` — Wave D5 closeout  
**Disposition:** Reconciliation only. No functional implementation or query
optimization was performed for E0.

This record reconciles [V1-SCOPE.md](./V1-SCOPE.md), [todo.md](./todo.md),
[universes.md](./universes.md), [todo_universes.md](./todo_universes.md),
[orders.md](./orders.md), [clubs.md](./clubs.md), the Photo/TTRPG owning-domain
sections in `todo.md`, and [todo_v2.md](./todo_v2.md) against the current
repository. Historical wave reports remain useful evidence for what was tested
at that time; statements below describe current status as of the baseline.

## 1. Executive reconciliation

Wave A–D5 delivered the shared Shelf foundations and most functional Shelf
features. Shelf §4.5 is **not accepted**. Remaining functional V1 work includes
an explicit owner-domain resolution for Photo and TTRPG references, saved-view
parity beyond Books and Movies, and domain-library bulk selection/actions beyond
the existing Books surface. Wave E performance and release acceptance also
remain open. The dedicated Universe feature remains separately open in
`todo_universes.md`.

The audit found two scope decisions that must remain visible:

1. `V1-SCOPE.md` says Photos are deferred from V1, while Shelf §4.5 names a
   Photos scope and the accepted Wave D carry-forward explicitly keeps the Photo
   identity/access blocker outstanding V1 work. `todo_v2.md` currently lists
   the Photos domain under V2. This does not authorize presenting person
   portraits as Photo Works. The release owner must decide whether Photo Shelf
   subjects are excluded from V1 with an explicit scope change, or whether a
   bounded Photos-domain identity/access slice is a V1 dependency.
2. TTRPG currently classifies existing Book Works in a user/library context;
   it has no independent canonical TTRPG Work. Shelf scope and generic subject
   unions nevertheless include `ttrpg`. The accepted carry-forward keeps the
   Shelf blocker explicit, while current V1 scope does not require a second
   bibliographic identity layer. Before E1, the TTRPG owner must confirm that
   Shelf membership is Work-level Book membership with viewer-specific TTRPG
   context predicates, or specify a different domain-owned identity contract.
   Do not synthesize Shelf-local identities.

The current domain adapters cover Books, Movies, Audiobooks, Music Albums,
Tracks and Artists, TV Shows and Episodes, and Podcast Shows and Episodes.
Photo and TTRPG deliberately fail closed. D5 reverse discovery is target-bound
and batch-evaluates dynamic rules; ordinary forward effective membership uses
the set-based recursive SQL architecture introduced in Wave C. Exact counts,
candidate scans, branching path expansion, legacy unbounded callers and
cross-domain UI parity are still release risks.

## 2. Requirement-level status matrix

Status meanings: **Implemented and validated** means implementation and
wave-specific evidence are recorded; it is not overall V1 acceptance.
**Implemented, validation incomplete** means code exists but the stated
acceptance evidence is incomplete. **Partial** means a material requirement or
domain is still missing. **Blocked** means the owning domain/platform lacks a
safe prerequisite. **V2** means explicitly deferred by the current decision.

| Requirement | Current status | Evidence and remaining boundary |
| --- | --- | --- |
| Preserve manual inclusions, exclusions and dynamic rules together; exclude locally and clear exclusion on explicit re-add | Implemented and validated | Wave A regressions in `tests/shelves.test.ts`; direct/rule/inherited provenance and exclusion precedence also covered by Waves B–D5. |
| Accessible subject identity, account isolation, personal-vs-accessible media, privacy-safe counts/order/source/positions and atomic authorization | Implemented and validated for supported domains | Wave A and D2 PostgreSQL evidence in `universes.md`; Photo/TTRPG remain blocked and fail closed. |
| Personal, shared, collaborative and Club-governed Shelf authorization; revocation and Club deletion fallback | Implemented and validated | D2 Club/Shelf tests and populated migration evidence in `universes.md`, `clubs.md`; Order authorization remains separate. |
| Scope-aware direct, dynamic, inherited membership; alternate paths, local exclusions, source provenance and deduplication | Implemented and validated | Wave B/C and D5 tests. Graph access itself does not grant access. |
| Multiple parents, edge ordering, cycle prevention, transactional depth checks, configurable 1–4 edge limit, safe detach/delete | Implemented and validated | Migration `0098`, advisory transaction lock, Wave B integration tests and browser acceptance. Lowering the limit does not delete existing edges. |
| Set-based forward effective membership, sorting, page retrieval, deterministic identity tie-breaks and exact counts | Implemented, validation incomplete at release scale | Wave C implementation and 1k/10k/100k preliminary sample; D0 identified full count/evaluation spill and cardinality-estimate errors. Controlled Wave E evidence is outstanding. |
| Reverse subject-to-Shelf discovery for supported domains, including dynamic and inherited membership | Implemented and validated with bounded limits | D5 direct index lookup, batched target-only rule evaluation, authorized ancestor paths, exclusions/scope/alternate paths and forward/reverse tests. Explicitly rejects more than 2,000 accessible Shelf candidates or 5,000 path rows. |
| Dynamic rule engine, nested expressions, relative dates, exact stable Book Series/Movie Collection identifiers, viewer activity and invalid-rule fail-closed behavior | Partial | Core compiler and rule editor work; stable Series/Collection predicates landed D1. Full library filter parity is not present across domains. Stored unsupported expressions fail closed; manual membership remains. |
| Save library view as Shelf, explicit static snapshot/dynamic expression, complete accessible static result, domain/sort preservation | Partial | Functional for Books and Movies. Other domain browse controls are not advertised. Static snapshots are complete accessible result sets. Exact parity gaps are in §4. |
| Bounded bulk membership API: add/remove/exclude, re-add/clear exclusion, transactional no-partial-unauthorized behavior and limits | Implemented and validated | D1 API tests and input limit are recorded in `universes.md`. |
| Selection-based bulk add from domain library pages | Partial | Books browse has bounded selection and add actions. Movies, Audiobooks, Music, TV, Podcasts and TTRPG browse surfaces lack equivalent Shelf selection actions. Shelf-detail selection supports remove/exclude for returned page rows. |
| Batched summaries/artwork/navigation for Books, Movies, Audiobooks, Music Tracks/Artists, TV, Podcasts | Implemented and validated for current adapters | Existing domain services supply summaries. Photo/TTRPG have no safe domain-backed summary/access contract. D4/D5 query samples are preliminary. |
| Custom uploaded, authorized-media and automatic Shelf/Universe artwork; revocation, fallback, reference ownership and cleanup | Implemented and validated | D4 reused managed file/artwork services, bounded representative sampling, immutable shared reference ownership and authorization tests. Existing shared quota contract is absent; upload size is bounded. |
| Independent private Shelf/Universe clone, optional recursive graph/Orders, no inherited membership copy, transactional rollback and preserved Club pins | Implemented and validated | D3 tests and browser acceptance. Artwork file references were completed D4. Cloning is independent; mirroring is not involved. |
| Basic bounded Universe directory, Work detail membership discovery and current collection-associated Order entry context | Implemented and validated | D5 tests, migration, preliminary query plans and authenticated desktop/mobile smoke. This is not the dedicated Universe feature. |
| Dedicated Universe presentation profile, configurable navigation, metadata relationships, image finder, maps/lore, collaborative curation, enhanced Orders and YAML portability | Not implemented; separate V1 track | Explicit backlog in `todo_universes.md`; do not fold into Shelf closure or silently defer it. |
| Full Shelf V1 query/UI/privacy/performance release acceptance | Not implemented | Wave E remains. Existing measurements are preliminary and not acceptance. |
| Shelf mirroring/synchronization and ingestion policy driven by Shelves | V2 / prohibited in this work | `V1-SCOPE.md` and `todo_v2.md`; not part of E1–E4. |
| Fictional Shared Timelines and dependent Club/TTRPG Timeline functionality | V2 | Current decision in `todo_universes.md`; historical V1 tables in `universes.md` are superseded. |

### Wave closeout disposition

| Stage | Current status | Evidence / remaining work |
| --- | --- | --- |
| A — membership, ownership, scope, permission, privacy and scalable contract | Implemented and validated for supported identities | Wave A API/unit/browser evidence. Club persistence was deferred from A and delivered in D2. Photo/TTRPG identity dependencies persist. |
| B — multi-parent hierarchy, recursive rollup, depth and ordering | Implemented and validated | Additive migration `0098`; transactional graph tests, concurrency and browser checks. Large-graph measurement remains E3. |
| C — filtering, set-based membership, bounded retrieval and saved views | Partial | Set-based membership and Books/Movies saved views work. Cross-domain parity, page-only/count split investigation and scale validation remain. |
| D0 — 100k query plan diagnosis | Implemented and validated as preliminary investigation | Plan evidence and query reduction in `universes.md`; exact count/temp I/O remains. |
| D1 — domain resolution, filters and bulk membership | Partial | Music/TV/Podcast adapters and exact Series/Collection predicates plus bounded API are implemented. Photo/TTRPG are blocked; saved-view parity and non-Book bulk UI remain. |
| D2 — Club-scoped visibility | Implemented and validated | Additive migration `0099`, role/revocation/deletion and Order regressions. |
| D3 — independent cloning | Implemented and validated | Recursive cloning, multi-parent preservation, independent Orders and transaction rollback covered. |
| D4 — custom artwork | Implemented and validated | Shared asset infrastructure, authorization/cleanup/revocation and bounded automatic artwork covered. |
| D5 — basic Universe and contextual Shelf/Order discovery | Implemented and validated | Additive migration `0101`; target-only dynamic batches, indexes, Work detail, directory and authenticated desktop/mobile acceptance. |
| E0 — reconciliation and closure plan | This report | No functional implementation or performance optimization in E0. |
| E1–E4 | Not started | Plan in §8. |

## 3. Photo and TTRPG identity/access audit

### Photo

**Repository evidence:** there is no Photos server module, Photo table, Photo
Work service or Photos library route in `src/server/modules`. The concrete
photo-related model is `people.photo_file_id`, used for People-owned
creator/person portrait artwork. Routes are `POST /api/v1/people/:slug/photos/adopt` and
`DELETE /api/v1/people/:slug/photos`; the People service and shared file
delivery contract own those assets. The navigation key `photos` maps to no
metadata module in `src/shared/media-modules.ts`. In contrast,
`src/shared/subject.ts` includes `photo` in a generic Work union,
`src/shared/shelf-scopes.ts` exposes a Photos scope, and the Shelf resolver
explicitly returns no accessible identities for `photo`.

**Why Shelf cannot safely resolve it:** the blocker is foundational domain
identity and authorization, not a missing adapter. A person portrait is artwork
about a Person; it is not a library Work and does not have per-Photo ownership,
library membership, search identity, navigation or access semantics. Treating
the file or person ID as a Photo subject would leak identity/access boundaries
and conflict with the file-vs-Work invariant. Existing D1/D5 behavior correctly
fails closed.

**Affected contracts:** Shelf membership/discovery and artwork, Work detail,
generic subject-based Orders/resolution, domain search, library membership,
module enablement and any Photos browsing/download surface. The audit did not
find a Photos Work API to extend. Existing creator portrait APIs must retain
their People-specific authorization and must not be reused as collection
membership.

**Smallest safe path:** first resolve the release-scope discrepancy above. If
Photo Work support is V1, the Photos owner must define canonical Photo identity,
owner/library membership, private access and revocation, stable API/navigation
identity, list/detail summaries, artwork-vs-original-file rules, search and
deletion behavior. Then add a domain adapter to Shelf and Orders and test all
identifiers/counts/artwork under access revocation. Schema work is expected for
canonical Photo records and indexes; the polymorphic membership table itself
does not provide a safe authorization contract. Do not add a Shelf-specific
Photo identity. If Photos remains out of V1, explicitly update the Shelf
release contract/backlog to defer Photo membership rather than marking its
current blocker complete.

### TTRPG

**Repository evidence:** `ttrpg_publication_contexts` is explicitly documented
in `src/server/db/schema.ts` as classification and user metadata on existing
Book identities, not a new Work type. Its primary key is `(user_id, book_id,
library_id)`; it stores `resource_type` and JSON metadata. The listing service
joins the context to `books` and to `library_memberships` for the same
`user_id`, returns the Book ID/slug/cover and links to `/books/:slug`. The
TTRPG publication UI filters by system, publisher, edition and resource type,
but each card is still a Book. There is no independent TTRPG detail or access
service. The Shelf resolver fails closed for `ttrpg`; Club Work handling also
rejects TTRPG works as unsupported even though some generic Club contracts
name that subject type.

**Why Shelf cannot safely resolve it:** identity and authorization semantics
are unsettled. A context is private to a user and library and is not a globally
stable Work. The same Book may have multiple TTRPG contexts, and accessing the
Book does not authorize another user's context metadata. Using a context-row
key as a synthetic Work would introduce a parallel identity. Using the Book ID
without a viewer-scoped context projection would conflate ordinary Book
membership with one user's TTRPG classification.

**Affected contracts:** Shelf and Order references, dynamic filters, Work
detail/navigation, Club campaign resources/selection, search, statistics and
calendar subject lists. The current TTRPG collection route and campaign
resource APIs use existing Books or user/Club context records; they do not
establish a generic TTRPG Work access service.

**Smallest safe path:** prefer Book as the canonical Work identity, consistent
with `V1-SCOPE.md` and the schema comment, and make any TTRPG presentation a
viewer-scoped projection of the current user's authorized Book context. Before
E1, the TTRPG owner must decide whether a Shelf membership means the Book Work
(one membership across its contexts) or a context association that remains
private to one user/library. The former likely needs no new bibliographic
identity migration but needs domain-owned batch access/summary/filter
contracts; the latter needs an explicitly designed context identity and
permission model and likely schema/API work. Do not treat generic
`WorkSubjectType = "ttrpg"` as proof that such an identity exists.

## 4. Saved-view filter compatibility

The persistent contract is the nested `ShelfExpression` validated by
`shelf-rule-fields.ts` and compiled by `shelves/filter-compiler.ts`. Current
field contexts are media metadata, viewer activity, library membership,
temporal predicates, availability and personal physical ownership. Text/date
filters use values; Book Series uses UUID identity and Movie Collection uses
the stable six-character collection ID. Invalid/unsupported fields fail
closed. The domain browser query implementations remain separate; the shared
contract does not yet guarantee filter parity.

| Domain / browse surface | Current browse membership filters | Shelf predicate parity and value contract | Viewer/privacy context | Saved-view status / missing work |
| --- | --- | --- | --- | --- |
| Books | Search/title, author, series, genre, favorite, continue-reading, availability, physical format/location, on-loan, signed; sort and recent view | Supported: title/creator/genre, favorite/status, date-added, accessible membership, availability/physical-copy fields; stable `bookSeriesId` exact ID. Save mapper covers represented filters. `recent` is a sort mode, not a portable membership rule. | Access is viewer library membership or own physical holding; favorite/progress and physical copy state are viewer-specific. | Save as Shelf implemented. Reconcile availability defaults and every physical predicate against browse service semantics; retain only current supported rules in UI. |
| Movies | Search/title, director, genre, stable collection, favorite, continue-watching; sort and recent view | Supported: title/creator/genre, favorite/status, date-added, accessible membership; exact stable `movieCollectionId`. `recent` is ordering, not a recent-only predicate. | User favorite/progress and library access are viewer-scoped. | Save as Shelf implemented. Exact stable ID mapping landed D1; verify browse/Shelf semantics on upgrade and module-disabled definitions. |
| Audiobooks | Search/title, author, narrator, series, genre, favorite, continue-listening; sort/recent | Shelf currently supports generic favorite, date-added, status and accessible membership for audiobook, but no audiobook title/creator/genre/series/narrator predicates. | Favorite/progress and membership are viewer-scoped. | Not offered in Save view UI. E1 must add only domain-backed predicates with stable series/narrator IDs or explicitly omit non-equivalent filters. |
| Music Albums | Search/title, artist, genre, favorite; sort by title/artist/date/release and recent | Shelf supports favorite, date-added and accessible membership for Album; text metadata/artist/genre predicates are not declared for Album. | Favorites and Album library membership are viewer-scoped. | No Save view action. Add only predicates compiled from canonical Music relationship IDs and owning domain semantics. |
| Music Tracks | Track browsing is Album-contextual; no equivalent global filter surface audited | Shelf supports generic date-added/accessibility and favorite contract; `status` does not list Track. No persistent title/artist/album predicate. | Access derives from a viewer-accessible Album; track-level personal state may differ from Album state. | No Save view action; need decide if Track is a saved-view domain before exposing fields. |
| Music Artists | Search and sort by canonical Artist name or date-added; photo-people view is a separate People projection | Shelf supports generic date-added/accessibility and favorite; no title/name or artist-person-photo predicate. | Artist access is derived from viewer-accessible Albums; artist photo grid is People-owned and is not the Artist Work identity. | No Save view action; distinguish Artist Works from People pages and their artwork/access contracts. |
| TV Shows | Search/title, genre, favorite, continue-watching; sort by title, added, updated, premiere date | Shelf supports favorite, date-added, status and accessible membership; TV genre/title predicates are not declared. `premiereDate` is not a Shelf sort field. | Show access, favorite and playback state are viewer-scoped; episode access derives from its Show. | No Save view action. Add domain-backed Show predicates; separately define whether parent/episode rules should match browse. |
| TV Episodes | Navigated within Show/Season; episode filters are parent/season/state and playback context, not global library browse | Shelf supports generic date-added, favorite and status for Episode, but has no stable parent Show/Season relationship filter or episode title field. | Access is via accessible parent Show; progress is episode/viewer state. | No Save view action. Model exact parent/season IDs only if the domain contract exposes them and the semantics persist meaningfully. |
| Podcasts / Episodes | Home focuses subscriptions, discovery and continue listening; Show/Episode pages are contextual | Shelf supports favorite/date-added; `status` applies to Podcast Episode. It has no Podcast title/author/show metadata predicate or subscription filter. | Podcast catalog visibility and local subscription/library state differ; episode access derives from an accessible Show and viewer state. | No Save view action. Subscription is not automatically equivalent to library membership; define exact public/local discovery semantics first. |
| TTRPG publications | Search/title, system, publisher, edition, resource type; cursor is a Book ID | No safe `ttrpg` identity predicate. These filters read the current viewer's `ttrpg_publication_contexts` and must not be evaluated against another viewer's context. | Context row is user+Book+Library scoped; Book access is separate. | Blocked by domain identity/access decision in §3. No TTRPG Saved View UI. |
| Photos | No Photos library browse domain exists; person portrait management is separate | No Photo Work identity, access predicate or membership value representation. | Person photo is sensitive artwork with People-domain access. | Blocked/out of current implementation. Resolve V1/V2 scope discrepancy in §3. |

**Not membership filters:** pagination cursor/limit, selected IDs, selection
mode, grid/list layout, transient UI panel state and ordinary sort direction
are not predicates. Sorting is saved configuration only where represented by
the Shelf sort contract. Book/Movie `continue` maps to viewer status; `recent`
changes ordering by added/progress context in the owning service and must not
be silently converted into a narrower membership rule. Current Save view
controls intentionally exist only on Books and Movies.

**Lossy or unsupported behavior:** the current dynamic rule registry is much
narrower than the live browse filters outside Books/Movies. Do not advertise a
Save view option for those surfaces until every persistent membership predicate
has a stable value representation, matching semantics, viewer-scoped access and
module-disable behavior. Existing unsupported stored expressions must remain
nonmatching rather than broadening a Shelf.

## 5. Frontend integration audit

| Surface | Current state | Gap carried into E1/E4 |
| --- | --- | --- |
| Books library | Save static/dynamic view, selection among loaded result rows with bounded bulk add, Shelf drag/drop affordance and filter state. | Bulk UI is add-only; all-matching vs loaded/selected scope needs explicit user wording and operation limit feedback. Exclusion/remove actions are not a domain-wide selection surface. |
| Movies library | Save static/dynamic view with filter mapper and exact collection-ID lookup. | No selection-based Shelf bulk actions. |
| Audiobooks, Music, TV, Podcasts libraries | Domain-specific filter, cursor and layout surfaces remain intact. | No Save view or Shelf bulk selection. Podcast home/discovery is subscription-oriented, not an equivalent unified browse list. |
| TTRPG publications | Existing Book-backed cards, filters and links to Book detail. | No independent TTRPG Shelf subject or bulk controls; do not map one context row to an arbitrary Work ID. |
| Photos | People portraits only. | No Photo Work detail/library page. |
| Work details | Reusable D5 discovery on Book, Movie, Audiobook, Album, Artist, TV Show/Episode and Podcast Show/Episode pages. Displays accessible direct/dynamic/inherited Shelves and collection-associated resolved Order entries. | No Photo/TTRPG detail subject. Verify keyboard/mobile actions and domain route coverage in E4; current Work component is discovery/navigation, not an all-domain add/remove editor. |
| Book detail legacy relation | Existing `/books/:slug/shelves` hook/component coexists with generic reverse discovery. | Duplicate read/presentation source can diverge; E2/E4 should decide whether to remove the legacy read once all consumers are audited. |
| Shelf detail | Effective/direct toggle, hierarchy navigation/attach/detach/move/order, artwork/editor, clone, membership removal/exclusion and page loading. | Bulk UI operates on loaded detail rows; verify exact count/page actions, error/retry and keyboard/touch reorder across long/multi-parent graphs. |
| Universe directory/detail | D5 bounded search/cursor directory and shared Shelf detail/action system. | Dedicated Universe presentation is separate V1 backlog; directory page has no total-count contract. |
| Club Library | D2 distinguishes governed Shelves from independent references; visibility and management use Club roles. | Continue role/lifecycle/revocation browser acceptance during full E4; never rely on the list UI as authorization. |
| Artwork | Shelf cards, Work detail association context, Shelf/Universe detail, Club reference and Home use shared Shelf artwork resolver where present. | Audit every Home/domain card consumer for batched viewer-aware resolution and fallback under revocation. |
| Orders | Shelf/Universe Orders tab, Work detail contextual entries and Club schedule pinning use existing Order contracts. | D5 Work detail associations are Shelf/Universe-linked Orders only; do not imply Club schedule or standalone Order associations. Validate unresolved entries and accessible revision semantics remain unchanged. |

Desktop/mobile evidence exists per A, B, C and D-stage scripts in
`scripts/acceptance`. It is wave-specific smoke evidence, not comprehensive
release acceptance for all domains, themes, keyboard, touch and error states.

## 6. Query and API boundary audit

### Public and internal consumers

| Path / consumer | Current contract | Boundaries and risks |
| --- | --- | --- |
| `GET /api/v1/shelves` | Returns accessible Shelves as an array, optionally scope/kind filtered. | No page/limit contract; shared by Shelf UI, Books bulk UI, DnD, Club reference picker and Books/Movies Home. |
| `GET /api/v1/universes` | D5 bounded keyset page; deterministic name/ID sort; viewer-aware artwork. | No exact total. Search uses name/description. |
| `GET /api/v1/shelves/:id` | Page query can use database membership page/count; no-page compatibility form returns a full resolved Shelf detail. | Legacy no-page callers must be found before default behavior changes. |
| `GET /api/v1/shelves/:id/items` | Optional bounded page; no-page legacy response materializes all effective membership. | Response pagination is not the same as bounded database evaluation: exact page/count may still evaluate all accessible matching candidates. |
| Book/Movie `GET /:work/shelves` | Domain legacy association routes remain; Book detail has a separate query hook. | Coexists with D5 `/shelves/subject`; risk of duplicate requests and different direct-only vs effective semantics. |
| `GET /api/v1/shelves/subject` | D5 bounded reverse discovery; subject access first, candidate Shelf bound 2,000, path row bound 5,000, dynamic rules in 250-Shelf target batches. | Discovery returns rows, not a total. Dynamic batch count grows by one per 250 rule-bearing Shelves; no full Shelf membership is materialized. |
| `POST /shelves/view-preview`, `POST /shelves/from-view` | Exact accessible matching count/sample; static snapshot inserts the full matching accessible result set; dynamic retains rule/sort. | Preview and snapshot can scan/evaluate full candidate sets. Not a visible-page snapshot. |
| `POST /shelves/:id/items/bulk` | Bounded transactional add/remove/exclude/re-add operation. | Book library exposes add; Shelf detail exposes remove/exclude on selected loaded rows. Other domain libraries do not expose it. |
| `GET /api/v1/clubs/:id/shelves` | D2 Club membership/role-aware list and references. | Treat authorization as server-enforced; assess pagination against large Club Shelf counts in E2. |
| Club selection import | `ClubSelectionService.importShelf` calls `ShelfService.listItems` (full effective membership), then rejects if length exceeds 500. | It materializes the unbounded Shelf before enforcing the cap. E2 should request a bounded 501-row set-based pool and preserve source scopes/authorization. |
| `ShelfService.addItem` provenance validation | Calls full unified membership to determine current direct/rule/inherited sources. | Per-mutation full effective membership can be unbounded. Replace with target-scoped source predicate in E2 without changing exclusion semantics. |
| Home: Books/Movies pages | `GET /shelves?scope=...`, then parallel no-page `GET /shelves/:id` for first six Shelves. | Up to six full membership evaluations/resolutions per Home render; clear N+1/detail fan-out, even though each result is wrapped in a list. |
| Home API Shelf previews | Shared Home response returns bounded preview rows/artwork in one service path. | Preserve batched artwork and exact response privacy; compare to domain Home implementation before consolidating. |
| Shelf/Universe Orders | Shelf/Universe detail fetches associated revisioned Orders; D5 subject endpoint resolves current Order entries for discovered Shelf IDs. | Contextual entry path has a hard 100-result safety bound and returns no total. Association never grants Order edit or media access. Club schedules pin revisions separately. |

### Query plans, indexes and amplification

- Forward effective membership: indexed recursive relationship traversal plus
  direct inclusions/exclusions and one set-based rule/candidate SQL query in the
  bounded page path. Local path rows must remain for scope, exclusion and
  alternate-path correctness. At configured maximum depth four, branching can
  still expand path rows substantially.
- D0's 100k plan found severe estimate errors, full candidate scans at fixture
  cardinality, external merge sort and exact-count work. Root-local path
  expansion was halved, and irrelevant candidate facts are omitted; the
  reported post-change 1,069.89 ms single run still does full count/evaluation
  and spills to temporary storage. Preserve this improvement; do not increase
  global PostgreSQL memory or add caching/materialization without evidence.
- Reverse direct discovery uses `shelf_items_subject_shelf_idx`; resolved Order
  entry lookup uses `media_order_revision_entries_subject_idx`. D5 observed
  Index Only Scans in its fixtures. Rule evaluation is target-constrained and
  batched; 1,001 Books / 251 dynamic Shelves used 14 DB calls (two rule batches)
  in the recorded test. These are fixture observations, not scale guarantees.
- Directory artwork is resolved through `toPublicMany` and existing artwork
  access contracts; D5 recorded 13 calls for two automatic-artwork Universes.
  D4 recorded 16 calls for four dynamic Shelf artwork summaries and earlier
  71-call behavior before batch summary resolution. Audit list/Home paths for
  future N+1 regressions.
- Many ordinary domain browse services currently gather IDs and perform
  filtering/sorting in application memory before slicing a cursor page. The
  Shelf saved-view static snapshot must preserve the full result, but normal
  list page retrieval should not be conflated with full-result evaluation.
  E2 should reconcile domain browse query architecture rather than invent a
  competing generic filter engine.

### Count contract

Exact totals are consumed by Shelf detail's bounded page and by library views;
preview/static-snapshot flows also need an exact matching count for their
confirmation semantics. Reverse Work discovery and the Universe directory do
not currently require totals. Legacy whole-array endpoints have no page/count
metadata. E2 must inventory clients that depend on the exact `page.total`
before offering page-only retrieval or deferred/optional count. Do not silently
change Shelf detail or domain library count semantics.

## 7. Wave E benchmark design

No new performance measurements were generated in E0. Reuse the disposable
PostgreSQL 16 integration setup and the scale fixture in
`tests/shelves.test.ts`; the repository currently has no Shelf-specific
standalone benchmark runner comparable to `scripts/ingestion/benchmark.ts`.
E3 should extract/reuse the Shelf fixture logic as an explicit opt-in benchmark,
not add it to normal PR CI. Preserve `scripts/acceptance/shelf-wavec-browser.mjs`
and D5 EXPLAIN fixtures as deterministic functional/per-query checks.

### Workload matrix

For 1k, 10k and 100k subjects, and an optional 500k stress tier, vary:

- 1/10/100/1,000 Shelves and 1/10/100 users, with owner/shared/collaborative/
  Club-governed access distributions and independently accessible/inaccessible
  subjects.
- Static-only, dynamic-only and mixed rules; 0/1/10/250/251/1,000
  rule-bearing Shelves; simple equality, nested AND/OR and viewer-state rules.
- Flat hierarchy, maximum-depth chains, branching trees, multiple parents,
  overlapping descendants and exclusions that affect one of several paths.
- Forward first-page and later-page retrieval, direct-only/effective views,
  exact count, a page-only diagnostic variant, reverse subject discovery,
  static snapshot, rule preview, and target lookups at batch boundaries.
- Automatic artwork with 0/2/12/max candidate representatives per Shelf and
  inaccessible/revoked artwork; zero/1/10/100 associated Orders with
  unresolved and resolved entries.
- Bulk mutation at the supported input limit, clone with and without recursive
  descendants/Orders, plus concurrent reads and authorized graph/membership
  writes. Ingestion should be a separate concurrent workload with equivalent
  fixture metadata and a recorded rate; do not combine it with an unrecorded
  background job load.

### Method and reported measures

Use deterministic fixture seeds and unique test identities in a disposable
database only. Record OS/kernel, CPU model/core count, RAM, storage type, Node,
PostgreSQL exact version, container CPU/memory limits, schema/migration head,
PostgreSQL settings, row counts, indexes, `ANALYZE` state and concurrent load.
Do not compare numbers across unlike hosts as if they were a regression.

For every workload, run migrations and fixture setup separately from timed
requests. Capture one cold-cache run only where the environment can actually
control/describe cache state; otherwise label it uncontrolled. Warm up with at
least five requests, then collect at least 30 sequential request samples and
three independent seeded repetitions. For concurrency, report 1/5/20 clients,
run at least three repetitions, and include request/error rates. Avoid running
other builds/tests during measurements.

Capture parameterized `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` for the main
forward query, count, reverse direct lookup, dynamic target batch, hierarchy
traversal, artwork summary and Order lookup. Record estimated/actual row
cardinalities, scan/join type, sort method and spill, shared/local/temp blocks,
planning/execution time and loops. Pair DB plans with endpoint p50/p95/p99,
database call count, app CPU, heap/RSS delta, response bytes, page size, and
count/result correctness.

### Proposed gates versus accepted targets

- Hard correctness gate: no inaccessible identity/metadata/count/artwork is
  present; forward/reverse membership agrees; exact count equals membership;
  pagination is stable under deterministic tie-breaks; operations remain
  atomic.
- Hard scalability gate: per-subject query count must not grow linearly with
  result cardinality. Count and page retrieval are reported separately. Dynamic
  query growth must match explicit rule-batch boundaries, not individual
  candidate counts. Query budgets must be stated per route/workload before the
  benchmark run.
- Hard resource gate: no unbounded response or per-subject artwork resolution;
  measured working set and response bytes stay within the existing route/page
  contract and documented deployment limits.
- Latency/throughput thresholds require an approved deployment profile and
  user-visible SLO. Existing local single-run samples do not establish a target.
  E3 must bring measured baselines, confidence/range and candidate budgets for
  approval; no arbitrary p95 value is considered accepted by this plan.
- The 500k tier is opt-in stress evidence and must have a preflight estimate of
  fixture size, temporary disk and runtime. CI remains unaffected.

## 8. Remaining implementation plan

### E1 — Functional gap closure and owning-domain dependencies

**Dependencies:** resolve the two release/identity decisions in §1 and §3;
confirm each affected V1 requirement in `V1-SCOPE.md` before schema changes.

1. Photo owner: either document an explicit V1 exclusion for Photo Shelf
   subjects, or implement canonical Photo Work identity, membership/access,
   navigation, summary and file/artwork rules in the Photos domain; then add
   batched Shelf/Order adapters. Expected additive Photo-domain schema and
   indexes only if V1 requires the domain.
2. TTRPG owner: settle Book Work vs private context semantics. Add the minimum
   batched context access/summary and stable filter values in the TTRPG owner
   service; do not create Shelf-specific IDs. Expected schema depends on the
   accepted identity decision.
3. Extend saved-view parity only where existing domain browse predicates can
   map exactly to stable typed values and viewer-owned state: Audiobooks,
   Music, TV and Podcast first; decide whether Track, Artist, TV Episode and
   TTRPG are valid saved-view domains. Keep unsupported controls absent and
   existing rules fail-closed.
4. Add selection-based Shelf bulk actions to eligible domain library views,
   with selected-loaded-items vs all-matching wording, the shared 100-item API
   limit, permission-aware targets and transactional failure display. Books
   selection currently exposes only add; review parity for remove/exclude.
5. Reconcile duplicate Book Work-to-Shelf reads and complete domain-specific
   add/remove/exclusion UI without duplicating the reverse-discovery contract.

**Validation:** owning-domain access/identity tests, Shelf API and migration
tests, disabled-module and private state regressions, saved-view parity tests,
bulk atomicity/limit tests, and authenticated desktop/mobile keyboard/pointer/
touch acceptance. Run additive fresh/populated migrations only if required by
the domain design.

### E2 — Query optimization and bounded API retrieval

**Dependencies:** E1 identity/filter contracts; preserve D0 indexes and SQL
improvement.

1. Replace unbounded `GET /shelves` array responses with an additive bounded
   page contract and migrate Shelf picker, Club picker, DnD and domain Home
   consumers. Preserve a compatibility window for external/API clients.
2. Inventory and migrate full-membership callers: no-page
   `GET /shelves/:id`, no-page `GET /shelves/:id/items`, `ShelfService.addItem`
   provenance, and `ClubSelectionService.importShelf`. Club selection should
   fetch at most 501 authorized entries before returning its existing 500-item
   rejection.
3. Replace Books/Movies Home's list-then-six-full-details pattern with a
   batched preview projection using existing resolver/artwork services.
4. Measure exact-count consumers. Add page-only/optional-count semantics only
   if consumers can preserve their behavior; keep exact counts for Shelf
   preview/snapshot and any UI that displays totals.
5. Reconcile domain browse services' fetch-all/filter/sort-then-page code with
   existing owning query services and indexes. Do not add parallel generic
   filter metadata or cache/materialization infrastructure.
6. Verify set-based reverse and forward query calls at rule-batch boundaries;
   audit candidate facts, per-path row expansion, presentation summaries,
   artwork and Order association lookups for N+1 work.

**Migration risk:** indexes/constraints only where EXPLAIN proves they are
missing; migrations additive and validated against fresh and populated DBs.
**Validation:** consumer/API compatibility tests, query spies, forward/reverse
consistency, query plans, privacy/count/pagination tests and type/lint/build.

### E3 — Controlled performance and concurrency benchmarks

**Dependencies:** E1 functional closure and E2 query contract stabilization.
Execute the plan in §7 and publish raw result artifacts with environment
metadata. Repeat the 1k/10k/100k D0 comparison; run optional 500k only after
preflight. Exercise hierarchy concurrency, rule batches, page/count separation,
artwork and Orders under mixed load. Compare against proposed budgets approved
from the measured baseline; do not claim release acceptance from a single run.

### E4 — Comprehensive release acceptance

**Dependencies:** E1–E3 completed; dedicated Universe track has its own
acceptance and is not silently bundled into Shelf closure.

Run targeted and full release-required integration/unit suites on isolated
databases; fresh and supported populated migrations; web/server typechecks,
lint, formatting and production build. Authenticated desktop/mobile acceptance
must cover every enabled supported domain, private/shared/collaborative/Club
visibility, module disablement, Shelf create/save/edit, static/dynamic rules,
bulk actions and scope, cloning, artwork/revocation, multi-parent hierarchy,
Orders/pinned schedules, loading/error/empty states, responsive layout,
keyboard, pointer and touch. Confirm cleanup of fixtures/infrastructure, review
public API compatibility and remaining V1/V2 release notes, then obtain explicit
release acceptance for Shelf §4.5. V1 release acceptance of the complete
Universe vision remains tracked in `todo_universes.md`.

## 9. Documentation reconciliation actions

This report is the current cross-wave status authority for Wave E planning.
`V1-SCOPE.md` remains product scope authority and `todo.md` remains the active
functional/release backlog. `universes.md` retains historical per-wave test
evidence; its early Wave A adapter table and statements such as “basic Universe
discovery stays open” are time-bound and superseded by D1/D5. The D1 exact
Series/Collection “not yet offered” statement is superseded by D1's stable-ID
implementation. Keep those facts only as historical snapshots, and point
readers to this matrix for current status. `orders.md` and `clubs.md` remain the
authorization/lifecycle authorities. `todo_universes.md` remains the dedicated
Universe V1 backlog. `todo_v2.md` is the authority for mirroring and fictional
Shared Timelines; the Photos listing must be reconciled with the scope decision
in §1.

No new architecture or scope decision is implied by this report. The Photo V1
scope and TTRPG subject-identity choices are unresolved and block E1 work on
those domains. E1–E4 are proposed stages, not approved implementation.

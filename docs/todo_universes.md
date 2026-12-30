# Dedicated Universe implementation backlog

**Updated:** 2026-12-30  
**Status:** V1 dedicated Universe maturity track completed and verified — see
[UNIVERSES-MATURITY-TRACKER.md](./audit/UNIVERSES-MATURITY-TRACKER.md). Fictional
Shared Timelines and dependent integrations remain deferred to V2. See
[V1-SCOPE.md](./V1-SCOPE.md), [universes.md](./universes.md), and the shared
[Shelf §4.5 backlog](./todo.md#45-shelves-relationships-and-discovery).

Universes retain the original vision: a configurable, cohesive experience for
interconnected media, fictional worlds and shared community interests. A
Universe is a presentation profile on canonical Shelf identity, not a second
membership or permission model. This file tracks Universe-specific work;
shared authorization, hierarchy, membership, filters, Orders and artwork
foundations remain in their owning specifications and TODOs.

## V1 dedicated Universe track

- [x] **Presentation profile and navigation:** configurable hero/appearance,
  overview composition, contextual navigation and graceful behavior for small
  and large Universes (`0022_universes_maturity.sql`, `UniversePages.tsx`,
  `UniverseManagementPanel.tsx`). Enable/disable presentation without moving
  membership or losing attached supported data.
- [x] **Cross-domain metadata relationships:** viewer-access-filtered canonical
  relationship projection (`GET /api/v1/universes/:id/relationships`) reusing
  `creative_work_relationships` while keeping factual Work relationships
  separate from curated Shelf membership and without title-only franchise
  guessing.
- [x] **Shared image finder:** provider-agnostic discovery (`ImageDiscoveryService`
  with Wikimedia Commons provider, query suggestions, explicit user approval,
  SSRF-safe `pinnedFetch` + magic-byte validation, and managed storage) in
  `ImageDiscoveryModal.tsx`. Never fetches or discloses inaccessible artwork.
- [x] **Static maps and lore resources:** curated `universe_maps` and
  `universe_resources` with authorized asset streaming
  (`GET /api/v1/universes/assets/:fileId`), safe HTTP/HTTPS URL policy,
  spoiler gates, and responsive zoom/pan `MapViewerModal.tsx`. Interactive maps
  and automated lore extraction remain V2.
- [x] **Orders presentation:** integrated revisioned portable Orders into
  Universe Overview & Orders tab (`ShelfOrdersPanel.tsx`), added canonical
  publication/release metadata generation preview with explicit approval
  (`POST /api/v1/orders/generate/preview`), batched multi-domain personal
  completion & next-entry navigation (`GET /api/v1/orders/:id/progress`, no
  automatic adaptation equivalence), tandem/segment metadata, and bounded
  large-Order pagination.
- [x] **Collaborative curation:** explicitly shared `universe_contributions`
  (recommendations, suggested additions, quotes, shared notes, bookmarks, video
  moments) with viewer-progress-aware spoiler hiding, editor featuring, and
  featured local/external soundtrack playlists. Private annotations, bookmarks,
  and progress remain strictly private.
- [x] **Versioned Universe YAML:** strict `schema_version: 1, kind: universe`
  export/preview/import (`create`/`merge`/`replace`) preserving unresolved
  references, excluding private data/credentials/paths/permissions/files, and
  requiring explicit approval before downloading remote asset URLs.
- [x] **Fixtures and acceptance:** verified all 5 representative Universes
  (**Marvel**, **Star Wars**, **The Riordanverse**, **Throne of Glass**,
  **Critical Role**), cross-domain and inaccessible media, disabled modules,
  permission revocation, `< 200 ms` p95 benchmarks, PostgreSQL integration
  tests, unit tests, and authenticated desktop/tablet/mobile light/dark browser
  acceptance. See [UNIVERSES-MATURITY-TRACKER.md](./audit/UNIVERSES-MATURITY-TRACKER.md).

## V2

- [ ] Fictional Shared Timelines, multiple continuities, timeline portability,
  and dependent Club and TTRPG timeline integrations. This is the current V2
  decision; it supersedes the older V1 timeline table retained for history in
  [universes.md](./universes.md).
- [ ] Interactive maps, character database/graphs, automated lore extraction,
  release discovery and remote Universe definition subscriptions, consistent
  with the V2 backlog.

## Shared foundations — track in owning backlog

- Shelf §4.5 functional completion and release acceptance: [todo.md](./todo.md).
- Basic Universe directory and Work-detail Shelf/Order discovery are implemented
  in Shelf Wave D5; see the D5 evidence in [universes.md](./universes.md).
  This shared foundation does not complete the dedicated Universe roadmap or
  Shelf §4.5 acceptance.
- Shelf query and hierarchy architecture: [universes.md](./universes.md) and
  the Wave A–C evidence in [todo.md](./todo.md).
- Current shared Shelf status and Wave E dependencies:
  [SHELF-WAVE-E0-RECONCILIATION.md](./SHELF-WAVE-E0-RECONCILIATION.md).
- Shared Orders and portability: [orders.md](./orders.md).
- Relationship and People read contracts:
  [RELATIONSHIPS-PEOPLE-IMPLEMENTATION.md](./RELATIONSHIPS-PEOPLE-IMPLEMENTATION.md).
- Artwork infrastructure and media access remain owned by the relevant domain
  and shared artwork specifications.


## Deferred Cross-Module Refinements (Post-Universes Maturity)

- **Search maturity:** Implement global `universe:` and `shelf:` search qualifiers, then remove redundant local Universe directory and collection search inputs.
- **Shelves / Universes editor consolidation:** Consolidate Shelf and Universe creation and editing components onto the unified Shelf form foundation with Universe presentation extensions.
- **Home / Universe presentation editing:** Evaluate reusing Home widget configuration controls for Universe presentation section editing.

# Dedicated Universe implementation backlog

**Updated:** 2026-12-15  
**Status:** V1 dedicated presentation work remains outstanding; fictional
Shared Timelines and dependent integrations are V2. See
[V1-SCOPE.md](./V1-SCOPE.md), [universes.md](./universes.md), and the shared
[Shelf §4.5 backlog](./todo.md#45-shelves-relationships-and-discovery).

Universes retain the original vision: a configurable, cohesive experience for
interconnected media, fictional worlds and shared community interests. A
Universe is a presentation profile on canonical Shelf identity, not a second
membership or permission model. This file tracks Universe-specific work;
shared authorization, hierarchy, membership, filters, Orders and artwork
foundations remain in their owning specifications and TODOs.

## V1 dedicated Universe track

- [ ] **Presentation profile and navigation:** configurable hero/appearance,
  overview composition, contextual navigation and graceful behavior for small
  and large Universes. Enable/disable presentation without moving membership
  or losing attached supported data.
- [ ] **Cross-domain metadata relationships:** add a domain-backed relationship
  contract and franchise matching with provenance, ambiguity handling and
  viewer-access filtering. Keep factual Work relationships separate from
  curated Shelf membership.
- [ ] **Shared image finder:** provider-agnostic discovery and explicit
  selection using shared artwork authorization, storage, replacement and
  cleanup. Do not fetch or disclose inaccessible descendant artwork.
- [ ] **Static maps and lore resources:** associate approved map assets and
  external wiki/lore links with a Universe; preserve safe URL policy and
  authorization. Interactive maps and automated lore extraction are not part
  of this V1 item.
- [ ] **Orders presentation:** integrate existing revisioned portable Orders
  into Universe navigation and context. Add metadata-generated orders only
  after explicit review and preserve viewer-specific matching, stable entry
  identity, revision checks and Club pinning. Orders remain independent of
  Shelf membership.
- [ ] **Collaborative curation:** recommendations, featured contributions and
  playlists with explicit permissions and privacy boundaries. Reuse existing
  contribution and playlist contracts.
- [ ] **Versioned Universe YAML:** preview before create/merge/replace, preserve
  unresolved references, avoid creating Works/files implicitly, and enforce
  source and destination permissions. Portable Order YAML is a separate
  existing contract.
- [ ] **Fixtures and acceptance:** representative small and large Universes,
  cross-domain and inaccessible media, unresolved references, empty states,
  desktop/mobile, keyboard/touch, theme, privacy and performance acceptance.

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


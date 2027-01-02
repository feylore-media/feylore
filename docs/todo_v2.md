# Feylore — V2 Development Backlog

**Updated:** 2026-11-30  
**Status:** Candidate backlog; no implementation authorization or release dates. See [todo.md](./todo.md).

V2 primarily expands the social, personalization, integration, and library-management systems established in V1. These are extensions of existing foundations rather than requirements for the initial release.

### Social, profiles, and community

- [ ] **Federated Challenges & Cross-Instance Leaderboards** — Core Challenges & Achievements were reconciled into V1 Module 18 (see [V1-SCOPE.md](./V1-SCOPE.md) and [EVALUATION-CONTRACT.md](./EVALUATION-CONTRACT.md)); cross-instance federated challenge participation/transport remains V2.
- [ ] **Buddy Reads / Watches / Listens** — lightweight temporary shared-consumption spaces for small groups that do not require creating a permanent Club. Shared progress, spoiler-safe discussion, and a completed-history artifact.
- [ ] **Advanced Clubs**

  - [ ] More sophisticated reading schedules: dependencies, multiple tracks, automatic catch-up and rescheduling.
  - [ ] Reading-specific discussion enhancements.
  - [ ] Scheduled watch parties with RSVP, notifications, host controls, rejoin, synchronization, and post-party discussion.
  - [ ] Listen-together enhancements.
  - [ ] Read/watch/listen party history.
  - [ ] Custom Club artwork/logo management.
  - [ ] Richer current/next-work presentation.

- [ ] **Following and friend relationships.**
- [ ] **Direct member-to-member recommendations** presented as media postcards rather than generic messages or gifts.
- [ ] **Shared history and taste overlap** between users.
- [ ] **Profile enhancements**

  - [ ] Richer personal statistics.
  - [ ] Goals and Challenges presentation.
  - [ ] Shared-history and taste-overlap views.
  - [ ] Additional profile customization and scrapbook-style presentation.

- [ ] **Presence / activity status (V2 extensions)** — Discord Rich Presence companion/RPC integration and federated cross-instance presence built on top of the V1 `PresenceOutboundAdapter` privacy-redacted boundary ([PRESENCE.md](./PRESENCE.md)). Core availability, custom status, normalized media/club activity, leases, and local SSE delivery belong in V1.
- [ ] **Channels** — user-created, followable, always-on media programming built from the library, with installation-level control over whether channels may be viewed beyond the login gate.
- [ ] **Advanced reactions, mentions, notifications, sharing, and invitations.**

### Personal library and organization

- [ ] Review optional physical collection extensions only: wishlist/acquisition, shared physical collections, managed location hierarchies, printable QR labels, continuous inventory scanning, advanced collector features, lending automation and cross-domain ownership. Wave C identifier scanning and manual registration are V1. Basic and detailed physical book copy management, including multiple copies, are V1 and tracked in [PHYSICAL-MEDIA.md](./PHYSICAL-MEDIA.md).
- [ ] **Wishlist** and acquisition-oriented workflows.
- [ ] **Shelf mirroring / synchronization** — continuously reflect source Shelf membership and changes where explicitly configured. V1 already supports multiple-parent hierarchy and one-time cloning; do not treat either as V2.
- [ ] **Advanced shelf ordering** — basic ordering is V1.
- [ ] **Re-order sidebar modules.**
- [ ] **Series-focused views.**
- [ ] **Advanced shelf capabilities** beyond the V1 rules engine and scope-aware membership system.
- [ ] **Limit or curate incoming genres and tags.**
- [ ] **Additional media-list import sources** beyond the built-in V1 Goodreads CSV Settings import.
- [ ] **Export media lists and metadata per module.**
- [ ] **Export shelves, user settings, and other portable personal configuration.**

### Integrations and connected accounts

User-facing integrations should live as connected services rather than being treated purely as metadata providers where appropriate.

Potential integrations include:

- [ ] StoryGraph
- [ ] Letterboxd
- [ ] Hardcover
- [ ] Bluesky
- [ ] Libby
- [ ] KOReader and other external reading clients
- [ ] Upcoming/calendar integrations
- [ ] Additional media services as useful APIs become available

Integration capabilities may include importing history, synchronizing status/progress where technically appropriate, exposing external profile links, and enriching Feylore social/profile surfaces.

### Metadata and discovery

- [ ] **Richer recommendation systems**, including rule-, taste-, relationship-, and metadata-driven recommendations.
- [ ] **Romance.io** metadata/discovery support.
- [ ] **Moly.hu** Hungarian metadata parser.
- [ ] **Lesbian Romance Reads** trope-oriented discovery/recommendation integration where technically and legally practical.
- [ ] **Enhanced People pages**

  - [ ] Social and external links.
  - [ ] Series presentation.
  - [ ] Upcoming works.
  - [ ] Richer creator discovery.

- [ ] Additional metadata providers and domain-specific parsers.
- [ ] Improved metadata-driven Calendar/Upcoming support.

### Media and reading

- [ ] **Photos domain.** V1-SCOPE.md currently says Photos are deferred from
  V1, while the Shelf backlog carries Photo identity/access as unresolved V1
  work. Do not treat this V2 listing as resolving that conflict; see
  [SHELF-WAVE-E0-RECONCILIATION.md](SHELF-WAVE-E0-RECONCILIATION.md) for the
  pending release-scope decision.
- [ ] **Books: Magazines.**
- [ ] **Books: News / RSS.**
- [ ] **Expanded podcast features.**
- [ ] **CBX conversion.**
- [ ] **Non-EPUB in-reader formats**, including PDF and CBZ rendering.
- [ ] **Advanced synchronization** across devices and clients, including external Kobo/KOReader synchronization and reliable cross-format position mapping. The V1 reading-history foundation retains independent source positions; URI fragments do not perform conversion.
- [ ] **Full offline sophistication** beyond the V1 download/read/play boundaries.
- [ ] Additional media integrations and formats as the shared media model matures.

### Calendar and notifications

- [ ] Calendar subscriptions and external calendar integration.
- [ ] Followed-media and followed-person release notifications.
- [ ] Saved searches and subscriptions.
- [ ] iCal/RSS interoperability.
- [ ] Wishlist-related upcoming/release notifications.
- [ ] Rich notification preferences and delivery controls beyond the V1 notification foundation.

### Platform and deployment

- [ ] **Docs / Docker Compose generator** for installation and deployment configuration.
- [ ] More sophisticated import/export and migration tooling.
- [ ] Advanced synchronization infrastructure.
- [ ] Additional administrative controls needed by V2 integrations and public-facing social features.


### Platform extensions and federation — proposals

- [ ] Review general plugin architecture: manifests, compatibility, declarative versus executable packages, permissions, secrets, isolation, lifecycle, signing, distribution and frontend safety. Native contracts for themes, pipeline insertion hooks and metadata parsers are V1; external executable runtime is V2.
- [ ] Review advanced theme editing, widget customization and external plugin distribution after native contracts are stable.
- [ ] Implement V2 opt-in Club federation, not media sharing (review necessary foundations in V1): independent instance/user/Club controls, domain allowlist/blocklist with wildcards, private membership, remote moderation, reporting, revocation, artwork and retention. Evaluate Hardcover Club API and ActivityPub compatibility; no protocol commitment.
- [ ] Review deferred media capabilities: transcoding/remuxing, track/subtitle selection, skip intro/credits, richer podcast queues and streaming, cross-format position mapping and metadata write-back. These are candidates, not automatic V2 commitments.

### Foundations that must remain V1

The following are **not V2 features themselves** and should not be deferred when implementing V1:

- Basic book, watch/video, and TTRPG Clubs.
- Club discussions, schedules, work selection, check-ins, and basic social interaction.
- The shared Goals/rules engine.
- Rule-based shelf membership.
- The canonical Calendar/Upcoming system.
- Public/private user profiles and their basic social foundation.
- Basic notification infrastructure required by V1 features.

V2 builds richer experiences on top of these foundations rather than replacing them.


Physical book ownership and multiple-copy management (Work → Edition → Item), shelf nesting, ordering, cloning, saved views and Universe shelves, user-scoped activity, actual EPUB reading and the shared processing pipeline also belong in V1. Club-specific member reading presence is V1 under the September revision; broader presence is V2. Goals-owned Achievement grants remain V1; challenge mechanics and richer showcases are V2 candidates.

AI-assisted ingestion
- [ ] MCP integration for unresolved ingestion decisions, prioritizing batch exception analysis over individual file judgments.
- [ ] Configurable scope, sampling, privacy and resource limits for local and remote AI clients.
- [ ] Individual file analysis as an explicitly enabled capability.
- [ ] Batch recommendations for recurring metadata conflicts, classification issues and processing failures.
- [ ] Deterministic validation and administrative approval of recommendations.
- [ ] Feylore remains solely responsible for processing, enforcing policies, accessing metadata providers and executing jobs. AI cannot override presets or directly modify library records.
Publication structure
- [ ] TOC stripping and rewriting.
- [ ] TOC generation from document headings.
- [ ] Chapter detection, splitting and merging.
- [ ] Chapter title normalization.
- [ ] Front and back matter removal.
- [ ] Internal hyperlink and anchor repair.
- [ ] EPUB structural validation and repair.
- [ ] Page list generation and correction.
Publication formatting
- [ ] Margin editing.
- [ ] Padding and paragraph spacing.
- [ ] Line height and indentation normalization.
- [ ] Font replacement and embedded font removal.
- [ ] CSS stripping, rewriting and normalization.
- [ ] Heading style normalization.
- [ ] Image resizing and compression.
- [ ] Embedded cover replacement.
- [ ] Configurable find-and-replace rules.
- [ ] Unicode and character normalization.
These would modify the actual publication, rather than simply changing the reader's presentation settings.
Transformation management
- [ ] Reusable publication transformation presets.
- [ ] File-type-specific transformation rules.
- [ ] Conditional transformations within import policies.
- [ ] Manual and bulk transformation jobs.
- [ ] Before-and-after previews.
- [ ] Publication revision history and rollback.
- [ ] Reading position and annotation migration.
- [ ] Dependent artifact invalidation and regeneration.
- [ ] Post-transformation validation.
Calibre interoperability
- [ ] Investigate compatibility with Calibre conversion options and presets.
- [ ] Investigate support for Calibre file-type plugins.
- [ ] Investigate support for Calibre conversion input/output plugins.
- [ ] Investigate support for Calibre metadata reader/writer plugins.
- [ ] Investigate support for Calibre metadata source plugins.
- [ ] Isolated Python execution environment for compatible plugins.
- [ ] Plugin dependency and version management.
- [ ] Plugin permissions, resource limits and execution timeouts.
- [ ] Compatibility reporting for unsupported plugins.

# Feylore — Universes implementation plan

> **Release contract (reconciled 2026-12-15):** `V1-SCOPE.md` is authoritative.
> The existing Shelf identity and hierarchy are shared foundations; the larger
> Universe experience remains its own implementation track. Shelf §4.5 Waves
> A–C are implemented, with functional completion in Waves D and E. The
> dedicated Universe roadmap below is not a prerequisite for those Shelf waves.
> Fictional Shared Timelines and dependent timeline functionality are V2, not
> V1. This supersedes the historical release table and acceptance list below.

## **1. Objective and architectural principles**

Universes are an enhanced presentation mode for existing shelves, providing a cohesive experience around interconnected media, fictional worlds and shared community interests.

A Universe can be as small as a single book series or as expansive as Marvel, encompassing thousands of works across multiple media domains.

Core principles:

- Universes inherit shelf membership, dynamic rules, collaboration and permissions.
- Shelf hierarchy is implemented by the shared Shelf association; Universe
  presentation uses that canonical hierarchy and does not create a second one.
- No independent Universe membership or metadata matching engine.
- Orders, timelines, image discovery and community contributions should be reusable outside Universes.
- Complete Universe YAML portability is part of the dedicated Universe
  roadmap; it does not block Shelf §4.5 V1 completion.
- Personal activity remains private unless explicitly shared.
- No mandatory external services, telemetry or federation.
- Features and tabs should scale down gracefully for smaller Universes.
- Existing media, asset, player and identity systems remain authoritative.

## 2. Two implementation tracks

### Shelf §4.5 completion (V1)

Continue the shared Shelf implementation through Waves D and E: domain adapters
and filter parity, Club-scoped visibility, bulk membership actions, cloning,
shared artwork, basic Universe discovery and performance/release acceptance.
These tasks are tracked in [todo.md](./todo.md) under §4.5. Do not duplicate
shared membership, permission, hierarchy or query foundations here.

### Dedicated Universe implementation

Preserve the Universe vision as a cohesive, configurable presentation for
interconnected media, fictional worlds and shared interests. It extends Shelf
identity; it is not merely a cross-domain collection overview. The remaining
dedicated roadmap is tracked in [todo_universes.md](./todo_universes.md):
presentation profile and navigation, cross-domain metadata relationships and
franchise matching, image finding, maps and lore resources, enhanced and
metadata-generated Orders, collaborative curation, recommendations, featured
playlists, versioned Universe YAML, representative fixtures and acceptance.
Fictional timelines and their Club/TTRPG integrations are V2.

## 2. Implementation roadmap (historical vision)

01

**Foundation audit**

Shelves, metadata, identities, Clubs and existing shared services

02

**Dynamic shelves and metadata**

Cross-domain grouping and relationship discovery

03

**Shared image finder**

Covers, banners, maps and artwork

04

**Consumption orders**

Visual editing, bulk editing, YAML and Club integration

05

**Fictional timelines**

Events, eras, continuities and TTRPG integration

06

**Universe presentation**

Hero, navigation, maps and configurable overview

07

**Collaborative curation**

Recommendations, highlights and playlists

08

**Portability**

Complete Universe YAML import/export

09

**Validation**

Representative Universes, performance and permissions

The phases preserve the original architectural vision. Their release placement
and remaining implementation work are governed by the two tracks above and
`todo_universes.md`; the former statement that Phases 2–5 could proceed in
parallel is historical planning, not a current dependency contract.

## **Phase 1 — Foundation audit**

Review existing implementations and identify actual gaps before introducing migrations.

**Audit checklist**

0/10

Shelf hierarchy and recursive membership

Collaborative shelf permissions

Dynamic shelf rule capabilities

Cross-domain media identities

Series, franchise and relationship metadata

Existing image discovery and asset storage

Club schedules and associated shelves

Music playlists and sharing

Annotations, quotes and visibility

Media completion and progress tracking

Deliverables:

- Document reusable implementations and confirmed gaps.
- Identify necessary migrations.
- Establish shared service boundaries.
- Reconcile existing TODO entries.
- Define versioned portability schemas.

Avoid refactoring unrelated systems simply because Universes will consume them.

## **Phase 2 — Dynamic shelves and metadata enrichment**

### **Dynamic shelf improvements**

Where not already supported, expand the existing rule engine to accommodate:

| Capability                   | Purpose                                  |
| ---------------------------- | ---------------------------------------- |
| Nested AND/OR conditions     | Complex membership definitions           |
| Multiple series matching     | Related series and offshoots             |
| Franchise matching           | Cross-domain collections                 |
| External identifier matching | Reliable provider-independent resolution |
| Manual inclusions            | Companion media and exceptions           |
| Manual exclusions            | Incorrect or unwanted matches            |
| Nested shelf membership      | Organizational collections               |
| Rule preview                 | Review membership before applying        |
| Unresolved rule references   | Portable definitions between instances   |

Universe membership must update through the existing dynamic shelf lifecycle.

Opening a Universe page should not initiate a complete library scan or external metadata search.

### **Metadata parser side pass**

Improve existing providers and add new parsers where they provide meaningful relationship information.

| Metadata field             | Priority |
| -------------------------- | -------- |
| Series and series position | High     |
| Franchise                  | High     |
| Shared universe            | High     |
| Original publication date  | High     |
| Adaptation relationships   | High     |
| Continuity                 | Medium   |
| Spin-off relationships     | Medium   |
| Crossover relationships    | Medium   |
| Fictional setting          | Medium   |
| Official and wiki URLs     | Medium   |
| Characters                 | Later    |
| Character relationships    | Later    |

Potential provider coverage:

| Provider     | Primary contribution                      |
| ------------ | ----------------------------------------- |
| Wikidata     | Cross-domain identities and relationships |
| Wikipedia    | External lore references                  |
| TMDB         | Film collections, adaptations and credits |
| TVDB         | Television metadata                       |
| Hardcover    | Book identities and series                |
| Google Books | Publication and bibliographic metadata    |
| Comic Vine   | Comic series and story arcs               |
| MangaBaka    | Manga series and relationships            |
| DriveThruRPG | TTRPG product lines, where accessible     |
| MusicBrainz  | Soundtracks and music relationships       |

Provider capabilities, access restrictions and licensing need verification before implementation.

Preserve source provenance and manual metadata overrides. Metadata refreshes must not silently overwrite user corrections.

**Acceptance:** A Riordanverse dynamic shelf automatically groups multiple related series, movies, television adaptations, audiobooks and companion media using ordinary shelf rules.

## **Phase 3 — Shared image discovery**

Create or extend a generic image finder used throughout Feylore.

### **Shared image discovery**

Book covers

Universe banners

World maps

TTRPG campaign maps

Shelf artwork

Playlist artwork

**Image finder**

Discover · Preview · Approve · Store

### **Requirements**

Support configurable search providers, automatically generated search terms, editable queries, result previews, image dimensions, source attribution, direct URL input and manual uploads.

Use the existing asset storage and processing pipeline.

For Universe maps, Feylore should automatically suggest searches such as:

```
Throne of Glass world map
Throne of Glass Erilea map
Throne of Glass official map
```

The user selects the appropriate result. Automatic discovery does not mean automatically accepting the first image.

Map records should support a name, description, image, source URL, attribution, region, continuity and optional spoiler prerequisites.

### **Security and performance**

Remote image retrieval must use bounded downloads, content-type validation, image dimension limits, SSRF protection and existing storage quotas where applicable.

Do not introduce browser automation or unrestricted scraping as a mandatory dependency.

## **Phase 4 — Shared consumption orders**

**High priority.**

Implement Orders as an independent capability available to Shelves, Universes and Clubs.

The shared Order foundation is implemented in [orders.md](./orders.md): revisioned portable references, Shelf/Universe access, visual/plain-text/YAML editing, viewer-scoped matching and revision-pinned Club schedule entries. Automatic metadata-generated orders and broader portability merge/replace workflows remain follow-up work.

### **Order types**

| Type                            | Generation                  |
| ------------------------------- | --------------------------- |
| Publication order               | Automatically from metadata |
| Release order                   | Automatically from metadata |
| Chronological consumption order | Curated                     |
| Recommended order               | Curated                     |
| Completionist order             | Curated                     |
| Custom order                    | User-defined                |

Support multiple named orders per associated collection.

### **Order model**

An order should support:

- Stable identity and revision.
- Name, description and source attribution.
- Ordered media references.
- Optional entries.
- Alternative media formats.
- Grouped entries.
- Notes and external references.
- Unresolved media references.
- Continuity association.
- Ownership and editing permissions.

Book and audiobook editions of the same work can satisfy the same entry. Adaptations remain distinct unless explicitly defined as alternatives.

### **Editing modes**

Provide visual editing, plain text bulk editing and YAML editing.

### **Bulk edit order**

Paste titles, numbered lists or Markdown lists.

The Lightning Thief\<br>The Sea of Monsters\<br>The Titan's Curse\<br>The Battle of the Labyrinth\<br>The Last Olympian

5 entries

Copy

Parsed sequence

1\.

The Lightning Thief

2\.

The Sea of Monsters

3\.

The Titan's Curse

4\.

The Battle of the Labyrinth

5\.

The Last Olympian

The parser should accept optional disambiguation fields.

```
The Lightning Thief | Book | 2005
The Lightning Thief | Movie | 2010
Percy Jackson and the Olympians | TV | S01E01
```

Plain text is intended for quick editing. YAML supports advanced fields and lossless round-trip editing.

Switching to plain text must not silently discard advanced entry properties.

### **Media resolution**

Resolve references in this order:

1. Stable external identifiers.
2. Existing work identities.
3. Title, creator, domain and release year.
4. Manual user selection.

Retain unmatched entries. Users should be able to create a complete order even when their library contains only some of its media.

Unresolved references do not automatically create library items or trigger acquisitions.

### **Club side pass**

Clubs should be able to create, import, adopt or clone an Order.

Club schedules should reference order entries. Active schedules should not unexpectedly change when a source Order is edited.

Revision pinning is the proposed solution, with explicit updates when a newer revision becomes available.

Leave room for chapter-level orders, tandem reads and timestamp ranges, without making all segment types a V1 requirement.

## **Phase 5 — Shared fictional timelines (V2; historical design)**

**High priority.**

Timelines represent events within fictional worlds. They are not consumption orders or real-world calendars.

### **Timeline model**

| Field            | Purpose                                 |
| ---------------- | --------------------------------------- |
| Name             | Identify the timeline                   |
| Continuity       | Distinguish alternative histories       |
| Calendar         | Fictional date system                   |
| Event title      | Historical event                        |
| Date label       | Human-readable fictional date           |
| Sort position    | Reliable ordering                       |
| Start/end        | Event duration                          |
| Precision        | Exact, approximate, relative or unknown |
| Category         | Event, era, conflict, campaign, etc.    |
| Media references | Works depicting or referencing events   |
| Source           | Wiki, official source or user           |
| Description      | Event details                           |
| Artwork          | Optional image                          |

Support multiple timelines per Universe and overlapping events.

### **Date handling**

Avoid requiring fictional dates to map onto Gregorian dates.

| Universe        | Example               |
| --------------- | --------------------- |
| Star Wars       | 22 BBY                |
| Critical Role   | 835 PD                |
| Middle-earth    | Third Age 3019        |
| Percy Jackson   | Year 2, summer        |
| Throne of Glass | Ancient era           |
| Custom TTRPG    | User-defined calendar |

The underlying representation should preserve both display labels and sortable chronology.

### **Presentation**

### **Galactic history**

Canon continuity · Illustrative timeline

1. 32 BBY

   **Invasion of Naboo**
2. 22–19 BBY

   **Clone Wars**
3. 19 BBY

   **Formation of the Galactic Empire**
4. 0 BBY

   **Battle of Yavin**

Provide a vertical event feed as the primary responsive layout. A horizontal visualization is a secondary V1 enhancement, particularly useful for durations and overlapping eras.

### **Bulk editing**

Support visual, plain text and YAML editing.

```
32 BBY | Invasion of Naboo
22 BBY | Beginning of the Clone Wars
19 BBY | Formation of the Galactic Empire
0 BBY | Battle of Yavin
```

### **Club and TTRPG side passes**

Clubs can associate fictional timelines with their selected media.

TTRPG campaigns can create their own histories, campaign events and world chronologies using the same implementation.

Keep fictional timelines separate from Club scheduling and real-world Calendar functionality.

## **Phase 6 — Universe presentation**

A Universe extends a shelf with an optional presentation profile. Converting a shelf to or from a Universe must preserve membership and associated shared data.

### **Desktop presentation**

[Throne of Glass Ultrawide Wallpaper Terrasen Tog Desktop Wallpaper Orynth Castle Ultra Wide Wallpaper Aelin Fireheart Pc Wallpaper - Etsy](https://images.openai.com/static-rsc-4/bvA6bLILADxGGO-Xp_4OAuQmg0vLA7l-mvXUIHzNaZVmMyeNcqNxZIrEkBVb7kTDrGRQnV1fi2lgS17d-xtAa4xjbnCYyHeNX8nMeB_MTiV4_8qeyvjLXkPKzh0Bgvm4CgRv0OHlEtc6PzMRjQcZS7Gr97vDflXF42hvpBgX7wQ?purpose=inline)

[etsy.com](https://www.etsy.com/listing/4324796000/throne-of-glass-ultrawide-wallpaper?utm_source=chatgpt.com)

# **Throne of Glass**

Explore the world of Erilea

Overview

Collection

Orders

Timeline

World

Community

### **Continue your journey**

[Crown of Midnight (Throne of Glass, #2) by Sarah J. Maas | Goodreads](https://images.openai.com/static-rsc-4/rVFtm0AKaX607dKO4qK0qQLFvJqtkFb9-Hrfh0KrQpowPF-a5nXzM1LuRah0rad8bcqlRE1PueeMA-QG9r6427ikxiTT16oKNx9AsLRCpaaZS9x-XPI3O6tg0Y8hllNUukr7SqK0rawi9iEFEPZG2XDrfZVuhBLs6O3ztl89wkI?purpose=inline)

**Crown of Midnight**

Recommended reading order · Book 2

65% completed

### **Explore the world**

[This item is unavailable - Etsy](https://images.openai.com/static-rsc-4/gawPMmLKbR9VyM-ITxOe9NaSYYekAY_mvIJDa-vq4F1MPL8zlbzr8ZnSsSHA-QmaIiz4XTx1Mg3ASlHwlhAHcjnhkU85z-13LAGDe9cAGAHIVUDvSPfdDlixxzip3d9Vpublo-N4t9AiAzreZMblgQSxxoHsrysRQ4zFANIXBuQ?purpose=inline)

[etsy.com](https://www.etsy.com/listing/1667780618/erilea-map-throne-of-glass-erilea-map?utm_source=chatgpt.com)

**World maps**

### **Featured by the community**

[Brightstone Books: Immersive Fantasy Publishing | Brightstone Books](https://images.openai.com/static-rsc-4/y9M8NmMx3xEEXdGmKrf8Wu4jHP1YjgLKNUKvAMu496Tueh7UJHUscmwJC6Rn7CnGrtkPdHKAoAVwOfJXqfkpGVP4Z9zzpvBMvEe5YrPSqhu9_jmORTnVNrv66-vR6ChFeiSjk-Ux8xoy69IXsK0YQQS6QwnbmF1eeeiCQaUNPBo?purpose=inline)

**Reading in Erilea**

Community playlist

[Why I Recommend the Tandem Read for Sarah J Maas' 'Throne of Glass' Series - Business Insider](https://images.openai.com/static-rsc-4/rEdvAyJ9rId_XFMsYgpNvEI1p-RSdvK0opJ2WYG7ZgS2-iyse2mTdpMT4CjBxdHpbDr9rTDk8HQzo0K-a9ls6dqZB8OzlPUy4enTJJKE6B3CbE8bdyz62JdJhulYfsYAA21wdRkt636aR3qk0yocUWywTr77rFhPC-mxxwza6OY?purpose=inline)

**Tandem reading guide**

Community order

Conceptual presentation with illustrative personal progress.

### **Navigation**

| Tab        | Content                                                   |
| ---------- | --------------------------------------------------------- |
| Overview   | Hero, description, featured content and personal progress |
| Collection | Existing shelf view with media-domain filters             |
| Orders     | Reading, viewing and listening sequences                  |
| Timeline   | Fictional history and continuities                        |
| World      | Maps and external lore resources                          |
| Community  | Recommendations, highlights and playlists                 |
| Upcoming   | Deferred until release tracking                           |
| Characters | Deferred until structured character data                  |

The Collection tab should use existing library and shelf components rather than introduce another media browser.

### **Universe settings**

| Section      | Configuration                               |
| ------------ | ------------------------------------------- |
| General      | Name, description, alternate names          |
| Appearance   | Hero, emblem, accent color                  |
| Navigation   | Enabled tabs, tab order, default tab        |
| Membership   | Existing dynamic shelf settings             |
| Organization | Nested shelves and featured collections     |
| Orders       | Associated orders and default order         |
| Timeline     | Associated timelines and default continuity |
| World        | Maps and external resources                 |
| Community    | Featured contributions and playlists        |
| Permissions  | Existing shelf collaboration settings       |
| Portability  | YAML import/export                          |

Empty tabs should be hidden automatically unless an authorized editor explicitly enables them.

Mobile should use a smaller hero, responsive navigation and stacked content. No desktop-only functionality.

## **Phase 7 — Collaborative curation**

Universes should support persistent shared interests without requiring a formal Club.

### **Community contribution types**

| Contribution        | Implementation                                      |
| ------------------- | --------------------------------------------------- |
| Recommendations     | Shared recommendation records                       |
| Suggested additions | Proposals for shelf membership                      |
| Quotes              | Reuse annotation or quote records                   |
| Annotations         | Explicitly shared existing annotations              |
| Bookmarks           | Integrate shared bookmark foundation when available |
| Video moments       | Timestamp references, not copied clips              |
| Playlists           | Existing Music playlist references                  |
| Orders              | Collaborative consumption orders                    |
| External resources  | Curated links                                       |

Community content must be explicitly shared. Membership in a collaborative shelf does not expose private activity.

Recommendations should distinguish existing Universe media, suggested additions and related media outside the Universe.

### **Featured content**

Authorized shelf editors can pin or feature contributions on the Overview.

This includes recommended orders, maps, favorite quotes, playlists, related media and external resources.

### **Atmosphere playlists**

Reuse the existing Music system where possible.

[Music | Axe & Ale](https://images.openai.com/static-rsc-4/NfAmO7Wm5jo4iVKw89eTqsMYJ17L26LHS6YnEJnX-tryDGtwJI1NjK2vzaCfiwLmv4gchVXZtv17z_ilmm9MmtbKieRvxw2j2Vijvw50CXUNaBdfzeaEIZLBODt0yoHol3P_5gsKDzSxSwdyIEDj-sE2EqZeXLjDAtr-PPEX63Y?purpose=inline)

**An Evening in Exandria**

Critical Role

[Wretched Hive - Pulse Gallery](https://images.openai.com/static-rsc-4/NkupQIs6FKU65FxWnKLHSWP-iLbSIDvI1Pc_U4iQvNvCq0uxdWyLUmZF45Ajvpq7MwXAFmWmeNv0o0PdOLivdr6S5ueTJ6OX4g4_C0gEjfA-vTtV1CBUaehqxaaGW0Qzm5jfOCLS8aw2p86wXs6BMjdPW0RSr8NwBB2Zdt2TxIk?purpose=inline)

**Cantina Sessions**

Star Wars

[An Ethical Ghibli-Style Alternative | by Maya Morgan | Medium](https://images.openai.com/static-rsc-4/T80CtT-deGRBgrLmysSbB7vU3OI2DWpekId8jRyiq8bJC1vzUUPpQUmdq9ehBjNYSOa287iDnit1wbne4WBJy3PNKv_SbDWXmPQHO-jTqpw4Phf59ddYi8rC7lq7x21SMa8Z7Q15lnbbYzSRzg7ydwHN-2tRmlnggvIzhWmK4co?purpose=inline)

**Campfire at Half-Blood**

Percy Jackson

[Enchanted Forest: A Magical Fantasy Illustration](https://images.openai.com/static-rsc-4/nHn9s9nhyIvp_-cYsJlptfTllcqSr_g_33PS7xh-EHssTm0TrnuGEKmkqN6ImBvSxnRWwylQ_un-3h-geHcPdBqn7D4QDNARMXmbb_3QqsDUlZpwRsGBAIC7dl3TL0bjrJJtOlgbRRCmYnvsHvIES-7hHaHIRHniCXQ99fzXFuo?purpose=inline)

**Reading in Erilea**

Throne of Glass

Support local playlists, soundtracks, albums and external playlist links. No automatic background playback.

Community contributions should remain usable on regular collaborative shelves as well.

## **Phase 8 — YAML portability**

**V1 requirement.**

Historical proposal: support independent portable definitions for Universes,
Orders and Timelines. Timeline portability is V2 under the current release
contract.

| Definition          | Import            | Export | Raw editing  |
| ------------------- | ----------------- | ------ | ------------ |
| Universe            | Yes               | Yes    | Yes          |
| Order               | Yes               | Yes    | Yes          |
| Timeline            | Yes               | Yes    | Yes          |
| Dynamic shelf rules | Via shared schema | Yes    | Scope review |
| Map collection      | Via Universe      | Yes    | Yes          |

### **Example Universe definition**

```
schema_version: 1
kind: universe

id: riordanverse
name: The Riordanverse

description: >
  Explore the interconnected worlds of
  Greek, Roman, Egyptian and Norse mythology.

appearance:
  accent: "#73988D"

  tabs:
    - overview
    - collection
    - orders
    - timeline
    - world
    - community

membership:
  match: any
  rules:
    - field: series
      operator: in
      values:
        - Percy Jackson and the Olympians
        - The Heroes of Olympus
        - The Trials of Apollo
        - The Kane Chronicles
        - Magnus Chase and the Gods of Asgard

    - field: franchise
      operator: equals
      value: Percy Jackson

orders:
  - id: original-series
    name: Original Series
    type: recommended

    entries:
      - title: The Lightning Thief
        domain: book

      - title: The Sea of Monsters
        domain: book

      - title: The Titan's Curse
        domain: book

      - title: The Battle of the Labyrinth
        domain: book

      - title: The Last Olympian
        domain: book

timelines:
  - id: book-continuity
    name: Book Continuity
    calendar: relative

    events:
      - name: The Titanomachy
        era: Mythological Era
        position: 100

      - name: The Lightning Thief
        era: Modern Era
        position: 200

        media:
          - title: The Lightning Thief
            domain: book

maps:
  - name: Camp Half-Blood
    type: regional
    image_url: https://example.org/map.jpg

resources:
  - name: Official Website
    type: official
    url: https://rickriordan.com/

  - name: Riordan Wiki
    type: wiki
    url: https://riordan.fandom.com/
```

This is a proposed interchange format, not a finalized database schema. The membership definition should use Feylore's actual dynamic shelf rule representation.

### **Import workflow**

1. **Upload or paste**

   YAML file or raw definition
2. **Validate**

   Schema, supported version, required fields and limits
3. **Resolve references**

   Match against accessible local media and existing definitions
4. **Preview changes**

   New records, updates, conflicts and unresolved references
5. **Confirm import**

   Apply authorized changes transactionally

Support create, merge and replace operations. Replace must affect only the selected definition, not underlying library media or unrelated community contributions.

### **Export controls**

Allow selective export of presentation settings, dynamic rules, nested collection definitions, orders, timelines, maps, external resources and portable playlist references.

Never export private user data, credentials, local filesystem paths, access tokens, membership permissions or actual media files by default.

### **Schema requirements**

- Versioned schemas.
- Stable portable identifiers.
- Deterministic serialization.
- Human-readable validation errors.
- Forward-version compatibility checks.
- Round-trip tests.
- Duplicate import handling.
- Bounded YAML parsing.
- No executable definitions.
- Explicit approval of remote asset retrieval.

A community-maintained GitHub repository can eventually distribute these definitions, but it is not required for V1.

## **Phase 9 — Shared TODO additions**

These should be tracked independently of the Universe implementation.

| TODO                              | Priority | Dependency                 |
| --------------------------------- | -------- | -------------------------- |
| Unified media completion state    | High     | Existing progress systems  |
| Cross-media bookmarks             | High     | Media position references  |
| Shareable annotations             | High     | Visibility and permissions |
| Progress-aware spoiler protection | High     | Unified completion state   |
| Media segment references          | Medium   | Stable media identities    |
| Character relationship metadata   | Later    | Reliable providers         |
| Relationship graph visualization  | Later    | Structured relationships   |
| Interactive map pins and layers   | Later    | Static map foundation      |
| Upcoming release discovery        | V2       | Calendar and wishlist      |
| Remote definition subscriptions   | V2       | YAML portability           |

### **Spoiler protection requirements**

Preserve the agreed behavior:

- Infer potential spoilers from associated media completion.
- Default to protection for incomplete or unknown media.
- Allow individual click-through reveals.
- Allow users to disable protection globally in user settings.
- Conceal revealing thumbnails, titles and previews where necessary.
- Evaluate visibility for the current viewer, not the contribution author.

Until reliable completion tracking exists, Universe and Community components should accommodate spoiler metadata without pretending automatic protection is functional.

### **Media bookmark requirements**

Support stable references to book positions, comic pages, audiobook timestamps, movie timestamps, television episodes, podcast timestamps and other supported media positions.

Optional ranges should allow users to identify a particular scene or passage without generating duplicate media assets.

## **Phase 10 — Performance and permissions**

Universes may encompass very large collections and collaborative groups.

| Area               | Requirement                                    |
| ------------------ | ---------------------------------------------- |
| Membership         | Reuse existing dynamic shelf evaluation        |
| Collections        | Pagination and virtualization                  |
| Nested shelves     | Deduplicated recursive membership              |
| Orders             | Efficient rendering and bulk operations        |
| Timelines          | Lazy loading and bounded event retrieval       |
| Images             | Cached thumbnails and responsive assets        |
| Metadata discovery | Background workers with bounded concurrency    |
| Import             | Validate before transactional writes           |
| Community          | Paginated, permission-aware retrieval          |
| Progress           | Batched retrieval rather than per-item queries |

Do not enqueue metadata discovery simply because someone opens a Universe.

Collaboration permissions must be enforced server-side. Sharing an order, bookmark, annotation or recommendation must not grant access to restricted underlying media.

Universe import/export must also respect those permissions.

## **Phase 11 — Acceptance fixtures**

Develop five representative YAML definitions and corresponding test fixtures.

[Camp Half-Blood, Romy Artz | Percy jackson drawings, Percy jackson art, Percy jackson fan art](https://images.openai.com/static-rsc-4/jTwaY_WB0YF2bRkSCNMb7ho2iyGfV2oXpjOB6fhVpjtuDH9Uxh-zxv9M_r2n-CwvYq2Dy3Y834oVSzfGrSEyOPmMnyay2n3vAZ5DQWlvK0pd8m4X5zYi2lstWHLHQfuK8jXIqBgDlbUe3eflHkokwPEdYYVi5OWodFT70cjgMqw?purpose=inline)

**Percy Jackson / Riordanverse**\
Multiple related series, offshoots, adaptations, mythology-specific collections and cross-domain membership.

[Marvel Reading Orders | Comic Book Treasury](https://images.openai.com/static-rsc-4/TySZtpxQG8fmT5R4LJcRAKqzkV7v_yv7PS1jP2HSSsViE-s16ByPhVR8XhYUjpmCKRPLv4VSvFiztUNaeVZ-onhXpMcJAw3xP_cAtB0oQCZoG89jMq8GB9R6UBOEXICQrCZQgt99i6FFTJT-ajUup6NX5rkFz7h27Kcx-kexq1Y?purpose=inline)

**Marvel**\
Large collections, overlapping membership, multiple continuities and extensive reading orders.

[Arte mural digital: Atardecer binario en Tatooine / Silueta de Luke y R2-D2 / Póster decorativo de Star Wars - Etsy España](https://images.openai.com/static-rsc-4/aOkPVNJz_Q7dSiL7PB-f3M8KpgPli-5ravhw6fhtfKpy7q-97OmOAircLBdrRpQbvSkwZiJrN5ZJ904PDJlrrI0ZTLtBXdHQxWlo82eonKcQMeLDPDmfvuM5SRcYG_utHvQF2x_G2cJ55wk8cMXrZrIerXDkparhcbb4k7GH5nQ?purpose=inline)

**Star Wars**\
Fictional calendars, overlapping eras, Canon and Legends, cross-media consumption orders.

[World Atlas in Exandria](https://images.openai.com/static-rsc-4/1SHiDW5fzkNofzV7_R9hUFlR28vLxzEvzgbNc_-Bj0Awq7e8F-70PVKj6B845wk3PYXxNNphDu9O0X0fTr18n_vsN2Pf-jzbvO2zUC1JGyWOqa19wQWExt5fgHwX0QvM3Yby9NcgEh7xTPZTwSmSO8eQWsRAElhaAVMqaYO_wbY?purpose=inline)

**Critical Role**\
Campaigns, TTRPG systems, podcasts, television, books, world maps and collaborative highlights.

[Mapa de Erilea | Throne of glass, Throne of glass books, Throne of glass series](https://images.openai.com/static-rsc-4/HkO2sizU_uVeBDh9vUvvj4MuQYo0VnfAHMssgh8tdnSOfIp2D_PtWd_m3Li-NtI1k6d0JLeg3GDhF6jZqagEh5jNnNmuAj3uruGXA-W7T40U1xy3d682w-rW9ehRnVs6ZcfROJ9x44a0im2vjQ1jUMMh151l2i-_gbS2cdEcva8?purpose=inline)

**Throne of Glass**\
Small Universe, simple membership, tandem reading orders, maps and historical timelines.

Use synthetic or appropriately licensed fixture assets for automated testing.

### **Validation requirements**

Cover unit tests, PostgreSQL integration tests, worker tests where applicable, API contracts, import/export round trips, permissions, migration validation and browser testing.

Browser acceptance should include desktop and mobile, light and dark modes, alternate themes, empty Universes, populated Universes and large collections.

Include stress fixtures with thousands of order entries and large dynamic shelves to verify that Universe functionality does not introduce unbounded queries or rendering costs.

## 12. Historical release checklist — superseded

The table and definition-of-done list in this historical section reflect an
older proposal. They are retained as design history; use `V1-SCOPE.md` and
`todo_universes.md` for current release placement. Fictional Shared Timelines,
Club timeline integration, TTRPG timeline integration and timeline portability
are V2. Shelf hierarchy, set-based recursive membership, saved views and
bounded retrieval are shared Shelf foundations implemented in Waves A–C. Shelf
completion remains V1; the complete dedicated Universe roadmap is not silently
moved into that release.

| Capability | Current track |
| --- | --- |
| Shelf-backed Universe identity, hierarchy and membership foundations | Shelf §4.5, V1 |
| Domain/filter parity, Club-scoped visibility, bulk actions, cloning, artwork and basic discovery | Shelf §4.5 Waves D–E, V1 |
| Performance, accessibility, privacy and release acceptance | Shelf §4.5 Wave E, V1 |
| Presentation profile and configurable navigation | Dedicated Universe roadmap |
| Cross-domain metadata relationships and franchise matching | Dedicated Universe roadmap |
| Shared image finder, static maps and external lore resources | Dedicated Universe roadmap |
| Enhanced Orders and metadata-generated orders | Dedicated Universe roadmap |
| Collaborative curation, recommendations and featured playlists | Dedicated Universe roadmap |
| Versioned Universe YAML, representative fixtures and acceptance | Dedicated Universe roadmap |
| Fictional Shared Timelines and dependent Club/TTRPG functionality | V2 |

<!-- Historical proposal retained below for design context; not a current V1 acceptance list. -->

| Capability                         | V1            | Later |
| ---------------------------------- | ------------- | ----- |
| Universe presentation              | Yes           |       |
| Existing shelf collaboration       | Yes           |       |
| Dynamic shelf enhancements         | Yes           |       |
| Metadata parser side passes        | Yes           |       |
| Shared image finder                | Yes           |       |
| Static world maps                  | Yes           |       |
| External lore resources            | Yes           |       |
| Shared Orders                      | Yes           |       |
| Shared Timelines                   |               | V2    |
| Club order integration             | Yes           |       |
| Club timeline integration          |               | V2    |
| TTRPG timeline integration         |               | V2    |
| Plain text bulk editing            | Yes           |       |
| YAML editing                       | Yes           |       |
| Universe import/export             | Yes           |       |
| Order import/export                | Yes           |       |
| Timeline import/export             |               | V2    |
| Collaborative recommendations      | Yes           |       |
| Featured playlists                 | Yes           |       |
| Featured contributions             | Yes           |       |
| Media bookmarks                    | Separate TODO |       |
| Automatic spoiler protection       | Separate TODO |       |
| Character database                 |               | Yes   |
| Character graphs                   |               | Yes   |
| Interactive maps                   |               | Yes   |
| Automated lore extraction          |               | Yes   |
| Upcoming releases                  |               | V2    |
| Community definition subscriptions |               | V2    |

## **13. Definition of done**

The following historical checklist is not Shelf V1 acceptance; dedicated
Universe acceptance is tracked in `todo_universes.md`.

Universes are ready when a user can:

**Release acceptance checklist**

0/16

Convert an existing shelf into a Universe without losing data

Automatically group related cross-domain media using dynamic shelf rules

Customize the hero, appearance and navigation

Create multiple reading, viewing and listening orders

Paste an existing order as plain text

Create fictional timelines with custom date labels (V2)

Reuse Orders in Clubs (V1 Orders contract; timeline integration is V2)

Discover and select world maps

Associate external wiki and lore resources

Collaboratively recommend and feature content

Feature existing playlists

Export a portable Universe YAML definition

Import a definition into another instance

Resolve missing and ambiguous media references

Use the experience on desktop and mobile

Retain existing privacy and library access restrictions

## **14. Recommended backlog organization**

Given the size of this feature and its shared dependencies, I'd keep a dedicated Universe implementation document rather than placing every task in the main TODO.

```
docs/
├── todo.md
├── todo_v2.md
└── todo_universes.md
```

| Document            | Responsibility                                                                   |
| ------------------- | -------------------------------------------------------------------------------- |
| `todo_universes.md` | Dedicated Universe presentation, Orders, portability and integration; Timelines are V2 |
| `todo.md`           | Shared foundation gaps, media bookmarks, completion state and spoiler protection |
| `todo_v2.md`        | Interactive maps, character graphs, release discovery and remote subscriptions   |

The dedicated plan should reference shared backlog tasks rather than duplicate them.

## **15. Open decisions and limitations**

| Decision                 | Proposed default                           |
| ------------------------ | ------------------------------------------ |
| Universe identity        | Enhanced shelf, not independent membership |
| Order naming             | Orders                                     |
| Fictional history naming | Timeline                                   |
| Club order updates       | Revision-pinned                            |
| Image search provider    | Configurable, provider-agnostic            |
| Automatic map discovery  | Search automatically, approve manually     |
| Missing media            | Preserve unresolved references             |
| Import behavior          | Preview before create, merge or replace    |
| Character information    | External wiki links initially              |
| Community repository     | Optional, after portability                |
| Bookmark dependency      | Does not block initial Universe release    |
| Spoiler dependency       | Separate shared TODO                       |

### Initial repository audit and implementation status

**Historical initial audit (superseded by Wave A–C evidence below):** the first implementation slice treated a Universe as a presentation kind of an existing Shelf and wired list/detail routes to the shared Shelf model. That initial UI presented only the existing collection view. Subsequent Waves A–C implemented shared access, recursive hierarchy and set-based bounded membership; do not use the initial limitations below as current architecture claims.

Confirmed follow-up gaps:

- Shelf rule evaluation currently enumerates each user's accessible library memberships and evaluates fields per item; this is not suitable for very large dynamic collections and should be profiled and bounded before adding broad metadata matching.
- Metadata-backed Shelf rule fields (`title`, `creator`, `genre`, and `collection`) currently resolve only for Books and Movies, even where the field registry advertises other domains.
- Existing Shelf API tests cover selected scope, membership, sorting, and permission cases, but are concentrated in a PostgreSQL integration suite; no focused tests cover evaluator behavior across all declared media types.
- Shared Orders now provide the reusable sequence capability described in Phase 4. Their remaining work is listed in [orders.md](./orders.md); they do not implement automatic metadata-generated sequences or completion tracking.
- No shared Timeline, Universe appearance profile, map/resource model or image finder exists yet. Complete Universe-level YAML portability remains separate from portable Order YAML.
- Existing metadata providers expose some related identity data, but there is no shared cross-domain relationship contract to support the planned franchise matching.

The proposed provider capabilities, revision handling and shared component boundaries still need verification against the actual implementation before their respective phases. Current completion state is recorded in `todo_universes.md`; no timeline functionality is authorized in V1.

### Wave A Shelf access and resolution closeout — 2026-12-15

Shelf access and presentation remain separate from ownership and from Shelf
membership. `ShelfItemResolver` is the Shelf boundary for batched subject access
and detail resolution. It delegates Book, Movie, Audiobook and Album summaries
to their owning services. Music access for Albums is by their own library
membership; Tracks and Artists derive access from at least one accessible
Album, matching `MusicService` and the existing Artist detail contract. Tracks
and Artists still lack Shelf presentation summaries. Other Work types still
use direct library-membership checks without domain-backed Shelf summaries.
For Books, the resolver delegates access to `BooksService`, where a viewer's
library membership or that viewer's physical holding is sufficient. Physical
holdings and personal state are never copied to another viewer. Shared Shelves remain
discoverable while each item is filtered through the viewer's own domain access
before its identifier, source, order, or visible position is returned.

| Subject types | Existing access/resolution evidence | Shelf presentation status |
| --- | --- | --- |
| `book` | `BooksService`; access includes viewer membership or physical holding; batch list-by-ID exists | Resolved and shown using Book artwork and navigation |
| `movie` | `MoviesService`; viewer library membership; batch list-by-ID exists | Resolved and shown using Movie artwork and navigation |
| `audiobook` | `AudiobooksService` batch list-by-ID and membership checks | Resolved to a Shelf presentation summary; existing audiobook artwork and navigation used |
| `album` | `MusicService` batch list-by-ID and membership checks | Resolved to a Shelf presentation summary; existing Album artwork and navigation used |
| `track` | `MusicService` batch access and list-by-ID derive access from viewer-accessible Albums | Access is domain-checked; API fallback only, no dedicated track presentation/ordering detail |
| `artist` | `MusicService` batch access derives visibility from viewer-accessible Albums | Access is domain-checked; canonical Shelf summary/navigation adapter remains |
| `show`, `tv_episode` | `TvService` guards shows; episodes derive access from their show | Direct target membership is insufficient for episode access; batch parent-aware adapter required |
| `podcast`, `podcast_episode` | Podcast routes/services own show and episode presentation | Shelf batch access/resolution contract is not present |
| `photo` | Photo domain owns private media/access behavior | No safe Shelf summary/navigation adapter verified; do not expose references until it is |
| `ttrpg` | TTRPG Work membership is represented in library membership | No domain-backed Shelf summary/artwork/navigation adapter wired |

Do not introduce a parallel Shelf metadata model. Domain adapters should return
the owning domain's existing summary/artwork/navigation contracts or a minimal
Shelf presentation projection built from those contracts. Before enabling more
subject types in cards, batch access and resolution must use the owning domain's
access rules and avoid per-item queries. Wave B now provides the recursive
authorized-path and set-based reference foundation: it traverses visible Shelf
edges, gathers direct/rule/inherited references in batches, applies scope and
local-exclusion checks along each path, and deduplicates accessible subject
identities while preserving alternate paths and provenance. A local exclusion
suppresses a path at that Shelf boundary; explicitly adding the subject there
clears the exclusion. Relationship edges do not grant access, and inaccessible
descendants are omitted before their identifiers, names or ordering metadata
reach the response.

Validation on 2026-12-15: `tests/shelves.test.ts` and
`tests/physical-holdings.test.ts` passed against isolated PostgreSQL 16 (46
tests, no skips), including cross-account visibility, viewer-specific rule
state, physical-only Book access, Audiobook/Album summaries, Music Track/Artist
album-derived access, exclusion/re-add behavior, source filtering, page metadata
and rejected mutation atomicity.
`tests/unit.test.ts` passed 14 tests. Authenticated Edge desktop and
iPhone-sized mobile browser smoke also passed description, dynamic membership,
remove/exclusion, explicit re-add, shared viewer visibility and overflow checks.
Track/Artist presentation, TV, Podcast, Photo and TTRPG subject adapters remain
open.

### Wave B Shelf hierarchy and membership — 2026-12-15

`shelf_relationships` is a separate indexed association with a composite
parent/child key, parent-order index, and reverse child index. Each parent-child
edge owns its ordering value. It has no relationship to Shelf ownership,
visibility grants, membership storage, or Shared Orders. Deleting a Shelf
cascades only its relationship edges; child Shelves and their memberships stay
intact. Migration `0101_shelf_hierarchy.sql` adds the table without rewriting
Shelf membership.

Attach, detach, move and reorder operations check edit permission on the
affected Shelves. A single PostgreSQL advisory transaction lock serializes
edge mutations and administrator nesting-limit changes. Under this lock, the
service checks reachability for cycles and computes the deepest affected path
across all ancestors and descendants before inserting a new edge. The
administrator setting accepts 1–4 edges and defaults to two. Lowering it does
not delete existing edges; a new relationship is rejected when it would
exceed the current limit. Scope, ownership and visibility remain independent
from graph structure.

Effective membership queries visible root-to-descendant paths in one
`WITH RECURSIVE` statement bounded by the V1 maximum depth. Shelf metadata,
manual inclusions and exclusions are loaded in fixed set reads; all descendant
rule sets share one viewer-scoped candidate/fact read. Candidate rows are
evaluated against the viewer's accessible Works and personal state, never
another user's personal state. For each candidate source, every Shelf scope
and every local exclusion on that path must permit inheritance. If one path is
excluded, another path can still contribute. Results deduplicate by subject
identity and retain manual/rule/inherited provenance. Direct-only mode reads
only root-level manual/rule membership. Explicit add clears that Shelf's local
exclusion.

The current API hides inaccessible descendant edges before returning names,
IDs or ordering values, and the membership resolver drops inaccessible subject
references before returning identifiers, source information, counts or
pagination positions. Visible relationship order is normalized so hidden
edges do not create observable ordering gaps. Add/detach/reorder validation
and edits are transactional; rejected mutations have no partial changes.

The existing Shelf detail page now displays accessible parents and ordered
children with navigation, attach, detach, move-under and Up/Down ordering
controls. It defaults to effective membership and offers a direct-membership
toggle. Existing shared UI buttons and Shelf/Universe routes are used.
Authenticated Edge smoke on desktop and a 390×844 mobile viewport verified
descriptions, shared presentation, attach, direct/effective switching,
ordering, inherited exclusion, child membership preservation, explicit
re-add, and no horizontal overflow.

Validation against disposable PostgreSQL: `tests/shelves.test.ts` plus
`tests/application-config.test.ts` passed 47 tests without skips. Covered
multiple parents, overlapping paths, exclusions/re-add, per-boundary scope,
private descendants, cycles, concurrent opposite-edge mutations, depth limits
and lowering, relationship order, detach, safe deletion and preserved child
membership. A populated upgrade retained an existing Shelf and its direct
membership while adding the relationship table; fresh migration was exercised
in the API test database. `drizzle-kit check` and the migration-journal check
passed (99 entries). A traversal fixture reported five paths in 4.48 ms using
one recursive query; this is only a preliminary query sample, not a large
library benchmark. The base membership resolver currently issues four fixed
statements (recursive visible-path traversal, Shelf rows, manual references and
exclusions), plus one shared candidate/fact statement when rules are present,
plus a batch domain-access call for each distinct returned subject type. The
fixture measured only the recursive statement; end-to-end query totals and
latencies require instrumentation at large-library scale.

Server/web typechecks, changed-file lint and the server production TypeScript
build passed. The production web build passed with existing large-chunk and
ineffective dynamic-import warnings. Server unit tests passed all 488 tests
after the nesting default was kept on the full-config schema so partial
updates stay partial. Wave C now compiles supported dynamic expressions into a
viewer-scoped PostgreSQL candidate query and returns bounded, sorted pages plus
a database count. Candidate predicates and reachable rules use set-based SQL
without per-candidate application queries. PostgreSQL still evaluates the
accessible candidate relation when computing dynamic results and totals.
Recursive path rows remain necessary for path-specific scope/exclusion
semantics, so high branching may expand row counts up to the configured depth.
Wave C adds view preview, static snapshot and dynamic save endpoints plus Books
and Movies browse controls for filters represented exactly in the current Shelf
field registry. Exact Book Series and Movie collection filters are not yet
offered. Its preliminary performance sample is documented in `todo.md`; Wave E
must repeat it with controlled warm-up and inspect query plans. No cache, job,
closure table, clone flow, V2 mirror or Shelf-triggered ingestion policy was
added.

Wave C verification: all 30 Shelf PostgreSQL API tests passed, and 16 targeted
server/shared unit tests passed. Authenticated Edge smoke on the production
build passed desktop dynamic-view creation/editing, Shelf description and
relative-date controls, plus mobile static snapshot, preview counts, saved
membership and no horizontal overflow. Production
frontend/server builds and typechecks passed; the migration journal validated
99 entries and no Wave C schema migration was needed. Preliminary 1k/10k/100k
timings are recorded in `todo.md`; they were noisy and are not release
benchmark evidence.

Still outstanding V1 Shelf requirements: Club-scoped visibility, remaining
domain-backed subject adapters, custom Shelf artwork, full library-filter
parity, exact Book Series/Movie collection saved filters, one-time cloning and
Universe discovery.

**Historical implementation priority:** this paragraph predates the current V2 decision for fictional Timelines. Existing revisioned Orders are implemented as a shared capability; their remaining work and Universe presentation integration are tracked separately. The dedicated Universe track assembles reusable capabilities without owning Shelf membership or permission systems.

### Wave D preliminary query investigation — 2026-12-15

Captured `EXPLAIN (ANALYZE, BUFFERS, VERBOSE, SETTINGS, FORMAT JSON)` on the
100k bounded membership request after loading 100,002 accessible Movie
candidates, 100,000 direct Shelf rows and two overlapping dynamic descendants;
planner statistics were refreshed. The baseline query completed in 1,724.95
ms, read/wrote 40,443/32,696 temporary blocks, expanded 800,005 path rows and
used external merge sorts (largest reported sort 99,448 kB). The planner
estimated 7 rows at the path aggregate and 9 at the merge join, versus 100,001
and 800,005 actual. Candidate and direct rows were sequentially scanned at
this fixture's full-table cardinality. Exact count scanned the complete
100,001-row effective result; the final page returned 50 items.

The plans showed root-shelf membership was repeated through every descendant
path even though the root result needs that local source once. The bounded
query now includes each root-local reference on the root path only; descendant
membership still retains each path so local exclusions, scope and alternate
paths remain correct. On the same fixture, path rows fell from 800,005 to
400,003, EXPLAIN execution from 1,724.95 to 1,306.70 ms, and temporary
reads/writes from 40,443/32,696 to 20,217/18,934 blocks. The 100k response
remained 50 items / 7,785 bytes. The separately timed endpoint sample included
both EXPLAIN and the ordinary request and is not comparable to Wave C latency.

The candidate fact relation now resolves only fields referenced by reachable
rules and configured sort levels, avoiding irrelevant creator, genre,
collection, activity, physical-copy and availability work for simple rules.
The exact count and dynamic candidate evaluation still process full effective
membership, spill to temporary storage and show large estimate errors. This is
an architectural diagnosis and one controlled fixture, not release-scale
acceptance; Wave E must repeat warm/cold plans at 1k/10k/100k with realistic
branching, scopes and rule complexity.

### Wave D1 Shelf domain, filters and bulk actions — 2026-12-16

Shelf subject summaries now delegate to existing domain services and use their
access, artwork and navigation contracts in batched calls:

| Subject types | Access and identity contract | Shelf presentation result |
| --- | --- | --- |
| `track`, `artist` | Music subject access derives from one or more viewer-accessible Albums; artist identity is the canonical Music Artist | Batched title, artwork and canonical Album/Artist href; summaries resolve only after access validation |
| `show`, `tv_episode` | TV Show requires viewer library membership; Episode access derives through its parent Show | Batched Show/Episode summary, cover and existing TV route |
| `podcast`, `podcast_episode` | Public catalog Shows and viewer-owned local Shows follow Podcast service access; unavailable Episodes remain hidden | Batched title, artwork and existing Podcast routes |
| `photo` | Current photo-related data is person imagery, not a photo CreativeWork/library identity with a Shelf summary contract | Reference remains stored but is unresolved and cannot be added as a Shelf subject |
| `ttrpg` | TTRPG publication contexts are user-scoped relationships over Books, not a separate canonical Work | Reference remains stored but is unresolved; no cross-account context details are exposed |

The Photo and TTRPG gaps are model/authorization blockers, not missing Shelf
metadata fields. Do not create parallel Work identities to fill them. Existing
`modules.enabled` controls navigation/storage modules rather than all subject domains;
Shelf follows its explicit mappings for Books, Audiobooks, Music and Video.
Candidate generation and domain resolution hide those mapped subjects while a module
is disabled, retain stored references, and restore visibility if re-enabled. Podcasts
have no `modules.enabled` mapping and continue to use their own access contract;
Photo and TTRPG remain unresolved.

Saved-view rules now include exact stable Book Series UUID and Movie Collection
IDs. They use membership in the existing relationship tables and do not match
by display name. Existing supported Books/Movies filters continue to map to
Shelf expressions. Other enabled browse filters are not advertised in Save
view as shelf until field/operator/domain semantics are expressible without
approximation. Existing unsupported rules fail closed.

The bounded bulk API accepts 1–100 unique subject references and one action
(`add`, `remove`, `exclude`). It validates all required access before the
transaction, applies the mutation set atomically, and returns no per-subject
metadata. Explicit add clears local exclusions. Books selection adds selected
Books through one request; Shelf detail actions apply only to selected items
already loaded into its bounded page view, with a visible loaded-selection
count. There is no “all matching” selection mode. Regression cases cover
mixed authorized/inaccessible input with zero partial membership changes,
limit rejection, exclusion clearing, exact relationship predicates, disabled-module preservation, hidden retained Photo/TTRPG references, bulk remove, and Music, TV and Podcast summary links. Photo/TTRPG model blockers remain.

Page rows and exact total remain coupled in the response and current consumers
read both. Response pagination bounds subjects returned and presentation
resolution; it does not bound database candidate evaluation or exact count.
D0's 100k plan still shows large count work, temporary I/O and path expansion.
Wave E should evaluate an optional/deferred count contract with existing
consumers before changing it; no cache, materialized membership, background
job or global PostgreSQL memory setting was introduced.

Validation evidence: `tests/shelves.test.ts` passed 37/37 PostgreSQL tests,
including disable/re-enable preservation, exact Series/Collection evaluation,
Music and TV resolution and atomic bulk actions. `tests/unit.test.ts` passed
17/17. Domain API suites passed Music 7/7, TV 4/4 and Podcasts 2/2 (including
Podcast Shelf resolution). Typechecks, targeted ESLint, changed-file formatting
and production frontend/server builds passed; existing Vite large-chunk and
ineffective dynamic-import warnings remain. Authenticated Edge desktop/mobile
smoke passed selection/add, Shelf description, dynamic exclusion and explicit
re-add; mobile selection/exclusion had no horizontal overflow. Evidence script:
`scripts/acceptance/shelf-d1-browser.mjs`. No migration is required for D1.

### Wave D2 Club-scoped Shelf visibility and integration — 2026-12-16

The authorization contract distinguishes Club governance from Club context
references:

- A Club-scoped Shelf stores its `club_id`; current members can view it, and
  Club moderators/owners can manage it. Its creator remains the Shelf owner
  and has an independent owner access path. Club managers cannot see or modify
  another member's ordinary private Shelf by virtue of their Club role.
- `club_shelves` stores optional navigation references to independently
  governed Shelves or Universes. Adding/removing a reference does not change
  Shelf visibility, membership, hierarchy, or Order authorization. Club
  pages include a referenced Shelf only when that viewer independently passes
  the Shelf access check.
- Club access, Shelf access, and underlying media access remain separate.
  Club dynamic rules execute with each viewing member's activity. A member
  who cannot access a subject sees no identity, count, artwork, or membership.
  Hierarchy traversal includes a Club-scoped descendant only for a member of
  its governing Club; hierarchy edges never grant access.
- Joining grants Club-derived Shelf view access. Leaving, removal, and role
  demotion revoke the corresponding Club-derived view/edit path, while a
  creator or independently shared viewer retains their separate authorization.
  Only a Shelf owner or Club owner may change a Club Shelf to another
  visibility mode.
- Club deletion changes Club-scoped Shelves to private for their existing
  creators before deleting the Club and its reference links. Shelf items,
  exclusions, rules, hierarchy, Universe identity, Shelf–Order links, portable
  Orders, and Order revisions remain. Club–Order associations and Club-owned
  schedules follow their existing deletion lifecycle. Nothing is copied into
  the Club owner's personal library.

The Clubs Library interface creates Club-scoped Shelves and can link an
independently governed Shelf/Universe. It labels the difference and allows
moderators to remove a reference without editing or deleting the target.
Shared Orders continue to use the existing Club authorization and immutable
revision pinning contracts in [orders.md](./orders.md).

Regression coverage in `tests/shelves.test.ts` exercises member view versus
edit role, moderator promotion/demotion, leave and removal, independent private
Shelf privacy, independent access after revocation, inaccessible underlying
media counts, hidden private descendants, viewer-specific dynamic favorites,
bulk and hierarchy mutation denial, Club deletion preservation of Shelf and
Universe identity, and survival of a portable Order/revision after its Club
association is removed. Existing `tests/clubs.test.ts`, `tests/orders.test.ts`
and `tests/club-schedules.test.ts` continue to cover baseline Club roles,
Order access and revision-pinned schedule behavior.

Additive migration `0102_club_shelf_visibility.sql` adds the `club` visibility
enum value, nullable indexed `shelves.club_id`, and the independent
`club_shelves` association table. Existing private/shared/collaborative rows
remain unchanged; the new API validates Club association and visibility
together. Fresh-database integration migration and a populated upgrade from migration
0098 both passed. The populated check retained the existing private Shelf and
its direct membership, added the visibility column and Club reference table,
and did not change the existing Shelf privacy mode. `drizzle-kit check` and
the migration journal check passed (100 entries).

Validation: the focused PostgreSQL run passed 64 tests across
`tests/shelves.test.ts` (38), `tests/clubs.test.ts` (16),
`tests/orders.test.ts` (7), and `tests/club-schedules.test.ts` (3). The Shelf
suite includes the D2 role, revocation, privacy and Order regression. Production
build and server/web typechecks passed. An authenticated Edge desktop/mobile
smoke created a Club Shelf, linked an independently governed Universe,
verified their distinct labels, and checked for mobile horizontal overflow.

Wave D1 carry-forwards remain explicit: the Photos and TTRPG identity/access
blockers are recorded under their owning domain backlogs in [todo.md](./todo.md)
and cross-linked from Shelf §4.5; no Shelf-specific substitute identities are
introduced. Saved-view filter parity beyond accurately supported fields and
remaining domain bulk-action UI remain V1. Cross-domain support is not accepted
as complete. Cloning is implemented in Wave D3. Custom artwork and basic
Universe discovery remain Wave D requirements; Wave E performance and broader
release acceptance remain open.

## Shelf Wave D3 — independent cloning

The Shelf clone preview and clone operation use the existing Shelf services and
authorization contracts. They create a private Shelf identity owned by the
viewer, retaining basic or Universe presentation kind. The bounded transaction
copies supported configuration, dynamic definitions without evaluating them,
accessible direct inclusions and exclusions, and optionally the accessible
descendant graph and authorized associated Orders. It does not copy inherited
membership, external parent relationships, grants, Club associations, personal
activity or synchronization dependencies. Inaccessible descendants are omitted
without exposing their names or counts; inaccessible instance-local subject
references are omitted or made safely nonmatching in portable rules. Clone
limits are explicit and validation failures roll back the operation.

Order copies receive a new owner and revision identity. Portable and unresolved
references and advanced entry properties are retained, inaccessible local
resolutions/private annotations and permissions are excluded, and source Orders
and pinned Club schedule revisions remain unchanged. Appearance configuration
is copied where supported; uploaded artwork asset copying remains Wave D4.

Regression evidence: `tests/shelves.test.ts` passed all 42 PostgreSQL tests,
including dynamic Universe definition cloning, direct inclusions/exclusions,
independent edits, recursive multi-parent deduplication/order, inaccessible
descendants and media, depth/cycle/size rollback, independent Order copies,
and private cloning of collaborative/Club-governed sources. The clone dialog and
browser acceptance harness are implemented in the existing Shelf action UI;
authenticated Edge desktop/mobile acceptance passed for regular and Universe
clone flows, including preview, descendant, Order and appearance options.
Server/web typechecks, targeted lint, formatting, production build and migration
journal validation passed. No schema migration was required. Photo/TTRPG identity,
broader filter parity, remaining domain bulk-action UI, custom artwork, basic
Universe discovery and Wave E performance acceptance remain outstanding V1
requirements.

## Shelf Wave D4 — artwork and appearance

Shelf and Universe presentation now share the existing file storage and file
delivery infrastructure. Appearance supports icon-only, managed custom upload,
authorized existing-media selection and lightweight automatic member artwork.
Automatic selection traverses visible hierarchy in set-based queries, samples
at most 1,000 accessible candidates, and resolves at most 12 representatives
per Shelf in a batch. It does not evaluate complete dynamic membership. Media
artwork and custom uploads are resolved for the current viewer; retrieval checks
current Shelf or underlying media authorization, so access revocation takes
effect without waiting for a cache. Missing and inaccessible artwork falls back
to the Shelf icon. Uploads accept JPEG, PNG and WebP up to 10 MiB, with dimension
bounds, through managed file storage; the repository has no shared per-user
storage quota contract to reuse, so no Shelf-specific quota system was added.

Clones with appearance copying enabled retain the custom asset file reference.
The immutable managed file is shared while each Shelf owns an independent
reference; replacing, resetting or deleting one Shelf does not remove an asset
still referenced elsewhere. Existing orphan cleanup remains responsible for
unreferenced file cleanup. Home previews and Shelf/Club presentations resolve
artwork through the viewer-aware batch contract.

Validation evidence: `tests/shelves.test.ts` passed all 44 PostgreSQL Shelf API
tests, including upload/reset, shared and Club visibility revocation, private
descendant isolation, media authorization revocation, clone reference
independence and batched automatic artwork for four dynamic Shelves.
`tests/shelf-artwork-validation.test.ts` passed its signature, size and
dimension checks. `tests/shelf-artwork-migration.test.ts` upgraded a populated
pre-D4 database and preserved existing Shelf rows; the integration setup also
validated a fresh migration. A focused sample with four dynamic Shelves
returned 7 Shelf rows in 16 database calls and 40.47 ms; the full-suite sample
returned 20 Shelf rows in 17 calls and 21.77 ms. Before adding domain-owned
cover summaries, resolving the four automatic Shelves with the full Book
presentation path used 71 calls. Batched summaries reduced duplicate identity
reads. These are preliminary fixture samples, not Wave E benchmark evidence.
ESLint passed
with 15 existing Fast Refresh warnings and no errors; formatting, Drizzle
migration checks, server/web typechecks and production builds passed. The
authenticated Edge production-build smoke passed desktop description and cover
upload/delivery/reset/automatic fallback, plus mobile editor layout, through
`scripts/acceptance/shelf-d4-artwork-browser.mjs`. Remaining V1 requirements
include Photo/TTRPG identity, saved-view filter parity, remaining domain
bulk-action UI, basic Universe discovery and Wave E performance/release
acceptance. Dedicated Universe image discovery, maps and lore resources remain
outside Shelf Wave D4.

## Shelf Wave D5 — basic Universe discovery and contextual integration

The Universe directory now searches supported names and descriptions with a
bounded keyset page, stable case-folded name/identity ordering and viewer-aware
batched artwork. Existing create/convert/manage actions and collection layouts
remain in place. A shared Work-detail component now shows accessible direct,
dynamic and inherited Shelf/Universe membership and current resolved entries
from Orders attached to those accessible collections. Order visibility and
revision contracts remain unchanged; Order association does not grant media
access, and Club schedule pins are untouched.

Reverse subject discovery validates the domain's existing media-access and
module contracts, reads indexed direct references, evaluates only the target
subject against batched compiled dynamic expressions in groups of 250, then
walks authorized ancestor paths. Each path enforces scope and local exclusions;
valid alternate paths retain membership and provenance is deduplicated. Private
and otherwise inaccessible Shelves and descendants are excluded before
presentation. Candidate and path limits fail explicitly (2,000 accessible
Shelf candidates and 5,000 traversal paths); discovery does not materialize full
membership. Photo and TTRPG remain fail-closed because their owning domains do
not provide safe canonical subject identity/access contracts.

Additive migration `0104_shelf_reverse_discovery_indexes.sql` adds indexes for
reverse direct Shelf references and resolved Order entries. The populated
upgrade test preserves existing Shelf rows; the PostgreSQL integration harness
also exercised fresh migrations. `node_modules/drizzle-kit/bin.cjs check` and
`scripts/check-migrations.mjs` passed (102 journal entries).

Validation evidence: `tests/shelves.test.ts` and
`tests/shelf-reverse-discovery-migration.test.ts` passed 49/49 PostgreSQL API
and migration tests, covering direct/dynamic/inherited consistency, viewer
personal state, shared media access distinct from ownership, alternate paths
with exclusions, inaccessible/private shelves, bounded batching, directory
search and artwork, Orders and populated migration. Unit tests passed 19/19.
Web and server typechecks, changed-file ESLint, Prettier, Vite production build
and server production compile passed. The authenticated Edge smoke passed at
1440px and 390px: Work membership and contextual Order entries rendered,
Universe search returned the new collection, with no page errors or horizontal
overflow. Script: `scripts/acceptance/shelf-d5-browser.mjs`.

Preliminary plan and query measurements (fixture observations, not Wave E
acceptance): direct subject lookup used `shelf_items_subject_shelf_idx` with an
Index Only Scan (6 rows, 6 shared buffer hits, no temp I/O; about 0.03 ms
execution). Reverse discovery with 1,001 accessible Books and 251 dynamic
Shelves used 14 database calls, grouped into two target-evaluation batches
rather than growing per Shelf. A Universe directory page with two automatic
artwork records used 13 calls. Three matching resolved Order entries used 12
calls; the Order subject lookup used `media_order_revision_entries_subject_idx`
with an Index Only Scan (3 rows, 2 shared buffer hits, no temp I/O; about 0.04
ms execution). Wave E still needs controlled plans and measurements for many
S shelves, larger media sets, overlapping deep paths, exact counts, temp I/O,
endpoint latency, memory and response sizes.

Remaining V1 carry-forwards are Photo/TTRPG canonical identity and access,
accurate saved-view filter parity, remaining domain bulk-action UI, and Wave E
performance/release acceptance. Basic Universe discovery does not accept Shelf
§4.5 or the dedicated Universe feature. Configurable presentation, metadata
relationships, shared image discovery, static maps, lore resources, enhanced
Orders, collaborative curation and Universe YAML remain in
[todo_universes.md](./todo_universes.md). Fictional Shared Timelines and their
dependent Club/TTRPG functionality remain V2.

For the current requirement-by-requirement status, Photo/TTRPG identity audit,
saved-view compatibility, API/query consumer inventory and proposed E1–E4
dependencies, see [SHELF-WAVE-E0-RECONCILIATION.md](./SHELF-WAVE-E0-RECONCILIATION.md).
Earlier wave sections are historical snapshots; where they say a later wave
remains open, use the later dated closeout and E0 matrix for current status.

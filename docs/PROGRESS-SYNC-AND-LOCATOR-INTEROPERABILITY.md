# Progress Synchronization & Locator Interoperability

Technical architecture and integration guide for third-party clients, sync adapters, and internal consumers integrating with Feylore's canonical progress server.

> **Source-of-Truth Notice:** Everything marked **Implemented** below reflects the code currently in `src/shared/locator/`, `src/server/modules/locators/`, `src/server/modules/consumption-progress/`, `src/server/modules/consumption-sessions/`, `src/server/modules/progress-sync/`, and `src/server/http/kosync-routes.ts`. Unimplemented or unverified capabilities are explicitly labelled.

---

## 1. Feylore as the Authoritative Progress Server

Feylore is the authoritative progress server — not a passive broker of incompatible client-specific blobs.

- **Canonical structured location:** Readium `Locator` JSON (`@readium/shared@2.4.0`), validated via `canonicalLocatorSchema` in `src/shared/locator/schema.ts`.
- **Interoperable fragment addressing:** `@storyteller-platform/uri-fragment@0.1.0` for parsing and serializing `epubcfi(...)`, `xpointer(...)`, `t=<start>[,<end>]`, `xywh=pixel|percent:...`, `char=<offset>[,<end>]`, HTML anchors, and W3C `:~:text=` text directives.
- **EPUB DOM & package inspection:** `@storyteller/epub@1.1.1` (`MemoryAdapter`) for server-side spine resolution, Readium 1024-byte compressed-block position lists, XHTML DOM walking, `pageBreakSource`, and SMIL Media Overlays.
- **Adapter boundary rule:** External formats (e.g., KOReader XPointers, OPDS DIVINA pages, gPodder seconds) are translated at the adapter edge into `CanonicalLocator`. Raw native payloads may be preserved in `native_provenance_json` for lossless round-tripping and diagnostics, **never** as a competing authoritative position model.

---

## 2. Canonical Locator Structure (`CanonicalLocator`)

### Standard Readium Fields vs. Feylore Extensions

```json
{
  "href": "ch1.xhtml",
  "type": "application/xhtml+xml",
  "title": "Chapter One",
  "locations": {
    "fragments": [
      "epubcfi(/6/2!/4/2/1:4)",
      "xpointer(/body/DocFragment[1]/body/p[1]/text().4)",
      "char=15",
      ":~:text=lantern-,flickered%20in%20the%20damp,-corridor"
    ],
    "progression": 0.12,
    "totalProgression": 0.04,
    "position": 1,
    "otherLocations": {
      "cssSelector": "p#p1",
      "partialCfi": "epubcfi(/6/2!/4/2/1:4)",
      "spineIndex": 0,
      "contentRevision": "sha256:...",
      "resourceFingerprint": "sha256:..."
    }
  },
  "text": {
    "before": "The ",
    "highlight": "lantern flickered in the damp corridor",
    "after": " of the old archive."
  }
}
```

- **Standard RWPM / Readium fields:** `href`, `type`, `title`, `locations.fragments`, `locations.progression`, `locations.totalProgression`, `locations.position`, `locations.otherLocations`, `text.before`, `text.highlight`, `text.after`.
- **Feylore `otherLocations` extensions (strictly Zod-validated):** `cssSelector`, `partialCfi`, `domRange`, `pageIndex` (0-based), `totalPages`, `pageLabel`, `pageHalf` (`"left" | "right"`), `viewportOffsetY` (`0..1`), `durationSeconds`, `trackIndex`, `chapterIndex`, `editionId`, `contentRevision`, `resourceFingerprint`, `spineIndex`.

### Domain Profiles

| Media Domain | `href` & `type` | Fragment Form | Primary Ordering Key |
| --- | --- | --- | --- |
| **Books (EPUB)** | Spine href, `application/xhtml+xml` | `epubcfi(...)`, `xpointer(...)`, `char=...`, `anchor`, `:~:text=...` | `spineIndex` → CFI → `char=` → `progression` |
| **Books (PDF)** | `urn:feylore:pdf/page/{pageIndex}`, `application/pdf` | `page={n}` | `pageIndex` → `viewportOffsetY` |
| **Books (Physical)** | `urn:feylore:physical`, `application/vnd.feylore.physical` | Optional `page={n}` | `position` (page) / `totalProgression` |
| **Comics** | Page href, `image/*` or `application/pdf` | `page={n}`, optional `xywh=percent:0,0,50,100` | `pageIndex` → `pageHalf` (LTR/RTL) → `viewportOffsetY` |
| **Audiobooks & Podcasts** | Track/episode href, `audio/*` | `t={seconds}` | Cumulative `t` (or `(trackIndex, offset)`) |
| **Movies & TV** | Stream href, `video/*` | `t={seconds}` | `t` seconds (+ `editionId` context) |
| **Music** | Track href, `audio/*` | `t={seconds}` | `t` seconds |
| **Live TV** | No resume locator | Session context only | Never writes to `representation_progress` |

---

## 3. Mapping Qualities

| Quality | Meaning | Auto-Overwrite Exact Resume? |
| --- | --- | --- |
| `exact` | Same representation & revision, identical resource fingerprint, or verified 1:1 lineage | Yes (subject to version/timestamp) |
| `verified` | Unique DOM/text-anchor match, SMIL Media Overlay, verified Storyteller CTC interval, `page-list` match, or split/reordered comic lineage | Yes (when compatible) |
| `user_confirmed` | Explicitly confirmed by the user for **one specific anchor** | Only for that confirmed anchor — never promotes the whole Work |
| `approximate` | Estimated progression-ratio hint (e.g., duration mismatch or unaligned formats) | **No — never silently overwrites `exact`, `verified`, or `user_confirmed` resume positions** |
| `unavailable` | No reliable mapping exists (e.g., ambiguous quote, out-of-bounds path, revision mismatch, adaptation) | No |

---

## 4. Supported Locator Conversion Matrix (Implemented & Unit-Tested)

| Source → Target | Algorithm | Quality | Limitations |
| --- | --- | --- | --- |
| **EPUB CFI ↔ KOReader XPointer** | `@storyteller/epub` spine + `@xmldom/xmldom` DOM walk | `exact` / `verified` (clamped) | Requires matching EPUB representation; out-of-bounds returns `unavailable` |
| **EPUB Rep A ↔ EPUB Rep B** | Step 1: SHA-256 spine resource fingerprint; Step 2: unique `LocatorText` / `:~:text=` match | `exact` (fingerprint) / `verified` (unique quote) | Ambiguous multi-match quotes return `unavailable` |
| **EPUB SMIL Media Overlays ↔ Audio `t=`** | Parse `<par>` `<text>`/`<audio>` pairs via `@storyteller/epub` | `verified` | Strictly scoped to aligned `<par>` intervals |
| **EPUB `page-list` ↔ PDF `pageLabel`** | Label lookup (`matchPageListToPdfLabel`) | `verified` | Requires matching pagination declaration |
| **Multi-file Audio `(trackIndex, offset)` ↔ `t=`** | Prefix-sum of verified track durations | `exact` | Missing track duration returns `unavailable` |
| **Comic Source ↔ Converted CBZ Lineage** | Explicit `sourceToTarget` page remap table | `exact` (1:1) / `verified` (reorder/split) | Excluded pages return `unavailable` |
| **Audiobook Multi-file ↔ M4B Lineage** | Duration check within `1s` tolerance | `exact` / `approximate` (mismatch) | Duration drift degrades to `approximate` |
| **Book EPUB ↔ Audiobook (Storyteller CTC)** | Revision-checked character-offset ↔ audio interval lookup | `verified` | Invalidated immediately on `contentRevision` change |
| **Adaptations / Unrelated Works** | Rejected explicitly | `unavailable` | Movie adaptations and podcasts never map to Book progress |

---

## 5. Normalization, Comparison & Replacement Safety

- **Error-safe parsing:** `tryParseUriFragment()` wraps `@storyteller-platform/uri-fragment` and rejects unclosed `epubcfi(`/`xpointer(` strings that would otherwise fall back to HTML anchors.
- **No stale-fragment bleed:** `replaceCanonicalLocator(existing, incoming)` strips prior fragments, offsets, and titles whenever `href` or `pageIndex` changes.
- **Revision safety:** `compareCanonicalLocators(a, b)` returns `"incomparable"` whenever `contentRevision` values differ or locators live in unaligned representations — never assuming equal percentages imply equal positions.

---

## 6. Mixed-Format Occurrences, Sessions & Active Intervals

- **Equivalent Works:** Only direct 1-hop `creative_work_relationships` edges of `audio_narration_of`, `has_audio_narration`, or `related_edition` with `content_equivalence = 'unabridged_same_text'` share an active consumption occurrence via `occurrence_work_links`. Transitive chains, abridgments, translations, and adaptations never merge.
- **Non-destructive backward browsing:** Navigating backward inside a completed Work never clears `completed_at` or spawns a spurious repeat occurrence. Explicit repeats use `POST /api/v1/occurrences/repeat`.
- **Sessions & variable speeds:** `POST /api/v1/sessions/heartbeat` consolidates contiguous same-speed active segments into compact `consumption_session_intervals` rows and splits on pauses, buffering, seeks, or speed changes. Seeks/buffers (`isSeekOrBuffer: true`) record `0` active seconds.
- **Honest overlap math:** `computeOverlapSafeDuration()` computes exact interval union across `exact_intervals` sessions and exposes explicit lower/upper bounds (`uniqueActiveSecondsMin`, `uniqueActiveSecondsMax`, `hasUncertainOverlap: true`) whenever `aggregate_only` or `unknown` records overlap.

---

## 7. Synchronization Engine, Auth, Conflicts & Tombstones

### External Adapter Capability & Verification Matrix

| Adapter | Auth | Domains | Directions | Verification Tier |
| --- | --- | --- | --- | --- |
| `feylore_native` | Session cookie | All 7 domains | Bidirectional | `integration_verified` *(canonical HTTP/API & 0028 integration verified; live Chrome DevTools visual pass environment-blocked)* |
| `kosync` | Revocable `client_app_credentials` (`clientType: 'kosync'`) | Books | Disabled / Import / Export / Bidirectional | `simulated_client_verified` *(HTTP/DB protocol verified; physical KOReader hardware unverified)* |
| `opds_progression` | Revocable `client_app_credentials` (`opds`) | Books, Comics | Disabled / Import / Export / Bidirectional | `integration_verified` *(Books & Comics catalog + progression endpoints verified on 0028)* |
| `gpodder` | Revocable `client_app_credentials` (`gpodder`) | Podcasts | Disabled / Import / Export / Bidirectional | `simulated_client_verified` |
| `trakt` | Encrypted `connected_accounts` | Movies, TV | Disabled / Import only | `simulated_api_verified` *(outbound export deferred)* |
| `listenbrainz` / `lastfm` | Encrypted `connected_accounts` | Music | Disabled / Export only | `simulated_api_verified` |
| `hardcover` | Encrypted `connected_accounts` | Books | Disabled / Export only (reviews) | `partial_review_only` *(status/progress sync pending live API schema verification)* |
| `goodreads` / `letterboxd` | Manual CSV | Books / Movies | Import (LB: Import/Export) | `integration_verified` |
| `kobo` | — | Books | Unimplemented | `unimplemented` *(see [KOBO-PROTOCOL-FEASIBILITY.md](audit/KOBO-PROTOCOL-FEASIBILITY.md))* |

### KOSync Upstream `util.partialMD5` Match

Feylore's `computeKosyncPartialMd5()` (`src/server/modules/reading-progress/sync-identifiers.ts`) matches upstream KOReader `util.partialMD5`:

- Chunk size: `1024` bytes
- Offsets: `0`, `1024`, `4096`, `16384`, `65536`, `262144`, `1048576`, `4194304`, `16777216`, `67108864`, `268435456`, `1073741824`
- Endpoints (revocable `x-auth-user` / `x-auth-key` headers, never primary account password):
  - `GET /api/v1/sync/kosync/users/auth`
  - `PUT /api/v1/sync/kosync/syncs/progress`
  - `GET /api/v1/sync/kosync/syncs/progress/:document`

### Idempotency, Clock Skew, Conflicts & Tombstones

- **Idempotency keys** are scoped by `(user_id, source_type, connection_id / app_credential_id, external_event_id)` so multiple accounts with overlapping external IDs never collide.
- **Clock-skew guard:** Client timestamps further than `+5 minutes` in the future are clamped server-side.
- **Conflicts:** Stale timestamps, optimistic-concurrency `expectedVersion` mismatches, or `approximate` attempts against `exact` positions are logged in `sync_conflicts` for user resolution (`resolved_server`, `resolved_external`, `kept_both`, `new_occurrence`, `dismissed`).
- **Tombstones:** Permanently deleted or dismissed external records write a minimal marker to `external_sync_tombstones` so future sync passes never re-import them.
- **No fabricated sessions:** External progress updates never synthesize reading/listening/watching sessions or active duration.

---

## 8. Upstream References

- Readium Locator Model: https://github.com/readium/architecture/tree/master/models/locators
- `@readium/shared` (`2.4.0`), `@storyteller-platform/uri-fragment` (`0.1.0`), `@storyteller/epub` (`1.1.1`)
- W3C Scroll-to-Text Fragment Directive: https://wicg.github.io/scroll-to-text-fragment/
- KOReader `util.partialMD5` & KOSync protocol
- Readium OPDS 2.0 Progression (`application/vnd.readium.progression+json`)

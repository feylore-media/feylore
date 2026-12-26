# Feylore — Reader Architecture

**Authoritative scope:** [V1-SCOPE.md §22](./V1-SCOPE.md), [AGENTS.md §13](../AGENTS.md), [DESIGN-SYSTEM.md §16](./DESIGN-SYSTEM.md)

The web reader is a **client of the reading model**, not the owner of it.

## Production frame policy — verified 2026-12-15

The production CSP adds `blob:` to `frame-src` and `style-src` for Readium's locally constructed chapter documents and CSS, and `media-src 'self' blob:` for Media Overlay audio fetched through authorized resource endpoints before conversion to an object URL. The media addition was verified against an actual playable AAC/SMIL fixture after the browser rejected that object URL under the previous policy. No external media origin is permitted. Helmet's existing script policy remains `script-src 'self'` and `script-src-attr 'none'`; no script blob, inline script, eval or arbitrary frame origin permission was added. Existing style inline/HTTPS permissions are retained. This applies to the SPA document: client navigation to the reader does not receive a new document policy, so a path-only response header would not reliably cover entry from other routes. A dedicated reader document/origin would be a larger architectural change.

Readium frames use `sandbox="allow-same-origin allow-scripts"` because its parent-side navigator accesses frame DOM. That sandbox combination alone does not isolate malicious publication scripts from the application. Protection also depends on the enforced parent CSP and Readium's additional frame CSP: its publication documents have no allowed application script origin, deny connections and forms, and reject external resources. Parent script restrictions continue to block inline/event code and blob scripts. Do not loosen either policy to support publication scripting. Browser regression fixtures verify hostile inline/event code, application-origin script loading and external beacon denial; these fixtures are isolated from stored acceptance media. Anonymous publication access remains rejected, and existing per-user representation access checks remain authoritative.

Actual reading was verified in authenticated production Edge with the generated two-chapter sample and the recovered full Gutenberg EPUB. The adapter maps canonical locators back to Readium spine positions for resume and navigation; TOC paths resolve relative to their navigation directory and retain fragments. One start position per spine entry is a coarse navigation fallback, not a page count or precise publication-length model. Readium remains responsible for pagination and content rendering. See `UI-1.0-ACCEPTANCE.md` for executed interactions and remaining acceptance boundaries.

The final targeted pass retains independent reader appearance, centers reflowable content without styling publication HTML, uses existing reading-margin preferences and single-column Readium settings, and preserves fixed-layout viewport width. Appearance updates received before navigator initialization are retained and applied after loading. The reader toolbar shows Work/chapter context, a return action and accessible Solar controls; mobile settings support keyboard text enlargement and Escape dismissal. A valid narrated excerpt now supplies a real Media Overlay: outgoing Web Publication links use the standard `alternate` key, overlay matching normalizes resource URLs, and segment navigation retains text fragments. Broader publication/layout coverage and long-publication location precision remain owning Reader acceptance work.

Acceptance closure adds a separate Readium decoration group for the currently synchronized passage. It follows segment anchors, remains visible while paused and clears when stopped; resuming reuses the paused Audio position instead of fetching/restarting the segment. Fragment locators survive canonical spine resolution. Toolbar icons/focus/selected states use the independent reader foreground, with measured contrast in light/dark/sepia. The historical Frankenstein final line was already truncated in the generated source text, not clipped by rendering; fixture preparation now keeps complete sentences, and a separate complete-passage publication verifies the final character at default and 200% mobile typography. Existing publication isolation and CSP directives are unchanged by this closure.

---

## Ownership boundaries

| Layer | Owns | Must not own |
|-------|------|--------------|
| **ReaderSession** | Canonical `ReadingLocator`, progress sync coordination, preferences (account + device-local), bookmarks, annotations, text selection, overlay playback state, loading/error UI state | Readium types, manifest parsing, rendering, capability detection |
| **ReaderAdapter** | Publication load/render, navigation, TOC data, selection events, capability detection, Media Overlay transport | Independent location model; user-state persistence; chrome |
| **Reader chrome** | Panels, controls, layout, accessibility | Locators; bookmarks source of truth; overlay state |

**ReaderSession must not depend on Readium-specific publication types.** The adapter exposes Feylore-domain interfaces; Readium stays inside `EpubReadiumAdapter`.

---

## Comics page delivery (in progress)

CBZ, CBR and CB7 pages are delivered through authenticated routes scoped to a Comic Work and an active Representation. The page manifest uses natural archive-entry ordering and stable zero-based representation page indices. Representation exclusions are reported as presentation metadata and do not renumber pages. Archive paths remain relative identifiers and are validated by the shared archive inspector; each extracted page is size bounded. A process-local LRU is bounded by both entry count and total bytes and is consulted only after membership authorization.

`ImagePublicationAdapter` and `PdfJsAdapter` render through the existing ReaderAdapter boundary. The current Comics reader resumes and records page locators through the shared representation reading-progress API. The current reader UI does not yet use the full shared ReaderSession chrome and inherited visual preference model. Lazy fingerprints or dimensions, download/offline integration, conversion and reversible metadata operations remain Comics acceptance work.

## Reader contract

```text
Book
 └── Representation (EPUB)
      └── Publication
           ├── spine / readingOrder
           ├── TOC (optional)
           ├── resources
           └── Media Overlays (optional)

ReaderSession (client-agnostic)
 ├── canonical location (ReadingLocator)
 ├── progress sync coordination
 ├── preferences (account + device-local)
 ├── bookmarks (server-backed)
 ├── annotations (server-backed)
 ├── selection state (transient)
 ├── media-overlay playback state (session/transient)
 └── loading/error states

ReaderAdapter (Readium implementation)
 ├── publication load/render
 ├── capabilities (derived, exposed to session)
 ├── TOC / navigation primitives
 ├── selection events
 └── Media Overlay transport
```

**Navigation rule:** No reader feature maintains an independent location model. TOC, bookmarks, annotations, prev/next, overlays, and restoration all converge on `ReaderSession.goTo(ReadingLocator)`.

---

## ReadingLocator

Feylore's shared reader locator ([`shared/reading-progress.ts`](../src/shared/reading-progress.ts)): EPUB CFI and page identity remain format-specific evidence; the common contract does not claim those positions are equivalent across Representations.

| Field | Purpose |
|-------|---------|
| `type` | Locator kind (default `epub-cfi`) |
| `cfi` | EPUB CFI when available |
| `href` | Spine resource href |
| `progression` | 0–1 within resource |
| `totalProgression` | 0–1 within publication |
| `pageIndex` | Zero-based canonical page index within the selected representation |
| `resourceFingerprint` | Optional stable page-byte identity for verified conversion mapping |
| `pageLabel` | Optional printed page label, separate from the reader's display count |
| `contentRevision` | Source revision used to qualify saved positional evidence |
| `viewportOffsetY` | Normalized position within a page, independent of reader layout |
| `title` | Optional chapter/section label |
| `locatorText` | Optional `{ before, highlight, after }` for annotation recovery |

EPUB implementations preserve CFI and integrate with Readium's locator model at the adapter boundary only.

---

## Preference and state ownership

| Scope | Fields | Persistence | Cross-client? |
|-------|--------|-------------|---------------|
| **Account** | `progressSyncEnabled` | `user_preferences.progress_sync_enabled` via API | Yes |
| **Account** | Reader typography (`fontMode`, `fontFamilyId`, size, line height, theme, margins) | `user_reader_preferences` via `GET/PUT /settings/reader/typography`; `localStorage` offline cache with safe migration | **Yes** |
| **Account / work** | Per-book reader preference overrides | `user_work_reader_preferences` via `/books/:slug/reader-preferences` (extensible JSON) | **Yes** |
| **Publication/session** | `currentLocator`, overlay playback, reading activity heartbeats | Session memory; locator and activity persisted when sync enabled | N/A |

Typography changes use a relayout guard so temporary locator drift does not write progress, emit reading activity, loop restores, or stop media overlays. Registry fonts load through same-origin `/api/v1/fonts/...` URLs. Publication-embedded fonts remain separate from the instance registry. See [FONTS.md](./FONTS.md).

When progress sync is enabled, the web reader reports progress (debounced PUT) and visibility-aware activity heartbeats (30s) to the reading progress APIs. Sessions are grouped server-side; qualification requires five minutes of active reading.

---

## Publication capabilities

```text
PublicationCapabilities
├── hasToc: boolean
├── isReflowable: boolean
├── hasMediaOverlays: boolean
├── supportsBookmarks: true (EPUB V1)
└── supportsAnnotations: true (EPUB V1)
```

Capability detection runs in the adapter after publication load. Chrome gates controls from capabilities (no overlay UI when `hasMediaOverlays === false`).

**Publication acceptance:** A valid EPUB is exposed through a normalized representation containing reading order, navigation, resources, and optional Media Overlay relationships, with paths validated against the EPUB root.

---

## Annotation lifecycle

```text
select text → selection toolbar (Highlight / Note) → POST annotation → list → goTo
```

Annotations store `ReadingLocator` plus optional `highlightText` and `locatorText` for reliable re-navigation.

---

## Media Overlays

### UX

```text
No overlay     → hide media controls; TTS fallback when platform permits (separate from overlays)
Overlay available → Play/Pause, prev/next segment, segment progress, synchronized active text
```

### Autoplay

Playback starts only on explicit user gesture (browser autoplay policy).

### Edge cases

| Event | Behavior |
|-------|----------|
| Manual chapter change during playback | Stop playback; update location via `goTo` |
| TOC jump during playback | Stop playback; navigate via `goTo` |
| End of overlay | Stop at end; remain at last segment |
| Missing audio / malformed SMIL | Show overlay error; reading continues |
| Leave/reopen reader | Restore reading position; do not auto-resume audio |
| Network lost mid-playback | Stop playback; preserve last saved progress |

### Appendix: Readium vs Feylore

| Concern | Readium (`@readium/navigator`) | Feylore |
|---------|-------------------------------|---------|
| EPUB render/nav | `EpubNavigator`, CFI, spine | Adapter wraps; session never imports |
| Timeline / segments | `publication.timeline`, `timelineItemChanged` | Adapter wires events → session overlay state |
| Overlay metadata | Expects `metadata.mediaOverlay` in RWPM manifest | Server enriches manifest from OPF |
| Overlay audio playback | No complete overlay player in EpubNavigator | Adapter `MediaOverlayController` owns audio + SMIL sync |
| TTS | Not provided | Separate Web Speech fallback; never conflated with overlays |
| Preferences | `EpubPreferences` | Device-local mapping in adapter |
| Progress/bookmarks/annotations | Not provided | Server APIs + ReaderSession |

---

## Error taxonomy

| Code | User-facing |
|------|-------------|
| `loading` | Opening publication… |
| `publication_unavailable` | This book is not available to read |
| `unsupported_format` | PDF/CBZ reading is not available yet |
| `malformed_epub` | This EPUB could not be opened |
| `resource_failure` | A required part of the book failed to load |
| `preferences_failure` | Reader settings could not be loaded |
| `bookmarks_failure` | Bookmarks could not be loaded |
| `annotations_failure` | Annotations could not be loaded |
| `overlay_failure` | Read-along audio could not be played |
| `offline_unavailable` | This book is not available offline |

---

## Offline boundary

**Reader consumes already-available cached/offline publication resources.** Download preparation, cache population, download management, and Downloads UX remain **Pass D**.

| Scenario | Expected behavior |
|----------|-------------------|
| Resources cached (Pass D) | Reader uses cache transparently |
| Not cached + offline | Clear error |
| Network lost mid-session | Graceful degradation; saved progress retained |
| Uncached resource required | Actionable error |

---

## Gap register (Pass B baseline)

| Gap | Severity | Phase |
|-----|----------|-------|
| EPUB manifest missing nav + mediaOverlay | Blocks overlays | B3 |
| Resource path traversal | Security | B3 |
| Publication routes lack library check | Security | B3 |
| Empty positions array | Progress accuracy | B1/B3 |
| `@readium/css` not loaded | Typography | B2 |
| progressSync in localStorage vs DB | Contract | B2 |
| Annotation locator text context | Highlights | B7 |
| No Media Overlay fixture | Verification | B4 |
| TTS conflated with overlays | Architecture | B4/B5 |

---

## Manual verification checklist

1. Normal EPUB
2. EPUB with TOC
3. EPUB with Media Overlays
4. EPUB without Media Overlays
5. Malformed EPUB
6. PDF-only book detail
7. CBZ-only book detail
8. Book with bookmarks
9. Book with annotations
10. Narrow viewport
11. Non-default persisted preferences
12. Reopen after location change

---

## Definition of done

Reader V1 provides a coherent EPUB reading session with persisted location, configured reader preferences, TOC navigation, bookmark management, text annotations, and EPUB Media Overlay playback when supplied by the publication. The approved Comics maturity plan extends this contract to authenticated archive pages and PDF through separate adapters; those capabilities remain under implementation and are not yet acceptance-complete. **No reader feature maintains an independent navigation/location model.**

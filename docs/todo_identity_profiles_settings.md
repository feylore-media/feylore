# Profile, Identity & Personal Settings Initiative — Implementation Checklist

**Status:** Phase 0 Plan (Awaiting review before implementation)  
**Baseline:** Section 4.2 accepted and committed locally on `feat/userprofiles` at `b910c3a`  
**Owning Architecture Docs:**  
- [AUTHENTICATION.md](./AUTHENTICATION.md)  
- [SETTINGS.md](./SETTINGS.md)  
- [PROFILES.md](./PROFILES.md)  
- [PRESENCE.md](./PRESENCE.md)

---

## Dependency-Ordered Implementation Waves

### Wave 1 — Presence Correctness, Privacy & Lease Foundation
*Prerequisites: None (fixes live bugs in `b910c3a` baseline before extending UI).*

- [ ] Fix cross-user `readingProgress` query in `PresenceService.enrichMetadata()` (filter by `session.userId`) and remove unused `userProgress` query.
- [ ] Enforce per-viewer library access filtering in `PresenceService.resolveWorkDisplay()` so restricted works never leak to unauthorized viewers.
- [ ] Fix `usePlayerPresence.ts` stale position closure (track latest `positionSeconds`/`durationSeconds` via ref) and clear `paused: false` on resume.
- [ ] Add `pagehide` + `fetch(..., { keepalive: true })` end signal in `useReaderPresence.ts` and add explicit `expiresAt` lease columns + worker sweeper so crashed reading/playback sessions expire deterministically.
- [ ] Send stable per-tab/client `sourceInstance` (and optional `deviceId`) from reader and player producers for multi-device arbitration.
- **Acceptance:** Integration tests in `tests/presence.test.ts` verify cross-user progress isolation, restricted work redaction, pause/resume metadata clearing, lease expiry, and multi-device arbitration.

### Wave 2 — Rich Activity Presence, Availability & Realtime Delivery
*Prerequisites: Wave 1.*

- [ ] Add user availability (`online | idle | dnd | offline`) and custom status (`{ text, emoji, expiresAt }`) storage and APIs, orthogonal to media activity.
- [ ] Normalize Live TV / Channels (`live_tv_channel`) and Club Reading Room sessions into `PresenceService` + producers.
- [ ] Add `PresenceEventBus` and authenticated SSE endpoint `GET /api/v1/presence/stream` emitting viewer-filtered presence deltas.
- [ ] Update `PresenceLine.tsx` and Club Reading Room UI to subscribe to SSE updates and display active/paused state cleanly.
- [ ] Define the redacted `PresenceOutboundAdapter` interface and separate `externalBroadcastEnabled` consent flag (V2 Discord Rich Presence & Federated Presence adapters remain unimplemented/deferred).
- **Acceptance:** Live profile and Club views update in real time across two browser contexts without polling; paused vs playing state renders distinctly; availability/custom status expire cleanly.

### Wave 3 — Privacy Enforcement for Ratings, History & Stats
*Prerequisites: Wave 1–2 visibility patterns.*

- [ ] Enforce `statsVisibility` (`public | members | private`) in `StatsService.getForUser()` alongside existing `userStatFacts.visibility`.
- [ ] Enforce `ratingsVisibility` and `historyVisibility` across `ProfileView` artifacts (`recent-five-star`, `currently-reading`, `recent-activity`) and underlying profile API endpoints; ensure journal notes and inaccessible media never leak.
- [ ] Re-expose verified `statsVisibility`, `ratingsVisibility`, and `historyVisibility` controls in `/settings/privacy`.
- **Acceptance:** Negative authorization integration tests prove non-authorized viewers cannot retrieve private ratings, history, stats, journal notes, or restricted library items via profile APIs or direct endpoints.

### Wave 4 — Settings IA Redesign & UI 1.0 Composition
*Prerequisites: Wave 2–3 (for Activity/Status & Privacy sections).*

- [ ] Reorganize `SettingsLayout` into 6 semantic groups (Account & Access, Profile & Social, Appearance & Localization, Media & Sync, Notifications & Connections, Personal Data) while preserving existing `/settings/*` URLs.
- [ ] Split Account Identity (`/settings/account`) from Authentication & Security (`/settings/security`, with redirect/link compatibility) and consolidate Progress Sync visibility/status clearly.
- [ ] Standardize settings pages on UI 1.0 `FormSection`, `FormField`, `StatusIndicator`, and `Button` with consistent immediate-apply vs explicit-submit save semantics across desktop (`1440×900`), tablet (`768×1024`), and mobile (`390×844`).
- [ ] Polish Account Menu popover and notification preview hierarchy without altering notification backend contracts.
- **Acceptance:** Responsive Playwright acceptance across desktop/tablet/mobile with zero horizontal overflow, verified dirty-state/save feedback, and zero account preference leakage on user switch.

### Wave 5 — Visual Profile Editor, Default Polish & Banner Framing
*Prerequisites: Wave 3–4.*

- [ ] Redesign empty & populated default `/users/:username` presentation so new accounts look intentional without empty grid holes.
- [ ] Replace raw JSON artifact config editing in `/settings/profile` with structured per-artifact configuration controls (shelf picker, club picker, quote/person fields, limits, reorder, visibility toggle).
- [ ] Add live responsive profile preview (`SplitView` desktop/mobile toggle) clearly distinguished from application appearance (`/settings/appearance`).
- [ ] Add client+server banner crop/framing preview matching `AvatarCropDialog` security invariants (`validateImageUpload` + EXIF stripping).
- [ ] Polish optional Guestbook empty states and owner moderation controls.
- **Acceptance:** End-to-end browser acceptance verifies visual artifact editing, live preview parity, banner crop/upload, empty-user profile rendering, and mobile layout.

### Wave 6 — OIDC Multi-Provider Maturity & Live IdP / SMTP Acceptance
*Prerequisites: Wave 4 (Security & Sign-in UI); external IdP/SMTP infra for live acceptance.*

- [ ] Implement DB-backed / hybrid multi-provider OIDC registry (`oidc_providers` with AES-256-GCM encrypted client secrets) + `/api/v1/auth/oidc/:providerKey/{login,callback}` routes while preserving env `default` compatibility.
- [ ] Support `ClientSecretBasic` alongside `ClientSecretPost` / PKCE `None()` per provider, encrypted `id_token_hint` storage for RP-initiated logout, and evaluate Back-Channel Logout.
- [ ] Implement opt-in, explicitly allowlisted admin group-to-role mapping with audit logging and final-admin protection.
- [ ] Execute live external IdP acceptance matrix (Authentik, Keycloak, Authelia, Pocket ID, Entra ID, Google Workspace) and live SMTP password reset acceptance (deferred from Section 4.2).
- **Acceptance:** Multi-provider login/linking/unlinking tests pass; live external IdP and SMTP runs pass and are documented with exact provider test evidence.

---

## V1 vs. V2 Boundaries

| Scope | Included in V1 Initiative | Explicitly Deferred to V2 (`todo_v2.md`) |
|---|---|---|
| **OIDC** | Multi-provider registry, claim ownership, local recovery, optional allowlisted group-to-role mapping, live IdP acceptance | — |
| **Presence** | Availability, custom status, normalized media/club activity, multi-device leases, SSE realtime, redacted outbound boundary | **Discord Rich Presence** companion/RPC integration; **Federated cross-instance presence** |
| **Profiles & Social** | Polished empty/populated default profile, structured visual editor, banner crop, enforceable ratings/history/stats privacy, guestbook | Challenges/Bingo boards, Buddy Reads/Watches/Listens, taste-overlap / shared-history views, Scrapbook themes |
| **Settings & Connections** | Grouped IA, UI 1.0 `FormSection`/`FormField`, Hardcover posting connection, Goodreads CSV import | Exporting portable user settings/shelves; StoryGraph, Letterboxd, Bluesky, KOReader sync integrations |

---

## Outstanding Decisions for Review

1. **Multi-provider OIDC storage**: Hybrid env + DB (`oidc_providers` table where env `OIDC_*` seeds/acts as read-only `"default"` fallback) vs. DB-only after bootstrap? *(Recommended: Hybrid env + DB so container/env deployments continue working unchanged.)*
2. **Group-to-role mapping sync mode**: Additive-only vs. optional authoritative sync per provider? *(Recommended: Opt-in per provider, defaulting to disabled; additive or authoritative configurable, with hard guard protecting at least one local/effective admin.)*
3. **Settings route split**: Introduce `/settings/security` and `/settings/activity-status` as dedicated sidebar entries while keeping `/settings/account` and `/settings/privacy` links/redirects intact? *(Recommended: Yes.)*
4. **Realtime presence transport**: Server-Sent Events (`GET /api/v1/presence/stream`) using Fastify response streaming vs. adding `@fastify/websocket`? *(Recommended: SSE — zero new dependencies, works over standard HTTP/2 & reverse proxies, sufficient because client writes already use REST endpoints.)*

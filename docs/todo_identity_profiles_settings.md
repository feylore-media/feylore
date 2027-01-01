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

- [x] Fix cross-user `readingProgress` query in `PresenceService.enrichMetadata()` (filter by `session.userId`) and remove unused `userProgress` query.
- [x] Enforce per-viewer library access filtering and module enablement in `PresenceService.canUserAccessWork()` / `resolvePresenceForViewer()` / `listActiveForViewer()` / `startPresence()` so restricted works and disabled modules never leak to unauthorized viewers or probes.
- [x] Fix `usePlayerPresence.ts` stale position closure (`positionRef`) and clear `paused: false` on resume/heartbeat.
- [x] Add `pagehide` + `fetch(..., { keepalive: true })` end signal in `useReaderPresence.ts` and `usePlayerPresence.ts`, plus explicit `expiresAt` lease column (`0098_presence_leases.sql`), read-time expiration, bounded/throttled heartbeat coalescing, and periodic worker cleanup (`expireStaleSessions` / `pruneOldSessions`).
- [x] Send stable per-tab/client `sourceInstance` (`getPresenceSourceInstance()`) from reader and player producers for multi-device arbitration and supersede stale open sessions on the same `(source, sourceInstance)`.
- **Acceptance:** `tests/presence.test.ts` (13/13), `tests/club-presence-api.test.ts` (7/7), `tests/user-preference-json-atomicity.test.ts` (7/7), `tests/system-modules.test.ts` (7/7), and `tests/auth-account.test.ts` (10/10) passed against disposable PostgreSQL 16; `tsc`, `eslint`, `unit-web` (29/29, 180 tests), `unit-server` (80/80, 495 tests), and `scripts/check-migrations.mjs` passed.

### Wave 2 — Rich Activity Presence, Availability & Realtime Delivery
*Prerequisites: Wave 1.*

- [x] Add user availability (`auto | online | idle | dnd | invisible`) and custom status (`{ text, emoji, expiresAt }`) storage (`user_presence_state`, `0099_presence_wave2.sql`), read-time expiration, and `PATCH /api/v1/presence/status` + `AccountMenu` status controls.
- [x] Normalize Live TV / Channels (`live_tv_channel` in `usePlayerPresence`) and Club Reading Room sessions (`club` in `ClubReadingRoom`) into `PresenceService` + producers, with atomic advisory-locked `startPresence`, no-resurrection expired session checks, and `3`-minute live reading leases (`readingDisconnectMinutes`).
- [x] Add transport-independent `PresenceRealtimeHub` and authenticated SSE endpoint `GET /api/v1/presence/stream` + `POST /api/v1/presence/subscriptions` emitting viewer-filtered snapshots, incremental updates, and immediate removal/revocation events (with bounded per-user connections and watch targets, no Redis).
- [x] Mount one shared `PresenceStreamProvider` per `AppShell`, wire `PresenceLine.tsx` to `useWatchedPresence(username)`, and clear state on logout/account switch.
- [x] Define redacted `SanitizedPresenceSnapshot` + `PresenceOutboundAdapter` interface and `externalBroadcastEnabled` consent flag (V2 Discord Rich Presence & Federated Presence remain deferred). *(Note: `isBlockedBetween()` remains an explicit extension hook until user-to-user blocking is implemented.)*
- **Acceptance:** `tests/presence-realtime.test.ts` (3/3), `unit-web` (29/29, 180 tests), `unit-server` (81/81, 498 tests), `tests/presence.test.ts` (16/16), `tests/club-presence-api.test.ts` (7/7), `tests/auth-account.test.ts` (10/10), `tests/user-preference-json-atomicity.test.ts` (7/7), `tests/system-modules.test.ts` (7/7), populated DB migration `0098` & `0099` upgrade, and 12/12 multi-user Playwright SSE acceptance checks passed.

- [x] **Wave 2 Follow-up:** Verified slow-consumer SSE eviction (`MAX_SSE_BUFFER_BYTES = 64 KiB`), natural lease expiration on read, browsing availability without playback, library membership removal SSE re-evaluation, account disablement `access_revoked` SSE removal, single-process vs. multi-process documentation in `docs/PRESENCE.md`, `externalBroadcastEnabled` master-permission clarification, and repeatable browser harness in `scripts/acceptance/presence-privacy-acceptance.mjs`.

### Wave 3 — Privacy Enforcement for Ratings, History & Stats
*Prerequisites: Wave 1–2 visibility patterns.*

- [x] Enforce `statsVisibility` (`public | members | private`) in `StatsService.getForUser()` alongside existing `userStatFacts.visibility`, keeping aggregate counts independent of individual highlight/history disclosure.
- [x] Enforce `ratingsVisibility`, `historyVisibility`, `statsVisibility`, `profileVisibility`, disabled-account `404`, private-shelf filtering, and per-viewer library access across `ProfileView` (`src/server/modules/profiles/disclosure.ts`, `view.ts`) and `StatsService`; ensure journal notes and inaccessible media never leak.
- [x] Re-expose verified `statsVisibility`, `ratingsVisibility`, and `historyVisibility` controls in `/settings/privacy` (`SettingsPrivacyPage`) with TanStack Query invalidation and SSE privacy broadcast.
- **Acceptance:** `tests/privacy-disclosure.test.ts` (4/4), `tests/presence.test.ts` (17/17), `tests/profile-platform.test.ts` (16/16), `tests/stats-api.test.ts` (8/8), `tests/club-presence-api.test.ts` (7/7), `tests/auth-account.test.ts` (10/10), `tests/user-profiles.test.ts` (5/5), `tests/system-modules.test.ts` (7/7), `unit-web` (180/180), `unit-server` (499/499), `tsc`, `eslint`, `build`, and `scripts/acceptance/presence-privacy-acceptance.mjs` passed.

### Wave 4 — Settings IA Redesign & UI 1.0 Composition
*Prerequisites: Wave 2–3 (for Activity/Status & Privacy sections).*

- [x] Reorganize `SettingsLayout` into 6 semantic groups (Account & Access, Profile & Social, Appearance & Localization, Media & Sync, Notifications & Connections, Personal Data) via `SETTINGS_NAV_GROUPS` while preserving existing `/settings/*` URLs and adding mobile `/settings` `SettingsDirectory`.
- [x] Separate Security & Sign-in (`/settings/security` — password, OIDC linked identities, recovery, active sessions) from Account (`/settings/account`), Devices (`/settings/devices`), and Connections (`/settings/connections`), and separate Activity & Status (`/settings/activity-status` — availability, custom status, live media presence) from Privacy (`/settings/privacy`).
- [x] Standardize all 16 personal settings pages on UI 1.0 `FormSection`, `FormField`, `StatusIndicator`, `Switch`, `Select`, `Input`, and `Button` via `SettingsScaffold` (`SettingsPageShell`, `SettingsPageHeader`, `SettingsFeedbackBanner`, `SettingsInheritanceRow`, `SettingsToggleRow`) across desktop (`1440×900`), tablet (`768×1024`), and mobile (`390×844`).
- **Acceptance:** `scripts/acceptance/wave4-settings-acceptance.mjs` (all 16 routes, desktop/tablet/mobile zero horizontal overflow, light/dark/custom themes, compact/comfortable density, 200% zoom, keyboard Tab nav, inheritance/reset, reload persistence, account switch isolation, 7 screenshots), `unit-web` (29/29, 181 tests), `unit-server` (81/81, 499 tests), 8 PostgreSQL integration suites (74/74), `tsc`, `eslint`, and `build` passed.
- [x] **Wave 4.1 — Settings Visual Refinement:** Refined `SettingsScaffold` typography (literary `--font-display` page headers + `--font-ui` nav/sections, compact feedback indicators, content-appropriate desktop control widths), moved `Library View` under `Appearance & Localization`, added visual color mode & theme preview cards in `Appearance`, added emoji presets, expiration, and privacy-aware preview in `Activity & Status`, added Security overview, password editing subview, and browser/OS session labels in `Security & Sign-in`, updated `Privacy` audience labels to `Instance members` / `Shared club members` / `Only me`, and refined the mobile directory into grouped icon+chevron rows. Verified with settled 21-screenshot Playwright acceptance across desktop (`1440×900`), tablet (`768×1024`), and mobile (`390×844`).
- [x] **Wave 4.2 — Settings Component Consistency & UI 1.0 Closeout:** Fixed `.settingsField input` / `.formField input` CSS selector leakage onto checkboxes/radios/ranges/files in `src/web/app/pages/pages.module.css`; isolated Light/Dark color-mode preview tokens (`.previewModeLight` / `.previewModeDark`) from active theme; standardized `Reader`, `Playback` (including `CAPTION_LANGUAGES` `Select`), `Library View` (`SegmentedControl`), `Imports`, `Downloads`, `Notifications`, and `Connections` on UI 1.0 `FormSection`, `FormField`, `Select`, `Input`, `Checkbox`, `SettingsToggleRow`, and `StatusIndicator`; added live **Reading preview** (`readerPreview`) in `Reader`; added unit regression assertions in `tests/web/identity-settings-navigation.test.ts`; verified with settled multi-viewport Playwright screenshots, `unit-web` (183/183), `unit-server` (499/499), 8 PostgreSQL integration suites (74/74), `tsc`, `eslint`, and `build`.
- [x] **Wave 4.3 — Shared UI Primitives & Settings Visual Polish:** Implemented React Aria `Slider` (`src/web/components/ui/Slider.tsx`), `FileTriggerButton` (`src/web/components/ui/FileTriggerButton.tsx`), `TextArea` (`src/web/components/primitives.tsx`), compact `EmptyState` variant (`src/web/components/states.tsx`), and horizontal `SettingsRow` (`src/web/components/settings/SettingsScaffold.tsx`); showcased all new/extended primitives in `/dev/ui` (`UiPreviewPage.tsx`); replaced remaining raw `<input type="range">`, `<input type="file">`, and `<textarea>` controls across `SettingsReaderPage`, `SettingsPlaybackPage`, `SettingsImportsPage`, and `SettingsPages` (`Account`, `Appearance` font uploads, `Devices`, `Language`); codified UI 1.0 compliance as a permanent requirement in `AGENTS.md` and `DESIGN-SYSTEM.md`.
- [x] **Reconciliation Waves 1–5 & 7:** Added `Tabs`, `ChoiceCardGroup`, `ConfirmDialog`, `Notice`, and `ColorSwatchPicker` (all showcased in `/dev/ui`); eliminated all `window.confirm()` calls across settings; consolidated navigation into 5 groups (14 routes) with `/settings/language` → `/settings/appearance#localization` and `/settings/metadata` → `/settings/library#metadata` redirects; moved Avatar/Display Name/Bio to Profile; added authoritative server-side EXIF stripping (`stripRasterImageMetadata`), `BannerCropDialog`, `ProfilePreview`, `ArtifactConfigForm`, client+server `allowedSizes` enforcement, and `appearance.accent` WCAG validation; upgraded Reader to `SplitView` + `ChoiceCardGroup` themes, Library to `ChoiceCardGroup`, Downloads to distinguish browser-origin storage vs. downloaded items; extended `PresencePreferences` with server-side granular redaction (`showMediaTitle`, `showArtwork`, `showProgress`, `showChapterDetail`), exposed `clubEnabled`, and added simultaneous activity rendering in `PresenceLine`; upgraded Imports with `StepList` and Connections with capability badges; recorded Wave 6 OIDC security/migration design review in `docs/AUTHENTICATION.md`.

### Wave 5 — Visual Profile Editor, Default Polish, Cross-Module Integration & Production Design Adoption
*Prerequisites: Wave 3–4, Module 15 Social, Shared Production UI Infrastructure (`632707e7`).*

- [x] Redesign empty & populated default `/u/:handle` presentation (suppress blank banner strip when no banner uploaded, frameless editorial showcases, Solar iconography, semantic tokens, `Full`/`Reduced`/`Off` motion support).
- [x] Replace raw JSON artifact config editing in `/settings/profile` with structured per-artifact configuration controls (`ArtifactConfigForm`) and enforce `allowedSizes` on client and server.
- [x] Add live responsive profile preview (`SplitView` + `ProfilePreview` `SegmentedControl` desktop/mobile toggle) clearly distinguished from application appearance (`/settings/appearance`).
- [x] Add client+server banner crop/framing preview (`BannerCropDialog`) and authoritative server-side EXIF stripping (`stripRasterImageMetadata`) for avatar and banner uploads.
- [x] Retire Guestbook in favor of shared `SocialCommentService` (`CommentThread`, `targetType="profile"`) and remove stale guestbook copy; retire raw `customCss` / `customCssEnabled` (migration `0033`) in favor of structured profile themes, avatar frames, background patterns/tones, and `POST /profiles/me/reset`; evaluate Home `WidgetGrid` vs. ordered 12-column editorial showcases (recorded in `docs/PROFILES.md`).
- [x] Reconcile 24-widget catalog (`docs/PROFILES.md`), add `featured-friends` (Top 8), `soundtrack` (visitor-initiated, never autoplay), `custom-note`, `journal-highlights` (`JournalService` + `ContentAudiencePolicyService`), multi-domain Comic/Podcast resolution, canonical `user_stat_facts` consumption summary (`AnimatedNumber`), privacy-filtered `Shared Interests` & `Media Preferences`, permission-aware visitor actions (`Follow`, `Friends` badge, ellipsis `Menu` Mute/Block with `ConfirmDialog`), React Aria `Tabs` & Followers `Dialog`, bidirectional block checks in `canAccessAudience`, and default-off federation opt-in boundary display.
- **Acceptance (2027-01-01 — Module 16 Final Acceptance):** `pnpm db:check`, `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm test:unit` (`127/127` files, `799/799` tests), 6 disposable PG16 integration suites (`65/65` tests, including Social recommendation concurrency & target resolution), 5-persona authenticated production browser acceptance (`scripts/acceptance/profiles-production-acceptance.mjs` across Blossom/Dark/Light, `1366`/`860`/`390` px zero overflow, `Full`/`Reduced`/`Off` motion, `/full` `p95 = 37 ms`), and separate docs repo build passed.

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

## Approved Decisions & Architectural Amendments (Phase 0)

1. **Hybrid OIDC Provider Registry**: Environment-defined providers are authoritative and read-only in the UI; DB-defined providers support encrypted secrets, rotation, and admin management. Distinguish `providerKey` configuration identity from the OIDC `(issuer, subject)` pair and prevent duplicate/ambiguous associations.
2. **Opt-in Group-to-Role Mapping**: Explicit allowlists per provider, preserving provenance of local vs. externally assigned roles, supporting external role revocation, protecting the final administrator, and auditing mapping changes.
3. **Settings Routes**: Add `/settings/security` and `/settings/activity-status` in grouped settings navigation with backward-compatible existing routes, keeping auth identities separate from external service connections.
4. **Realtime Communication**: Approve Fastify SSE (one shared presence stream per application shell) for presence; retain SSE for server-originated updates, permit WebSockets for future bidirectional features, and plan signed webhooks for external integrations — reusing application memory, PostgreSQL (`LISTEN`/`NOTIFY`, transactional outbox), and `pg-boss` without Redis.
5. **Presence & Privacy Invariants**: Viewer-specific authorization and redaction on all responses/snapshots/events/enrichment; immediate removal when privacy, blocking, media access, module enablement, or session authz changes; read-time and broadcast-time lease expiration independent of worker cleanup; bounded/throttled heartbeats without durable heartbeat history or one job per heartbeat; Discord & federated presence strictly V2 with independent outbound consent.

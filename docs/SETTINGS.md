# Personal Settings Architecture

**Status:** Phase 0 Architecture Specification (Baseline: Section 4.2 at commit `b910c3a`)  
**Scope:** User-scoped preferences at `/settings/*`, preference inheritance hierarchy, UI 1.0 settings composition, progress synchronization, and external service connections.  
**Boundary:** `/admin` = installation configuration (`SYSTEM_SETTINGS_*` permissions). `/settings` = personal preferences for the authenticated user (`users.id`).

---

## 1. Existing vs. Proposed Inventory

| Capability | Current Baseline (`b910c3a`) | Proposed Target (Initiative) |
|---|---|---|
| **Navigation & IA** | Flat 14-item sidebar list in `SettingsLayout` (`SettingsPages.tsx:36-79`) | Grouped navigation sections: **Account & Security**, **Profile & Presence**, **Appearance & Language**, **Reading & Playback**, **Library & Connections**, **Data & Imports** |
| **Account & Security** | Combined into `/settings/account` (profile fields + avatar + password + OIDC + roles + recovery) | Split into **Account Identity** (email, username, display name, avatar, roles summary) and **Authentication & Security** (password, OIDC providers, recovery, active sessions & devices) |
| **Profile Customization** | `/settings/profile` (`?section=profile\|customize\|appearance\|guestbook`) with raw JSON config textarea | Visual profile editor with live responsive preview (desktop/mobile), structured artifact config controls (no raw JSON required), separated clearly from app appearance |
| **Privacy & Activity Status** | `/settings/privacy` (profile visibility, activity visibility, presence enabled/visibility/sources) | Separate **Privacy** (profile, activity, stats, ratings, history visibility) and **Activity & Status** (availability, custom status, device/source sharing, external broadcast consent) |
| **Progress Synchronization** | Reader sync (`user_preferences.progress_sync_enabled`) + Playback sync (`settings_json.playbackProgressSyncEnabled`) scattered in `/settings/reader` and `/settings/playback` | Unified **Sync & Devices** view or dedicated sync section explaining per-domain sync toggles, last sync state, and device-local vs account-synced overrides |
| **UI 1.0 Composition** | Ad-hoc `<section>`, custom `settingsField` divs, raw labels in `SettingsPages.tsx` & `pages.module.css` | Standardized UI 1.0 `FormSection`, `FormField`, `SplitView`, `StatusIndicator`, `Dialog`, `Button`, consistent save/dirty/error bars |
| **External Connections** | `/settings/connections` (Hardcover external review posting token only) | Extensible connected-accounts surface supporting review posting, future metadata/import/presence integrations with clear permission & consent scope |

---

## 2. Preference Hierarchy & Inheritance

Feylore enforces a strict 4-tier preference resolution order. **Security and privacy policies are never overridable downward into permissive states.**

```text
Tier 1: Application Defaults (shared TypeScript constants: DEFAULT_READER_TYPOGRAPHY, DEFAULT_PLAYBACK_SETTINGS, "en", "system")
   ↓ overridden by
Tier 2: Instance Defaults & Policies (system_settings: defaultThemeId, defaultLocale, animationsEnabled, presence.policy, authPolicy)
   ↓ overridden by (where allowed)
Tier 3: Personal Account Defaults (user_preferences columns + settings_json, synced across devices)
   ↓ overridden by (where explicitly device-scoped)
Tier 4: Context / Device Overrides (account-scoped localStorage, e.g. reader typography per device if un-synced, local playback speed/volume, library view filter)
```

### Policy vs. Overridable Preference Separation

| Setting Domain | Instance Control (`system_settings`) | Personal Override (`user_preferences`) | Constraint |
|---|---|---|---|
| **Theme & Motion** | `defaultThemeId`, `animationsEnabled` | `theme`, `themeId` (`null` = follow instance), `animationPreference` | User can reduce animations when instance enables them; cannot force animations on if instance disables them. |
| **Language** | `defaultLocale` | `users.locale` (`null` / `""` = follow instance) | Falls back `user.locale` → `instance.defaultLocale` → `"en"`. |
| **Presence** | `presence.policy.enabled`, TTLs | `presence.enabled`, `visibility`, `readerEnabled`, `playerEnabled` | Instance `enabled=false` suppresses all presence regardless of personal toggle. |
| **Profile Custom CSS** | `profiles.customCssEnabled` | `user_profiles.custom_css` | Disabled instance policy hides/ignores custom CSS. |
| **Auth / RBAC / Rate Limits** | `AuthPolicyService`, `roles`, `permissions` | None | Authoritative security boundary; never exposed as personal preferences. |

---

## 3. Proposed Settings Information Architecture

Reorganize the 14 flat links into 6 semantic groups inside `SettingsLayout` (`src/web/app/pages/SettingsPages.tsx`):

1. **Account & Access**
   - **Account** (`/settings/account`): Email, username (`@handle`), display name, avatar upload/crop, roles & permissions overview.
   - **Security & Sign-in** (`/settings/security`): Security overview, dedicated password editing subview, OIDC linked identities, recovery availability, and active sessions with readable browser/OS labels. Keeps authentication identities strictly separate from external service connections (`/settings/connections`).
   - **Devices** (`/settings/devices`): Registered offline/sync devices, rename/revoke.
2. **Profile & Social**
   - **Public Profile** (`/settings/profile`): Pronouns, bio, banner, links, visual theme/accent/surface/cosmetics, artifact layout (preserving all existing artifact capabilities behind structured visual controls), guestbook toggle, live responsive preview.
   - **Privacy** (`/settings/privacy`): Audience controls (`Instance members`, `Shared club members`, `Only me`) for profile, statistics, ratings, history, and activity.
   - **Activity & Status** (`/settings/activity-status`): Availability mode with status indicators, custom status with emoji presets and expiration, effective presence preview, and media activity source toggles.
3. **Appearance & Localization**
   - **Appearance** (`/settings/appearance`): Visual color mode cards (`system`/`light`/`dark`), visual theme preview cards (`follow instance` or explicit), searchable `FontPicker`, decorative animation policy.
   - **Language** (`/settings/language`): UI locale (`follow instance` or `en`/`en-GB`/`fr`/`de`).
   - **Library View** (`/settings/library`): Default layout (grid/list), default sort, default availability filter, physical media management toggle.
4. **Media & Sync**
   - **Reader** (`/settings/reader`): Reading progress sync + default EPUB typography (font mode, size, line height, margins).
   - **Playback** (`/settings/playback`): Playback progress sync, default spoken speed, default volume, gapless playback, autoplay next episode, default captions & language.
   - **Downloads** (`/settings/downloads`): Offline queue, device downloads, storage estimate, clear cache.
5. **Notifications & Connections**
   - **Notifications** (`/settings/notifications`): Channel & event toggles (filtered by user permissions and enabled modules, e.g. `maintenance.report` for admins only).
   - **Connections** (`/settings/connections`): External service credentials & consent (Hardcover review posting, future KOReader/StoryGraph/Discord V2 boundaries).
6. **Personal Data**
   - **Metadata (Personal)** (`/settings/metadata`): Edition/series preference overrides vs. instance defaults.
   - **Imports** (`/settings/imports`): Goodreads CSV import (gated by `MEDIA_IMPORT_COLLECTION`).

> **Backward Compatibility**: Keep existing routes (`/settings/account`, `/settings/privacy`, `/settings/devices`, etc.) functional; any newly split routes redirect or link cleanly from existing tabs so bookmarks and tests never break.

---

## 4. UI 1.0 Composition Patterns & Responsive Behavior

All settings pages use established UI 1.0 primitives (`src/web/components/ui/` and `src/web/components/primitives.tsx`) composed through `SettingsScaffold` (`src/web/components/settings/SettingsScaffold.tsx`: `SettingsPageShell`, `SettingsPageHeader`, `SettingsFeedbackBanner`, `SettingsInheritanceRow`, `SettingsToggleRow`, `SettingsDirectory`):

- **`FormSection`**: Groups related settings with a clear title, optional description, and inheritance badge (`Follows instance default` vs `Custom`). Adjacent sections maintain explicit vertical separation (`gap: var(--space-4)`).
- **`FormField` & UI 1.0 Controls**: Standardized label, React Aria-based UI 1.0 control (`Select`, `Input`, `TextArea`, `Checkbox`, `Switch`, `Slider`, `FileTriggerButton`, `SegmentedControl`, `EmptyState`, `StatusIndicator`, `Button`), helper text, and inline Zod error display via `formatApiError`. `SettingsRow` provides horizontal label+control alignment on desktop for simple single-control preferences while stacking cleanly on mobile. Color-mode previews (`previewModeLight`, `previewModeDark`) render target mode tokens independently of the active application theme.
- **Save Semantics**:
  - **Immediate-apply toggles/selects** (Appearance, Language, Privacy, Playback toggles, Notifications): persist immediately on change with optimistic UI + rollback + `StatusIndicator` ("Saved" / error banner).
  - **Multi-field forms** (Account identity, Password, Profile details, Connections tokens): explicit `<Button type="submit">` with disabled/loading state, inline validation, and unsaved-change awareness.
- **Responsive Layout**:
  - **Desktop (`>= 1024px`)**: Sticky grouped sidebar (`240px`) + centered readable content column (`max-width: 720px`, or `SplitView` up to `1120px` for live Profile/Reader previews).
  - **Tablet (`768px–1023px`)**: Compact sidebar or collapsible section selector + full-width form column.
  - **Mobile (`< 768px`)**: Horizontal scrollable group pill/nav bar or section drawer above content; single-column stacked fields; full-width touch targets (`min-height: 44px`).

---

## 5. Account Isolation, Progress Sync & Connections Boundaries

### Account Isolation Invariant
Every client-side cache and `localStorage` key storing user-specific preferences **must** be keyed by `user.id` and cleared/reset on logout and account switch (`AccountMenu.tsx`, `AuthProvider.tsx`):
- `readerPreferences.ts` (`feylore.reader.typography.v2:<userId>`)
- `playback/speed.ts` & `playback/volume.ts`
- `appearanceCache.ts` (`setCachedVisualThemeId(user.id, ...)`)
- `homeLayoutSync.ts` (`clearHomeLayoutSession()`)
- `fontCache.ts` (`clearAllFontCaches()`)
- TanStack Query cache (`queryClient.clear()` on user identity change)

### Progress Synchronization Architecture
- **Reading Progress (`ReadingProgressService`)**: Server-authoritative per `(userId, representationId)` with conflict resolution (`resolveProgressConflict`), monotonic `version`, `clientUpdatedAt`, `lastDeviceId`, and `lastClientId`. Controlled by `user_preferences.progress_sync_enabled`.
- **Playback Progress (`PlaybackService`)**: Tracks audiobook, podcast, movie, TV episode, and music progress per `(userId, subjectType, subjectId)`. Controlled independently by `settings_json.playbackProgressSyncEnabled`.
- **Rule**: Disabling progress sync stops reading/writing remote positions while preserving local device state and never altering playback or reader availability.

### External Connections Architecture
- `ExternalPostingService` (`src/server/modules/ratings/external-posting.ts`) encrypts per-user tokens (`encryptConfig` with `CONFIG_ENCRYPTION_SECRET`) in `user_external_post_credentials` and routes outbound HTTP through `outboundFetch` (SSRF-protected).
- **Proposed generalization**: Keep `ExternalPostingAdapter` for review posting and introduce a unified connection metadata contract (`providerKey`, `category: "posting" | "sync" | "presence"`, `scopes`, `lastVerifiedAt`, `revoke()`) so V2 integrations (StoryGraph, KOReader, Discord) plug into `/settings/connections` without duplicating credential storage or UI.

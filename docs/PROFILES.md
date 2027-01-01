# User Profiles Architecture

**Status:** Verified & Accepted — Functional Completion + Production Design Adoption (2027-01-01, `develop` past `d51f4dc8`)  
**Scope:** Canonical user identity vs. profile presentation, default/empty vs. populated states, artifact/showcase system, visual customization, avatar/banner security, privacy enforcement, cross-module integrations, and production `DESIGN.md` UI adoption.

---

## 1. Architectural Review & Key Decisions

### 1.1 Personal & Social Domain Boundaries (Bounded Review)
- **Profiles & Personal History**: `users` owns canonical identity (`displayName`, `discriminator`, `profileHandle`, `bio`, `avatarFileId`, `profileVisibility`, `federationEnabled`); `user_profiles` owns outward presentation (`pronouns`, `bannerFileId`, `accent`, `cardStyle`, `heroTreatment`, `surfaceTreatment`, `customCss`, `cosmetics`); `consumption_occurrences`, `consumption_sessions`, and `representation_progress` remain the canonical personal history layer.
- **Journal, Quotes & Notebook**: `journal_entries` (`JournalService` + `ContentAudiencePolicyService`) is canonical. Profiles integrates via the `journal-highlights` showcase and optional `journalEntryId`-backed `favorite-quote` without duplicating journal storage.
- **Ratings & Reviews**: `user_ratings` and `user_reviews` remain canonical; Profiles resolves multi-domain favorites, five-star ratings, and reading progress across Books, Comics, Audiobooks, Podcasts, Movies, TV, and Music with per-viewer `isSubjectDisclosedToViewer` filtering.
- **Social Relationships, Activity, Comments, Presence & Federation**: `SocialRelationshipService`, `UserBlockService`, `SocialCommentService`, `PresenceService`/`PresenceRealtimeHub`, and `FederationPolicyService` are reused directly. `canAccessAudience()` enforces bidirectional blocks (`isBlockedBetween`) and honors both `user_follows` and shared club membership for `followers` visibility.
- **Goals, Challenges, Achievements & Personal Stats**: Profiles consumes `GoalService.listForProfile()`, `ChallengeProfileSection`, `AchievementService.recentUserGrants()`, and canonical `user_stat_facts` consumption summaries (`completed`, `totalMinutes`) gated by `statsVisibility` + `historyVisibility`.
- **Calendar, Upcoming & Wishlist**: Kept owned by `CalendarService` and `UserStateService`; any future profile wishlist/upcoming showcases remain tracked in those owning module passes rather than duplicating aggregation in Profiles.

### 1.2 Home Widget Infrastructure vs. Profile Showcases
- **Evaluation**: `WidgetGrid` (`react-grid-layout`) persists freeform 2D `(x, y, w, h)` private dashboard coordinates for Home (`user_preferences.settingsJson.homeLayout`). Profile showcases (`user_profile_artifacts`) are viewer-facing editorial compositions where viewer-specific privacy redaction can hide any subset of artifacts per visitor.
- **Decision**: Retain the ordered 12-column editorial grid (`user_profile_artifacts`) so hidden/empty showcases collapse cleanly without leaving 2D coordinate gaps for visitors. Share the `DESIGN.md` frameless surface grammar, semantic tokens, React Aria primitives (`Tabs`, `Dialog`, `Menu`, `ConfirmDialog`, `SegmentedControl`, `Button`, `EmptyState`, `Badge`, `Tag`), Solar iconography, and `AnimatedNumber` motion primitive centrally across both Home and Profiles.

### 1.3 Guestbook → Shared Comments Capability
- **Decision**: `profile_guestbook` was retired in Module 15 Social (Wave S4) and replaced by the shared `SocialCommentService` (`social_comments` with `targetType: "profile"`), rendered via `<CommentThread targetType="profile" />` on the profile Comments tab. Stale guestbook copy has been removed from Profile settings; no isolated replacement social system is maintained.

---

## 2. Existing vs. Implemented Capabilities

| Capability | Implemented State |
|---|---|
| **Canonical Profile Routes** | `/u/:handle` (canonical handle resolution via `profile_handle_claims`) and `/users/:userId/profile/full` |
| **Avatar & Banner Upload** | `POST/DELETE/GET /auth/me/avatar`, `GET /users/:userId/avatar`, `POST/DELETE/GET /profiles/me/banner`, `GET /users/:userId/banner`, `validateImageUpload`, `stripRasterImageMetadata`, `AvatarCropDialog`, `BannerCropDialog` |
| **Profile Customization** | `user_profiles` (`pronouns`, `bannerFileId`, `accent`, `cardStyle`, `heroTreatment`, `surfaceTreatment`, `customCss`, `cosmetics`) edited via structured controls + live responsive `ProfilePreview` (`SegmentedControl` Desktop/Mobile toggle) |
| **Profile Showcases** | 11 canonical types (`obsessions`, `favorites`, `favorite-quote`, `currently-reading`, `recent-five-star`, `favorite-person`, `shelf`, `club`, `recent-activity`, `journal-highlights`, `stats`) in `artifactRegistry.tsx`, frameless by default, multi-domain resolution (including Comics & Podcasts) |
| **Own vs. Visitor UX** | Distinct owner action bar (`Edit profile`, `Customize`, `Privacy`, visibility & federation opt-in badges) vs. visitor actions (`Follow`/`Following`, `Friends`/`Follows you` badges, ellipsis `Menu` for copy link, Mute/Unmute, Block with `ConfirmDialog`), plus privacy-filtered `Shared Interests` ("In common") and `Media Preferences` |
| **Comments** | Shared `SocialCommentService` (`CommentThread`, `targetType="profile"`) replacing legacy Guestbook |
| **Privacy & Federation Boundaries** | Server-enforced `profileVisibility`, `statsVisibility`, `ratingsVisibility`, `historyVisibility`, `activityVisibility`, bidirectional `user_blocks`, per-viewer `LibraryMembershipService` + module enablement filtering, and default-off `FederationPolicyService` opt-in boundary |

---

## 3. Acceptance Evidence & Remaining Cross-Module Dependencies

### Verified Acceptance (2027-01-01)
- **Typecheck & Lint**: `pnpm typecheck` and `pnpm lint` passed (`0` errors).
- **Production Build**: `pnpm build` (`build:web` + `build:server`) passed (`0` errors).
- **Unit Suite**: `pnpm test:unit` passed (`127/127` files, `799/799` tests, `0` skipped).
- **DB Integration Suites (Disposable PostgreSQL 16)**: `tests/profile-platform.test.ts` (`21/21`), `tests/privacy-disclosure.test.ts` (`4/4`), `tests/user-profiles.test.ts` (`5/5`), `tests/social-acceptance.test.ts` (`7/7`, Social HTTP `p95=17.18ms`), `tests/stats-api.test.ts` (`8/8`) — **`45/45` passed**.
- **Authenticated Production Browser Acceptance (`scripts/acceptance/profiles-production-acceptance.mjs`)**: Verified in headless Edge against built production server (`dist/server`) across **Feylore Blossom**, **Feylore Dark**, and **Feylore Light** at `1366×900`, `860×1024`, and `390×844` (`0` horizontal overflow, `0` console errors), `Full`/`Reduced`/`Off` motion profiles, own-profile customization reload persistence, visitor Follow + React Aria Followers Dialog, Shared Interests & Journal Highlights privacy filtering (restricted book & private note hidden), private profile `404` empty state, and representative `/api/v1/u/:handle/full` latency (`p95 = 43.4 ms`, own load `875 ms`, visitor load `834 ms`).

### Remaining Cross-Module Dependencies (Tracked in Owning Backlogs)
- **Stats**: Full time-range interactive SVG charts on `/stats` remain owned by the Personal Stats module pass.
- **Goals, Challenges & Achievements**: Dedicated full-page `DESIGN.md` adoption for `/goals`, `/challenges`, and `/achievements` remains owned by their respective passes.
- **Calendar, Upcoming & Wishlist**: Optional future wishlist/upcoming profile showcase widgets remain owned by the Calendar & Wishlist passes.
- **Federation Transport**: Cross-instance profile/activity delivery remains V2 (`docs/todo_federation.md`); V1 enforces default-off opt-in consent boundaries only.

---

## 2. Canonical Identity vs. Profile Presentation vs. App Appearance

- **Canonical Account (`users`)**: Owns `id`, `email`, `username`, `displayName`, `bio`, `avatarFileId`, `profileVisibility`, `locale`.
- **Profile Presentation (`user_profiles`)**: Owns `pronouns`, `bannerFileId`, `accent`, `cardStyle`, `heroTreatment`, `surfaceTreatment`, `customCss` (sanitized), `cosmetics` (username style/badge/card frame), `guestbookEnabled`. Applies **only** to `/users/:username` and `/u/:username` (plus profile cards where intended).
- **Application Appearance (`user_preferences`)**: Owns `theme` (`system`/`light`/`dark`), `themeId` (visual theme), `applicationFontFamilyId`, `animationPreference`. Applies to the user's own authenticated UI across Feylore and **never** alters how other users see their profile.

---

## 3. Polished Default Profile (Empty & Populated States)

A newly created account should never look broken or barren on `/users/:username`:

1. **Identity Header**:
   - Displays avatar (or deterministic initials), `displayName` + `@username` + optional `pronouns` (`formatProfileDisplayIdentity`), bio, live presence line (when permitted), and external links.
   - Works cleanly across `minimal`, `portrait`, and `banner` hero treatments on desktop (`>= 1024px`), tablet (`768px–1023px`), and mobile (`390px`) without avatar/text collisions.
2. **Artifact Grid & Empty-State Rules**:
   - `ProfileView.tsx` renders a 12-column responsive grid (`small` = 4 cols, `medium` = 6 cols, `wide` = 12 cols on desktop; collapses cleanly on tablet/mobile).
   - **Viewer view**: Artifacts with zero visible items (or hidden by viewer privacy) omit cleanly without leaving awkward half-empty grid holes. If *all* artifacts are empty for a brand-new user, show a single tasteful editorial empty-state ("This library is just getting started") rather than blank space.
   - **Owner view**: Subtle owner-only hint linking to `/settings/profile` to customize layout, favorites, or featured shelf.
3. **Visual Profile Editor (`/settings/profile`)**:
   - Replace raw JSON config `<textarea>` with artifact-specific form controls (dropdowns for shelf/club selection, limit sliders, quote text/attribution fields) while **preserving all existing profile artifact types, config capabilities, and ordering/sizing semantics**.
   - Provide a **live responsive preview** (Desktop / Mobile toggle) alongside appearance & artifact controls using `SplitView` on wide screens.
   - Support drag/reorder (`up`/`down` accessible buttons + optional DnD), visibility toggle, and size (`small` / `medium` / `wide`) per artifact.

---

## 4. Avatar & Banner Upload Security

- **Server-side validation (`src/server/security/image-upload.ts`)**:
  - Verify magic bytes (JPEG, PNG, WebP, GIF) and parse image header dimensions (never trust client MIME type or extension).
  - Enforce byte-size and max pixel dimension bounds.
- **Client-side crop (`AvatarCropDialog.tsx`)**:
  - Re-encode cropped region to clean PNG/WebP/JPEG via `<canvas>`, stripping EXIF/GPS metadata.
  - Keyboard-accessible zoom slider, pan controls, and live multi-size (`sm`, `md`, `lg`) preview.
- **Privacy-aware delivery & atomic replacement**:
  - `GET /api/v1/profiles/:username/avatar` and `/banner` authenticate the viewer and enforce `canViewProfileAsync(owner, viewerId)` (returning `404` when unauthorized), set `X-Content-Type-Options: nosniff`, and use `?v=<fileId>` cache busting.
  - Uploading or removing an avatar/banner atomically updates the DB reference and deletes the superseded file from storage.

---

## 5. Privacy & Anti-Leakage Guarantees

`ratingsVisibility`, `historyVisibility`, and `statsVisibility` are enforced server-side (`src/server/modules/profiles/disclosure.ts`, `src/server/modules/profiles/view.ts`, `src/server/modules/stats/service.ts`) and exposed in `/settings/privacy`:

1. **Consistent Audience Model**: Align visibility levels (`public` = any signed-in Feylore user on this instance, `members` = shared Club members only, `private` = only you) across `profileVisibility`, `statsVisibility`, `ratingsVisibility`, and `historyVisibility` (alongside `activityVisibility` / `presence.visibility`). Neither `public` nor `members` enables anonymous/unauthenticated or federated disclosure.
2. **Authoritative Server Filtering (`profiles/disclosure.ts`, `profiles/view.ts`, `StatsService`)**:
   - **Inaccessible Media**: Never return titles, covers, or links for works in private/restricted libraries the viewer cannot access (`isSubjectDisclosedToViewer` checks module enablement + `LibraryMembershipService.hasAccess`).
   - **Private Shelves & Notes**: Private shelves (`visibility === "private"`) are excluded from non-owner `shelf_preview` artifacts and `stats.shelves` counts; journal entries and private review notes never appear on profile/stats responses.
   - **Disabled Accounts & Admin Non-Bypass**: Disabled accounts return `404` to non-owners; administrators are treated as standard viewers for personal disclosure settings (`ratingsVisibility`, `historyVisibility`, `statsVisibility`, `profileVisibility`).
   - **Independent Aggregate Stats**: `StatsService.getForUser()` enforces `statsVisibility` for aggregate counts while independently gating `highlights` by `ratingsVisibility` (`rated`) / `historyVisibility` (`completed`, `session_completed`, `music_played`) and per-viewer library access.
   - **Credentials & Internal IDs**: Never expose `users.email`, `passwordHash`, OIDC `subject`/`issuer`, `sessionId`, `deviceId`, or filesystem paths in any profile response.
   - **Artifact Redaction**: `recent_5_star` respects `ratingsVisibility`; `currently_reading` respects `historyVisibility`; `recent_activity` respects `activityVisibility`; `stats` tab & `stats` artifact respect `statsVisibility`.

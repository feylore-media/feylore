# Calendar, Upcoming, Wishlist & Following (Module 20)

Feylore's Calendar is the single authorized "what is coming" and personal media agenda architecture. It provides unified projections across media releases, personal events, Clubs, Goals, Challenges, Followed subjects, Wishlist releases, and Programming, with independent sibling routes under one navigation entry (`/calendar`, `/upcoming`, `/wishlist`, `/calendar/following`).

## Navigation & Surfaces

- **Sidebar entry:** `Calendar` (`/calendar`) in `SECONDARY_NAV` ([`src/web/app/shell.tsx`](../src/web/app/shell.tsx)).
- **Shared sub-navigation (`CalendarSubNav`):**
  - `/calendar` — **Calendar** (Agenda, Month, Week, Day views; personal events & RFC 5545 recurrence; event details & hide/mute; `.ics` export & revocable feeds).
  - `/upcoming` — **Upcoming** (artwork-forward Release Radar grouped by This Week, This Month, Coming Months, and Month/Season/Year horizon, with 1-click `+ Wishlist` and `Open`).
  - `/wishlist` & `/wishlist/:wishlistId` — **Wishlist** (dedicated user-owned & shared/collaborative wishlists, physical/digital medium & format preferences, and explicit acquisition resolution).
  - `/calendar/following` — **Following** (unified content-following manager across creators, series, shows, artists, podcasts, and channels with per-subject Calendar, Upcoming, and Notification toggles).

## Product Boundaries

- **Favorites (`user_favorites`) ≠ Following (`user_release_tracks`) ≠ Wishlist (`wishlists` / `wishlist_items`) ≠ Consumption Queue (`user_planned_items`, `intent = 'planned'`) ≠ Ownership (`library_memberships`, `physical_holdings`).**
- Adding an item to a Wishlist never creates ownership, library membership, consumption history, or ratings.
- Acquisition resolution (`POST /api/v1/wishlist-items/:id/acquire`) is explicit by default and enforces strict Work, manifestation, medium (`physical` vs `digital`), and format matching (`WishlistService.findMatchingCandidatesForAcquisition`).
- Calendar never duplicates Club, Goal, Challenge, or Live TV EPG catalogs into calendar tables; only **Personal Events** (`calendar_personal_events`, `calendar_event_exceptions`), **Per-Event Overrides** (`user_calendar_event_overrides`), **Feed Tokens** (`calendar_feed_tokens`), and **Reminders** (`user_reminders`) are persisted in the Calendar module.
- Live TV EPG schedules are gated behind the optional `programming` source filter so 24/7 broadcast blocks never flood default Month/Agenda views.

## Timezone, Date Precision & Recurrence

- **User Timezone:** `CalendarService` reads `user_preferences.timezone` and projects `timestamp` events via `localDayKey()` / `localDayBoundsUtc()` (`src/shared/timezone.ts`), while floating `"day"` dates never shift across timezones.
- **No Fabricated Precision:** `parseReleaseDate()` (`src/shared/calendar.ts`) preserves `day`, `month`, `season` (including `Q1`–`Q4 YYYY`), `year`, and `unknown` (`TBA`/`TBD`) without inventing calendar days.
- **RFC 5545 Parity:** `expandRecurrenceDays()` and `toRRuleString()` (`src/server/modules/calendar/recurrence.ts`) share identical RFC 5545 semantics (e.g. `BYMONTHDAY=31` skips shorter months; `BYMONTHDAY=-1` targets month end; Feb 29 skips non-leap years).

## iCalendar Interoperability

- `GET /api/v1/calendar/export.ics` — authenticated `.ics` snapshot export.
- `GET /api/v1/calendar/feeds`, `POST /api/v1/calendar/feeds`, `DELETE /api/v1/calendar/feeds/:id` — manage revocable, SHA-256 token-hashed read-only subscription feeds (`full | titles_only | busy_only`, disabled by default).
- `GET /api/v1/calendar/feeds/:token` — token-authenticated read-only `text/calendar` feed with `ETag` and `Cache-Control: private, max-age=900`. Note: external calendar clients may retain previously downloaded events in their local cache after a feed token is revoked.

## Reminders, Quiet Hours & Digests

- `user_reminders` with `FOR UPDATE SKIP LOCKED` worker claiming (`ReminderService.processDueReminders()`), mandatory delivery-time target/permission/cancellation/mute revalidation, timezone-aware **Quiet Hours**, and opt-in **Daily/Weekly Digests** (`user_digest_state`) delivered via `NotificationService` (`calendar.reminder`, `calendar.release`, `calendar.release_change`, `calendar.wishlist_release`, `calendar.digest`).

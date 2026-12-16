# Rich Activity Presence Architecture

**Status:** Phase 0 Architecture Specification (Baseline: Section 4.2 at commit `b910c3a`)  
**Scope:** Live availability, custom status, normalized media/social activity across Feylore domains, multi-device arbitration, realtime delivery, strict privacy filtering, and V2 Discord Rich Presence / federated presence boundaries.

---

## 1. Existing vs. Proposed Inventory

| Capability | Current Baseline (`b910c3a`) | Proposed Target (Initiative) |
|---|---|---|
| **DB & Service** | `presence_sessions` table (`reading\|listening\|watching`), `PresenceService`, `presence-routes.ts` | Extend with explicit `expires_at` leases, `device_id`/`source_instance` arbitration, `paused` state, user `availability` & `custom_status` |
| **Activity Sources** | EPUB Reader (`useReaderPresence`), Audio/Video Player (`usePlayerPresence`: audiobooks, podcasts, music, movies, TV episodes) | Fix `usePlayerPresence` stale position closure & `paused` clear bug; add `pagehide`/`keepalive` end for reader; add Live TV/channels, Comic/Manga/PDF readers (as implemented), and Club reading rooms |
| **Realtime Delivery** | None (`PresenceLine.tsx` fetches once on mount; `GET /presence/me` unused) | Server-sent events (SSE) stream `/api/v1/presence/stream` with privacy-filtered deltas + lightweight fallback polling |
| **TTL & Cleanup** | Read-time filtering over last 50 rows; live reading never expires on tab crash | Authoritative `expires_at` leases + worker sweeper pruning/expiring stale sessions |
| **Privacy & Filtering** | Instance policy + `enabled`/`visibility` (`private\|friends\|public`) + `canViewProfileAsync` | Fix cross-user `reading_progress` query bug in `enrichMetadata()`, enforce per-viewer media library access filtering, separate external broadcast consent |
| **External Boundaries** | `source: "integration"` enum only | Redacted `SanitizedPresenceSnapshot` + `PresenceOutboundAdapter` boundary for V2 Discord Rich Presence & V2 Federation |

---

## 2. Core Conceptual Separation

Presence models **three orthogonal layers** and remains strictly separate from durable state:

1. **Availability (`online` | `idle` | `dnd` | `offline`)**:
   - Reflects whether the user is actively connected or manually set to Do Not Disturb / Invisible (`offline`).
   - Derived from active client heartbeats/SSE connections + optional manual override.
2. **Custom Status (`{ text, emoji, expiresAt }`)**:
   - Optional short user-authored status message with optional automatic expiry (`1h`, `4h`, `today`, `never`).
3. **Media & Social Activity (`PresenceActivity[]`)**:
   - Normalized ephemeral activity from active sessions (`reading`, `listening`, `watching`, `channel`, `club_session`).
   - Explicit lifecycle state: `"active"` | `"paused"` | `"recent"`.

> **Architectural Invariant:** Presence **never** writes to `reading_progress`, `user_progress`, `reading_sessions`, `reading_activity`, or `activity_events`, and **never** infers live presence solely from imported or synchronized progress (e.g., Goodreads CSV or offline progress sync).

---

## 3. Normalized Media & Social Activity Contract

All domains emit a unified `PresenceActivity` payload keyed by `(userId, sourceInstance, kind, workType, workId)`:

| Domain | `kind` | `workType` | Source |
|---|---|---|---|
| Books (EPUB, future PDF) | `reading` | `book` | `ReaderSessionContext` → `useReaderPresence` |
| Comics & Manga | `reading` | `book` / `comic` | Future Comic/Manga reader |
| Audiobooks | `listening` | `audiobook` | `PlaybackProvider` → `usePlayerPresence` |
| Podcasts | `listening` | `podcast_episode` | `PlaybackProvider` → `usePlayerPresence` |
| Music | `listening` | `track` / `album` | `PlaybackProvider` → `usePlayerPresence` |
| Movies | `watching` | `movie` | `PlaybackProvider` → `usePlayerPresence` |
| Television | `watching` | `tv_episode` | `PlaybackProvider` → `usePlayerPresence` |
| Live TV / Channels | `watching` | `live_tv_channel` | `PlaybackProvider` (`TvLiveChannelPage`) |
| Club Reading Rooms | `reading` / `club_session` | `club` (+ optional `book`) | `ClubReadingRoom` |

Metadata includes bounded, viewer-safe fields: `title`, `subtitle`, `href`, `coverFileId`, `progressPercent`, `chapterTitle`, `remainingSeconds`, and `paused: boolean`.

---

## 4. Multi-Device Arbitration, Leases & Realtime Delivery

### Multi-Device & Concurrent Sessions
- Every browser tab / client generates or binds a stable `sourceInstance` (and optional registered `deviceId`) sent on `/start`, `/touch`, `/heartbeat`, and `/end`.
- `startPresence` upserts/updates the active lease for `(userId, sourceInstance, kind)` rather than spawning duplicate rows per heartbeat.
- **Concurrent Activities**: A user may have up to 1 active playback + 1 active reading + 1 active club session concurrently (`GET /presence/me` / `active` list).
- **Arbitration for Single-Line Surfaces (`PresenceLine`, Profile Header)**:
  1. Active playback (`playing` > `paused`) across devices, breaking ties by `lastEngagedAt DESC`.
  2. Active reading (`lastEngagedAt DESC`).
  3. Active club session.
  4. Recent reading fallback within `presence.policy.readingRecencyHours`.

### Lease Expiration & Heartbeat Lifecycle
- **Playback**: Heartbeat every 25s while playing (sets `expiresAt = now + playbackDisconnectMinutes`, clears `paused: false`, updates live `progressPercent`/`remainingSeconds`). On pause, sets `paused: true` and `expiresAt = now + pausedPlaybackGraceMinutes`.
- **Reading**: On open/turn/focus, sets `expiresAt = now + readingActiveLeaseMinutes` (e.g., 10–15m). On `pagehide` / unmount, issues `fetch(..., { keepalive: true })` to `/presence/end` so closed tabs do not remain stuck `"live"` indefinitely.
- **Worker Sweeper**: Periodic background task marks expired leases (`endedAt = expiresAt`) and emits `presence.expired` events.

### Realtime Transport
- Add `GET /api/v1/presence/stream` (Server-Sent Events) backed by an in-process `PresenceEventBus` (coalesced per `userId`).
- Clients viewing a profile or Club Reading Room subscribe via `EventSource` and receive privacy-filtered presence updates without polling storms.

---

## 5. Privacy Enforcement & V2 Integration Boundary

### Privacy Rules
1. **Instance Policy**: `presence.policy.enabled === false` disables all presence broadcasting and returns empty/null for all viewers.
2. **User Audience**: `private` (owner only), `friends` (shared Club members), `public` (signed-in Feylore users).
3. **Per-Viewer Library Filtering**: `PresenceService` verifies viewer access to the target `workType`/`workId` before emitting titles, covers, or links; inaccessible works are suppressed rather than leaked.
4. **Bug Fix Required**: Scope `enrichMetadata()` `readingProgress` lookup strictly by `and(eq(userId, session.userId), eq(representationId, ...))` so another user's progress never leaks.

### V2 Discord Rich Presence & Federated Presence Boundary
Discord Rich Presence and Federated Presence remain **V2** and are not implemented in V1. To keep V1 cleanly extensible:

```text
PresenceService (authoritative leases + user status)
   ↓ emits internal PresenceSnapshot
Privacy & Redaction Gate
   ├── strips private/restricted works & internal IDs
   ├── enforces separate `externalBroadcastEnabled` consent (default: false)
   ├── Local SSE Stream (/api/v1/presence/stream)
   ├── [V2] Discord Rich Presence Adapter (desktop/companion bridge via scoped token)
   └── [V2] Federated Presence Adapter (signed envelope using external IDs only)
```

External broadcasting **always** requires separate explicit user consent in `/settings/connections` (or Activity & Status) independent of local Feylore profile visibility.

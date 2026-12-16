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
- **Bounded, Throttled Heartbeat Processing**: Heartbeats and touches are throttled and bounded; Feylore does **not** persist durable heartbeat history or enqueue one background job per heartbeat.
- **Read-Time & Broadcast-Time Expiration**: `expiresAt` lease expiration is enforced authoritatively on **every read and event broadcast**, independently of periodic worker cleanup.
- **Playback**: Heartbeat every 25s while playing (sets `expiresAt = now + playbackDisconnectMinutes`, clears `paused: false`, updates live `progressPercent`/`remainingSeconds`). On pause, sets `paused: true` and `expiresAt = now + pausedPlaybackGraceMinutes`.
- **Reading**: On open/turn/focus, sets `expiresAt = now + readingActiveLeaseMinutes`. On `pagehide` / unmount, issues `fetch(..., { keepalive: true })` to `/presence/end` so closed tabs do not remain stuck `"live"` indefinitely.
- **Worker Sweeper**: Periodic background task marks expired leases (`endedAt = expiresAt`) and prunes stale rows cleanly.

### Realtime Communication Platform & Transport Boundaries
- **One Shared Stream**: Client application shells maintain **one shared presence SSE stream** (`GET /api/v1/presence/stream`) rather than opening per-widget connections.
- **Complementary Transports**:
  - **SSE**: Retained for server-originated presence updates, notifications, and administrative progress.
  - **WebSockets**: Explicitly permitted for future bidirectional realtime features (club chat, watch parties, synchronized playback, channels, social features).
  - **Webhooks**: Planned signed, SSRF-safe, authorized webhooks for future external event integrations.
- **No Redis / Transport-Independent Contracts**: Domain event contracts are transport-independent and reuse application memory, PostgreSQL (`LISTEN`/`NOTIFY` for lightweight cross-process signaling where appropriate, transactional outbox for durable events), and `pg-boss` — without introducing Redis or separate per-module event buses.
- **Centralized Connection Governance**: Subscription authorization, viewer-specific redaction, immediate revocation/removal, connection lifecycle, and backpressure handling (`MAX_SSE_BUFFER_BYTES = 64 KiB` slow-consumer eviction) are centralized.
- **Single-Process vs. Multi-Process Realtime Guarantees**: `PresenceRealtimeHub` currently operates in-memory within a single Node.js server process. In a single-process deployment, SSE fanout, session revocation, membership removal, account disablement, and privacy updates propagate immediately to all connected watchers. Multi-process or horizontally scaled deployments will require PostgreSQL `LISTEN`/`NOTIFY` signaling (without Redis) to broadcast invalidations across processes.
- **Deferred Multi-Instance Acceptance**: Cross-process SSE fanout, remote cache invalidation across worker/API replicas, and multi-node load/scalability testing remain deferred until multi-process deployment is introduced; single-process guarantees are preserved as verified.

---

## 5. Privacy Enforcement & V2 Integration Boundary

### Privacy & Immediate Removal Rules
1. **Viewer-Specific Authorization & Redaction**: All presence responses, snapshots, events, and metadata enrichment enforce viewer-specific authorization and redaction.
2. **Immediate Removal**: Previously disclosed presence is removed/cleared immediately on reads and SSE broadcasts whenever privacy preferences, invisible mode, media library access, module enablement, account status, or session authorization changes. *(Note: `isBlockedBetween()` is an explicit extension hook in `PresenceService`; user-to-user blocking is not yet implemented in V1.)*
3. **Instance Policy & Audience**: `presence.policy.enabled === false` disables all presence broadcasting; audience supports `private` (owner only), `friends` (shared Club members), and `public` (signed-in Feylore users).
4. **Per-Viewer Library Filtering & Module Gating**: `PresenceService` verifies viewer access to the target `workType`/`workId` and checks that its owning module is enabled before emitting titles, covers, or links; inaccessible works are suppressed rather than leaked.
5. **Cross-User Isolation**: `enrichMetadata()` scopes `readingProgress` lookups strictly by `and(eq(userId, session.userId), eq(representationId, ...))` so another user's progress never leaks.
6. **Live Lease Separation**: Live reading connection leases (`readingDisconnectMinutes`, default `3`m with visibility-aware `60`s keepalive touches) remain separate from `readingRecencyHours` (`48`h) and durable `reading_progress`.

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

External broadcasting (`externalBroadcastEnabled`) is a **master permission** only — it is not blanket consent for future external adapters. Discord Rich Presence and Federated Presence in V2 will each require independent explicit user opt-in and per-adapter disclosure policies.

# Playback

Audiobooks, podcasts, music, movies and TV use the shared playback queue. Recorded audio and video support progress checkpoints. Live streams skip progress and resume.

## Import indexed media

From **Add Media → Import from storage**, select the source and destination pair. Choose **Scan folder** to refresh the inventory if needed. Search by path, select eligible files across pages, then choose **Import selected**. The count confirms submission. Check Activity for publication or review. Changing the source clears the selection. This picker requires ingest read and write, storage read and the destination module’s write permission. Scanning additionally requires storage scan permission.

Scan the watched source with `POST /api/v1/storage/scans`, passing its `storageLocationId` in the JSON body. When source and destination share a mount, `POST /api/v1/libraries/{id}/scan` also works. Wait for the scan job to complete. Scanning updates the file inventory. To publish a selection, submit the indexed file IDs and the destination library to the matching import endpoint. Each source must belong to an enabled watched root owned by the caller and configured for that destination. Read-only libraries can use in-place organization with a separate writable location for derivatives.

| Destination | POST endpoint | Eligible media |
| --- | --- | --- |
| Audiobooks | `/api/v1/audiobooks/import` | MP3, M4A, M4B, Opus |
| Local podcasts | `/api/v1/podcasts/import` | MP3, M4A, Opus, Ogg, AAC |
| Music | `/api/v1/music/albums/import` | MP3, M4A, Opus, Ogg, AAC, FLAC, WAV |
| Movies | `/api/v1/movies/import` | MP4, M4V, MKV, MOV, AVI, WebM |
| TV episodes | `/api/v1/tv/import` | MP4, M4V, MKV, MOV, AVI, WebM |
| TTRPG library | `/api/v1/books/import` | EPUB, PDF |

For local podcasts, supply `targetLibraryId` and one to ten entries in `fileIds`. The caller needs podcast write and ingestion write access. A successful request returns HTTP 202 with `data.ingestItemIds`. Check the ingestion report for publication or review. Use a show title, episode title and at least one episode identifier (GUID, episode number or publication date). For tagged audio, album and track number can provide show and episode identity. Local episodes do not require a remote feed.

Generic storage association skips ambiguous configured destinations and leaves TV, podcasts and TTRPG for explicit import. A video label alone cannot turn an unrelated file into a movie or episode. Live TV uses playlist sync. Container acceptance does not guarantee codec support on a particular playback device.

## Playback controls

- In the expanded audiobook player, use **Edit chapters on this device** to add a boundary at the current time, rename or remove the active chapter or restore the original list for that file. Edits stay local to this account on this device and leave the source file unchanged. In the audiobook or podcast player, jump to the previous or next chapter, or set sleep for the end of the current chapter or for 5 to 90 minutes. When the browser suspends timers, playback can continue until the page wakes.
- In Music, shuffle upcoming tracks or repeat one track. Repeat all requires a music-only queue. On Music home, save up to 500 streaming tracks on this device or to your account. A saved queue stores ordered representation IDs and the queue index. Saving again replaces that snapshot. Restoring checks all manifests again and leaves the current queue intact if a track is unavailable.
- The regular player can preload the next song. With **Gapless playback** enabled, the player buffers and schedules consecutive eligible tracks on the same Web Audio clock. This can use extra memory and mobile data. It applies to single-file streamed songs up to five minutes and 8 MiB with a known size and at most two channels. Unsupported tracks use regular playback. A slow connection, encoder padding or a browser interruption can still cause a gap.
- For subscribed podcasts, choose the latest one, three or five available episodes per show. Opening a show checks its downloads. Optional background checks run on startup, reconnect and every 30 minutes while the app is running. Browsers can suspend these checks. Downloads can use mobile data. Optional cleanup removes played episodes or older episodes outside the window. Cleanup applies only to automatic saves on this device and skips current playback and unsynced positions. The older-episode rule waits for the latest downloads. Automatic cleanup requires browser support for Web Locks so another tab can protect a playing or paused episode. All options default to off.
- The video player offers retry after an error. Audio and caption choices depend on the native tracks the browser exposes. Linked UTF-8 WebVTT and basic SRT files up to 2 MiB are available while streaming and with eligible new downloads. Older downloads need to be replaced to include captions.
- When the last queued TV episode ends online, a ten-second countdown offers **Play now** and **Cancel autoplay** if the next episode is playable. Explicit queue order takes priority.
- Use **Favorites only** on Live TV to narrow search to your channels. Visible guide pages refresh every minute and on reconnect. The player tries bounded recovery for HLS failures and up to three reconnects for a failed or ended live stream. Stable playback resets the retry count.
- Campaign libraries support title and section filtering across pages. Clear the filter before reordering resources.

## Personal tags

In Search, choose **Add tags** on a library result and enter comma-separated labels. Select a tag to find other items with that label. Ordinary searches include partial tag matches. Type `#road trip` or `tag:road trip` to search only tags, ignoring case. Choose **Edit tags** and clear the field to remove all your labels.

On a detail page with a tag editor, changes use the same labels as Search. **Browse tags** lists up to 60 matching labels with counts. Combine up to eight tags, for example `#road trip, #family`. Results must match each term as a case-insensitive substring. Remove an active filter with its × button.

Personal labels are private to your account. Existing catalog tags on books remain shared metadata. You can tag books, audiobooks, albums, tracks, movies, TV shows and episodes, subscribed or local podcast shows and their episodes. A track match also finds the album in Music.

In Search, select up to 100 results, open **Manage personal tags** and add or remove a label. Rename and delete apply to every accessible item with that personal label. Renaming to an existing label merges the two. Confirm library-wide changes before applying them.

## Session modes

V1 audiobook playback uses an **ephemeral session** model: the player appears while the user is actively listening, then disappears when they stop, close, or finish (with a brief finished state before auto-dismiss).

| Mode | V1 usage | Behavior |
|------|----------|----------|
| `ephemeral` | Audiobooks, spoken audio | Player visible during active session; **Close/Stop** tears down engine and removes UI |
| `persistent` | Music, Movies (video), TV episodes, Live TV | Mini-player or video overlay remains available across navigation |

**Pause** keeps the ephemeral player open so the user can resume. **Close/Stop** is explicit and distinct from navigation or collapsing the full player.

The queue applies the selected item’s `sessionMode` on every transition. Removing the last remaining item closes playback.

## Async session guard

`PlaybackProvider` assigns a monotonically increasing session token when a new playback session starts or when `stopPlayback()` is called. Every async boundary (manifest load, engine callbacks, auto-advance, finished auto-dismiss) verifies the token before mutating state or calling `engine.play()`. Starting another title or stopping invalidates in-flight work from the prior session.

## Three state scopes

| Scope | Owner | Persistence | Pass 4 |
|-------|-------|-------------|--------|
| Personal playback progress | Server (`user_progress`, `user_history`, activity) | Cross-device, user-scoped | Implemented |
| Client-session queue | `PlaybackProvider` | In-memory only (V1 audiobooks) | Implemented |
| Shared / watch-party session | `PlaybackPartyService` (SSE + REST, optional Club link) | `playback_parties` + `playback_party_participants` (separate from personal `user_progress`/`user_history`) | Implemented (video; audio engine-ready) |

Watch-party state must never write to `user_progress` or personal `user_history`.

## Security invariant

The client **never constructs file URLs**. All stream sources come from an authorized playback manifest:

`GET /api/v1/representations/:id/playback`

The manifest returns `sources[].url` values such as `/api/v1/files/:id/content`. Clients pass these paths directly to the playback engine.

## Progress model

Listening/watching progress uses a discriminated `PlaybackLocator` stored in `user_progress.locator_json`:

```json
{
  "kind": "playback",
  "positionSeconds": 123.4,
  "durationSeconds": 3600,
  "completed": false
}
```

Reading progress uses `{ "kind": "reading", ... }` and remains independent (V1-SCOPE §22).

### Rules

- Online checkpoints use last-write-wins per `(user, subject_type, subject_id)`. Reviewed offline updates require the server revision that the user saw.
- **Completion:** items at ≥97% duration (or `completed: true`) resume at position 0.
- **Visibility:** backgrounding/tab hiding does **not** auto-pause playback.

Progress sync respects `progressSyncEnabled` from `/api/v1/settings/playback` (shared with reader settings).

### Chapters, progress and downloads

The expanded audio player lists embedded chapters and the start of each file. Times on the scrubber are local to the current file. With known source lengths, saved positions use seconds from the start of the work. Otherwise the locator carries a zero-based `trackIndex` and seconds within that file. Crossing a file boundary does not complete a work. A different representation starts from the beginning.

The player checkpoints active playback every 15 seconds and on pause, tab hiding, page exit and item changes. It records completion before queue advancement. Live channels skip resume and progress writes. Browser media controls can seek in recorded media where supported.

New media downloads include the authorized playback manifest and each content file. To play an existing local copy, open Downloads and choose **Play download**. The app checks the active account's download record, device registry and cached files. Older single-file downloads need to be downloaded again. Cached playback uses temporary object URLs, released when switching items or stopping. Only the active part is loaded as a blob. Switching parts releases its URL. A large single file can still require significant memory.

When a cached file disappears, Downloads shows **Incomplete on this device** and hides **Play download**. Bring the tab back into focus to refresh the check. After an interruption, reconnect and resume from Downloads. Repair fetches a fresh manifest and reuses complete media parts still cached on this device. Missing parts download again in full. Browser eviction can remove local progress and media. Keep the server copy until you have verified playback.

### Browser check for downloaded audio

After `pnpm build:web`, run the following from the repository root with Node and a Chromium executable.

```sh
CHROMIUM_PATH=/path/to/chromium node tests/offline-browser-smoke.mjs
```

The script launches a temporary browser profile and a loopback preview of the production build. It seeds a synthetic download with six seconds of silent WAV audio. At 320 CSS pixels, it disconnects the page, reloads it through the service worker and verifies that the playback clock advances. It removes the cached audio, checks the incomplete state, restores the audio and checks that invalidating the account from a separate frame stops playback. It requires no server credentials. Run the import and account tests separately to check server behavior.

### Offline access and progress

Open Downloads online once the production service worker controls the page. By default the same tab can reload offline. For a new tab, enable **Allow offline playback after closing this tab** before disconnecting. This stores a download list for the browser profile. Anyone using that profile can open the cached titles offline. Use this option only on a private device. The application does not encrypt cached files. Signing out, switching accounts or losing streaming or download permission on a successful session refresh clears the remembered list. A disconnected device cannot detect remote account changes until it reconnects.

Offline startup exposes only registered downloads with matching cached files. The isolated player sends no presence or progress updates. It stays isolated until you select **Reconnect**. The device keeps unfinished and completed checkpoints by download ID. Removing the download clears its position.

To reconcile a position, stop playback, reconnect and open **Downloads → Review offline progress**. Compare the saved times and versions. Choose **Sync device position to server**, **Discard offline progress** or **Decide later**. While a decision is pending, the downloaded copy continues from its device position. Ordinary streaming uses server progress. Progress sync must be enabled to review and publish an offline change.

The progress GET response advertises `supportsReconciliation` even for an absent checkpoint. Existing positions include an opaque revision. The client sends reviewed updates only to `PUT /api/v1/playback/progress/reconcile` and requires a `reconciled` acknowledgement. Older servers cannot mistake this request for an ordinary progress write. The request adds `reconcile` with the authorized `downloadId` and `expectedRevision`. A null revision requires an absent checkpoint. A changed or removed checkpoint returns HTTP 409 before any history or statistics are recorded. The player keeps the device position for another review.

### Speed and artwork

Use the expanded audio player to choose a spoken playback speed from 0.5× through 3×. This browser preference follows audiobook and podcast file changes. Music and video stay at normal speed. Online playback uses local covers for the expanded player and for browser media controls where supported. Download playback avoids network artwork requests.

## Recent playback and music

Playback history shows each accessible item's latest checkpoint, including completions. Use `GET /api/v1/playback/recent?domain=music&offset=0` with audiobooks, podcasts, music, movies or tv. Each page has up to 30 items. Follow the returned next offset until it is null. The event history endpoint is unchanged.

Create playlists in Music → Playlists. Choose a playlist from an album track, then open the playlist to move or remove tracks. Reordering validates the complete list and updates positions in one transaction. Track playback uses the track ID for progress and the album for library access.

## TTRPG campaign libraries

Apply migration 0095 before using campaign libraries. Open the Library tab of a TTRPG Club to view its campaign. Owners and moderators with write permission can search their books, assign a section, reorder within that section or remove an assignment. Each member sees only books already in their own library. The same book can be assigned to different campaigns without duplicating its files. Removing an assignment preserves the original book.

## Live TV guide

An M3U playlist with an HTTPS guide URL imports uncompressed XMLTV on playlist sync. Match `tvg-id` to the programme's channel attribute. Entries need a title, start and stop. Numeric UTC offsets are supported, with UTC assumed when omitted. The guide is limited to 8 MiB and 50,000 programmes. Channel and schedule changes are committed together. A failed fetch or invalid XML leaves the previous lineup available.

A refresh can preserve a station’s favorites and disabled setting when the stream URL and name stay the same, including when a provider adds a guide ID. A changed stream URL creates a new channel even if the name and guide ID match. Review the new channel before saving it again.

The channel grid searches names, groups and current titles. Channel detail shows up to ten upcoming programmes in the viewer's local time. Reload the view to refresh the listings.

## Client architecture

```text
PlaybackProvider (local state only)
  ├── PlaybackEngine interface
  │     ├── AudioEngine (Pass 4)
  │     └── VideoEngine (Pass 9 — shared, not movie-specific)
  ├── engine-neutral PlaybackState
  ├── periodic and event-driven progress sync
  └── Media Session API bindings
```

### `PlaybackEngine` contract

- `load(sources, trackIndex?)` — sources from manifest only
- `play()` / `pause()` / `seek(positionSeconds, trackIndex?)`
- `getPosition()` / `getDuration()`
- `setVolume()` / `getVolume()`
- `onStateChange()` / `destroy()`

### Engine-neutral `PlaybackState`

- `status`, `currentItem`, `trackIndex`, `positionSeconds`, `durationSeconds`, `queue`, `queueIndex`, `error`
- No audio/video-specific fields in provider state

### VideoEngine (Pass 9–10)

- Implements `PlaybackEngine` using an HTML `<video>` element
- Library video streams via authorized manifest URLs (HTTP range requests)
- **TV episodes** use `GET /api/v1/tv/episodes/:id/playback`; progress on `subjectType = tv_episode`
- **Live TV** uses `GET /api/v1/tv/live/channels/:id/playback` with external stream URLs (auth-gated manifest only); no progress sync
- **HLS:** native HLS preferred (Safari); `hls.js` fallback for `.m3u8` where native playback is unavailable
- `VideoPlayer` overlay provides play/pause, seek, and close
- Browser baseline for library files: H.264/AAC in MP4

## Server module

`src/server/modules/playback/`

- **PlaybackService** — access resolution, manifest, progress, history
- **MediaDomainProcessor registry** — extension point for `media.process` jobs

Concrete domain processors (e.g. audiobook duration probing) register in later domain passes.

## Validation

Use an isolated PostgreSQL test database with `TEST_DATABASE_URL` and set `ARCHIVE_READER_PATH` to the project's 7-Zip executable. Run these tests from the repository root.

```sh
FEYLORE_TEST_FFMPEG=1 pnpm exec vitest run --config vitest.integration.backend.config.ts \
  ingestion-indexed-domains ingestion-watched-media
```

The indexed cases scan read-only storage and submit selected file IDs through the API. The watcher cases call `IngestWatcher.discover` on a loose file or a single-member ZIP, RAR5 or 7z archive. They check the published work type, one representation for the content file and byte-for-byte preservation of the original input. The archive cases also check that one child was extracted. Separate watcher tests cover filesystem events.

The default cases use small fixtures, including EPUB and a minimal PDF header fixture for TTRPG. The optional FFmpeg run adds two-second samples for all 28 eligible audio and video format and destination combinations. It needs FFmpeg with libx264, libvpx, libopus, libvorbis and MP3 encoding. Importing a container successfully does not guarantee that every client can decode it.

Admin/dev route: `/dev/playback`

Enter a representation ID to fetch a manifest and exercise the full stack before domain UIs exist.

## Related docs

- [API.md](./API.md) — playback endpoints
- [ARCHITECTURE.md](./ARCHITECTURE.md) — module boundaries
- [READER.md](./READER.md) — EPUB reading (separate from standalone playback)

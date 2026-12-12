# Section 4.6 review guide

Start with [playback and imports](PLAYBACK.md) for the controls and supported formats. [The checklist](todo.md#46-media-domains-and-playback) tracks the remaining work. Use disposable libraries and two accounts for review.

## Suggested review order

1. **Storage and import.** Review migrations 0095 and 0096, source permissions and destination selection. Scan an indexed folder in Add Media, select a file, submit it and confirm the ingestion report and library agree. A submission receipt only means the job was accepted. Repeat with a second account that lacks access.
2. **Private tags.** Apply a label to two search results and add a second label to one item. Combine both filters, rename one label into an existing label, and check that the second account sees none of the first account's private labels.
3. **Offline playback.** Save a multipart audiobook and open Downloads with the production service worker active. Disconnect, reload, play across a part boundary, reconnect and review the device position. Change the server position from another tab before confirming the old comparison. The stale comparison should require another review.
4. **Playback controls.** Try chapter edits and end-of-chapter sleep, restore a music queue, and check podcast retention with a manual download. Cancel TV autoplay and interrupt a live stream. Browser codec support determines which tracks and captions are available.
5. **Campaigns.** Filter the campaign library by title and section. Clear filters before reordering and verify the order after reloading.

## Validation scope

The [browser smoke test](PLAYBACK.md#browser-check-for-downloaded-audio) runs against the production build. The [import tests](PLAYBACK.md#validation) exercise indexed import, direct discovery and single-member ZIP, RAR5 and 7z archives. [Ingestion timings](INGESTION-BENCHMARKS.md#section-46-recovery-checks) use generated EPUBs.

The local validation pass covered 587 unit tests, 729 API tests, 517 backend cases and five opt-in workload tests. The backend count combines the full run with a rerun of both expanded media suites, counting each case once. The two media suites passed 181 checks, including 35 samples across five import paths and six additional checks. The samples comprise 28 generated audio and video combinations, five lightweight audio and video fixtures and two TTRPG documents.

In a separate Chromium run, a local PostgreSQL-backed API prepared a two-part MP3 audiobook. Offline playback crossed the first part boundary. After reconnecting and choosing the device position, a fresh API read returned the second part at 2.28 seconds. Other browser checks used simulated failures, generated audio/video and controlled account changes.

## Before release

- On physical iOS and Android devices, check background playback, lock-screen controls, headset interruptions, browser restart and storage pressure. Explicitly deleting a cached file only simulates eviction.
- Test long variable-bitrate files, alternate audio, captions and a real live stream on target browsers.
- Repeat with a representative mixed library on the intended storage and network. Direct discovery tests start at the watcher method. Verify file arrival notifications on the deployment filesystem separately.

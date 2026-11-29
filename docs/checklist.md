# Feylore — Product Maturity Checklist

This checklist is for people using and testing Feylore, as well as contributors and automated agents. It describes things you should be able to do in a real installation, not merely features that exist in the code.

Use `todo.md` for planned development, `V1-SCOPE.md` for product scope, and `DESIGN-SYSTEM.md` for interface guidance. This checklist does not independently expand release scope.

## How to use this checklist

- Check an item only after actually trying it and confirming the expected result.
- Leave untested, incomplete or failing items unchecked. Record failures separately with a short description and reproduction steps.
- Mark items that do not apply to your installation as N/A in your test notes.
- Use a disposable library or backed-up media for destructive tests. Never test deletion against irreplaceable files.
- Test with real, legally available media as well as the demo dataset. Demo records alone cannot verify playback or file handling.
- Repeat relevant checks after changes. A previously passing check is not a guarantee for a new release.

**Test notes:** Version/build: ___ · Date: ___ · Browser/device: ___ · Installation: ___ · Tester: ___

## Testing Notes

Approximate values are fine. Leave anything unknown blank.

- **Feylore version:**
- **Library size:** ___ items
- **Number of files:** ___ files
- **Total media storage:** ___ GB/TB
- **Storage type:** Local / NAS / Network / Other
- **Media types:**
- **File formats:**
- **Number of users:**
- **Server environment:**
- **Browser / device:**
- **Additional notes:**

### Testing Results

- **Passed:** Works as expected.
- **Partial:** Works, but needs improvement.
- **Failed:** Does not work as expected.
- **Not tested:** Not yet attempted.
- **N/A:** Not applicable to this installation.

All items start unchecked because this document records acceptance criteria, not verified results. Some capabilities below are proposed improvements rather than currently available features.

## 1. Getting started

- [ ] Install Feylore using the documented Compose configuration.
- [ ] Create the first administrator without unexpected sample accounts or media.
- [ ] Restart the installation and confirm settings and library data survive.
- [ ] Enable and disable media modules; confirm navigation follows the configuration.
- [ ] Add another user and confirm they can sign in with the intended permissions.
- [ ] Try demo mode separately; confirm it is clearly optional and does not invent playable files.
- [ ] Upgrade a backed-up test installation and confirm existing data remains intact.

## 2. Adding and organizing media (Ingest)

- [ ] Drop a book into a watched ingest folder and see it appear in the processing queue.
- [ ] Upload a file from the browser and see it follow the same processing workflow.
- [ ] Import files in nested folders and multi-file groups without losing their relationships.
- [ ] See the detected media type, extracted metadata and proposed match.
- [ ] Correct an incorrect match or supply missing metadata before committing it.
- [ ] Import an existing title and resolve the duplicate or add a distinct representation.
- [ ] See why an unsupported or damaged file could not be processed.
- [ ] Configure naming, destination and organization policies and verify the resulting paths.
- [ ] Try optional conversion or normalization and confirm the resulting file opens.
- [ ] Confirm the destination file is verified before any source is retired.
- [ ] Retry a failed import without creating duplicate library entries.
- [ ] Cancel or reprocess an item where supported and understand what happens to its files.
- [ ] Restart during processing and confirm the item can recover safely.
- [ ] Filter the queue by status, media type and items needing attention.
- [ ] Inspect useful processing history and error details without reading server logs.
- [ ] Scan an existing library in place without moving files or creating ingest entries.
- [ ] Repeat the applicable import checks for each supported media processor as it becomes available.

## 3. Books and reading

- [ ] Browse a realistic collection, including a library with thousands of books.
- [ ] Search by title, author and series; filter and sort the results.
- [ ] Open a book and understand its editions, files, metadata and reading status.
- [ ] Edit metadata and artwork without losing changes on refresh.
- [ ] Add another edition or format without replacing unrelated files.
- [ ] Open several real reflowable EPUBs with different layouts and chapter structures.
- [ ] Test fixed-layout EPUBs and other formats where supported.
- [ ] Navigate chapters, links, footnotes and the table of contents.
- [ ] Adjust font, size, spacing, margins and reader colors.
- [ ] Test Media Overlays and read-aloud with suitable publications.
- [ ] Create bookmarks, highlights, annotations and quotes; find them again later.
- [ ] Use the personal journal when available and verify notes remain private by default.
- [ ] Close and reopen a book at the correct reading position.
- [ ] Resume on another device and test the progress synchronization preference.
- [ ] Download a book and read it without a network connection.
- [ ] Remove a downloaded copy without deleting the library book.
- [ ] Review author, series, related-work and shelf presentation.

## 4. Audiobooks

- [ ] Import and play a real M4B audiobook containing embedded chapters.
- [ ] Import a multi-file MP3 audiobook and verify track order.
- [ ] See chapter titles, durations, current chapter and remaining listening time.
- [ ] Navigate directly to a chapter and move between chapters.
- [ ] Manage chapter titles and ordering where editing is supported.
- [ ] Inspect and manage audiobook files and representations.
- [ ] Correct narrator, author, series, cover and other metadata.
- [ ] Change playback speed and skip forward/backward.
- [ ] Configure skip intervals and use a sleep timer.
- [ ] Save a bookmark or listening note and return to it.
- [ ] Resume accurately after closing the player or switching files.
- [ ] Test a long audiobook, including seeking near its end.
- [ ] Continue listening with the screen locked or app in the background where supported.
- [ ] Resume on another device without corrupting progress.
- [ ] Download and listen offline, including transitions between files.
- [ ] Verify audiobook browsing and management remain useful regardless of future shelf presentation changes.

## 5. Podcasts

- [ ] Subscribe to a real RSS feed and see its artwork and episodes.
- [ ] Refresh a feed and discover new episodes without duplicates.
- [ ] Browse, search, sort and filter episodes.
- [ ] Mark episodes played or unplayed and manage subscriptions.
- [ ] Play, seek, change speed and use skip controls.
- [ ] Resume an episode after closing the player.
- [ ] Test a broken feed or unavailable episode and recover gracefully.
- [ ] Download episodes and play them offline.
- [ ] Configure automatic downloads and retention where available.
- [ ] Review show and episode pages on desktop and mobile.

## 6. Music

- [ ] Import real albums, including multi-disc albums and varied supported audio formats.
- [ ] Verify artist, album, disc and track ordering and embedded artwork.
- [ ] Edit track and album metadata.
- [ ] Browse artists, albums and tracks without unnecessary navigation.
- [ ] Play an album, artist selection or individual track.
- [ ] Use the mini-player and expanded player comfortably.
- [ ] Seek, adjust volume and move between tracks.
- [ ] Add tracks to the queue, play next, reorder and remove tracks.
- [ ] Test shuffle and repeat behavior.
- [ ] Create, edit and play a playlist.
- [ ] Navigate around Feylore without interrupting music unexpectedly.
- [ ] Test track transitions and assess gapless playback where supported.
- [ ] Test background playback and operating-system media controls where supported.
- [ ] Download music and play it offline.
- [ ] Verify playback history and favorites.

## 7. Movies

- [ ] Import or scan a real movie and verify its metadata and artwork.
- [ ] Play a real movie from beginning to end in Feylore.
- [ ] Test representative containers and codecs; record which direct-play successfully.
- [ ] Test remuxing or transcoding where supported; document unsupported combinations.
- [ ] Seek forward and backward and recover from buffering or a temporary connection loss.
- [ ] Select alternate audio tracks where available.
- [ ] Enable embedded and external subtitles; test synchronization and appearance controls.
- [ ] Enter and exit full-screen playback.
- [ ] Close a movie and resume at the correct position.
- [ ] Verify completion state and watch history.
- [ ] Manage multiple editions or quality variants without losing unrelated files.
- [ ] Test playback over a realistic remote connection.
- [ ] Download and watch offline where supported.
- [ ] Review movie detail pages, cast, related works and browsing.

## 8. Television and Live TV

- [ ] Import or scan a real show with multiple seasons and episodes.
- [ ] Verify season and episode identification, ordering and artwork.
- [ ] Test specials and alternate ordering where supported.
- [ ] Play real episodes and verify the applicable movie playback checks.
- [ ] Continue to the next episode and resume an unfinished episode.
- [ ] Verify season and show completion tracking.
- [ ] Manage individual episode files without deleting unrelated episodes.
- [ ] Review show, season and episode pages.
- [ ] Download episodes and watch offline where supported.
- [ ] Configure a supported Live TV source and discover channels.
- [ ] Play a live channel, switch channels and recover from a failed stream.
- [ ] View program guide information where available.

## 9. TTRPG and specialized shelves

- [ ] Organize existing rulebooks, adventures, maps and handouts without duplicating files.
- [ ] Filter by system, publisher, edition and resource type where supported.
- [ ] Open or download resources in their supported formats.
- [ ] Group resources into a campaign and customize their ordering.
- [ ] Confirm the same resource can appear in multiple appropriate collections.
- [ ] Verify specialized shelf presentation and metadata without changing canonical work identity unexpectedly.
- [ ] Review campaign organization and Club integration when available.

## 10. Downloads and offline library

Downloads should be a substantial personal management page, not merely a list of files.

- [ ] Open Downloads and see active, queued, completed and failed transfers.
- [ ] See local storage usage, available quota where measurable, and usage by media type.
- [ ] Download a single item and a group of items.
- [ ] See meaningful progress, size and transfer status.
- [ ] Pause, resume, cancel, retry and prioritize transfers where supported.
- [ ] Filter by media type, status, shelf and completion state.
- [ ] Sort by title, size, download date and recently accessed.
- [ ] Select multiple downloads and remove or retry them together.
- [ ] Open downloaded books, audiobooks, podcasts, music and video offline where supported.
- [ ] Distinguish locally available media from server-only media.
- [ ] Remove a local copy and confirm the server copy and personal progress remain intact.
- [ ] Recover from interrupted transfers, insufficient storage and expired sessions.
- [ ] Test browser storage eviction and clearly communicate missing local files.
- [ ] Verify offline progress synchronizes safely after reconnecting.
- [ ] Verify device-specific download state where supported.
- [ ] Test automatic downloads for selected shelves, podcasts or next episodes when available.
- [ ] Test retention rules, protected downloads and cleanup previews when available.
- [ ] Test Wi-Fi-only preferences where the platform can reliably enforce them.
- [ ] Review the page on desktop, mobile and installed PWA.

## 11. Shelves, search and everyday organization

- [ ] Create a shelf and add items from different media domains.
- [ ] Create a rule-driven shelf and verify matching items and exclusions.
- [ ] Sort and reorder items where supported.
- [ ] Select multiple items and perform a bulk action.
- [ ] Add items using drag and drop and an equivalent keyboard or menu action.
- [ ] Share a shelf with another user and verify viewing and editing permissions independently.
- [ ] Browse related works and Universes without losing media context.
- [ ] Search across media domains and refine results with filters.
- [ ] Confirm hidden or unauthorized items do not appear in search or counts.

## 12. Interface, themes and fonts

- [ ] Navigate Home, library pages, activity, settings and administration comfortably.
- [ ] Find common actions without excessive menus or permanent controls.
- [ ] Review loading, empty, error and offline states.
- [ ] Review desktop and narrow mobile layouts with realistic content.
- [ ] Use the interface with keyboard only and verify visible focus.
- [ ] Check screen-reader labels, contrast, larger text and reduced motion.
- [ ] Review both light and dark modes, including menus, dialogs and players.
- [ ] Select a theme, preview it and restore the default when available.
- [ ] Verify instance theme defaults and personal overrides.
- [ ] Upload an allowed font as an administrator; test permitted user uploads.
- [ ] Verify shared font availability and independent application and reader preferences.
- [ ] Remove a selected font or theme and verify a usable fallback.
- [ ] Reject invalid theme or font files without disrupting the interface.

## 13. Statistics, goals and widgets

- [ ] Finish real media and verify the correct statistics change.
- [ ] Verify reading, listening and watching time are meaningful and not double-counted.
- [ ] Change date ranges and media filters.
- [ ] Review genres, creators, activity history and ratings with known test data.
- [ ] Add, configure, reorder and remove a built-in widget when available.
- [ ] Verify widgets retain preferences and respect the selected date range.
- [ ] Review widgets on supported Stats, Home and profile surfaces.
- [ ] Verify empty data, accessible chart labels and privacy filtering.
- [ ] Create a goal and verify eligible activity counts correctly.
- [ ] Complete a goal and verify its achievement is granted only once.

## 14. Clubs and social experiences

- [ ] Create a club, invite a member and verify owner/moderator/member permissions.
- [ ] Set a current read, create a schedule and check in without changing personal progress.
- [ ] Create and reply to discussions; test spoiler protection.
- [ ] Share a quote explicitly without exposing private annotations.
- [ ] Run nominations and voting; apply the selected work.
- [ ] Review completed reads, club history, upcoming events and statistics.
- [ ] Verify private clubs and member-only content remain private.
- [ ] Test watch/listen sessions and federation only when those capabilities are available and in scope.

## 15. Administration, privacy and reliability

- [ ] Manage users, roles, libraries, ingest roots and provider settings without database edits.
- [ ] Review failed jobs and retry an appropriate job.
- [ ] Verify provider refresh preserves locked metadata and personal state.
- [ ] Test two users with different permissions; verify private data and files cannot be accessed by the wrong user.
- [ ] Verify profile, activity, ratings and journal visibility preferences.
- [ ] Test login/logout, session expiration and configured OIDC where applicable.
- [ ] Verify understandable errors without leaking secrets or internal paths.
- [ ] Test backup and restore using a disposable installation.
- [ ] Review performance with realistic library sizes and simultaneous users.
- [ ] Test installed PWA navigation, updates and recovery after a network outage.

## Recording a problem

Copy this template into an issue or test report:

```text
Feature / checklist item:
Version and installation:
Browser / device:
Media format (if relevant):
Steps to reproduce:
Expected result:
Actual result:
Frequency:
Relevant screenshots or sanitized logs:
```

Do not include passwords, tokens, private media URLs or other users' personal information.

## Contributor and agent guidance

Use this checklist to choose relevant real-world scenarios for a change. Automated tests are valuable evidence, but do not mark manual playback, visual quality or device behavior as verified unless those scenarios were actually exercised. Record the version, environment and limitations of verification. Do not run the entire checklist for every small change; select affected scenarios and use broader coverage for release readiness. Keep unresolved defects in `todo.md` or the issue tracker. Future or unsupported capabilities are not automatic release blockers: the current release scope determines which checks are required.

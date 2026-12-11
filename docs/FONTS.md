# Fonts 1.0

Shared, self-hosted instance font registry. Independent of Themes 1.0 and the plugin engine.

## 1. Gate 1 — Parser and sanitization decision

### Decision

| Layer | Choice | Rationale |
|-------|--------|-----------|
| Metadata extraction | **fontkit 3** via `fontkit/core` with only `TTFFont`, `WOFFFont`, and `WOFF2Font` registered | Maintained (3.0.0, 2026-11-11), MIT, Node 22+, native zlib/Brotli, correctly reconstructs WOFF2 transformed `glyf`/`loca`/`hmtx` |
| Security validation | **Structural pre-validation** (signatures, size, table-directory bounds, decompressed-size cap, reject collections) | Runs before fontkit; no decompression bomb path into metadata extraction |
| OpenType Sanitizer (OTS) | **Not adopted for V1** | No maintained Node binding; self-compiled WASM is not reproducible across AMD64/ARM64 without a dedicated build pipeline. Chromium and Firefox apply OTS client-side when loading `@font-face` |

### Metadata vs security

- **Security validation** rejects hostile or oversized input before any metadata parser runs. It does not rewrite fonts.
- **Metadata extraction** runs in a `worker_threads` worker with `resourceLimits`, a wall-clock timeout, and a bounded concurrency queue. It returns family name, PostScript name, weight/style ranges, and variation axes.
- Original bytes are stored unchanged. Conversion and subsetting are deferred.

### WOFF2 transforms

WOFF2 may transform `glyf`, `loca`, and `hmtx`. fontkit reconstructs those tables for metadata. Feylore never stores reconstructed SFNT; served bytes are the original upload or bundled asset.

### Limitations

- Server-side OTS rewrite is not performed in V1.
- TrueType/OpenType collections (`ttcf`) are rejected.
- Validation is structural plus fontkit parse success, not a full OpenType Sanitizer pass.

## 2. Gate 2 — Bundled font licensing

Nine families were approved subject to verified redistribution and format-conversion permissions. Seven OFL families are vendored; two were skipped. Details: [assets/fonts/LICENSING.md](../assets/fonts/LICENSING.md).

| Family | Status | Notes |
|--------|--------|-------|
| Libre Baskerville | Vendored (OFL) | Application display default |
| Source Sans 3 | Vendored (OFL) | Application UI default |
| Literata | Vendored (OFL) | Application reading token |
| IBM Plex Mono | Vendored (OFL) | Monospace token |
| Inter | Vendored (OFL) | Additional UI sans |
| Atkinson Hyperlegible | Vendored (OFL) | Accessibility |
| OpenDyslexic | Vendored (OFL) | Accessibility |
| Cartisse | **Skipped** | XCharter/Bitstream Charter lineage; redistribution for app bundling unclear |
| NV Legible Next | **Skipped** | OFL derivative, but no verified upstream WOFF2 package; deferred |

Prefer upstream-distributed WOFF2. Where no upstream WOFF2 exists and a Reserved Font Name applies, ship upstream TTF/OTF unchanged rather than converting. Any family that fails verification is excluded and reported, not substituted.

Assets live under `assets/fonts/<family>/` with licence texts and `assets/fonts/manifest.json`. Static `@font-face` rules for application defaults live in `src/web/styles/fonts.css`.

## 3. Identity and provenance

- Built-in families are immutable; uploads never attach to them.
- Upload batches group faces by typographic family name into a **new** family only; name alone never merges into an existing family.
- `font_files` deduplicates by checksum; `font_contributions` records each upload event so provenance survives deduplication.
- Contributor user IDs use `ON DELETE SET NULL`. No contributor display-name snapshot is stored; after account deletion the UI shows "Deleted account" with the contribution date.

## 4. Caching and serving

- Built-in faces: public, `Cache-Control: public, max-age=31536000, immutable`.
- Uploaded faces: authenticated, `Cache-Control: private, no-cache` with ETag so revocation takes effect on revalidation.
- Service worker uses separate caches (`feylore-fonts-builtin`, `feylore-fonts-uploaded`) with entry/age bounds.
- Logout clears the uploaded-font cache. Cached descriptors are tagged with user and instance identity and discarded on account or instance change.

## 5. Preferences

- Application font: personal `applicationFontFamilyId` (null inherits instance default, then built-in token stack). Affects `--font-ui` and `--font-display` only.
- Reader typography: server-synced with revision; safe one-time migration from localStorage that does not overwrite newer server settings.
- Per-work preferences: versioned extensible JSON (`fontMode`, `fontFamilyId` in v1).
- Reader default remains `Georgia, serif` when no family is selected. Publisher mode clears user font overrides.
- Typography relayout must not write progress, emit reading activity, loop locators, or stop media overlays.

## 6. Explicit deferrals

- Plugin-provided fonts and plugin distribution contracts
- Remote font repositories and external font URL imports
- Font federation and community distribution
- Automatic extraction of publication-embedded fonts into the shared registry
- Font conversion, subsetting, and advanced optimization
- Custom font stacks and arbitrary typography CSS
- Independent heading and per-module application fonts
- PDF and CBZ typography customization
- Server-side OTS WASM sanitization

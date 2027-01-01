# UI Foundation Audits & Combined Production Implementation Strategy

**Status:**
- Foundational visual design phase **accepted and closed at `4675c23f`** (2026-12-31).
- Shared production infrastructure (**Phases 1–3**: categorized theme & `Full`/`Reduced`/`Off` motion persistence, `Inter` default UI typography, recessed `SlidingBubbleGroup` shell, `GridScaleControl`, `SelectField`, `ToastRegion`, `LibraryToolbar` alignment) **accepted**.
- Going forward, **functional module completion and production design adoption are combined requirements**—do not complete remaining modules on legacy UI patterns or defer design adoption to a separate wholesale redesign.

This engineering document records external interaction-reference audits, foundational validation boundaries, and the combined production implementation strategy supporting [DESIGN.md](../DESIGN.md).

---

## 1. External Reference & Dependency Audit

| Reference / Package | Current Status in `package.json` | License & Stack Assessment | Feylore Disposition |
| --- | --- | --- | --- |
| **Animate UI** (`animate-ui.com/docs/primitives`) | Not installed | **MIT + Commons Clause** (allows free personal/commercial app use; restricts redistributing primitives as a standalone component library). Provides React Aria drop-in primitives (`@animate-ui/react/primitives/react-aria`) built on `motion` (`framer-motion`), preserving React Aria accessibility and `prefers-reduced-motion`. | **Primary interaction-design reference.** Implement shared interaction behaviors (sliding bubble selection, animated tabs/segmented controls, press/toggle feedback, animated checkboxes/switches, smooth CSS-grid auto-height disclosures, overlay entrances, avatar groups) natively in Feylore's React Aria + CSS Modules + Motion Registry stack first. Before any direct adoption or copying of restricted source files, verify compatibility with Feylore's repository license and evaluate whether the `motion` runtime is genuinely warranted for a specific primitive (e.g., physics-driven swipeable sheets or shared-element morphing dialogs). |
| **Motion Primitives** (`ibelick/motion-primitives`) | Not installed | **MIT License**. Built on `motion`, Tailwind CSS, and Lucide icons. | **Complementary media-presentation reference.** Adapt continuous discovery shelves (`ContinuousShelf`), bounded animated statistics (`AnimatedNumber`), and panel transitions natively in `src/web/motion/` without adopting Tailwind or Lucide. |
| **MercuryUI** (`hathym/MercuryUI`) | Not installed | Built on Base UI with its own `MotionProvider` and `ThemeProvider`. | **Visual craftsmanship reference only.** Do not install alongside React Aria. |
| **TanStack Query & Virtual** | `@tanstack/react-query` (`^5.108.7`), `@tanstack/react-virtual` (`^3.14.34`) installed | MIT. Established server-state and large-collection virtualization (>100 loaded items) foundations. | **Retain.** Ensure animations never mount per-item observers across virtualized collections or animate entire grids during scroll/filter. |
| **TanStack Table** | Not installed | MIT. | **Deferred / optional.** Retain accessible React Aria `DataTable` for operational tables; evaluate `@tanstack/react-table` only where complex operational views require headless column-pinning/visibility/faceting state. |

---

## 2. Foundational Validation vs. Outstanding Production Verification

### Accepted Foundational Validation (`4675c23f`)
- **Theme independence & contrast:** Categorized theme registry (`feylore:blossom`, `feylore:dark`, `feylore:light`, backward-compatible `feylore:default`) verified across automated unit tests and headless Edge WCAG 2.2 AA computed contrast checks (`>= 4.5:1` across primary text, muted text, primary/danger buttons, and operational/consumption status roles in all three built-in themes).
- **Motion lifecycle & policies:** Three-tier `MotionProfile` (`full` | `reduced` | `off`), OS `prefers-reduced-motion` resolution, sliding selection indicators (`SlidingBubbleGroup`), `ContinuousShelf` pause rules (hover, focus, viewport `IntersectionObserver`, tab `visibilitychange`, explicit pause toggle, and `inert` loop clones), and `AnimatedNumber` verified in unit tests and `/dev/ui`.
- **Shared primitives:** `GridScaleControl` (Solar icon-triggered React Aria `Popover` + `Slider`, hidden in list view), `AvatarGroup`, sliding `SegmentedControl` and `Tabs` (`underline` & `segmented`), smooth auto-height `Disclosure`, tactile `Button` (`primary` | `tonal` | `default` | `subtle` | `dangerSubtle` | `danger` + `isBusy`), animated `Checkbox` / `Switch`, icon-only ellipsis `Menu`, and `ConfirmDialog` (`tone="danger"`).
- **Responsive compositions:** Reference surfaces verified at Wide (`1320px`), Intermediate (`860px`), and Narrow (`390px`) with zero horizontal overflow, keyboard operability, and heterogeneous artwork + missing-cover fallbacks.

### Accepted Shared Production Infrastructure Validation (`632707e7` + Acceptance)
- **Database-backed persistence & isolation:** Verified via `tests/theme-persistence.test.ts` against disposable PostgreSQL: backward-compatible `feylore:default` resolution, instance defaults (`defaultDarkThemeId`, `defaultLightThemeId`, `defaultMotionProfile`), personal overrides, account isolation, and `motionProfile: "off"` synchronization.
- **Administration configuration:** Verified `/admin/system/configuration` controls for instance default dark theme, light theme, and motion profile, round-tripping through `/api/v1/instance`.
- **Authenticated production browser acceptance:** Verified against built production bundles (`pnpm build` + `node dist/server/server/index.js`) across **Feylore Blossom**, **Feylore Dark**, and **Feylore Light** at Desktop (`1366x900`), Tablet (`860x1024`), and Mobile (`390x844`) with zero horizontal overflow:
  - System appearance (`prefers-color-scheme` dark/light), reload persistence, `Full`/`Reduced`/`Off` motion profiles, and OS `prefers-reduced-motion` resolution.
  - Account switching isolation and permission-filtered navigation (admin vs. non-admin member).
  - Custom application font persistence across theme switches and reload (`FontSync` + `applyVisualTheme`) alongside independent reader typography settings (`/settings/reader`).
  - Intentional editorial `h1` (`Libre Baskerville`, `400`) vs. operational UI sans `h2` (`Inter`, `600`), sidebar collapse and Friends panel toggles, mobile navigation sheet, empty states, keyboard `Escape` focus restoration on menus, and representative route navigation latency (`~330ms`).

### Outstanding Production Verification Items
Foundational and shared-infrastructure acceptance are complete. The following remain required during module rollout and final cross-application acceptance:
- **Screen-reader & module workflow accessibility:** Assistive-technology verification on live authenticated module workflows across all three themes.
- **Per-module `GridScale` persistence:** Server-backed per-user, per-module `GridScale` persistence as media modules adopt `LibraryToolbar`.
- **Licensing compatibility check:** Explicit license review before any future direct copying or adoption of third-party source primitives (e.g., MIT + Commons Clause).
- **Incremental & cross-application runtime performance benchmarking:** Benchmark `GridScaleControl` and virtualized collection reflow against a large library during module integration, followed by comprehensive low-powered-device frame-time, memory, and regression validation in final cross-application acceptance. Database-backed large-collection pagination benchmarks remain tracked in `docs/UI-1.0-RECONCILIATION.md` and `docs/todo.md`.

---

## 3. Combined Production Implementation & Acceptance Strategy

| Phase | Scope | Status |
| --- | --- | --- |
| **Foundation** | Design contract (`DESIGN.md`), `/dev/ui` visual reference studio, categorized themes, living Solar iconography, shared interaction & motion foundations (`4675c23f`) | **Accepted** |
| **Phases 1–3 (Shared Infrastructure)** | Categorized dark/light theme & `Full`/`Reduced`/`Off` motion persistence, `Inter` default UI font, recessed `SlidingBubbleGroup` shell, `GridScaleControl`, `SelectField`, `ToastRegion`, `LibraryToolbar` | **Accepted** |
| **Combined Module Passes** | Every remaining functional module pass adopts `DESIGN.md` + shared primitives directly (never accepted on legacy UI) | **Active** |
| **Home & Widgets** | Dedicated Home & configurable widget pass (frameless widgets, aligned `Continue`, opt-in `ContinuousShelf`, real highlight quotes) | **Queued (Dedicated Pass)** |
| **Final Cross-Application Acceptance** | Cross-app consistency, accessibility, large-library performance, and regression validation (not a wholesale redesign) | **Planned** |

> [!NOTE]
> **Combined module acceptance rule:** Do not mark any remaining functional module accepted while knowingly leaving its production UI migration for a later pass. Previously accepted modules may receive targeted visual reconciliation without reopening their entire functional implementation. Resolve shared component deficiencies centrally rather than introducing module-specific duplicates.

### Phase Details

1. **Appearance and motion preference infrastructure** *(combine with Phase 2)*
   - Persist per-category theme selections (`darkThemeId`, `lightThemeId`) and `MotionProfile` (`full` | `reduced` | `off`) with instance defaults, personal overrides, account isolation, and backward compatibility for `feylore:default`.
   - Expose categorized theme pickers and motion profile settings in `/settings/appearance` and instance administration.
2. **Global typography and application shell** *(combine with Phase 1)*
   - Switch default `--font-ui` to `Inter` (preserving font manager, `Source Sans 3`, accessibility fonts, and independent reader typography) and retire global `h1, h2, h3 { font-weight: 700 }` in favor of intentional editorial vs. operational heading classes.
   - Apply recessed sidebar tonal separation, `SlidingBubbleGroup` navigation highlight, seamless header search, and responsive mobile header/sheet ergonomics to `src/web/app/shell.tsx` and `shell.module.css`.
   - Verify shell navigation transition latency and zero layout thrashing across `Full` / `Reduced` / `Off`.
3. **Shared production components and media presentation primitives**
   - Adopt `GridScaleControl` (with per-user, per-module persistence) across media browse toolbars, retiring `Comfortable / Compact` toggles for media grids while retaining operational table density in `DataTable`.
   - **Incremental performance check:** Benchmark `GridScaleControl` and artwork grid reflow against a large virtualized library during integration—before rolling out to every media module.
   - Complete Animate UI-inspired interaction adoption across remaining shared primitives (selects, comboboxes, mobile sheets, toasts) and standardize Solar icon usage across action toolbars and ellipsis overflow menus.
4. **Home and widget refinement**
   - Remove bordered aside cards and passive `WidgetContainer` hover lift; keep framing strictly in edit mode.
   - Apply baseline-aligned mixed-media `Continue` cards with distinct resume cues, opt-in `ContinuousShelf` for discovery widgets (with verified viewport/tab pause behavior), and real saved-highlight quote provenance.
5. **Incremental module-by-module UI refinement** *(full product coverage—not every surface requires a redesign; many need only shared component adoption, typography corrections, and interaction polish)*
   - **Media:** Books, Audiobooks, Comics, Music, Podcasts, Movies, TV, Live TV & Channels, TTRPG.
   - **Organization:** Shelves, Universes, People.
   - **Personal:** Reading Journal, Quotes, Bookmarks, Ratings, Goals, Challenges & Achievements, Stats.
   - **Community:** Social, Profiles, Clubs.
   - **Discovery:** Search, Discovery, Calendar, Upcoming, Wishlist.
   - **Platform:** Home, Administration, User Settings.
   - **Focused experiences:** Readers, audio/video players, comic viewer, and live television playback.
6. **Cross-application acceptance and regression validation**
   - End-to-end authenticated route acceptance across Feylore Blossom, Feylore Dark, and Feylore Light; Wide, Intermediate, and Narrow viewports; keyboard/screen-reader/touch accessibility; and `Full` / `Reduced` / `Off` motion profiles.
   - Comprehensive cross-application performance regression benchmarking (frame times, memory, interaction latency) on representative low-powered devices and large libraries.

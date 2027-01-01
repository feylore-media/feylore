# UI Foundation Audits & Production Rollout Roadmap

This engineering document records external interaction-reference audits, foundational validation boundaries, and the sequenced production rollout roadmap supporting [DESIGN.md](../DESIGN.md).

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

## 2. Foundational Validation vs. Outstanding Performance Benchmarking

### Completed Foundational Validation
- **Theme independence & contrast:** Categorized theme registry (`feylore:blossom`, `feylore:dark`, `feylore:light`, backward-compatible `feylore:default`) verified across automated unit tests and headless Edge WCAG 2.2 AA computed contrast checks (`>= 4.5:1` across primary text, muted text, primary/danger buttons, and operational/consumption status roles in all three built-in themes).
- **Motion lifecycle & policies:** Three-tier `MotionProfile` (`full` | `reduced` | `off`), OS `prefers-reduced-motion` resolution, sliding selection indicators (`SlidingBubbleGroup`), `ContinuousShelf` pause rules (hover, focus, viewport `IntersectionObserver`, tab `visibilitychange`, explicit pause toggle, and `inert` loop clones), and `AnimatedNumber` verified in unit tests and `/dev/ui`.
- **Shared primitives:** `GridScaleControl` (Solar icon-triggered React Aria `Popover` + `Slider`, hidden in list view), `AvatarGroup`, sliding `SegmentedControl` and `Tabs` (`underline` & `segmented`), smooth auto-height `Disclosure`, tactile `Button` (`primary` | `tonal` | `default` | `subtle` | `dangerSubtle` | `danger` + `isBusy`), animated `Checkbox` / `Switch`, icon-only ellipsis `Menu`, and `ConfirmDialog` (`tone="danger"`).
- **Responsive compositions:** Reference surfaces verified at Wide (`1320px`), Intermediate (`860px`), and Narrow (`390px`) with zero horizontal overflow, keyboard operability, and heterogeneous artwork + missing-cover fallbacks.

### Outstanding Production Performance Benchmarking
Foundational visual/functional validation does **not** establish production large-library runtime performance. The following measurements remain required during Phase 6:
- Frame times, memory footprint, and interaction latency on representative low-powered devices with large libraries (including virtualized grids with active Grid Scale changes and discovery shelves).
- Real-browser scroll/filter smoothness and animation-observer overhead audits across production routes.
- Database-backed large-collection pagination benchmarks (tracked in `docs/UI-1.0-RECONCILIATION.md` and `docs/todo.md`).

---

## 3. Production Rollout Roadmap (6 Phases)

1. **Appearance and motion preference infrastructure**
   - Persist per-category theme selections (`darkThemeId`, `lightThemeId`) and `MotionProfile` (`full` | `reduced` | `off`) with instance defaults, personal overrides, account isolation, and backward compatibility for `feylore:default`.
   - Expose categorized theme pickers and motion profile settings in `/settings/appearance` and instance administration.
2. **Global typography and application shell**
   - Switch default `--font-ui` to `Inter` (preserving font manager, `Source Sans 3`, accessibility fonts, and independent reader typography) and retire global `h1, h2, h3 { font-weight: 700 }` in favor of intentional editorial vs. operational heading classes.
   - Apply recessed sidebar tonal separation, `SlidingBubbleGroup` navigation highlight, seamless header search, and responsive mobile header/sheet ergonomics to `src/web/app/shell.tsx` and `shell.module.css`.
3. **Shared production components and media presentation primitives**
   - Adopt `GridScaleControl` (with per-user, per-module persistence) across media browse toolbars, retiring `Comfortable / Compact` toggles for media grids while retaining operational table density in `DataTable`.
   - Expand shared Animate UI-inspired interaction polish across remaining shared overlays (selects, comboboxes, mobile sheets, toasts) and standardize Solar icon usage across action toolbars and ellipsis overflow menus.
4. **Home and widget refinement**
   - Remove bordered aside cards and passive `WidgetContainer` hover lift; keep framing strictly in edit mode.
   - Apply baseline-aligned mixed-media `Continue` cards with distinct resume cues, opt-in `ContinuousShelf` for discovery widgets, and real saved-highlight quote provenance.
5. **Incremental module-by-module UI refinement**
   - Refine Books, Comics, and Audiobooks (editorial detail, underline tabs, icon action bar, Grid Scale).
   - Refine Music and Podcasts (artwork-led album headers, track/episode row density, queue actions).
   - Refine Movies and TV (cinematic detail identity, season tabs, episode progress rows).
   - Refine Shelves, Universes, TTRPG, Social & Clubs (unboxed hairline feeds, `AvatarGroup`, actionable invitations/recommendations), Calendar, Stats, Settings, and Administration (right-aligned tabular numerics, quiet icon/ellipsis row actions).
6. **Cross-application acceptance and performance validation**
   - Validate all production routes across Feylore Blossom, Feylore Dark, and Feylore Light; Wide, Intermediate, and Narrow viewports; keyboard/screen-reader/touch accessibility; and `Full` / `Reduced` / `Off` motion profiles.
   - Execute representative low-powered-device frame-time, memory, and large-library virtualization benchmarks.

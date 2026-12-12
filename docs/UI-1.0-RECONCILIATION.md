# UI 1.0 reconciliation and implementation notes

Status: design direction approved 2026-11-29, with the multi-theme architecture amendment; frontend stack, motion registry and widget-surface foundations approved 2026-12-11 (Wave 0 documentation). [DESIGN-SYSTEM.md](./DESIGN-SYSTEM.md) is the authoritative implementation contract; this document records the assessment and remaining work. Visual references: approved Home mockup (composition), implemented Blossom login (personality, decorative assets and motion), existing functional screens (behavior baselines), and `/dev/ui` (component gallery). No mobile, browsing, or detail mockup was available for the original pass.

## Approved decisions and alternatives

| Area                            | Current contract and application                                                                                                                                                                                   | Mockup and alternatives                                                                                                                                                                               | Approved resolution                                                                                                                                                                                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shell and navigation            | The shell has a full-width header with brand, centered search and actions; the sidebar starts below it, supports collapse and groups destinations. The guide calls for contextual, permission-filtered navigation. | Brand and tagline sit at the top of a full-height sidebar; search and account actions occupy the remaining header. The pictured destination list is illustrative and differs from the current routes. | Adopt the mockup's desktop composition, retain collapse, existing destinations, module/permission filtering, add/import and accessible names. Do not treat the pictured list, tagline or keyboard shortcut as functional requirements.                                                            |
| Side panels                     | The guide excludes a permanent core-shell right rail unless needed; current Home renders activity and upcoming in the main flow.                                                                                   | The screenshot puts activity, upcoming and an inspirational panel in a right column. Alternatives are a global rail, a Home-only column, or the existing single flow.                                 | Allow a **Home-only contextual column** at sufficient width, flowing into the page at narrower widths. Keep the core shell free of a reserved right rail; show real available data and omit empty panels. Treat the decorative quote as illustrative.                                             |
| Palette and surfaces            | Neutral-to-plum dark surfaces, violet accents, and a strict prohibition on rose/pink surfaces; light mode has its own values.                                                                                      | Warm plum/rose-black backgrounds, blush text and pink emphasis are visibly stronger. Alternatives are retain neutral theme or adopt the warmer palette.                                               | Revise the default dark palette toward the reference, allowing subdued rose-plum tinted surfaces and borders; retain semantic roles and a separately designed, contrast-checked light expression. Retire the absolute prohibition on rose-tinted surfaces, not the restraint on saturated colors. |
| Typography and hierarchy        | Libre Baskerville display and Source Sans 3 UI fallbacks; headings are globally bold.                                                                                                                              | Large, relatively light editorial serif hero and headings contrast with compact sans-serif labels.                                                                                                    | Keep the existing font roles and fallbacks, refine weights, sizes and line height toward the reference. The exact typeface, marketing copy and banner text are illustrative.                                                                                                                      |
| Spacing and density             | Shared spacing tokens and page padding; Home uses full-width stacked rails and dividers.                                                                                                                           | Tighter aligned header, hero, media rows and contextual panels; narrower gaps and clearer section hierarchy.                                                                                          | Establish shared page alignment and responsive spacing, with denser media rows where readable. Do not copy screenshot pixel dimensions as fixed layout requirements.                                                                                                                              |
| Artwork and media               | Domain-specific covers/cards and aspect ratios; Home has separate continue rails.                                                                                                                                  | A mixed continue row, prominent artwork, discreet progress and a wide illustrated hero.                                                                                                               | Preserve domain-specific artwork proportions and existing data/behavior; use shared presentation building blocks. A mixed rail or custom hero artwork requires a separate feasibility and content decision; do not invent media, progress, recommendations or assets.                             |
| Borders, radius and elevation   | Dividers and tonal changes preferred; shadows exceptional; current radii are 4/6px.                                                                                                                                | Fine warm borders and moderately rounded panels; little obvious elevation.                                                                                                                            | Allow restrained rounded borders for meaningful hero/context panels and artwork, retaining low elevation. Derive reusable values from actual usage, not the screenshot's exact pixels.                                                                                                            |
| Controls and contextual actions | Adaptive patterns, shared primitives in part, Solar icons, compact menus.                                                                                                                                          | Rose outlined icons, quiet links and selected navigation; search is more prominent.                                                                                                                   | Keep task-appropriate controls and accessible interaction contracts, align visual treatments and use Solar icons; do not infer an implemented shortcut from its pictured badge.                                                                                                                   |
| Responsive behavior             | Sidebar disappears at 768px and a text bottom navigation appears; guide requires touch, keyboard and accessible behavior.                                                                                          | Only a desktop state is supplied. Alternatives include bottom navigation or a drawer.                                                                                                                 | Retain working mobile navigation pending a tested design; collapse Home's secondary column into logical reading order and validate at narrow widths. Do not infer a mobile layout from the desktop image.                                                                                         |

Intentional constraints to retain include content-first hierarchy, real domain-specific layouts, accessibility, semantic theme roles, real user data, V1 scope, permission boundaries, and focused reader/player experiences. The approved resolutions supersede conflicting visual rules in the design system. Theme-specific aesthetics belong to the reference Feylore theme, not all themes. Decorative foliage, fictional titles and activity, avatar, dates, copy, and fixed screenshot dimensions are reference content rather than required product features.

## Approved frontend stack (2026-12-11)

| Responsibility | Technology | Notes |
| --- | --- | --- |
| Interactive primitives | React Aria Components | Preferred behavior foundation |
| Color palettes | Radix Colors | Palette foundation; Feylore owns semantic roles |
| Semantic tokens / theme | Feylore registry | Versioned contract; complete implementation |
| Icons / typography / styling | Solar / Fonts 1.0 / CSS Modules | Retain |
| Motion | Feylore Motion Registry | Declarative; native CSS preferred |
| Widget layout | React Grid Layout | Preferred; Wave 1 compatibility/performance gate |
| Widget definitions | Feylore Widget Registry | Application-owned persistence format |
| Data / virtualization | TanStack Query; TanStack Virtual / Aria eval | Benchmark before replacing lists |
| Gallery | `/dev/ui` | Expand; no Storybook |
| Existing Radix Dialog | Transitional | Keep Feylore Dialog API; migrate internals only with parity + demonstrated benefit |

Do not introduce Tailwind, Radix Themes, React Spectrum, Storybook, a competing animation library, or executable theme/widget packages. Do not expose React Grid Layout internals as the permanent layout contract. Completing the design system is not completing reader, ingestion or other functional release blockers.

### Implementation waves (map to milestones; no seventh wave)

| Wave | Focus |
| --- | --- |
| 0 — Documentation | Stack, motion, widgets, Product Character, stale-claim fixes (this pass) |
| 1 — Foundation | Dependency audit, bundle baseline, add React Aria + Radix Colors, RGL go/no-go, ownership boundaries |
| 2 — Visual foundations | Semantic colors/indicators, motion registry, login particle generalization, widget surface chrome, `/dev/ui` |
| 3 — Interactive primitives | High-priority Aria controls/forms, widget editing controls, parity-gated Dialog migration |
| 4 — Media collections and Home | Collections, Home widget surface/persistence/edit mode, virtualization and DnD evaluation |
| 5 — Advanced and secondary | DataTable (core), comparison/forms, Stats widget reuse, admin/settings |
| 6 — Acceptance | Versioned theme/motion/layout contracts, cross-theme a11y/perf, login parity, UI 1.0.9 |

### Ownership vs Statistics Widgets 1.0

UI 1.0 owns the shared widget foundation (layout engine integration, registry contract, container, editing/persistence, configuration primitives, theme/motion integration, accessibility/resource limits, representative native widgets). [todo.md](./todo.md) §2.5 owns statistics calculations and individual feature widgets. Themes must not become a backdoor for executable third-party widgets.

### Performance and security guardrails (summary)

Import only required Radix color scales; no per-card interactive overlays by default; theme via CSS variables; passive badges stay HTML/CSS; measure bundle at Wave 1, after major migrations, and Wave 6. Motion: prefer transform/opacity on an inner motion surface; bound simultaneous effects; no offscreen ambient animation; pause hidden tabs; validate local assets; no automatic external decorative requests; decorative layers must not intercept input; explicit diagnostics for invalid definitions. Widgets: bound counts, lazy expensive types, shared query cache, visibility-aware refresh, cleanup on unmount.

## Frontend component inventory

Inventory covers the shell and all frontend component/page areas through the directory and usage survey; examples identify migration candidates, not an assertion that all implementations have been individually audited. `src/web/components/primitives.tsx` owns `Button`, `ButtonLink` and `TextField`; `components/ui` contains `Dialog` (Radix), compact menu pieces, `OverflowMenu`, `SegmentedControl` and `SelectionBar`. `states.tsx` provides empty, loading and error states. `icons` owns the Solar wrapper and registries. `users` owns canonical avatar and identity components; the root `UserAvatar.tsx` is a compatibility re-export, not a second implementation.

| Area                            | Existing assets and ownership                                                                                                                                                                                                        | Duplication, gaps and migration direction                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Controls and forms              | `primitives.tsx`, `UiIconButtons.tsx`, `SegmentedControl`; native controls throughout page and domain modules.                                                                                                                       | Inputs, selects, toggles and buttons are styled locally; 118 TSX files contain native button/input/select/textarea markup. Extend the existing primitives around common semantics, labels, disabled, busy and focus states without replacing domain-specific controls wholesale.                                                                                                                                                |
| Overlays and feedback           | Radix `ui/Dialog`, compact menus and `OverflowMenu`; shared `states.tsx`; account menu, calendar `MediaPreviewPopover`, shelf editor and metadata dialogs.                                                                           | Dialog/menu/popover behavior and feedback are not consistently shared. Audit focus return, Escape, outside interaction, keyboard and touch before consolidation; tooltip contract remains to be established. Retain the Feylore Dialog API; migrate Radix internals to React Aria only with interaction parity and demonstrated benefit. Unused Radix packages are removed after Wave 1 audit.                                                                                                                                                                         |
| Artwork and cards               | Book, audiobook, movie, album, TV and calendar cover components; domain grids/cards and `HomeLibraryCard`.                                                                                                                           | `BookCover` and `MovieCover` repeat file URL, image failure and initial fallback logic; maintain distinct ratios and metadata while extracting only demonstrated common behavior. Verify failed-image reset when the source changes.                                                                                                                                                                                            |
| Headings, metadata and progress | Home `ShelfRow`, book `BookShelfRow`, `work-detail/WorkDetailSection`, `MetadataFieldGrid`, profile progress and domain card progress.                                                                                               | Similar heading/action and progress patterns are repeated in domain CSS; agree semantics and units before sharing. Keep player/reader progress and domain metadata distinct.                                                                                                                                                                                                                                                    |
| Browsing and actions            | Books, audiobooks, movies and music filter bars; `SelectionBar` and `BooksSelectionBar`; shelf drag/drop.                                                                                                                            | Books and audiobook filters repeat search, sort, order and layout controls with domain differences. Reuse layout/control building blocks without merging query contracts. Audit selection and contextual actions for keyboard and touch.                                                                                                                                                                                        |
| Shell and Home                  | `app/shell.tsx` and `shell.module.css`; Home components and `home.module.css`; account and header modules.                                                                                                                           | Shell, header and Home own separate layout and action styles. Sidebar collapse currently uses native `title`, and mobile navigation uses text links; evaluate keyboard/touch and accessible names in a browser. Home's activity/upcoming are in the main flow.                                                                                                                                                                  |
| Detail and secondary screens    | `work-detail`, book detail, audiobook hero/sections, music, movie, TV, shelves, people, profile, calendar, clubs, goals, stats, notifications, downloads, settings and administration; reader and playback have separate focused UI. | Domain-specific implementations and page/module styles are legitimate ownership boundaries. Share demonstrated structures and controls; preserve focused reading/playback. Review tables, forms, dialogs and status feedback in secondary/admin screens as they migrate.                                                                                                                                                        |
| CSS, themes and icons           | `styles/tokens.css`, `styles/themes/feylore.css`, shell CSS and domain CSS modules.                                                                                                                                                  | A source search finds color literals or RGB functions in 16 CSS files including theme/tokens and several feature modules; inspect each use before migrating, since overlays and data visualizations may have special needs. Deprecated `--color-ink` aliases still appear, e.g. Home. SVG also appears in charts, quest maps and visualizations; distinguish data graphics from icon violations. Avoid duplicate token systems. |

A development-only gallery already exists at `/dev/ui` (`src/web/app/pages/dev/UiPreviewPage.tsx`, admin-gated, DEV builds). Expand that surface for foundation, components, motion and widgets using real shared implementations. Do not introduce Storybook or a duplicate demonstration kit. An existing `dev/playback` route remains a separate playback sandbox.

## Visual validation protocol

The initial component-only Home captures remain in `tests/visual-baseline/home-v1/`. They used one item per domain, missing artwork and no shell. The fixture has since been expanded; the v1 images are historical partial references and the current script reproduces the newer shell fixture instead.

The minimum shell and Home reference was captured 2026-11-29 using the expanded `visual-home` fixture: `tests/visual-baseline/shell-home-before/`. It renders the real shell and Home with isolated synthetic responses, generated local artwork, multiple media items, missing artwork, progress, activity and upcoming data. Capture state: commit `68c0b87cd32f03efcc7bf72197a8ebdb9204bdb9`, uncommitted button-link and documentation changes and the fixture, before shell/Home CSS changes. Edge headless, dark theme, 1440 x 900 and 390 x 844, scale 1, initial scroll position; the first viewport does not show every section. Images are deterministic SVG responses from the local fixture server. No personal data, database or external providers are used.

After captures are in `shell-home-after-dark`, `shell-home-after-light` and `shell-home-after-alternate`; alternate is a fixture-only monochrome token override, not a production theme registry. Capture browsing, detail, settings and administration references immediately before their migration passes. Record fixture version, theme, browser, viewport, device scale, route, scroll position and working tree for each capture. Include keyboard, loading, empty, error and reduced-motion checks where relevant.

Use the approved mockup as the reference Feylore theme target. Compare representative interfaces in that theme, a light appearance and a visually distinct alternate theme (which may be a development-only fixture); judge other themes against their own aesthetic and the shared contract.

Each visual slice needs browser comparison at the same viewport and data, keyboard/touch and theme checks relevant to the change, plus targeted tests, typecheck and lint. A screenshot comparison does not replace interaction or contrast checks. Document differences that are intentional and update references only after review.

## Milestones (internal, not releases)

Milestones are not renumbered. Remaining work is amended for the approved stack, motion registry and widget foundation.

1. **UI 1.0.1 — Design contract and component inventory:** complete the approved design contract and theme architecture direction (including React Aria, Radix Colors, motion registry and React Grid Layout direction); inventory and baseline preparation; RGL compatibility gate in Wave 1. Verify by reviewing the contract, fixtures and references.
2. **UI 1.0.2 — Semantic tokens and shared primitives:** complete color role families, component recipes, status/indicator kit, motion tokens and shared controls (React Aria where justified); validate reference, light, monochrome alternate and expressive DEV motion fixture; migrate representative usages. Verify keyboard, contrast, busy/disabled, reduced motion, tests and browser states.
3. **UI 1.0.3 — Shared media presentation and interaction patterns:** artwork/fallback, headings, metadata, progress, status kit, feedback, menus, selection and overlays; preserve domain shapes. Verify varied media, missing data, overlays and touch.
4. **UI 1.0.4 — Application shell and navigation:** approved shell composition, navigation accessibility and shared interaction primitives; retain functionality and focused experiences. Verify expanded/collapsed, permissions, routes and mobile.
5. **UI 1.0.5 — Home:** finish shared media presentation and composition; introduce responsive widget surface with explicit edit mode, persistence and representative native widgets (not every feature widget). Verify populated/empty, long content, activity, upcoming, progress and layout editing.
6. **UI 1.0.6 — Library browsing and filtering:** shared toolbar patterns; evaluate React Aria collections/selection against existing behavior; filters, density, virtualization and drag-and-drop evaluation. Verify URL state, pagination, keyboard, mobile and bulk actions.
7. **UI 1.0.7 — Media detail pages:** status selectors, metadata forms, tabs and actions; reusable composition where appropriate; preserve domain-specific behavior. Verify one representative page per affected domain and missing data.
8. **UI 1.0.8 — Secondary interfaces and administration:** accessible DataTable (core), calendars/scheduling, comparison and complex forms; reuse widget foundation on Stats; operational status; remove superseded CSS when unused. Verify permissions, forms, tables and feedback.
9. **UI 1.0.9 — Accessibility, responsive behavior and visual consistency:** cross-theme compatibility, theme/motion/layout contract validation with explicit diagnostics, contrast, zoom, keyboard, touch, motion policy, widget persistence/performance, login personality after motion extraction; resolve remaining regressions and document limitations.

Milestones 1.0.3 through 1.0.8 must keep migrated components and interfaces theme-independent. The approximately ten built-in themes and full plugin distribution are tracked separately under Themes 1.0. Individual statistics and other feature widgets remain under §2.5 / feature owners.

Milestones are independently reviewable; UI 1.0.2 through UI 1.0.5 may overlap for a coherent vertical slice; browser validation accompanies each visually significant slice, not just the final audit.

## Theme implementation review and decisions

### Wave A migration checkpoint — 2026-12-02

Books and Audiobooks now use the same responsive full-width search wrapper and filter dialog as Movies and TV. The dialog uses the existing Radix infrastructure, immediate domain filter state, active counts, clear/done actions, Escape dismissal and focus return. Existing sort contracts, grid/list availability and shelf drag handles remain intact. Clearing movie/TV filters now sends explicit empty values rather than ignored undefined updates. Failed requests no longer also render an empty-library state.

Audiobook, movie and TV show details compose the existing WorkIdentity with domain-owned artwork, metadata and actions. Shared MediaProgress supplies clamped accessible progress values for Books, Audiobooks, Movies and TV cards. Invalid progress paragraph nesting was corrected; TV continue navigation uses ButtonLink. Removed obsolete filter-panel styles and migrated encountered ink token aliases to semantic text tokens. The development preview includes the real filter dialog and progress component.

Local deterministic captures are in `tests/visual-baseline/`: `movies-before-wave-a`, `tv-before-wave-a`, `{audio,movie,tv}-detail-before-wave-a`, and `final-{books,audiobooks,movies,tv,audio-detail,movie-detail,tv-detail}-{dark,light,alternate}`. Each final set contains 1440 × 900 and 390 × 844 references using local synthetic artwork and metadata. The current fixture and capture script reproduce these states; screenshots remain ignored. Browser checks cover search/clear, filters and focus return, sorting, supported layout switching, Books selection cancellation, detail favorites and TV continue-to-episode navigation. Audiobook/movie primary actions were exercised against deliberately failed playback manifests. This does not validate successful streaming or real backend query execution.

Wave A remains in progress: real playback, season/episode and collection/edition workflows, secondary detail actions, contextual menus, touch dragging and broader accessibility/contrast checks remain. Optional theme assets and first-paint flashing remain separate work and do not gate these migrations.

Checkpoint validation: `pnpm typecheck` passed; `pnpm lint` passed with 23 existing warnings; the three targeted playback reducer/engine/shared test files passed all 20 tests. Changed files were formatted with Prettier and `git diff --check` passed. Browser and Vitest child-process startup required execution outside the Windows sandbox. No full-suite or real-provider validation was performed.

The first Books browsing pass captured `tests/visual-baseline/books-before/` and `books-after/` with `VISUAL_PAGE=books`; the fixture uses the existing shell and local synthetic books. The Books filter bar now uses shared input/select primitives and clears individual author, series, genre and favorite filters correctly. The capture script exercises adding and clearing an author filter. Grid/list, selection, loading/error, mobile interactions and detail pages still require dedicated verification and migration. These ignored local screenshots are not a replacement for broader validation.

The subsequent pass adds a shared toolbar and Solar grid/list control, a search clear action, active-filter count and visible mobile sort controls. The expanded synthetic fixture exercises search, author filters, sort direction, layout switching, keyboard focus and selection cancellation at desktop and mobile sizes in dark, light and the development theme. Reading progress has an accessible value in grid and list views. The unfiltered heading shows a count only after all pages have loaded. A handle-free drag-to-shelf prototype reached the drop panel but failed to complete the drop in the browser fixture; the established drag handle was restored pending investigation.

The next pass captured Book detail before and after extracting `WorkIdentity`, reduced mobile artwork size and corrected the reading-state panel spacing. The shelf menu opens and dismisses with Escape in the fixture. Audiobooks now uses the shared browsing toolbar while preserving narrator and other domain filters; narrator clearing and grid/list switching were exercised. Books fixture checks cover pending, failed, no-results and empty responses plus authorized and unauthorized empty actions. The malformed empty desktop capture was corrected by waiting for fonts and compositor frames. Selection indicators and mobile selection-bar clearance were improved; actual touch, detail tabs and broader domain checks remain open.

`scripts/verify-theme-browser.mjs` runs only against a fresh disposable local instance explicitly supplied by environment. It exercised actual settings pages, user override, instance default, light/system preference, reload, a new authenticated session and unavailable cached identity recovery. A fresh isolated PostgreSQL instance and temporary storage roots were used and stopped after the run. The check does not measure first-paint flashing or simulate a separate physical device.

Current incremental implementation: `src/web/theme/registry.ts` registers the default theme and a development-only monochrome theme with a version and validated allowlisted token overrides. Unknown identities and invalid values fall back to application CSS, with diagnostics; `/dev/ui` exposes a small admin-gated development preview. User identity is stored in existing user preferences JSON; instance default identity is stored in existing application configuration, so no database migration was needed. Appearance remains separate. The application resolves user, instance and application identities, caches the resolved identity locally, and exposes selection in personal and administrator settings. Authenticated API tests cover persistence across a new session and instance configuration; browser reload/device testing is outstanding. Full token contract, external definitions, contrast validation and plugin support remain open. Generated screenshots remain ignored, while fixture source and its capture script are available for tracking.

The accepted direction uses stable namespaced identities, independently versioned contracts, application-owned base tokens and deterministic fallback for missing or invalid values. Theme selection is separate from appearance; resolution precedence is personal selection, instance default, then application default. Persist selection server-side and cache it locally for startup. Definitions and supported assets are declarative, with no automatic external font requests or ordinary-theme JavaScript/unrestricted CSS. Built-ins require accessibility validation; third-party themes require diagnostics and safe recovery when unavailable or incompatible. Concrete schemas, token value grammar and persistence migration remain to be selected after implementation review.

`styles/tokens.css` provides non-color defaults; `styles/themes/feylore.css` defines one theme with light/dark values. `useTheme` persists light/dark/system locally, resolves system appearance and updates `data-theme`; `ThemeSync` applies the authenticated user preference or unauthenticated instance default. Appearance remains separate from theme identity. The versioned theme registry in `src/web/theme/registry.ts` is implemented for default and DEV monochrome identities with allowlisted overrides and diagnostics; expanded status/motion token coverage, inheritance of optional roles, contrast tooling, ~10 built-in themes and plugin loading remain open. Some feature CSS still has hardcoded color values.

The intended model separates the shared application design system, a versioned semantic theme contract (including motion presets and decorative assets), a versioned layout/widget contract and individual declarative themes. Exact required/optional token names, motion schema, resource limits, asset validation, widget layout schema and breakpoints are resolved during Waves 1–2 against the repository. The architecture and approximately ten built-in themes do not authorize a plugin marketplace, arbitrary CSS, executable theme packages or third-party executable widgets.

Initial token ownership audit: `tokens.css` owns structural dimensions, spacing and current typography/radius defaults, while `themes/feylore.css` supplies semantic colors for the two existing appearances. The contract should retain structural sizing and breakpoints under application ownership; move only explicitly supported typography, radius, elevation, motion presets and decorative assets into theme customization. Theme definitions supply values for semantic roles, while component-local derived values remain scoped to their component and derive from those roles. The deprecated ink aliases still have consumers; migrate them before removal. The 16 CSS files identified in the inventory need individual review because some color literals are overlays or charts, rather than replacing them blindly.

### Wave 0 documentation checkpoint — 2026-12-11

Formalized React Aria, Radix Colors, Feylore Motion Registry and React Grid Layout (preferred, Wave 1–gated) as UI 1.0 foundations in [DESIGN-SYSTEM.md](./DESIGN-SYSTEM.md). Corrected stale “no theme registry” / “consider a preview” claims against the implemented registry and `/dev/ui`. Amended milestones 1.0.1–1.0.9 remaining work and documented ownership split versus Statistics Widgets 1.0. No dependency installs or runtime code changes in this pass.

### Waves 1–2 foundation checkpoint — 2026-12-11

**Wave 1.** Removed unused `@radix-ui/react-dropdown-menu`, `react-slot`, and `react-toast`. Retained `@radix-ui/react-dialog` behind the Feylore Dialog API. Added `react-aria-components@1.23.0`, `@radix-ui/colors@3.0.0`, and `react-grid-layout@2.4.0`.

React Grid Layout decision: **GO** — React 18+/19 peer compatibility, TypeScript-native v2 API, Vite-friendly, serializable layouts, CSS-transform positioning (requires Feylore motion on an inner surface). Keyboard layout alternatives remain application-owned. Engine is installed but not mounted on production Home yet.

Pre-install compressed baseline (`pnpm build:web`): `index-*.js` 1650.87 kB / **461.91 kB gzip**; `index-*.css` 234.56 kB / 36.70 kB gzip; PWA precache ~5035.69 KiB. Post–Wave 2: `index-*.js` 1654.17 kB / **462.83 kB gzip**; `index-*.css` 243.17 kB / **38.74 kB gzip**; precache ~5047.32 KiB. `react-aria-components` and `react-grid-layout` are installed but not yet imported on production routes (adoption in Waves 3–4), so JS growth is dominated by shared kit/motion/widget modules rather than those libraries.

Ownership modules: `src/web/design-system/ownership.ts`, `src/web/motion/`, `src/web/widgets/`. Login ambient leaves inventory → `DecorativeParticles` (`login.background`); `FallingLeaves` kept as a thin alias.

**Wave 2.** Remapped selected Radix scales in `styles/palettes/radix-scales.css` into Feylore semantic status/consumption tokens in `themes/feylore.css` (warm rose-plum retained; success ≠ completed). Extended theme registry allowlist; added DEV Blossom expressive fixture beside monochrome. Implemented Badge, StatusIndicator, Tag, FilterChip, Counter. Motion registry presets + `MotionSurface` effects (`lift`, `pop`, `press`, `glow`, `reveal`). WidgetSurface / WidgetContainer chrome with positioning → motion → content layering. Expanded `/dev/ui` with foundation swatches, indicators, motion samples and widget edit chrome.

Deferred: Home RGL mount/persistence (Wave 4); DataTable and feature widgets (Wave 5 / §2.5).

### Wave 3 interactive primitives checkpoint — 2026-12-11

Migrated Feylore `Button` to React Aria Components with `onClick` bridge and press motion. `SearchField`, `Checkbox`, and `Switch` use React Aria. `Dialog` public API (`open`/`onOpenChange`, `DialogTrigger asChild`, `DialogClose asChild`) now uses RAC `ModalOverlay`/`Modal`/`Dialog`; removed `@radix-ui/react-dialog`. Added FormField, FormSection, RepeatableField, NumberField, Tooltip, Popover, Menu; WidgetEditToolbar and WidgetConfigForm. Expanded `/dev/ui` with Forms and Overlays. `pnpm typecheck:web` and `pnpm build:web` passed (post-Wave-3 `index-*.js` ~461.38 kB gzip).

### Wave 4 Home widgets checkpoint — 2026-12-11

Integrated `react-grid-layout` behind Feylore layout contract (`src/web/widgets/layout.ts`, localStorage `feylore.home.layout.v1`). Home uses `HomeWidgetBoard` with explicit edit mode, save/cancel/reset, drag handles, density control, and status indicator. Empty widgets hide outside edit mode. `/dev/ui` Widgets section uses the real `WidgetGrid`. Post-Wave-4 production bundle ~490.61 kB gzip for `index-*.js` (RGL on Home). Server-synced layout persistence remains a follow-up; shelf DnD and existing virtualization unchanged.

### Wave 5 advanced and secondary checkpoint — 2026-12-11

Added shared React Aria `DataTable` plus ComparisonView, StepList, SplitView, PropertyEditor, CollectionTree, Disclosure and DateField (`@internationalized/date` direct dependency). Migrated Custom Fields admin table to DataTable; metadata reconciliation preview uses ComparisonView/Disclosure; processing stage defaults show StepList; People link editor uses PropertyEditor; Stats reuses WidgetSurface/WidgetContainer chrome (feature widgets remain §2.5); Stats RangePicker uses DateField. `/dev/ui` Advanced section covers these production components. JobsTaskTable retained (expandable history rows). Post-Wave-5 `index-*.js` ~512.10 kB gzip; DataTable ships as a separate ~52.69 kB gzip chunk.

### Wave 6 acceptance checkpoint — 2026-12-11

Stabilized versioned contracts via `src/web/design-system/contracts.ts` (`UI_CONTRACTS` theme/motion/widget-layout v1) with `validateUiContracts()` diagnostics. Home layout load reports recovery diagnostics when stored JSON is incompatible. `/dev/ui` adds a Contracts section. Production router gates UiPreview behind `import.meta.env.DEV` + `lazy()`. Targeted unit tests: `tests/web/ui-contracts.test.ts` (4) and existing theme registry tests.

### UI 1.0 final closeout — 2026-12-11

**Server-backed Home layouts.** Per-user layouts persist in `user_preferences.settings_json.homeLayout` through `GET/PUT/DELETE /api/v1/home/layout`. Shared Zod contract lives in `src/shared/home-layout.ts`. Preference keys are written with atomic PostgreSQL JSONB operators (`src/server/modules/settings/user-preference-json.ts`) so Home, Presence, Calendar, appearance, and metadata writers cannot clobber unrelated keys. GET reports `storage: absent | valid | incompatible`. Migration uses `PUT` with `mode: "create-only"` and never overwrites an existing (including incompatible) value. Client caches and migration markers are account-scoped (`feylore.home.layout.v1.user.<userId>`); unowned legacy origin keys are ignored. Cached application defaults are marked and are not migration candidates. Browser storage failures are reported separately from successful server reads/writes. Logout clears the in-memory account binding so in-flight responses cannot apply to the next account.

### Preference ownership (account / instance / device)

| Layer | Owns | Browser cache |
| --- | --- | --- |
| **Account** | Home layout, light/dark/system preference (`users.theme`), visual theme id, animation preference, fonts | Account-scoped keys (`*.user.<userId>`); never auto-assign unowned legacy origin keys |
| **Instance** | Public defaults (`defaultTheme`, `defaultThemeId`, `animationsEnabled`) for unauthenticated presentation | No personal cache; ThemeSync applies instance defaults after logout |
| **Device** | OS `prefers-color-scheme` and `prefers-reduced-motion` | Not stored as Feylore preference keys; used when preference is `system` / decorative-motion policy |

Startup uses device OS appearance (`system`) until auth/instance resolve, then account cache (if any) and server values. Best-effort `localStorage` failures never override acknowledged server appearance.

### Domain / Work page integration (post-preference isolation)

Shared Work detail composition continues without a new UI foundation wave:

- `WorkDetailTabNav` owns the Book detail tab strip (no clubs CSS dependency).
- Book / Audiobook / Movie detail heroes reuse `MediaProgress`, `StatusIndicator`/`Tag`, and shared `Button`/`ButtonLink` / empty states while preserving domain actions.

### Cross-tab session account guard (2026-12-12)

Home layout sync and ThemeSync require the tab’s expected account to match `GET /auth/me` before API mutate/apply/cache. Clients send `X-Feylore-Expected-User-Id`; the server rejects mismatches with 409 while still selecting rows only by the cookie session. Unverified appearance responses are not written under a stale tab’s account key.

### PR #62 CodeRabbit follow-up (2026-12-11)

Addressed open Majors without reopening preference architecture:

- Widget drag handle excluded from RGL `button` cancel; layout commits only on drag/resize stop (viewport clamp no longer overwrites canonical `items`).
- Button `onClick` uses a native click listener (RAC strips DOM `onClick`); Dialog asChild injects `onPress` only.
- Widget containers scroll vertically under fixed grid heights; acceptance script waits on authenticated pathname and applies monochrome tokens before capture.
- High-value Minors: compact density selector, save/reset race gate, unique layout ids, focus-visible/FormField/NumberField/StepList a11y, URL field type, soft-indicator light contrast, keyboardable `/dev/ui` motion samples.

Deferred intentionally: full per-breakpoint Home edit UX; DEV Blossom is gallery-only (server rejects persistence).

### Validation evidence — preference isolation (2026-12-11)

Disposable Postgres 16 (`localhost:5433/feylore_test` via Docker):

- `tests/user-preference-json-atomicity.test.ts` + `tests/home-layout-api.test.ts` — **12 passed** (concurrent Home/Presence writes both orders, Home delete + unrelated keys, dual create-only, create-only vs replace race, incompatible preservation, create-only API refusal, storage classification).
- `tests/web/home-layout-sync.test.ts` + `tests/web/appearance-cache.test.ts` — **16 passed** (account isolation, legacy ignore, cached-default non-migration, storage failure resilience, logout/session clear).
- `pnpm typecheck:web` / `pnpm typecheck:server`, `pnpm lint` (existing warnings only), `pnpm format:check`, `pnpm build:web` — recorded at preference-isolation closeout commit.

**Lazy loading.** `/dev/ui` remains DEV-gated lazy. `HomeWidgetBoard` (including React Grid Layout) is a production async chunk. DataTable remains a separate chunk. WidgetGrid was removed from the widgets barrel so RGL does not enter the main graph through Stats/chrome imports.

**Bundle.** Wave 1 baseline `index-*.js` **461.91 kB gzip**. Closeout production `index-*.js` **485.38 kB gzip** (+23.5 kB; React Aria primitives on the critical path). Home RGL chunk ~28.87 kB gzip; DataTable chunk ~52.69 kB gzip.

**Automated evidence.** `pnpm test:unit:web` — 93 passed (includes home-layout-sync, ui-contracts, theme-registry). `tests/home-layout-contract.test.ts` — 2 passed. `pnpm typecheck:web` / `pnpm typecheck:server` passed. Opt-in browser script: `scripts/verify-ui10-acceptance.mjs` (requires isolated local app + credentials). Integration API test `tests/home-layout-api.test.ts` is present but was not executed here because PostgreSQL/Docker were unavailable on the closeout host.

**Obsolete migration residue.** No `@radix-ui/react-dialog` (or other unused Radix packages) remain; `@radix-ui/colors` retained. Superseded Custom Fields table CSS removed earlier. Ink aliases still exist as theme compatibility shims for unmigrated admin CSS and are not UI 1.0 blockers.

#### UI 1.0 acceptance checklist (closeout)

| Area | Status | Notes |
| --- | --- | --- |
| Theme contract v1 + diagnostics | Pass | Registry allowlist, invalid token rejection, unavailable identity fallback |
| Motion contract v1 + policy | Pass | Presets/effects registered; decorative motion respects instance/user/OS policy |
| Widget layout contract v1 + persistence | Pass | Server + local cache; migration; validation; reset/recovery |
| Interactive primitives (Aria) | Pass | Button, SearchField, Checkbox, Switch, Dialog, forms, overlays |
| Home widget edit/save/cancel/reset | Pass | Explicit edit mode; authenticated persistence |
| Advanced kit on real surfaces | Pass | DataTable, ComparisonView, StepList, PropertyEditor, DateField consumers |
| Stats widget foundation reuse | Pass | WidgetSurface/Container; feature widgets remain §2.5 |
| `/dev/ui` coverage | Pass | Foundation through contracts; DEV-only lazy |
| Production lazy loading | Pass | HomeWidgetBoard/RGL and DataTable code-split; UiPreview DEV-only |
| Bundle vs Wave 1 baseline | Pass | 485.38 vs 461.91 kB gzip main index; expensive engines deferred |
| Desktop/mobile browser acceptance | Partial | Script ready; live host DB/app unavailable during closeout |
| Cross-theme visual/a11y deep audit | Partial | Token paths + historical login theme evidence; full AT pass remains open |
| Large-library / widget-heavy perf | Partial | Virtualization/shelf DnD retained; no fresh large-fixture browser run here |
| Themes 1.0 (~10 themes/plugins) | Out of scope | Separate track |
| Feature statistics widgets | Out of scope | todo.md §2.5 |

## Login screen redesign

The `/login` page now follows the supplied Blossom reference with the local fairy-book emblem, replaceable floral crops, semantic theme tokens, responsive credential controls, conditional password recovery and the configured OIDC provider. The existing auth-method response exposes one OIDC label, so this presentation does not add provider-list support. Login, setup and password-reset entry pages use local/system font fallbacks and do not request Google Fonts.

The desktop login may render eight replaceable SVG leaves using CSS transform/opacity animation. They are not mounted when instance, user, or system policy disables decorative motion, and are not mounted at mobile widths. Hidden tabs pause the CSS animation. The shared policy is available through `useAnimationPolicy`; `.decorative-motion` and the shared duration tokens are reserved for decorative effects, not functional progress or loading state. This implementation is the Blossom visual-personality reference and the first consumer to generalize into the Motion Registry during Wave 2 while preserving appearance.

Ignored visual evidence is in `tests/visual-baseline/`: `login-before-desktop.png`, `login-before-mobile.png`, `login-after-{1920x1080,1366x768,768x1024,390x844,320x568}-{dark,light,alternate}.png`, and the enabled-motion sample `login-motion-enabled-1920x1080-dark.png`. The after captures use a local mocked auth-method response, mock instance themes, and disabled decorative motion for deterministic stills; browser checks confirmed no external requests and no horizontal overflow. Text, action, focus and control-border contrast was checked against the three theme token sets. Mocked interaction checks covered local-only, mixed local/SSO, SSO-only, recovery sign-in, password visibility, reset request, login error and success navigation. These checks do not validate live credentials, mail delivery, or an OIDC callback against a running API.

Instance animation policy is stored in application configuration and exposed through the public instance response before authentication. Personal appearance settings store `follow-instance` or `reduced` in the user's existing preferences JSON. The most restrictive instance, user, or OS setting wins; mobile ambient effects are separately suppressed. No database migration was required.

# Feylore Design Contract

This document is the authoritative visual, interaction, and UX design contract for **Feylore**. It defines enduring product design decisions. Implementation thresholds, dependency versions, licensing audits, benchmark measurements, and rollout plans live in `docs/`.

- **Engineering & domain discipline:** [AGENTS.md](./AGENTS.md)
- **Product scope:** [docs/V1-SCOPE.md](./docs/V1-SCOPE.md)
- **Font infrastructure:** [docs/FONTS.md](./docs/FONTS.md)
- **Rollout roadmap & audits:** [docs/UI-FOUNDATION-ROADMAP.md](./docs/UI-FOUNDATION-ROADMAP.md)
- **Living pattern & visual reference gallery (DEV only):** `/dev/ui`

---

## 1. Product Character

Feylore is a **warm, editorial, media-first personal library** with tactile interfaces and restrained whimsy.

Core qualities—independent of any single theme:
- **Artwork is the visual hero.** Media covers, posters, sleeves, and photography carry the color and visual richness of the screen.
- **Editorial hierarchy with personality.** Typography, spacing, and alignment establish structure before borders or visible containers.
- **Personal, not administrative.** Home, browsing, detail pages, and social surfaces feel like a lived-in library, while Settings and Administration remain calm, dense, and precise without feeling like a separate product.
- **Information-dense without feeling clinical.** Large collections remain fast to scan and organize.
- **Restrained whimsy.** Atmosphere appears as subtle discovered detail rather than competing chrome.
- **Human social context.** Community activity reads like friends sharing works—not a system event stream.

**Theme independence:** Floral accents, blush highlights, and warm plum surfaces are **Feylore Blossom's** expression of this design language—not the design language itself. **Feylore Dark** and **Feylore Light** must feel unmistakably like Feylore without a single flower or pink accent.

---

## 2. Design Principles

When a design decision is ambiguous, prefer the option that:
1. Makes the user's media and content more prominent.
2. Removes unnecessary visible containers, borders, and permanent chrome.
3. Preserves natural domain distinctions across Books, Comics, Audiobooks, Podcasts, Music, Movies, TV, and TTRPG.
4. Establishes clear action hierarchy and de-emphasizes destructive actions until confirmation.
5. Works naturally across keyboard, pointer, touch, and assistive technologies.
6. Scales cleanly to large personal libraries without losing clarity or responsiveness.

### Design Decision Checklist
Before designing or revising a screen, answer:
1. What is the user trying to accomplish right now?
2. What information is strictly necessary at this point?
3. What is the most natural interaction pattern (menu, inline control, overflow, disclosure, dialog/sheet, or direct manipulation)?
4. Can whitespace, typography, and hairline dividers solve the grouping instead of another container?
5. Is every visible element grounded in real user or library data (no promotional copy or invented quotes)?

---

## 3. Theme Architecture

Appearance (`dark` | `light`) and **theme identity** are separate concerns.

### Categorized Registration
Themes register under an appearance classification (`dark` or `light`):

| Initial Built-In Theme | Category | Character |
| --- | --- | --- |
| **Feylore Blossom** *(factory-default dark)* | `dark` | Warm plum-obsidian surfaces, neutral-warm supporting text, blush accent, restrained botanical atmosphere |
| **Feylore Dark** | `dark` | Neutral, understated charcoal surfaces, calm cool-slate accent, zero floral decoration |
| **Feylore Light** *(factory-default light)* | `light` | Airy warm-paper canvas, crisp white raised/floating surfaces, deep espresso ink, refined plum-berry accent |

- Users select an appearance preference (`dark` | `light` | `system`) independently from their preferred theme within each category.
- Switching between light, dark, and system preserves the user's preferred dark theme and preferred light theme without losing either choice.
- Resolution order per category: **personal choice → instance default → application factory default**.
- Theme registration is open and declarative so future plugin themes register under `dark` or `light` through the same versioned contract.

### Theme Boundaries
- Themes may customize declarative semantic tokens: color roles, supported typography roles, bounded radii, elevation tokens, registered motion presets, and supported decorative slots.
- Themes must **never** supply executable JavaScript, arbitrary CSS, automatic external asset/font requests, or alter permissions, navigation semantics, layout engine internals, or contrast guarantees.
- Built-in themes must pass contrast verification; third-party themes are validated per allowlisted token with deterministic fallback and explicit diagnostics.

---

## 4. Visual Foundations

### 4.1 Five-Level Surface Ladder & Material
Weight comes from the combined quality of typography, proportions, surface finish, tonal separation, artwork, and interaction feedback—not exaggerated elevation, bevels, glassmorphism, or luminous edges.

| Level | Semantic Role | Purpose |
| --- | --- | --- |
| **1. Canvas** | `--color-canvas` | Deepest application backdrop |
| **2. Recessed** | `--color-surface-recessed` | Sidebar rail, inputs, search troughs, connected segmented tracks, sticky table headers |
| **3. Standard** | `--color-surface` | Intentional content embeds, data tables, settings/admin panels |
| **4. Raised** | `--color-surface-raised` | Active segmented options, hovered/selected interactive controls |
| **5. Floating** | `--color-surface-floating` | Genuinely detached surfaces: menus, popovers, dialogs, tooltips, floating selection bars, action sheets |

- Prefer whisper-quiet hairline borders (`--color-border-subtle`, `--color-divider`) over prominent outlines.
- Reserve stronger shadows (`--shadow-floating`) strictly for genuinely detached floating surfaces.
- **Selection, focus, and elevation are independent visual concepts:** never rely on elevation alone to indicate focus or selection.

### 4.2 Color & Semantic Roles
Components consume semantic tokens only—never hard-coded colors or raw palette scale numbers in component stylesheets.

- **Neutral & Accent:** `--color-text`, `--color-text-muted`, `--color-accent`, `--color-accent-hover`, `--color-accent-text`, `--color-tonal-bg`, `--color-tonal-hover`, `--color-tonal-border`. Supporting text in Blossom stays neutral-warm rather than tinted pink so metadata and operational tables remain effortless to read.
- **Operational status:** `--color-info`, `--color-success`, `--color-warning`, `--color-danger`, `--color-danger-solid`, `--color-danger-text`.
- **Consumption status** *(logically separate from operational status)*: `--color-status-planned`, `--color-status-active`, `--color-status-paused`, `--color-status-completed`, `--color-status-abandoned`.
- **WCAG 2.2 AA contrast targets:** `>= 4.5:1` for normal text and control labels; `>= 3.0:1` for large text, meaningful icons, and focus/boundary cues across every built-in theme.

### 4.3 Typography & Font Management
| Role | Token | Default Family | Intentional Use |
| --- | --- | --- | --- |
| **Application UI** | `--font-ui` | **Inter** *(fallback: Source Sans 3, system-ui)* | Navigation, controls, media card titles, synopses, metadata, tables, Settings & Administration headings |
| **Editorial Display** | `--font-display` | **Libre Baskerville** *(Regular 400)* | Selective editorial hierarchy: Home greeting, library/media page titles, editorial section headings, work detail titles |
| **Long-Form Reading** | `--font-reading` | **Literata** | Saved quotes, reading excerpts, reader typography defaults |
| **Technical / Tabular** | `--font-mono` | **IBM Plex Mono** | Identifiers, keyboard hints, technical hashes/paths (never all secondary metadata) |

- Do **not** apply bold display serif automatically to every `h1`, `h2`, or `h3`. Reserve Regular (`400`) display serif for intentional editorial hierarchy; use `--font-ui` (`600`) for operational headings, Disclosures, and widget subheadings.
- Use `font-variant-numeric: tabular-nums` on counts, durations, dates, percentages, and numeric table columns.
- Preserve the native self-hosted font manager ([docs/FONTS.md](./docs/FONTS.md)), vendored families (`Inter`, `Source Sans 3`, `Libre Baskerville`, `Literata`, `IBM Plex Mono`, `Atkinson Hyperlegible`, `OpenDyslexic`), user/instance uploads, accessibility overrides, and independent reader typography.

### 4.4 Functional Shapes & Radii
Shape reflects function; do not solve boxiness by turning every control into a pill.

| Role | Direction |
| --- | --- |
| Micro (`--radius-xs`) | Progress tracks, mini thumbnails, kbd chips |
| Small (`--radius-sm`) | Artwork covers, menu items, compact badges, nav items |
| Standard (`--radius-md`) | Buttons, inputs, connected segmented troughs, tables, embeds |
| Detached (`--radius-lg`) | Dialogs, floating selection bars, action sheets |
| Pill (`--radius-pill`) | Filter chips, status dots, switches, avatars only |

---

## 5. Interaction Design & Controls

### 5.1 Action Hierarchy
Use **one clear primary action** per task context and minimize unnecessary outlined rectangles:

| Tier | Visual Treatment | Use |
| --- | --- | --- |
| **Primary** | Accent-filled (`--color-accent` + `--color-accent-text`) | The single primary CTA (`Continue Reading`, `Play Album`, `Add Books`, `Save Changes`, `Accept`) |
| **Secondary (Tonal)** | Soft accent fill (`--color-tonal-bg`) | Key secondary actions (`Add to Shelf`, `Add to Queue`, `Wishlist`) |
| **Secondary (Neutral)** | Quiet surface with hairline edge | Infrequent standalone actions when tonal would compete |
| **Tertiary / Utility** | Borderless until hover/press (`subtle`) | Toolbar `Filter`/`Sort`, Grid Scale trigger, repeated table row actions, icon toggles, `Cancel`, ellipsis `…` overflow |
| **Destructive Trigger** | Quiet muted text (`dangerSubtle` / separated overflow item) | Initiates destructive workflows without visual dominance |
| **Destructive Confirm** | Solid high-contrast danger fill (`>= 4.5:1`) | Final confirmation inside `ConfirmDialog` only |

### 5.2 Control Craftsmanship & Required States
- Every interactive control must clearly differentiate `resting`, `hover`, `pressed`, `focused` (`outline: 2px solid var(--color-accent)`), `selected`, `disabled`, and `busy` states.
- **Connected recessed troughs:** Compact segmented controls (`Grid | List`, filter groups) live inside a connected recessed container with a sliding raised highlight rather than separate outlined boxes.
- **Ellipsis overflow over `More` boxes:** Use compact borderless ellipsis (`…`) triggers for overflow menus on detail pages, selection bars, and table rows.
- **Buttons vs. links & switches vs. checkboxes:** Buttons act; links navigate. Switches apply immediately; checkboxes represent selections or submitted form values. Search fields integrate a clear button.

---

## 6. Iconography & Semantic Conventions

**Solar** (`@solar-icons/react`) is Feylore's default general-purpose icon library, consumed through the shared icon abstraction (`src/web/components/icons/`).

The icon vocabulary is a **living reference**, not an exhaustive or immutable mapping. Developers may select appropriate Solar icons when their conventional meaning is clear.

- Prefer familiar, widely understood iconography over decorative or unconventional alternatives.
- Use consistent icons for equivalent actions across modules.
- Preserve meaningful distinctions between related actions—for example: **Favorite** vs. **Wishlist** vs. **Bookmark**, **Download** (action) vs. **Offline Availability** (local copy state), and **Save Changes** (committing edits) vs. **Save Media** (bookmarking/wishlisting).
- Use **Outline** as the default stylistic family, **Bold** where appropriate for active states, and **LineDuotone** selectively for navigation/header identity. These are preferences, not absolute restrictions.
- Use conventional directional and expansion symbols, such as outward-facing corner arrows for entering fullscreen and inward-facing corner arrows for exiting fullscreen.
- Provide accessible names and tooltips for icon-only controls, and ensure adequate touch targets. Pair unfamiliar or ambiguous icons with visible text.
- Extend or refine the shared icon vocabulary as production workflows evolve; new icon choices do not require amending this design contract unless they introduce a new design principle.

Recognizability, semantic clarity, accessibility, and consistency take precedence over strict adherence to a particular glyph or stylistic variant.

---

## 7. Component & Interaction Architecture

```text
Feylore Application (Modules · Home Widgets · Readers · Players)
└── Feylore Shared Component System (Controls · Media Presentation · Compositions)
    ├── React Aria Components & Hooks   → Accessibility, keyboard, focus, selection
    ├── Feylore Motion Registry         → Profiles, timing, lifecycle, bounded motion
    ├── Feylore Theme Registry          → Categorized tokens, depth, typography, fallback
    ├── Solar Icons & CSS Modules       → Living icon vocabulary & scoped styles
    └── Bounded Server Queries & Virtualization → Scalable large-library rendering
```

### Interaction References & Shared Primitives
- **Animate UI** is a primary interaction-design reference for Feylore's shared component system, with **Motion Primitives** complementing it for media discovery, scrolling shelves, statistics, and selected content transitions.
- **Prioritize shared production primitives**—not isolated demos—across:
  - Animated tab highlights and shared sliding selection backgrounds
  - Segmented controls, toggle groups, and quiet filter chips
  - Tactile button and icon-button press and toggle feedback
  - Checkbox, radio, switch, and slider interactions
  - Smooth accordion, collapsible, and automatic-height disclosure transitions
  - Dropdown menus, context menus, selects, comboboxes, popovers, and tooltips
  - Dialogs, drawers, mobile sheets, and toasts
  - Sidebar and mobile navigation transitions
  - Progress indicators, animated statistics, and avatar groups
  - Optional media hover previews and configurable continuous discovery shelves
- Adopt Animate UI's interaction behavior extensively **without** importing its visual identity wholesale or introducing competing styling/component frameworks unnecessarily. Always preserve React Aria accessibility, CSS Modules, semantic theme tokens, Solar iconography, the Motion Registry, and `Full` / `Reduced` / `Off` motion policies.
- Any direct adoption or adaptation of third-party primitives must verify licensing compatibility and individual primitive fit before inclusion (see [docs/UI-FOUNDATION-ROADMAP.md](./docs/UI-FOUNDATION-ROADMAP.md)).
- Do not introduce Tailwind, Radix Themes, Base UI, React Spectrum, or Storybook without an approved architectural decision.

---

## 8. Media Presentation & Grid Scale

- **Artwork first, frameless by default:** Media cards consist of artwork, a clean title, creator/context line, and discreet progress when relevant—not bordered rectangular cards.
- **Grid Scale (replacing Comfortable / Compact media-grid toggles):**
  - Media browsing grids expose a compact Solar icon-triggered **Grid Scale** control backed by Feylore's accessible `Slider` inside an adaptive `Popover` (or bottom sheet on narrow touch viewports).
  - Grid Scale smoothly adjusts artwork tile size and responsive column counts while preserving natural domain-appropriate aspect ratios (`2:3` for books/comics/movies/TV; `1:1` for albums/audiobooks/podcasts).
  - Grid Scale supports full keyboard and touch interaction, remains compatible with virtualized grids, hides automatically in **List** view, and persists per user and media module.
  - Operational tables (`DataTable`) retain separate row-density controls where appropriate.
- **Aligned baselines & heterogeneous artwork:** When mixed aspect ratios appear in one row (e.g., Home `Continue`), align covers along a shared bottom baseline. Every surface must work across light-paper jackets, dark sleeves, vivid illustrations, and calm missing-artwork fallbacks.
- **Continue vs. ordinary browsing:** Continue items display explicit resume cues (play/read affordance + locator/remaining time) distinct from passive browsing cards.
- **Domain-specific detail identity:** Books, Comics, Audiobooks, Podcasts, Music, Movies, TV, and TTRPG share primitives without sharing identical detail headers or body layouts (editorial Books, artwork-led/tracklist Albums without percentage bars, cinematic/episodic TV).
- **Selection & drag-and-drop:** Opening and selecting are separate interactions. Multi-selection surfaces a floating `SelectionBar` showing only actions valid for all selected items. Every drag-and-drop interaction must have an accessible keyboard/menu alternative.

---

## 9. Application Shell & Responsive Composition

- **Desktop shell:** Full-height recessed sidebar (collapsible to icon rail) paired with a seamless content header (global recessed search, global `+` add/import, notifications, account). No permanent global right rail; Home and Social may place contextual content in a secondary column at wide widths that flows naturally into the page as width narrows.
- **Navigation boundaries:** Global navigation reflects enabled modules and permissions without exposing database tables or module sub-filters globally. Focused experiences (Reader, Audio/Video Players) suppress chrome while preserving an obvious accessible exit.
- **Composition-driven responsive design:** Prefer CSS container queries alongside viewport breakpoints across Wide, Intermediate, and Narrow bands rather than shrinking desktop layouts:
  - **Wide:** Expanded recessed sidebar, full contextual columns, multi-column artwork rows, dense operational tables.
  - **Intermediate:** Collapsed icon sidebar rail, contextual columns flow cleanly into reading order, horizontal snap-scroll media strips.
  - **Narrow:** Full-width recessed search row, stacked greeting eyebrow (no date/title collision), centered mobile detail artwork, compact swipeable media strips with clear next-card peek, single-row horizontally scrollable underline tabs, bottom navigation with `>= 44px` touch targets, and grounded bottom sheets for dense menus/controls.

---

## 10. Page Archetypes & Density Tiers

Match typography recipe and information density to the user's task:

| Surface | Heading Recipe | Density & Presentation |
| --- | --- | --- |
| **Home & Discovery** | Editorial serif (`400`) | Artwork-led, frameless configurable widgets, calm hierarchy |
| **Library Browsing** | Editorial serif (`400`) | Artwork grid with Grid Scale slider or scannable list view |
| **Media Details** | Editorial serif (`400`) | Expressive artwork, structured metadata, underline tabs, domain-native body |
| **Tracks, Episodes, Chapters** | UI sans (`600`) | Compact, aligned horizontal rows with tabular durations |
| **Social & Clubs** | Editorial serif (`400`) | Human, hairline-separated conversational stream, avatar groups, frameless circle rail |
| **Calendar & Stats** | Editorial serif (`400`) / UI sans | Structured agenda/month views; hand-rolled semantic SVG charts (`tabular-nums`) |
| **Settings** | Editorial serif page title; UI sans sections | Calm, aligned rows on desktop, clear save semantics, no decorative per-toggle cards |
| **Administration** | Operational UI sans (`600`) | Dense, precise tables with separate table density, right-aligned numerics, quiet icon/overflow actions |
| **Reader & Players** | Content-owned | Immersive, minimal distraction; independent publication typography |

---

## 11. Widgets & Home Composition

Home is a **useful, user-configurable widget surface**—never a promotional banner or a grid of identically bordered boxes.

- **Frameless by default:** Widgets render without borders, card backgrounds, or passive hover lift outside explicit edit mode. Framing, drag handles, and resize controls appear only while editing.
- **No promotional filler:** Omit static motivational banners, taglines, and redundant descriptions. Quote widgets must display real saved user highlights/quotes with work provenance.
- **Stationary vs. discovery shelves:** Task-oriented widgets (`Continue`, ordered reading lists, club schedules, library browsing) remain **stationary**. Configurable slow-moving discovery shelves are opt-in for discovery widgets (recommendations, forgotten favorites, upcoming releases, community trends) and obey motion profiles.
- **Persistence:** Feylore owns the persisted layout contract independently of the underlying grid engine; disabling a module hides dependent widgets without destroying saved layouts.

---

## 12. Motion & Whimsy

All motion is governed by the application-owned **Motion Registry** (`src/web/motion/`).

### Three-Tier Motion Profiles
Administrators may configure the default profile for new users; individual users retain personal control; OS `prefers-reduced-motion: reduce` downgrades `Full` to `Reduced` while preserving explicit `Off`.

| Behavior | Full | Reduced | Off |
| --- | --- | --- | --- |
| Moving selection backgrounds (tabs, segmented, sidebar) | Smooth | Brief | Instant |
| Animated icon toggles | Full | Simplified | None |
| Dialog, sheet & panel transitions | Full | Brief fade | Instant |
| Opt-in continuous discovery shelves | Optional (pauses on hover, focus, offscreen, hidden tab & Pause button) | Stationary | Stationary |
| Artwork hover lift | Subtle on interactive artwork only | None | None |
| Animated statistics | Bounded, visible only | Static | Static |
| Decorative Blossom motion | Optional | None | None |
| Staggered entrances | Limited | None | None |
| Functional loading feedback | Animated | Simplified | Static alternative |

### Motion Boundaries & Performance Discipline
- **Animate visible or actively interacting elements only.** Pause continuous and ambient motion when leaving the viewport or when the browser tab becomes hidden.
- Prefer GPU-composited `transform` and `opacity` transitions; avoid repeated layout thrashing and permanent `will-change`.
- **Maintain compatibility with virtualized collections and large libraries:** never mount per-item animation observers across virtualized lists or animate entire library grids during filtering or scrolling.
- Never apply hover lift or scale transforms on outer layout-engine or virtualizer positioning wrappers; animate an inner content surface.
- **Avoid decorative excess:** no magnetic buttons, gratuitous ripples, persistent shimmer, exaggerated spring bounce, or universal hover elevation.

---

## 13. Interface States & Data Visualization

- **Loading:** Preserve layout with calm skeletons on initial loads; keep current content visible during background refresh; never leave stuck skeletons after errors.
- **Empty:** Distinguish an empty library from empty filtered results and provide actionable next steps.
- **Error:** Plain-language recovery without exposing stack traces, filesystem paths, or raw upstream payloads.
- **Offline & availability:** Clearly distinguish offline local availability, remote server availability, and metadata-only/wishlist records. Never report playback or download success before confirmation.
- **Stats:** Hand-rolled semantic SVG charts reusing semantic tokens, tabular numerals, non-color accessible labels, and zero fabricated zeros or decorative KPIs on ordinary library screens.

---

## 14. Accessibility & Internationalization

- **Accessibility (WCAG 2.2 AA design target):** Complete keyboard operability, logical tab order, visible focus independent of selection/elevation, semantic HTML + React Aria roles, `>= 4.5:1` text contrast, `>= 3.0:1` UI contrast, color never sole carrier of meaning, `inert`/`aria-hidden` on decorative or seamless-loop duplicates, and accessible alternatives for all drag-and-drop flows.
- **Internationalization:** English source strings organized by domain namespace (`en`, `en-GB`, `fr`, `de` structure); avoid concatenating translated sentence fragments; design for text expansion and locale-aware formatting; never expose internal IDs or WEM jargon in normal UX.

---

## 15. Design Acceptance & Anti-Patterns

### Acceptance Criteria
Review significant visual and interaction changes across:
1. All built-in themes (**Feylore Blossom**, **Feylore Dark**, **Feylore Light**).
2. Wide, Intermediate, and Narrow responsive widths with purposeful mobile compositions.
3. Populated, empty, loading, error, keyboard focus, destructive confirmation, and `Full` / `Reduced` / `Off` motion profiles.
4. Representative heterogeneous artwork (light, dark, illustrated, square, portrait, and missing-artwork fallbacks).

### Explicit Anti-Patterns
- Boxing every widget, section, or social entry in visible bordered cards.
- Static promotional banners, welcome taglines, or invented quotes on Home.
- Glassmorphism, exaggerated bevels, luminous neon edges, or giant decorative gradients.
- Turning every button or container into a pill instead of functional radii.
- Using `Comfortable / Compact` toggles for media artwork grids instead of **Grid Scale**.
- Applying bold display serif globally to operational headings, Disclosures, or admin tables.
- Placing loud solid red delete buttons directly on browse, detail, or table rows outside confirmation dialogs.
- Repeating boxed `More` or `Scan` rectangles on every row instead of quiet icons and ellipsis `…` menus.
- Auto-scrolling task shelves (`Continue`, library grids), lifting passive widget containers on hover, or animating whole virtualized grids during scroll/filter.

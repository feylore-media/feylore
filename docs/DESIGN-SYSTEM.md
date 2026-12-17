# Feylore Design System

## Purpose

This document defines Feylore's visual language, information architecture, interaction model, responsive behavior, and UX principles.

This is the authoritative visual, interaction and UI implementation guide. AGENTS.md governs engineering and execution discipline; feature specifications govern behavior. Existing component and token contracts remain authoritative until deliberately revised. Apply this guide to new work and approved redesigns, not as authorization to rewrite every screen.

The goal is consistency without forcing every media domain into the same visual structure.

## Current application architecture

Foundation waves 0–6 are established implementation work; domain waves are adoption and validation passes. Use the current shared architecture instead of treating historical implementation notes as pending redesign instructions:

- Accessible interaction uses React Aria Components and Hooks through Feylore's shared APIs. Keep working domain behavior unless an adoption has clear interaction parity, accessibility or maintenance benefit.
- Semantic Feylore tokens, theme/motion/widget registries, Solar icons, CSS Modules and native CSS remain the presentation contract.
- TanStack Query is the preferred incremental server-state layer. Use the shared router-owned QueryClient, account and permission-scoped keys, abort signals, bounded retention, explicit retry policy and targeted invalidation. Keep auth, playback, reader and widget-edit state outside its cache; preserve the existing API client and backend authorization.
- TanStack Virtual is adopted for existing rows and artwork grids (over 100 loaded items) where it preserves their interaction model. Virtualization never replaces bounded server pagination. Use React Aria collection virtualization when managed collection focus, selection, keyboard navigation or drag-and-drop semantics are needed.
- Large collection responses should be bounded at the API and database layer. Client virtualization does not make unbounded data loading safe.

The adoption status, known large-library gaps and historical checkpoints are maintained in [UI-1.0-RECONCILIATION.md](./UI-1.0-RECONCILIATION.md) and the owning backlog.

Current checkpoint: foundation waves 0–6 and the source-adoption passes A–E are substantially implemented. Do not reopen those waves or add a new foundation wave for routine adoption. Production-route, interaction, accessibility and representative-scale acceptance is a separate, still-open activity; see the [consolidated acceptance handoff](./UI-1.0-ACCEPTANCE.md). Implementation presence and component-gallery evidence do not establish application acceptance.

Feylore is a personal library and media experience. It should feel like a place for the user's collection rather than a generic SaaS dashboard or a clone of an existing media server.

When a design decision is ambiguous, prefer the option that:

1. Makes the user's content more prominent.
2. Reduces unnecessary interface chrome.
3. Preserves the distinction between different media types.
4. Makes common actions discoverable without making every action permanently visible.
5. Works naturally with keyboard, pointer, touch, and assistive technologies.
6. Can support large personal libraries without becoming visually overwhelming.

# 1. Product Character

Feylore is an **editorial, sophisticated library** application. The reference Feylore theme is dark-first; other themes may have different appearances while preserving the shared experience.

Feylore should feel:

- Personal
- Calm
- Content-first
- Editorial
- Sophisticated
- Tactile
- Discoverable
- Capable of handling large collections
- Respectful of the user's organization
- Capable of whimsical, atmospheric and expressive themes where appropriate

It should not feel:

- Corporate
- Like a generic SaaS or enterprise dashboard as the default product personality
- Like a generic CRUD application
- Like a Plex/Jellyfin clone
- Like a storefront
- Like a social-media feed
- Like an AI-generated dashboard

Avoiding a generic enterprise aesthetic does **not** prohibit sophisticated, information-dense operational interfaces. Tables, complex forms, comparative views, advanced collection interactions and customizable widget surfaces are appropriate where they improve usability. The design system must support both expressive library experiences and dense management interfaces without maintaining separate UI architectures.

The personality should primarily come from typography, spacing, artwork, composition, motion, decorative assets where appropriate, and carefully chosen details rather than excessive chrome or unconstrained theming.

**Visual references**

| Reference | Purpose |
| --- | --- |
| Approved Home mockup | Composition, hierarchy and library experience |
| Implemented Blossom login | Visual personality, atmosphere, decorative assets and motion |
| Existing functional screens | Behavior, data contracts and regression baselines |
| `/dev/ui` (development only) | Authoritative component, theme, motion and widget examples |

The Blossom login page is an implemented reference for atmospheric personality, including replaceable floral assets and falling leaves. Other themes may express different personalities through the same component, asset and motion contracts. Not every surface requires decorative foliage.

**Reference inspirations** (learn from, do not copy branding): [Are.na](https://www.are.na/), [StoryGraph](https://app.thestorygraph.com/), and [Letterboxd](https://letterboxd.com/). Study their restraint, adaptive controls, content-first layouts, and willingness to use different UI patterns for different tasks.

## 1.1 Adaptive Interaction Design

Consistency should come from the **design language**, not from forcing every interaction into the same component.

Choose the UI pattern based on the user's task and the amount of complexity involved:

| Task                    | Pattern                            |
| ----------------------- | ---------------------------------- |
| Sorting                 | Compact menu                       |
| Quick status change     | Inline control                     |
| Destructive action      | Overflow menu                      |
| Collection organization | Exposed controls where appropriate |
| Contextual action       | Hover or selection                 |
| Complex configuration   | Dialog                             |
| Secondary option        | Progressive disclosure             |

Do not force every interaction into cards, pills, large buttons, or modal dialogs merely for visual consistency. Controls should appear where the user expects them, contain only the complexity appropriate to the task, and adapt to what the user is currently doing.

## 1.2 Design Decision Checklist

Before designing a new screen or component, answer:

1. What is the user trying to accomplish?
2. What information is actually necessary at this point?
3. What is the most natural interaction for that task?
4. What should be visible immediately versus progressively disclosed?
5. Can hierarchy and spacing solve the problem instead of another container?
6. Can the content itself provide the visual richness?

Only then choose UI components. Do not default to a generic "modern UI" pattern.

## 1.3 Frontend design stack

UI 1.0 completes one Feylore-owned design system. Approved foundations:

| Responsibility | Technology | Direction |
| --- | --- | --- |
| Interactive primitives | React Aria Components | Established behavior foundation; adopt through Feylore-owned interfaces where they provide parity and value |
| Specialized interactions | React Aria hooks | Available through the React Aria dependency tree; use where appropriate |
| Color palettes | Radix Colors | Palette foundation for building theme values |
| Semantic color roles | Feylore tokens | Extend; themes never expose Radix step numbers |
| Icons | Solar | Retain |
| Component styling | Native CSS and CSS Modules | Retain |
| Component recipes | Feylore UI Kit | Complete |
| Typography | Fonts 1.0 | Retain |
| Motion | Feylore Motion Registry | Application-owned, declarative, native CSS preferred |
| Widget layout | React Grid Layout | Integrated for Home widget surfaces behind the Feylore layout contract |
| Widget definitions | Feylore Widget Registry | Application-owned contract and persistence |
| Server state | TanStack Query 5 with the existing API client | Installed and adopted incrementally through one router-owned QueryClient; Books, Audiobooks, Movies and TV browse/detail surfaces use account and permission-scoped keys, cancellation signals, bounded retention and targeted invalidation. Keep auth, playback, reader and widget-edit state outside the query cache. |
| Large collections | Bounded server queries plus TanStack Virtual where appropriate | Existing Books, Audiobooks, Movies and TV browse grids and selected audio rows virtualize only already-loaded collections over the shared threshold. Virtualization does not replace server filtering, pagination or backend query bounds; evaluate React Aria collection virtualization when managed keyboard navigation, selection or drag-and-drop is required. |
| Theme registry | Existing Feylore registry | Complete |
| Component gallery | `/dev/ui` | Expand; do not introduce Storybook |
| Dialog behavior | React Aria Components behind the Feylore Dialog API | Migrated from Radix Dialog; no Radix Dialog dependency remains |

Do **not** introduce Tailwind, Radix Themes, React Spectrum, Storybook, a second styled component library, or a new animation library without demonstrated need. Do not wrap every React Aria component merely for abstraction; own stable shared interfaces where they provide meaningful consistency.

React Aria owns interaction behavior, not Feylore's public design contract. Radix Colors supplies palettes, not semantic vocabulary. React Grid Layout handles positioning and resizing; Feylore owns the persisted layout format so the engine can be replaced without invalidating user configurations. Theme authors must not need to understand React Aria, Radix scale steps or React Grid Layout internals.

# 2. Information Architecture

Navigation reflects the current enabled modules, collection views and user permissions. Inspect the actual router and shell before changing navigation; the following are conceptual groups, not a mandatory sidebar inventory.

- Primary experiences: Home, Shelves, Universes and enabled media views.
- Secondary experiences: Activity, Downloads, Stats, Calendar and other approved personal or social destinations.
- Global functions: Search, Add/import, Profile and Settings.
- Administration is a separate permission-gated operational surface.

Photos remain deferred from V1. Do not introduce a destination merely because a feature has a database entity. Preserve deep links, browser navigation and shareable URL state where appropriate. Permission-filtered navigation never replaces backend authorization.

# 3. Shelves

Shelves are a first-class Feylore concept.

A Shelf is a user-defined organizational space that can contain items from multiple media domains.

A Shelf may contain:

- Books
- Audiobooks
- Music
- Movies
- TV
- Photos
- TTRPG material
- Other supported library entities

Shelves are not restricted to one media type. Basic shelves use explicit membership; advanced shelves use saved rules. Visibility is separate from edit permissions.

Shelves are not a generic metadata concept and should not be conflated with external collections, series, franchises, or universes.

A user should be able to add content to a Shelf through:

- Explicit Add to Shelf actions
- Drag and drop
- Multi-selection followed by Add to Shelf
- Contextual actions

Dragging content onto a Shelf is a meaningful interaction and should be supported wherever the interface permits it.

Shelves should remain useful for both small and very large libraries.

# 4. Universes

Universes provide a richer cross-domain view of related creative works.

A Universe may bring together related:

- Books
- Audiobooks
- Movies
- TV
- Music
- TTRPG content
- Other related creative works

Universes are not a replacement for the underlying media models.

A Universe does not replace the appropriate CreativeWork type.

Universes are a Feylore relationship and presentation concept.

For example, a Universe can provide a unified view of related books, audiobooks, movies, television adaptations, and TTRPG material while those underlying entities retain their own domain types and metadata.

Universe membership should therefore feel like a relationship/view rather than another generic folder hierarchy.

## Specialized shelf presentations

Treat Shelves as meaningful collection views rather than filesystem directories. Reuse shelf presentation, filtering, ordering and metadata capabilities when they meet a specialized library experience's needs.

Presentation does not establish a new media identity or ownership boundary. Do not duplicate content merely to display it in another context. Changes to Audiobook or TTRPG persistence require a separately approved architecture decision.

Keep the existing Universes terminology and contracts until an approved product decision changes them. Specialized shelf views may carry contextual metadata and custom ordering; presentation alone does not change Work identity.

# 5. Application Shell

The application shell should establish a stable Feylore environment while allowing content-focused experiences to take over the screen when appropriate.

The desktop shell should generally contain:

- Primary navigation
- Global header/actions
- Main content region

The default top-level header should provide:

- Current location/context
- Global search
- Add/import action
- Profile

The application should not permanently reserve large areas of the screen for secondary controls. No permanent right-hand rail in the core layout unless a specific feature genuinely requires one.

For UI 1.0, use the approved full-height desktop sidebar composition: place the brand with the sidebar and align the header with the content area. Preserve existing destinations, permission and module filtering, collapse behavior, search, add/import and account actions. The mockup's destination list and copy are illustrative.

Content should receive the majority of available space.

# 6. Sidebar

The sidebar is a navigation surface, not a permanent list of every available feature.

The sidebar should support expanded and collapsed states.

Expanded navigation should expose the primary destinations.

Collapsed navigation should use recognizable icons and tooltips/accessibility labels.

When a media module is selected, the interface may expose module-specific navigation or filters contextually.

The global sidebar should not become excessively tall simply because a module has many useful views.

For example, Books may expose contextual options such as:

- All
- Authors
- Series
- Recently Added
- Continue Reading
- Finished

Music may expose different options appropriate to music.

These module-specific options belong to the selected module and should not redefine the global navigation.

The navigation system should therefore distinguish:

Global navigation:

- Home
- Shelves
- Universes
- Media domains
- Activity
- Downloads
- Stats

Module navigation:

- Views
- Filters
- Domain-specific browsing modes

Contextual actions:

- Actions on selected content

# 7. Home

Home is a personalized starting point, not simply a statistics dashboard.

Home should prioritize things the user can meaningfully act on now.

Potential sections include:

- Continue Reading
- Continue Listening
- Continue Watching
- Recently Added
- Recommendations
- Recently Finished
- Activity
- Personalized suggestions

Recommendations should receive meaningful visual emphasis.

Recommendations should not be indistinguishable from ordinary library shelves.

Progress should also be prominent where it is useful.

For example:

- A book may show reading progress.
- An audiobook may show listening progress.
- A movie may show watch progress.
- A TV episode may show episode progress.
- Music may emphasize recently played/history rather than treating an album as a percentage-complete work.

Home should be configurable over time, but the default experience should provide useful content without requiring the user to construct a dashboard.

At sufficient width Home may place real, available contextual content such as activity and upcoming events in a secondary column. This is Home composition, not a permanent global rail. At narrower widths the column flows into the page in a useful reading order; empty sections need not reserve space. Fictional titles, quotes and decorative illustrations in the reference are not required content.

# 8. Activity

Activity communicates meaningful changes and events involving the user's library.

Examples include:

- A user finished a book.
- A user rated a book.
- A new item was added.
- A download completed.
- Metadata was updated.
- A user completed a movie or episode.

Activity should feel personal and contextual rather than like an administrative event log.

Where appropriate, activity can become a recommendation signal.

For example:

"Macy finished this book and gave it 5 stars."

The interface should distinguish meaningful activity from low-value technical events.

# 9. Recommendations

Recommendations are a first-class Home experience.

They should be visually highlighted and clearly distinguished from ordinary browsing results.

Recommendations may be based on:

- User activity
- Ratings
- Finished works
- Reading/listening/watching history
- Shelves
- Universes
- Related creative works
- Other recommendation signals

Recommendations must not obscure why something is being suggested when a reason can be provided.

Useful explanations include:

- Because you liked...
- From your Shelf...
- Related to...
- You recently finished...
- From this Universe...

Recommendations should never be allowed to overwhelm the user's actual library.

# 10. Content Cards and Lists

Cards are a tool, not the default representation for everything.

Use grids when artwork and visual browsing are important.

Use lists when metadata density and scanning are more important.

Use tables only where structured comparison genuinely benefits the user.

Do not force:

- Books
- Music
- Movies
- TV
- Photos
- TTRPG content

into an identical card design.

The presentation should reflect the content.

Use artwork-led grids and readable list views. Keep filters, search, sorting and view controls consistent across domains while allowing meaningful domain-specific differences.

Use stable artwork aspect ratios appropriate to the content: book covers, square albums and video artwork need not share one shape. Preserve item identity and meaningful text when artwork is missing.

Paginate or virtualize large collections as appropriate. Do not fetch an entire library merely to render a grid. Preserve filters and scroll position where practical.

Artwork, title, creator, and meaningful metadata should generally receive visual priority.

Progress should be visible but should not dominate the artwork.

# 11. Selection

Opening and selecting content are distinct interactions.

Opening a title enters its detail or playback/reading experience.

Selecting content creates a temporary selection state without necessarily navigating away.

Selection should support:

- Single selection
- Multi-selection
- Keyboard selection
- Pointer selection
- Touch selection
- Contextual actions
- Drag and drop

Selection should not require permanent checkboxes across the entire interface.

Selection affordances may appear when:

- The user enters selection mode.
- The user invokes a selection action.
- The user begins a multi-select interaction.
- The platform requires an appropriate touch affordance.

Once selection exists, the interface should expose a contextual action bar.

# 12. Contextual Actions

Actions should be contextual to the current selection.

A single selected book might expose:

- Add to Shelf
- Remove from Shelf
- Download
- Mark Read
- Favorite
- Rate
- Edit Metadata
- Hide
- More

A multi-selection should expose only actions applicable to all selected items.

The UI must not expose an action that cannot meaningfully operate on the current selection.

Bulk operations should be implemented as actual bulk operations rather than simply issuing an uncontrolled sequence of independent requests.

Long-running bulk operations should communicate progress and completion.

# 13. Drag and Drop

Drag and drop is a meaningful organizational interaction.

The primary V1 use case is dragging content onto a Shelf.

The interface should provide clear visual feedback for:

- Valid drop targets
- Invalid drop targets
- Current dragged item
- Resulting action

Drag and drop must not be the only way to perform an operation.

Every important drag-and-drop operation must have an accessible alternative such as:

- Add to Shelf
- Move
- Assign
- Context menu action

Touch devices may use alternate interaction patterns rather than attempting to reproduce desktop drag and drop exactly.

# 14. Detail Pages

A title detail page should provide the information and actions necessary to understand and interact with a creative work.

The detail experience may include:

- Artwork
- Title
- Creators
- Description
- Metadata
- Relationships
- Series
- Universe
- Shelves
- Progress
- Available representations
- Download actions
- Playback/reading actions
- Recommendations
- User rating
- User state

The exact composition depends on the media domain.

Lead with artwork, identity, meaningful metadata and the primary user action. Secondary actions should remain discoverable without competing with reading, listening or watching.

Use tabs or sections for genuinely distinct content such as overview, metadata, journal and statistics where supported. Do not render empty or unimplemented tabs merely to match a mockup.

Show relationships and series in their appropriate context. Avoid presenting external metadata as owned content or a nonexistent representation as playable.

Do not treat every title as merely a database record with an identical metadata form.

Creative works should feel like content, not CRUD entities.

# 15. Focused Experiences

Certain experiences should temporarily suppress normal application chrome.

Examples:

- EPUB reader
- Audiobook player
- Video player
- Full-screen photo viewer
- Other immersive experiences

These experiences may hide or greatly reduce:

- Sidebar
- Global header
- Secondary navigation
- Nonessential controls

The content experience owns the screen.

Reading and playback are primary experiences, not generic detail-page widgets.

Keep reader controls unobtrusive and accessible. Respect typography, progress, annotations, bookmarks and offline behavior. Do not conflate EPUB Media Overlays, TTS and audiobook playback.

Audio controls should support the existing queue, seek, progress and resume contracts. Video controls should accommodate the video experience rather than force identical audio UI. Preserve playback across navigation where supported.

Do not show a successful download, playback or synchronization state before the underlying operation confirms it. Distinguish local availability, remote availability and metadata-only records.

This state should be reversible through an obvious and accessible exit/back action.

"Focused" or "locked" means that normal navigation is intentionally suppressed. It does not mean that the user is trapped or that navigation becomes impossible.

# 16. Reader

The ebook reader is an immersive experience.

The reader should prioritize:

- Text
- Reading position
- Legibility
- Navigation
- Accessibility

Reader controls should be discoverable without permanently occupying large areas of the screen.

The reader should support the EPUB architecture defined by the Books module, including:

- Reflowable EPUB
- Fixed-layout EPUB
- EPUB navigation
- Reading order
- Media Overlays
- Read-aloud
- Reading progress
- Bookmarks
- Annotations
- Offline reading

The reader should use the chosen EPUB rendering foundation rather than implementing a second independent EPUB rendering system in the UI.

# 17. Reading and Playback Progress

Progress is user state, not metadata.

Progress must be associated with the user's relationship to a representation.

Progress should not be reduced to a single percentage.

For EPUB, progress should preserve a standards-compatible locator, including EPUB CFI where appropriate, together with useful progression and contextual location information.

For audiobooks, progress should use temporal position.

For video, progress should use temporal position and relevant media context.

For other media, use the appropriate domain-specific locator.

The underlying progress system should be representation-independent so that different clients can synchronize through Feylore.

# 18. Cross-Client Synchronization

Progress synchronization should be enabled by default and may be disabled by the user.

The canonical progress state belongs to Feylore.

Supported clients may include:

- Feylore Web Reader
- Feylore device/mobile clients
- KOReader integrations
- Other compatible reading clients

The synchronization system must not depend on a particular reader implementation.

EPUB locations should preserve EPUB CFI where available and use a broader locator model so that the same progress system can support other media.

Audiobook progress should synchronize independently using temporal positions.

Where Feylore can establish a sufficiently reliable mapping between an EPUB and an audiobook representing the same creative work, progress may be synchronized across those representations.

The system must not assume that equal percentage progress means equivalent content.

Media Overlays provide a particularly strong synchronization mechanism because the publication explicitly defines relationships between text and audio.

# 19. Search

Search is global.

It should be accessible from the primary application header and should search across relevant Feylore entities.

Depending on the module, search may include:

- Creative works
- Authors
- Creators
- Narrators
- Artists
- Albums
- Tracks
- Movies
- TV shows
- Episodes
- Universes
- Shelves

Search results should preserve media context rather than presenting an undifferentiated database search.

Search should support progressive refinement through appropriate filters and facets.

# 20. Add / Import

The global `+` action is the primary creation/import affordance.

It may provide:

- Import files
- Add media
- Create Shelf
- Other contextually valid creation actions

The menu should adapt to the current location when appropriate.

The `+` action should not become an enormous administrative command palette.

Import and processing operations should provide clear state:

- Queued
- Processing
- Completed
- Failed

# 21. Downloads

Downloads are a first-class application concern.

The Downloads destination should communicate:

- Active downloads
- Queued downloads
- Completed downloads
- Failed downloads
- Offline availability

Downloads should not be confused with the representation itself.

A downloaded representation remains the same library/media representation; download state describes the user's local availability of it.

# 22. Stats

Stats provide optional analytical views of the user's activity.

Stats should remain secondary to content and activity.

Examples include:

- Books read
- Listening time
- Watch time
- Recently completed works
- Activity over time
- Media distribution

Stats should be useful without turning Home into an analytics dashboard.

Every statistic should describe meaningful library or user activity. Use existing semantic chart tokens and consistent formatting. Provide accessible labels and explanations for unfamiliar metrics.

Do not add decorative KPIs to ordinary library pages. Respect privacy and authorization before displaying personal activity or aggregates. Missing data must not be represented as a measured zero unless that is semantically correct.

Do not invent metrics simply because they are easy to calculate.

# 23. Responsive Design

Desktop and mobile should share the same information architecture but need not share identical interaction patterns.

Desktop may use:

- Expanded sidebar
- Collapsed sidebar
- Hover states
- Drag and drop
- Keyboard shortcuts
- Dense multi-column layouts

Mobile may use:

- Compact navigation
- Bottom navigation where appropriate
- Touch selection
- Long press
- Swipe gestures
- Full-screen content experiences

Do not simply shrink the desktop layout.

The interaction model should be intentionally designed for each input environment.

Retain the existing mobile navigation until a dedicated responsive design pass establishes and verifies a replacement. Do not infer mobile behavior or fixed pixel dimensions from the desktop reference.

# 24. Accessibility

Accessibility is a foundational requirement. WCAG 2.2 AA is the design target, not a claim of audited compliance. Test text resizing, visible focus, logical tab order and accessible names. Announce important asynchronous changes without excessive live-region noise.

The interface must support:

- Keyboard navigation
- Visible focus
- Screen readers
- Accessible names
- Appropriate semantic HTML
- Sufficient contrast
- Reduced motion
- Increased text size
- Touch targets appropriate to the platform

Color must never be the sole carrier of meaning.

Drag and drop must always have an accessible alternative.

Selection must be accessible without requiring a pointer.

Focused experiences must retain accessible navigation and an obvious exit mechanism.

# 25. Motion

Motion is a first-class design system capability alongside color, typography, iconography and interaction. Feylore supports functional, interactive, transitional, celebratory and decorative motion through an application-owned, declarative **Motion Registry**.

Motion should communicate:

- State changes
- Navigation
- Continuity
- Hierarchy
- Spatial relationships
- Atmosphere and personality where appropriate
- Layout continuity for widget surfaces (move, resize, add, remove, edit-mode affordances)

Intentional decorative and celebratory motion is permitted when it is optional, bounded, theme-selectable through registered effects, and respectful of accessibility policy. Motion must not exist as unconstrained decoration, obstruct controls, delay essential interaction, or leave exiting content inaccessible.

## Motion registry ownership

The application owns registered effects, triggers, decorative slots, keyframes, rendering and resource limits. Themes may select registered effects and supply validated, bounded parameters. Themes may **not** supply executable animation code, arbitrary CSS, unrestricted keyframes, DOM manipulation, plugin-defined arbitrary triggers, or event handlers.

The current versioned registry (`src/web/motion/registry.ts`) supports `lift`, `pop`, `press`, `glow`, `reveal`, and `falling-particles`, with bounded preset parameters and registered decorative slots. Add effects or parameters only for demonstrated reusable needs; keep the application implementation declarative and motion on inner content surfaces.

Prefer native CSS (`transform` and `opacity`). Do not introduce an animation library without demonstrated need. The Blossom login falling-leaves implementation is the first consumer to generalize into the registry while preserving visual quality.

## Transform layering

Layout engines (including React Grid Layout) and virtualized collections may use transforms for positioning. Apply Feylore motion on an inner surface:

```text
Positioning container   ← layout / virtualization owns
└── Motion surface      ← Feylore motion owns
    └── Content         ← domain or widget owns
```

Do not apply hover, tilt or scale transforms on the same element that the layout engine positions.

## Accessibility, security and performance

Decorative motion follows the instance policy, a personal preference that can only reduce motion, and the operating system's reduced-motion preference. The most restrictive setting wins. Use the shared `.decorative-motion` class and `--motion-duration-fast` / `--motion-duration-normal` tokens for decorative transitions. Do not apply this policy to functional loading or progress indicators; provide static or otherwise accessible alternatives when reduced motion is requested.

Additional boundaries:

- Prefer transform and opacity; bound simultaneous effects; do not animate offscreen items.
- Pause ambient effects in hidden tabs; do not mount disabled decorative effects.
- Avoid blanket `will-change`.
- Validate local decorative assets and decoded dimensions; do not treat `.svg` as safe by extension alone.
- No automatic external asset requests for theme decoration.
- Decorative layers must not intercept input.
- Invalid or incompatible motion definitions require explicit diagnostics and deterministic fallback — do not silently discard incompatible definitions.
- Reader and player transitions remain subtle enough not to interfere with content.

# 26. Visual Language

Feylore should prioritize:

- Typography
- Spacing
- Artwork
- Composition
- Alignment
- Subtle separation
- Clear hierarchy
- Dividers and tonal surface changes

Avoid overuse of:

- Cards
- Shadows
- Pills
- Rounded containers
- Gradients
- Decorative statistics
- Excessive badges
- Excessive borders
- Glassmorphism
- Floating panels
- Giant gradients
- Decorative boxes around every piece of information
- Saturated neon purple or excessive pink
- Fantasy or game UI chrome

The interface should feel cohesive without making every element look like a separate floating object. Let media artwork and content provide much of the visual richness.

# 27. Icons

Feylore uses **[Solar Icons](https://solar-icons.vercel.app/)** (`@solar-icons/react`) as the sole general-purpose interface icon library. Do not add Lucide, Heroicons, react-icons, or other icon packages.

Implementation: `src/web/components/icons/` — `Icon` wrapper, `NavIcon`, `ShelfIcon`, registries, and UI affordance helpers. Import Solar glyphs only through these registries, not ad-hoc across the app.

## Variants

| Variant      | Solar weight  | Use                                                                                           |
| ------------ | ------------- | --------------------------------------------------------------------------------------------- |
| Outline      | `Outline`     | Default UI actions: add, close, drag, back, inactive nav, toolbar controls                    |
| Line duotone | `LineDuotone` | Selective identity: active sidebar nav, selected shelf icons, shelf/media identity in headers |

Two-tone is **restrained**, not decorative. Most icons stay single-color outline. Do not use duotone for every control or list row.

## Color tokens

Icon components are **theme- and mode-agnostic**. Theme definitions provide palette values through semantic tokens; components do not hard-code theme colors in TSX or module CSS.

| Token                             | Role                                      |
| --------------------------------- | ----------------------------------------- |
| `--color-icon`                    | Default icon color (typically muted text) |
| `--color-icon-identity`           | Duotone primary identity color            |
| `--color-icon-identity-secondary` | Duotone secondary identity color          |

The current Feylore dark (`:root`) and light (`[data-theme="light"]`) appearances map the same icon roles to independently tuned values. Other themes may choose different identity colors.

## Attribution

The Solar icon pack by [480 Design](https://www.figma.com/community/file/1166831539721848736) is licensed under CC BY 4.0. See `LICENSE-THIRD-PARTY`.

# 28. Theme Architecture

Separate three layers: the **application design system** owns component structure, navigation, composition, interactions, accessibility and responsive behavior; the **theme contract** defines semantic customization points, inheritance, compatibility, validation and fallback; **individual themes** supply an aesthetic through that contract. Structural spacing and breakpoints remain shared unless an explicit customization point is established. Themes must not need parallel layouts or components.

## Modes and themes

- Today the application supports light, dark and system appearance preferences within one theme. The reference Feylore theme is dark-first; its light appearance is independently designed, not a color inversion.
- The intended ecosystem includes approximately ten built-in themes and additional plugin-provided themes. Theme identity is separate from appearance mode; light, dark and theme-specific modes must be representable without assuming every theme supports every mode. UI 1.0 establishes the foundation, not all themes or a plugin distribution system.
- Theme marketplaces, arbitrary user CSS, executable theme packages and a theme editor require separate approval.

## Semantic tokens vs theme values

Separate **semantic tokens** (role names) from **theme-specific values** (hex/rgb):

| Token                             | Role                                |
| --------------------------------- | ----------------------------------- |
| `--color-paper`                   | Deepest app background              |
| `--color-surface`                 | Primary UI surfaces                 |
| `--color-surface-muted`           | Hover, secondary regions            |
| `--color-surface-raised`          | Menus, raised rows                  |
| `--color-text`                    | Primary text                        |
| `--color-text-muted`              | Secondary text, metadata            |
| `--color-border`                  | Structural borders                  |
| `--color-divider`                 | Hairline separation                 |
| `--color-accent`                  | Primary interactive emphasis        |
| `--color-accent-muted`            | Secondary emphasis                  |
| `--color-accent-subtle`           | Low-opacity focus/hover backgrounds |
| `--color-icon`                    | Default icon stroke/fill            |
| `--color-icon-identity`           | Duotone primary identity color      |
| `--color-icon-identity-secondary` | Duotone secondary identity color    |
| `--color-danger`                  | Destructive/error                   |

### Semantic color families (UI 1.0 extension)

The implemented semantic role families and CSS custom property names are defined by `tokens.css` and the theme registry allowlist. Themes map values to these roles, not to Radix step numbers. Extend the contract only for a demonstrated reusable role and update registry validation and theme fallbacks together.

| Family | Roles |
| --- | --- |
| Neutral | Backgrounds, borders, muted text |
| Accent | Primary actions, navigation, focus |
| Information | Informational messages |
| Success | Successful operations |
| Warning | Attention, recoverable issues |
| Danger | Errors, destructive actions |
| Planned | Intended consumption |
| Active | Current consumption |
| Paused | Suspended consumption |
| Completed | Finished consumption |
| Abandoned | Discontinued consumption |

Keep operational success and media completion logically separate, even when both default to green. A theme may make completed books gold without changing successful administrative operations.

Radix Colors provides twelve-step palette foundations for building and extending theme values. Do not replace the approved warm rose-plum Feylore aesthetic with a raw Radix Plum paste. Themes retain control over actual colors. Theme authors need not supply every Radix shade; they inherit a compatible base and override roles. Radix Colors is a palette foundation — not a required custom build-time generation system and not a public theme-author API.

Implementation: `src/web/styles/tokens.css` (contract, non-color defaults) and `src/web/styles/themes/feylore.css` (default theme values). Components consume semantic tokens only — never hard-coded colors in module CSS.

`--color-ink` and `--color-ink-muted` are deprecated aliases for `--color-text` and `--color-text-muted`.

## Token discipline

Use a small semantic vocabulary. Add tokens for demonstrated reusable roles, not isolated shades or individual components. The UI 1.0 foundation established semantic roles for backgrounds and surfaces; text; accents; borders and dividers; interaction states; operational and consumption status; typography; radii and elevation; artwork; progress; overlays; motion; and reader/player surfaces. Existing tokens or documented compositions may satisfy a role; each need not require a new token. Adoption reviews should identify actual missing roles, verify focus and state distinction, and check contrast before proposing token changes.

## Default Feylore palette

For the **reference Feylore theme**, the approved mockup is the visual target: warm plum and rose-black backgrounds, subdued rose-plum tinted surfaces and borders, blush text and restrained pink accents. Use lighter editorial hierarchy, aligned content, restrained borders and refined panel radii; preserve readable contrast and artwork prominence. These choices do not constrain other themes to plum, rose, serif headings or identical radii. Fictional content, decorative illustrations and screenshot dimensions are illustrative.

Shadows (`--shadow-md`) are exception-only; prefer dividers and tonal surfaces.

Reader themes may have additional controls appropriate to reading.

## Data visualization (Stats)

Stats charts (see `docs/STATS.md`) are hand-rolled SVG with no chart dependency.
They reuse the existing semantic tokens — no data-viz-specific color tokens are
added, per token discipline above:

| Role                                       | Token                            |
| ------------------------------------------ | -------------------------------- |
| Primary series (completions, heat density) | `--color-accent`, used sparingly |
| Secondary series (plays)                   | `--color-accent-muted`           |
| Axes, tick labels, captions                | `--color-text-muted`             |
| Gridlines, cell outlines                   | `--color-divider`                |

Rules: quiet grids; data-first titles instead of decorations; tabular numerals
(`font-variant-numeric: tabular-nums`) for all axes and counts; month/heat
labels never rely on color alone (every mark carries a text label, `<title>`,
or `aria-label`); no animation, so `prefers-reduced-motion` is safe by
construction. Native `<meter>` is preferred for single-series distributions
(ratings, genres, release years) for built-in accessibility.

## Future extensibility

Built-in and future plugin-provided themes should use the same declarative, versioned contract. A definition needs a stable namespaced identity, display metadata, contract version, supported appearances and token values. Define required roles and optional roles with inheritance from a known compatible base; validate effective resolved values and fall back per token to that base. Reject invalid values and incompatible contract versions, and recover a missing or removed selection to a safe built-in theme and appearance. Never silently interpret an incompatible definition as compatible. Exact schema, allowable value grammar, version migration, plugin packaging and upgrade policy require a separate implementation decision.

Resolve theme selection in order: personal choice, instance default, application default. Persist personal choices server-side and cache locally for startup; appearance preference remains separate from theme identity. Per-appearance persistence details and recovery UX require implementation design. Require accessibility and contrast validation for built-in themes and report diagnostics for third-party themes, including focus and disabled states; retain non-color state cues. Validate and bound untrusted third-party definitions before use: allowlisted declarative values and supported assets only, with no arbitrary JavaScript, unrestricted CSS, automatic external font requests or injection as an ordinary theme mechanism. Plugin execution, distribution, trust and permissions are separate decisions.

### Current implementation status

`tokens.css` supplies non-color defaults; `themes/feylore.css` defines the reference dark/light palette. `src/web/theme/registry.ts` implements a versioned theme registry (`THEME_CONTRACT_VERSION`), allowlisted declarative token overrides, identity resolution (personal → instance → application default), invalid-value stripping with diagnostics, and a development-only monochrome alternate. Appearance preference (light/dark/system) remains separate from theme identity and is applied through `ThemeProvider` / `useTheme` / `ThemeSync`. User and instance selections persist through existing preference and application configuration JSON. Reader preferences remain separate from application theme choices.

Still incomplete relative to the full contract: expanded semantic/status/motion token allowlist coverage, inheritance of optional roles from a compatible base with deterministic fallback diagnostics, contrast validation tooling, approximately ten built-in themes, administrator theme installation, and plugin packaging. Themes may customize colors, supported typography, radius, elevation, branding assets, registered motion presets and explicitly supported component appearance options. Themes must not override application behavior, permissions, navigation logic, accessibility requirements, widget data access, layout engine internals or arbitrary React components. Invalid or incompatible definitions require explicit diagnostics and deterministic fallback — do not silently treat incompatible definitions as compatible.

# 29. Component Philosophy and Shared UI Kit

Shared components should represent genuinely shared interactions.

Examples of good shared components:

- Navigation
- Search
- Selection toolbar
- Progress indicators
- Context menus
- Download indicators
- Dialogs
- Toasts/notifications
- Artwork containers
- Metadata rows

Do not create a universal component merely to eliminate visual variation.

A Book card, Album card, Movie card, and TTRPG item may share implementation primitives while having different visual compositions.

Consistency means consistent behavior, design language, and principles — not identical components or presentation for every task.

## Shared primitives

Build a small internal kit incrementally from demonstrated reuse. Inspect existing components before creating new ones. Do not build a second component library alongside the first.

| Primitive                     | Responsibility                                                      |
| ----------------------------- | ------------------------------------------------------------------- |
| Button / IconButton           | Action hierarchy, disabled and pending states, accessible names     |
| Input / Textarea / Select     | Labels, validation, descriptions and consistent sizing              |
| Checkbox / Radio / Switch     | Distinct selection and immediate-setting semantics                  |
| Dialog / Confirmation         | Focus management, dismissal and destructive-action confirmation     |
| Popover / Menu                | Contextual actions and anchored content                             |
| Tabs                          | Related views with consistent navigation and keyboard behavior      |
| Tooltip                       | Supplemental labels, never the sole source of essential information |
| Badge                         | Compact status or classification when meaningful                    |
| Status indicator              | Icon, dot or short state label                                      |
| Status selector               | Editable user consumption or operational state                      |
| Tag                           | Genre, metadata or classification                                   |
| Filter chip                   | Active, removable filter                                            |
| Counter                       | Numeric quantity                                                    |
| Progress                      | Determinate or indeterminate progress with accessible labels        |
| Availability indicator        | Physical, digital, offline or unavailable                           |
| Presence indicator            | User or service availability                                        |
| Empty / Error / Loading state | Consistent recovery and feedback                                    |
| Media artwork                 | Aspect ratio, fallback, loading and image behavior                  |
| Media grid / list             | Reusable collection presentation and density controls               |
| Page header / Section header  | Title, context and action hierarchy                                 |

Indicator variants include Soft, Solid, Outline and Dot. Domain-owned mappings choose labels, icons and semantic roles; not every state needs a colored pill. Prefer inexpensive HTML and CSS for passive badges and indicators.

### Advanced collection and form responsibilities

Establish advanced patterns so features do not independently invent tables, editors and management interfaces. These are responsibilities, not a mandate for one new React component per row. Prefer satisfying them with existing pieces.

| Family | Shared capabilities |
| --- | --- |
| DataTable | Sorting, resizing, column visibility, selection, sticky headers |
| CollectionGrid | Artwork, selection, density, virtualization |
| CollectionList | Dense browsing, keyboard navigation, contextual actions |
| CollectionTree | Hierarchy, expansion, selection, reordering |
| Pagination | Numbered server-side page navigation, bounded summary, page-size selector, keyboard/ARIA current-page state |
| CoverStack | Bounded fanned/stacked cover artwork (1–5 covers) for Series, Genres, and collection cards with reduced-motion fallback |
| FormField | Labels, validation, descriptions, errors |
| FormSection | Grouping, conditional fields, progressive disclosure |
| RepeatableField | Editable lists, adding/removing/reordering entries |
| ComparisonView | Side-by-side values, differences, source selection |
| PropertyEditor | Structured metadata and configuration editing |
| BulkActionBar | Selection-aware actions and operation feedback |
| StepList | Ordered processing stages and configuration |
| SplitView | Collection browsing alongside contextual detail |
| Disclosure | Expandable rows, sections and advanced options |
| MotionSurface | Registered interaction effects |
| DecorativeSlot | Bounded theme-controlled decorative presentation |
| WidgetSurface | Editing mode, responsive layouts, persistence, visibility, reset |
| WidgetContainer | Theme-aware chrome around a registered widget instance |

Processing presets, metadata management and duplicate resolution retain their own business logic. The UI kit provides building blocks, not a universal workflow engine. Accessible data tables are a core advanced UI requirement for administration, metadata and similar surfaces.

### Widget surfaces

Separate the layout engine, widget registry and widgets. Home, Statistics and future dashboards consume a shared **Widget Surface** (editing mode, responsive layouts, persistence, visibility, reset). React Grid Layout is integrated as the Home positioning engine behind the Feylore contract. The application owns the persisted layout format (`FeyloreSurfaceLayout` / `homeLayout` in user preferences). Persistence rules: atomic key-scoped `settings_json` writes; account-scoped browser cache and migration markers; create-only local→server migration only when server storage is `absent`; incompatible stored layouts preserved until explicit save/reset; browser cache treated as best-effort and never as the source of truth for acknowledged server operations. Appearance preferences follow the same ownership split as Home layouts: **account** (theme preference, visual theme id), **instance** (unauthenticated defaults), **device** (OS color scheme and reduced-motion). Do not expose React Grid Layout internals as the permanent Feylore contract.

Each widget definition declares capabilities (supported surfaces, sizes, resizable/movable, module requirements, configuration schema). Instances store configuration and layout independently so multiple differently configured widgets of the same type are allowed. Disabling a module makes a widget unavailable without destroying saved configuration.

Editing is an explicit mode. Normal interactions must not accidentally reposition widgets. Starting responsive column counts (wide/standard desktop 12, tablet 6, mobile 2, narrow 1) are provisional. Prefer container queries so widgets respond to their own width. No arbitrary overlapping widgets or absolute positioning for V1.

UI 1.0 owns the shared foundation (layout engine integration, registry contract, container, editing/persistence, configuration primitives, theme/motion integration, accessibility and resource limits, representative native widgets). Individual statistics, social, calendar, goals and wishlist widgets remain feature-owned. Theme authors may influence appearance and registered motion, not permissions, data access or arbitrary layout behavior. Third-party executable widgets are out of scope for ordinary themes (V2 / separate contract).

These names describe responsibilities, not mandated new component names or a requirement to implement all primitives immediately.

Components should expose meaningful variants and native attributes, not arbitrary styling switches. Keep domain-specific composition outside generic primitives. Do not move business logic into the UI kit.

## Interaction contracts

Use one clear primary action per task context. Secondary and destructive actions should have appropriate hierarchy.

- Buttons perform actions; links navigate.
- Use switches for immediate binary settings and checkboxes for selections or submitted form values.
- Provide clear pending, success, failure and disabled states.
- Prevent accidental duplicate submissions without hiding errors.
- Preserve entered form values after recoverable failures.
- Explain unavailable actions when the reason matters.
- Use optimistic updates only when rollback and error handling are reliable.

Dialogs are for focused decisions, not an alternative to normal page navigation. Manage focus, support Escape where appropriate and restore focus to the initiating control.

# 30. Loading, Empty, Error, and Offline States

Loading, empty, error, and offline states are designed experiences.

They should communicate:

- What is happening
- What the user can do
- Whether the state is temporary
- Whether data is unavailable
- Whether retrying is appropriate

Do not leave large blank areas while data loads without meaningful feedback.

Empty states should explain what the user can do next.

Errors should be understandable and should not expose internal implementation details.

Offline states should clearly communicate which content remains available locally.

Distinguish initial loading, background refresh, empty results, missing permissions and actual errors.

Use skeletons when they preserve layout and communicate loading. Avoid indefinite skeletons for failed requests. Keep existing content visible during background refresh when safe.

An empty library is not the same as a filtered search with no results. Offer an appropriate next action, such as importing media, clearing filters or retrying a failed request.

Do not expose raw stack traces, filesystem paths, credentials or sensitive upstream errors in user-facing messages.

# 31. Personalization

Feylore should feel personal without requiring extensive configuration.

Personalization may include:

- Home recommendations
- Continue sections
- Activity
- Shelves
- Reading preferences
- Playback preferences
- Theme
- Layout preferences

The system should establish sensible defaults before asking users to customize everything.

# 32. Design Decision Rule

Apply the **Design Decision Checklist** (§1.2) before adding new UI. When choosing between two viable designs, prefer:

1. The simpler interaction.
2. The content-focused layout.
3. The design that scales to large libraries.
4. The design that works across input methods.
5. The design that preserves domain distinctions.
6. The design that avoids unnecessary permanent chrome.
7. The design that makes the user's next useful action obvious.

## UI review checklist (PR self-review)

1. What is the user trying to accomplish?
2. What information is necessary at this point?
3. Is this the most natural interaction for the task?
4. What is immediate vs progressively disclosed?
5. Could hierarchy and spacing replace a new container?
6. Does content (artwork, typography) provide enough visual richness?
7. Are semantic tokens used instead of hard-coded colors?
8. Was dark mode reviewed first?
9. Do icons use Solar via the shared `Icon` wrapper and semantic tokens (no alternate icon libraries; no hard-coded icon colors)?

Do not add a UI element merely because the underlying feature exists.

Do not add a navigation destination merely because a feature has its own database table.

Do not force every module into the same layout.

Do not make the user understand Feylore's internal data model in order to use the application.

---

# 33. CSS Implementation

Prefer native CSS, semantic HTML and React components. Do not introduce Tailwind, Radix Themes, React Spectrum or another comprehensive styled framework without approval. React Aria supplies behavior; Feylore CSS Modules supply appearance.

Reuse the semantic color vocabulary in §28. Additional status, spacing, typography, radius and motion tokens should be introduced only for demonstrated reusable roles; do not create a parallel palette or token system.

Follow the existing stylesheet organization and naming conventions. Keep feature styles scoped, shared primitives reusable and selectors predictable. Avoid deeply nested selectors, specificity escalation and unnecessary `!important` declarations.

Use logical properties where appropriate, CSS Grid and Flexbox for layout, and intrinsic sizing before fixed dimensions. Prefer CSS for hover, focus, responsive layout and visual state rather than JavaScript-driven styling.

# 34. Typography and Font Management

| Role                 | Default family    | Use                                                 |
| -------------------- | ----------------- | --------------------------------------------------- |
| Display              | Libre Baskerville | Titles and library character in the reference theme |
| UI / sans            | Source Sans 3     | Chrome, navigation and controls                     |
| Body reading         | Literata          | Long-form reading                                   |
| Metadata / technical | IBM Plex Mono     | IDs and technical facts                             |

These are current defaults, not mandatory families for every theme. Families and supported scale and weight adjustments may vary through the theme contract; hierarchy and readability remain stable. Do not render all secondary metadata in monospace merely because a technical font exists.

Typography should establish hierarchy before borders, cards or color. Use a restrained scale, readable line lengths and comfortable line heights. Avoid excessive uppercase, tiny secondary text and low-contrast labels.

Distinguish application typography from publication typography. Reader preferences must not unexpectedly change the application shell. Preserve publisher styling where appropriate and respect reader overrides.

### Font management (Fonts 1.0)

Fonts are a native instance resource, independent of Themes 1.0 and the plugin engine. See [FONTS.md](./FONTS.md).

Support instance-managed font uploads and allow user uploads when enabled by the instance. Uploaded fonts may be available to other users of the instance; do not impose private-only font libraries by default.

Font selection remains a personal preference unless an instance default applies. Provide fallbacks when a font is unavailable or removed. Keep application and reader font choices independently configurable. Application fonts override `--font-ui` and `--font-display` only; monospace and icons remain separate.

Treat fonts as untrusted uploads. Validate supported formats and size, use managed storage and safe identifiers, and serve through the appropriate access boundary. Provide reasonable quotas and duplicate handling. Do not distribute uploaded fonts outside the instance automatically. Built-in families are self-hosted; runtime Google Fonts requests are forbidden.

# 35. UI Implementation and Review

Before editing, inspect the relevant page, existing shared components, stylesheet conventions and feature specification. Identify reusable patterns and the smallest coherent change.

When a mockup is provided, preserve its hierarchy, density, layout and visual intent while using actual supported behavior. Do not invent backend functionality to fill visual gaps.

Validate changed screens at relevant desktop and mobile sizes, with keyboard navigation and representative loading, empty and error states. For UI 1.0 compare the reference Feylore theme to the approved mockup; check a light appearance and a visually distinct alternate theme configuration against the shared contract and their own aesthetic. Retain the development monochrome alternate and add an expressive development fixture for motion and decorative customization. Use the Blossom login as the implemented personality reference when extracting motion. Expand `/dev/ui` rather than introducing Storybook. Browser verification accompanies every visually significant slice; preserve consistent baseline data and viewports as specified in [UI-1.0-RECONCILIATION.md](./UI-1.0-RECONCILIATION.md).

Use targeted tests for changed behavior. Do not run release builds or unrelated full-suite verification merely because a UI component changed. Report browser checks that could not be performed.

A UI change is complete when the requested behavior is implemented, the visual hierarchy is coherent, existing components and tokens are reused appropriately, responsive and accessible interaction is considered, and relevant validation is reported accurately.

Do not claim future theme, font, reader or media capabilities are implemented simply because a control or design specification exists.

# 36. Internationalization and Content

Use existing i18n namespaces and English source strings. Do not generate translation content automatically. Avoid concatenating translated sentence fragments. Allow text expansion and use locale-aware formatting for dates, numbers and durations.

Use concise, human-readable labels. Prefer domain terminology over internal implementation names. Avoid exposing database IDs, WEM terminology or job internals unless the audience genuinely needs them.

# 37. People, Settings and Administration

Reuse canonical identity and library relationships. Do not fabricate library links or publication dates. Keep profile and series presentation consistent with the relevant media context.

### Settings and administration

Organize settings by user intent using grouped navigation while keeping personal `/settings` strictly separate from `/admin`. Compose forms with UI 1.0 `FormSection`, `FormField`, `Select`, `Input`, `TextArea`, `Checkbox`, `Switch`, `Slider`, `FileTriggerButton`, `SegmentedControl`, `ChoiceCardGroup`, `ColorSwatchPicker`, `Tabs`, `Disclosure`, `ConfirmDialog`, `Notice`, `EmptyState`, `LoadingState`, `StatusIndicator`, `SplitView` (for live profile/reader previews), and `Button` rather than bespoke wrappers, `window.confirm()`, or unstyled native controls.

**Shared Settings Design Contract:**

- **Typography:** Use `--font-display` for page headings (`SettingsPageHeader`) and `--font-ui` for navigation, section headings, labels, helper copy, and controls.
- **Responsive layout & widths:** Treat standard settings widths (such as `44rem` reading columns and `SplitView` preview layouts) as responsive starting points rather than rigid constraints. Prefer horizontal `SettingsRow` / `SettingsToggleRow` alignment for simple preferences on desktop and natural vertical stacking on narrow screens, with zero horizontal overflow. Do not wrap individual preferences in decorative cards.
- **WCAG contrast:** Evaluate contrast against actual rendered foreground/background combinations: `>= 4.5:1` for normal text, `>= 3.0:1` for large text and applicable non-text UI elements.
- **Save semantics:** Simple preferences persist immediately with inline feedback (`SettingsFeedbackBanner`); multi-field forms, identity/password edits, and import executions use explicit submission; destructive actions require `ConfirmDialog`. Avoid mixing immediate and explicit controls in the same section without clear distinction.
- **Inheritance & restrictions:** Surface inherited instance defaults vs. personal overrides with `SettingsInheritanceRow` and communicate administrator restrictions or missing permissions via `Notice`. Keep color-mode preview swatches isolated from the active theme.

See [SETTINGS.md](./SETTINGS.md) and [PROFILES.md](./PROFILES.md).

# 38. Documentation and Implementation References

- `../AGENTS.md` — engineering and agent execution discipline.
- `V1-SCOPE.md` — product scope and approved feature boundaries.
- `ARCHITECTURE.md` — system architecture.
- `DEVELOPMENT.md` — development setup and commands.
- `API.md` and `AUTHORIZATION.md` — API and permission contracts.
- `MEDIA-MODEL.md` — media identity, files, metadata and user state.
- `STATS.md` — statistics behavior and metric definitions.

Paths are relative to this document in `docs/`. Verify implementation references against the repository before changing code. Package manifests and CI configuration define actual toolchain versions. This guide does not prescribe release validation commands.

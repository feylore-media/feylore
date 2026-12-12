/**
 * UI 1.0 ownership boundaries.
 *
 * Feylore UI Kit (`src/web/components/ui`, `primitives.tsx`)
 *   Shared presentation and interaction recipes. React Aria is an
 *   implementation detail behind stable Feylore APIs where wrapping helps.
 *
 * Motion Registry (`src/web/motion`)
 *   Registered effects, triggers, decorative slots and lifecycle.
 *   Themes select presets; they never supply executable animation code.
 *
 * Widget Registry (`src/web/widgets`)
 *   Widget definitions, configuration schemas, supported sizes/surfaces.
 *   Layout persistence is Feylore-owned; React Grid Layout is the engine only.
 *
 * Theme Registry (`src/web/theme`)
 *   Semantic tokens, appearance preference, declarative overrides.
 *
 * Feature domains keep business logic (metadata workflows, stats calculations,
 * individual Home widgets). Do not put domain rules in the UI kit.
 */

export const DESIGN_SYSTEM_OWNERS = {
  uiKit: "src/web/components/ui",
  primitives: "src/web/components/primitives.tsx",
  motion: "src/web/motion",
  widgets: "src/web/widgets",
  theme: "src/web/theme",
  contracts: "src/web/design-system/contracts.ts",
  gallery: "src/web/app/pages/dev/UiPreviewPage.tsx",
} as const;

/** Preferred widget layout engine after Wave 1 go decision. */
export const WIDGET_LAYOUT_ENGINE = "react-grid-layout" as const;

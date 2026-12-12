import { z } from "zod";

/** Storage key inside `user_preferences.settings_json`. */
export const HOME_LAYOUT_PREFERENCES_KEY = "homeLayout";

export const HOME_LAYOUT_CONTRACT_VERSION = 1;

/**
 * Server-side storage classification for the Home layout preference key.
 * `absent` — key missing; `valid` — parses; `incompatible` — key present but invalid.
 */
export type HomeLayoutStorageState = "absent" | "valid" | "incompatible";

/** Display/source signal returned by Home layout endpoints. */
export type HomeLayoutSource = "server" | "default" | "incompatible";

/** Registered Home widget definition ids accepted by the layout contract. */
export const HOME_WIDGET_DEFINITION_IDS = [
  "feylore.continue-reading",
  "feylore.continue-listening",
  "feylore.continue-watching",
  "feylore.recently-added",
  "feylore.recently-finished",
  "feylore.favorites",
  "feylore.shelves",
  "feylore.shortcuts",
  "feylore.activity",
  "feylore.upcoming",
  "feylore.stats.summary",
] as const;

export type HomeWidgetDefinitionId =
  (typeof HOME_WIDGET_DEFINITION_IDS)[number];

const layoutItemSchema = z.object({
  id: z.string().min(1).max(128),
  definitionId: z.enum(HOME_WIDGET_DEFINITION_IDS),
  x: z.number().int().min(0).max(48),
  y: z.number().int().min(0).max(500),
  w: z.number().int().min(1).max(12),
  h: z.number().int().min(1).max(24),
  minW: z.number().int().min(1).max(12).optional(),
  minH: z.number().int().min(1).max(24).optional(),
  maxW: z.number().int().min(1).max(12).optional(),
  maxH: z.number().int().min(1).max(24).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

const breakpointItemsSchema = z.array(layoutItemSchema).max(24);

function uniqueItemIds(items: { id: string }[]): boolean {
  return new Set(items.map((item) => item.id)).size === items.length;
}

export const feyloreSurfaceLayoutSchema = z
  .object({
    contractVersion: z.literal(HOME_LAYOUT_CONTRACT_VERSION),
    surface: z.literal("home"),
    items: z.array(layoutItemSchema).max(24),
    breakpoints: z
      .object({
        lg: breakpointItemsSchema.optional(),
        md: breakpointItemsSchema.optional(),
        sm: breakpointItemsSchema.optional(),
        xs: breakpointItemsSchema.optional(),
        xxs: breakpointItemsSchema.optional(),
      })
      .optional(),
  })
  .refine((layout) => uniqueItemIds(layout.items), {
    message: "Home layout item ids must be unique",
    path: ["items"],
  })
  .refine(
    (layout) =>
      !layout.breakpoints ||
      Object.values(layout.breakpoints).every(
        (items) => !items || uniqueItemIds(items),
      ),
    {
      message: "Home layout breakpoint item ids must be unique",
      path: ["breakpoints"],
    },
  );

export type FeyloreSurfaceLayoutDto = z.infer<
  typeof feyloreSurfaceLayoutSchema
>;

export function parseHomeLayoutDto(
  value: unknown,
): FeyloreSurfaceLayoutDto | null {
  const parsed = feyloreSurfaceLayoutSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const DEFAULT_HOME_LAYOUT_DTO: FeyloreSurfaceLayoutDto = {
  contractVersion: HOME_LAYOUT_CONTRACT_VERSION,
  surface: "home",
  items: [
    {
      id: "continue-reading",
      definitionId: "feylore.continue-reading",
      x: 0,
      y: 0,
      w: 12,
      h: 4,
      minW: 4,
      minH: 3,
    },
    {
      id: "continue-listening",
      definitionId: "feylore.continue-listening",
      x: 0,
      y: 4,
      w: 12,
      h: 4,
      minW: 4,
      minH: 3,
    },
    {
      id: "continue-watching",
      definitionId: "feylore.continue-watching",
      x: 0,
      y: 8,
      w: 12,
      h: 4,
      minW: 4,
      minH: 3,
    },
    {
      id: "recently-added",
      definitionId: "feylore.recently-added",
      x: 0,
      y: 12,
      w: 12,
      h: 4,
      minW: 4,
      minH: 3,
    },
    {
      id: "recently-finished",
      definitionId: "feylore.recently-finished",
      x: 0,
      y: 16,
      w: 12,
      h: 4,
      minW: 4,
      minH: 3,
    },
    {
      id: "favorites",
      definitionId: "feylore.favorites",
      x: 0,
      y: 20,
      w: 12,
      h: 4,
      minW: 4,
      minH: 3,
    },
    {
      id: "shelves",
      definitionId: "feylore.shelves",
      x: 0,
      y: 24,
      w: 12,
      h: 3,
      minW: 4,
      minH: 2,
    },
    {
      id: "shortcuts",
      definitionId: "feylore.shortcuts",
      x: 0,
      y: 27,
      w: 6,
      h: 3,
      minW: 3,
      minH: 2,
    },
    {
      id: "activity",
      definitionId: "feylore.activity",
      x: 6,
      y: 27,
      w: 6,
      h: 4,
      minW: 3,
      minH: 2,
    },
    {
      id: "upcoming",
      definitionId: "feylore.upcoming",
      x: 6,
      y: 31,
      w: 6,
      h: 4,
      minW: 3,
      minH: 2,
    },
  ],
};

export function cloneDefaultHomeLayoutDto(): FeyloreSurfaceLayoutDto {
  return structuredClone(DEFAULT_HOME_LAYOUT_DTO);
}

import type { WidgetDefinition } from "./types";

export const WIDGET_CONTRACT_VERSION = 1;

/**
 * Application-owned widget definitions. Feature modules register concrete
 * widgets here as they land; layout persistence must not store RGL internals
 * as the permanent contract.
 */
export const widgetRegistry: readonly WidgetDefinition[] = [
  {
    id: "feylore.continue-reading",
    version: 1,
    name: "Continue reading",
    supportedSurfaces: ["home"],
    defaultSize: { w: 12, h: 4 },
    minSize: { w: 4, h: 3 },
    resizable: true,
    movable: true,
    allowMultiple: false,
    supportedModules: ["books"],
  },
  {
    id: "feylore.continue-listening",
    version: 1,
    name: "Continue listening",
    supportedSurfaces: ["home"],
    defaultSize: { w: 12, h: 4 },
    minSize: { w: 4, h: 3 },
    resizable: true,
    movable: true,
    allowMultiple: false,
    supportedModules: ["audiobooks"],
  },
  {
    id: "feylore.continue-watching",
    version: 1,
    name: "Continue watching",
    supportedSurfaces: ["home"],
    defaultSize: { w: 12, h: 4 },
    minSize: { w: 4, h: 3 },
    resizable: true,
    movable: true,
    allowMultiple: false,
    supportedModules: ["movies", "tv"],
  },
  {
    id: "feylore.recently-added",
    version: 1,
    name: "Recently added",
    supportedSurfaces: ["home"],
    defaultSize: { w: 12, h: 4 },
    minSize: { w: 4, h: 3 },
    resizable: true,
    movable: true,
    allowMultiple: false,
  },
  {
    id: "feylore.recently-finished",
    version: 1,
    name: "Recently finished",
    supportedSurfaces: ["home"],
    defaultSize: { w: 12, h: 4 },
    minSize: { w: 4, h: 3 },
    resizable: true,
    movable: true,
    allowMultiple: false,
  },
  {
    id: "feylore.favorites",
    version: 1,
    name: "Favorites",
    supportedSurfaces: ["home"],
    defaultSize: { w: 12, h: 4 },
    minSize: { w: 4, h: 3 },
    resizable: true,
    movable: true,
    allowMultiple: false,
  },
  {
    id: "feylore.shelves",
    version: 1,
    name: "Shelves",
    supportedSurfaces: ["home"],
    defaultSize: { w: 12, h: 3 },
    minSize: { w: 4, h: 2 },
    resizable: true,
    movable: true,
    allowMultiple: false,
  },
  {
    id: "feylore.shortcuts",
    version: 1,
    name: "Shortcuts",
    supportedSurfaces: ["home"],
    defaultSize: { w: 6, h: 3 },
    minSize: { w: 3, h: 2 },
    resizable: true,
    movable: true,
    allowMultiple: false,
  },
  {
    id: "feylore.activity",
    version: 1,
    name: "Recent activity",
    supportedSurfaces: ["home"],
    defaultSize: { w: 6, h: 4 },
    minSize: { w: 3, h: 2 },
    resizable: true,
    movable: true,
    allowMultiple: false,
  },
  {
    id: "feylore.upcoming",
    version: 1,
    name: "Upcoming",
    supportedSurfaces: ["home"],
    defaultSize: { w: 6, h: 4 },
    minSize: { w: 3, h: 2 },
    resizable: true,
    movable: true,
    allowMultiple: false,
  },
  {
    id: "feylore.stats.summary",
    version: 1,
    name: "Statistics summary",
    supportedSurfaces: ["home", "stats"],
    defaultSize: { w: 4, h: 3 },
    minSize: { w: 2, h: 2 },
    maxSize: { w: 8, h: 6 },
    resizable: true,
    movable: true,
    allowMultiple: true,
  },
] as const;

export function getWidgetDefinition(
  id: string,
): WidgetDefinition | undefined {
  return widgetRegistry.find((widget) => widget.id === id);
}

/** Starting responsive column counts — finalized during Home integration. */
export const WIDGET_GRID_COLUMNS = {
  wideDesktop: 12,
  desktop: 12,
  tablet: 6,
  mobile: 2,
  narrowMobile: 1,
} as const;

import type { WidgetDefinition } from "./types";

export const WIDGET_CONTRACT_VERSION = 1;

/**
 * Application-owned widget definitions. Feature modules register concrete
 * widgets here as they land; layout persistence must not store RGL internals
 * as the permanent contract.
 */
export const widgetRegistry: readonly WidgetDefinition[] = [
  {
    id: "feylore.continue",
    version: 1,
    name: "Continue",
    supportedSurfaces: ["home"],
    defaultSize: { w: 6, h: 3 },
    minSize: { w: 3, h: 2 },
    maxSize: { w: 12, h: 6 },
    resizable: true,
    movable: true,
    allowMultiple: false,
  },
  {
    id: "feylore.recently-added",
    version: 1,
    name: "Recently added",
    supportedSurfaces: ["home"],
    defaultSize: { w: 6, h: 3 },
    minSize: { w: 3, h: 2 },
    maxSize: { w: 12, h: 6 },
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

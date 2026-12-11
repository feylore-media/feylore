/** Feylore-owned layout contract — do not persist RGL internals as the public schema. */

import {
  HOME_LAYOUT_CONTRACT_VERSION,
  cloneDefaultHomeLayoutDto,
  parseHomeLayoutDto,
  type FeyloreSurfaceLayoutDto,
} from "@shared/home-layout";

export {
  HOME_LAYOUT_CONTRACT_VERSION,
  HOME_WIDGET_DEFINITION_IDS,
} from "@shared/home-layout";

export const HOME_LAYOUT_STORAGE_KEY = "feylore.home.layout.v1";
export const HOME_LAYOUT_MIGRATED_KEY = "feylore.home.layout.migrated.v1";

export type LayoutBreakpoint = "lg" | "md" | "sm" | "xs" | "xxs";

export type FeyloreLayoutItem = FeyloreSurfaceLayoutDto["items"][number];
export type FeyloreSurfaceLayout = FeyloreSurfaceLayoutDto;

export const HOME_BREAKPOINTS: Record<LayoutBreakpoint, number> = {
  lg: 1200,
  md: 996,
  sm: 768,
  xs: 480,
  xxs: 0,
};

export const HOME_COLS: Record<LayoutBreakpoint, number> = {
  lg: 12,
  md: 12,
  sm: 6,
  xs: 2,
  xxs: 1,
};

export const DEFAULT_HOME_LAYOUT: FeyloreSurfaceLayout =
  cloneDefaultHomeLayoutDto();

export function cloneDefaultHomeLayout(): FeyloreSurfaceLayout {
  return cloneDefaultHomeLayoutDto();
}

export function parseHomeLayout(value: unknown): FeyloreSurfaceLayout | null {
  return parseHomeLayoutDto(value);
}

export function loadLocalHomeLayout(): {
  layout: FeyloreSurfaceLayout | null;
  diagnostics: string[];
} {
  try {
    const raw = localStorage.getItem(HOME_LAYOUT_STORAGE_KEY);
    if (!raw) return { layout: null, diagnostics: [] };
    const parsed = parseHomeLayout(JSON.parse(raw));
    if (!parsed) {
      return {
        layout: null,
        diagnostics: [
          `Discarded incompatible local Home layout (expected v${HOME_LAYOUT_CONTRACT_VERSION}).`,
        ],
      };
    }
    return { layout: parsed, diagnostics: [] };
  } catch {
    return {
      layout: null,
      diagnostics: ["Discarded unreadable local Home layout."],
    };
  }
}

/** Loads local cache only. Prefer `resolveHomeLayout` for authenticated sync. */
export function loadHomeLayout(): FeyloreSurfaceLayout {
  return loadHomeLayoutWithDiagnostics().layout;
}

export function loadHomeLayoutWithDiagnostics(): {
  layout: FeyloreSurfaceLayout;
  diagnostics: string[];
} {
  const local = loadLocalHomeLayout();
  if (local.layout) {
    return { layout: local.layout, diagnostics: local.diagnostics };
  }
  return {
    layout: cloneDefaultHomeLayout(),
    diagnostics: local.diagnostics,
  };
}

export function saveHomeLayout(layout: FeyloreSurfaceLayout): void {
  localStorage.setItem(HOME_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
}

export function clearLocalHomeLayout(): void {
  localStorage.removeItem(HOME_LAYOUT_STORAGE_KEY);
  localStorage.removeItem(HOME_LAYOUT_MIGRATED_KEY);
}

export function markLocalHomeLayoutMigrated(): void {
  localStorage.setItem(HOME_LAYOUT_MIGRATED_KEY, "1");
}

export function hasMigratedLocalHomeLayout(): boolean {
  return localStorage.getItem(HOME_LAYOUT_MIGRATED_KEY) === "1";
}

export function toRglLayout(items: FeyloreLayoutItem[]) {
  return items.map((item) => ({
    i: item.id,
    x: item.x,
    y: item.y,
    w: item.w,
    h: item.h,
    minW: item.minW,
    minH: item.minH,
    maxW: item.maxW,
    maxH: item.maxH,
  }));
}

export function fromRglLayout(
  layout: readonly {
    i?: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }[],
  previous: FeyloreLayoutItem[],
): FeyloreLayoutItem[] {
  const byId = new Map(previous.map((item) => [item.id, item]));
  return layout.map((entry) => {
    const id = String(entry.i);
    const prior = byId.get(id);
    return {
      id,
      definitionId:
        prior?.definitionId ?? (id as FeyloreLayoutItem["definitionId"]),
      x: entry.x,
      y: entry.y,
      w: entry.w,
      h: entry.h,
      minW: prior?.minW,
      minH: prior?.minH,
      maxW: prior?.maxW,
      maxH: prior?.maxH,
      config: prior?.config,
    };
  });
}

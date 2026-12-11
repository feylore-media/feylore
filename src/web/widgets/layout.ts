/** Feylore-owned layout contract — do not persist RGL internals as the public schema. */

export const HOME_LAYOUT_CONTRACT_VERSION = 1;
export const HOME_LAYOUT_STORAGE_KEY = "feylore.home.layout.v1";

export type LayoutBreakpoint = "lg" | "md" | "sm" | "xs" | "xxs";

export interface FeyloreLayoutItem {
  id: string;
  definitionId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minW?: number;
  minH?: number;
  maxW?: number;
  maxH?: number;
  config?: Record<string, unknown>;
}

export interface FeyloreSurfaceLayout {
  contractVersion: number;
  surface: "home";
  items: FeyloreLayoutItem[];
  /** Optional per-breakpoint overrides; missing breakpoints derive from items. */
  breakpoints?: Partial<Record<LayoutBreakpoint, FeyloreLayoutItem[]>>;
}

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

export const DEFAULT_HOME_LAYOUT: FeyloreSurfaceLayout = {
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

export function cloneDefaultHomeLayout(): FeyloreSurfaceLayout {
  return structuredClone(DEFAULT_HOME_LAYOUT);
}

export function parseHomeLayout(value: unknown): FeyloreSurfaceLayout | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<FeyloreSurfaceLayout>;
  if (record.contractVersion !== HOME_LAYOUT_CONTRACT_VERSION) return null;
  if (record.surface !== "home" || !Array.isArray(record.items)) return null;
  if (
    !record.items.every(
      (item) =>
        item &&
        typeof item.id === "string" &&
        typeof item.definitionId === "string" &&
        typeof item.x === "number" &&
        typeof item.y === "number" &&
        typeof item.w === "number" &&
        typeof item.h === "number",
    )
  ) {
    return null;
  }
  return {
    contractVersion: HOME_LAYOUT_CONTRACT_VERSION,
    surface: "home",
    items: record.items,
    breakpoints: record.breakpoints,
  };
}

export function loadHomeLayout(): FeyloreSurfaceLayout {
  return loadHomeLayoutWithDiagnostics().layout;
}

/** Loads persisted Home layout and reports recovery when storage is invalid. */
export function loadHomeLayoutWithDiagnostics(): {
  layout: FeyloreSurfaceLayout;
  diagnostics: string[];
} {
  try {
    const raw = localStorage.getItem(HOME_LAYOUT_STORAGE_KEY);
    if (!raw) {
      return { layout: cloneDefaultHomeLayout(), diagnostics: [] };
    }
    const parsed = parseHomeLayout(JSON.parse(raw));
    if (!parsed) {
      return {
        layout: cloneDefaultHomeLayout(),
        diagnostics: [
          `Recovered default Home layout after incompatible stored contract (expected v${HOME_LAYOUT_CONTRACT_VERSION}).`,
        ],
      };
    }
    return { layout: parsed, diagnostics: [] };
  } catch {
    return {
      layout: cloneDefaultHomeLayout(),
      diagnostics: [
        "Recovered default Home layout after unreadable local storage.",
      ],
    };
  }
}

export function saveHomeLayout(layout: FeyloreSurfaceLayout): void {
  localStorage.setItem(HOME_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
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
      definitionId: prior?.definitionId ?? id,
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

/** Feylore-owned layout contract — do not persist RGL internals as the public schema. */

import {
  HOME_LAYOUT_CONTRACT_VERSION,
  cloneDefaultHomeLayoutDto,
  parseHomeLayoutDto,
  type FeyloreSurfaceLayoutDto,
} from "@shared/home-layout";
import type { Layout } from "react-grid-layout";
import { getWidgetDefinition } from "./registry";

export {
  HOME_LAYOUT_CONTRACT_VERSION,
  HOME_WIDGET_DEFINITION_IDS,
} from "@shared/home-layout";

/** @deprecated Unscoped legacy key — never migrate into an authenticated account. */
export const HOME_LAYOUT_STORAGE_KEY = "feylore.home.layout.v1";
/** @deprecated Unscoped legacy migration marker. */
export const HOME_LAYOUT_MIGRATED_KEY = "feylore.home.layout.migrated.v1";

const ACCOUNT_LAYOUT_PREFIX = "feylore.home.layout.v1.user.";
const ACCOUNT_MIGRATED_PREFIX = "feylore.home.layout.migrated.v1.user.";
/** Marks a cache entry as a fetched application default (not a migration candidate). */
const ACCOUNT_DEFAULT_CACHE_PREFIX =
  "feylore.home.layout.default-cache.v1.user.";

export type LayoutBreakpoint = "lg" | "md" | "sm" | "xs" | "xxs";

export interface SurfaceGridItem {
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

export interface SurfaceGridLayout<
  TItem extends SurfaceGridItem = SurfaceGridItem,
> {
  items: TItem[];
  breakpoints?: Partial<Record<LayoutBreakpoint, TItem[]>>;
}

export type FeyloreLayoutItem = FeyloreSurfaceLayoutDto["items"][number];
export type FeyloreSurfaceLayout = FeyloreSurfaceLayoutDto;

export type BrowserCacheResult = { ok: true } | { ok: false; reason: string };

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

export function getHomeBreakpoint(width: number): LayoutBreakpoint {
  return (
    (Object.entries(HOME_BREAKPOINTS) as [LayoutBreakpoint, number][])
      .sort((a, b) => b[1] - a[1])
      .find(([, minWidth]) => width >= minWidth)?.[0] ?? "xxs"
  );
}

export const DEFAULT_HOME_LAYOUT: FeyloreSurfaceLayout =
  cloneDefaultHomeLayoutDto();

export function cloneDefaultHomeLayout(): FeyloreSurfaceLayout {
  return cloneDefaultHomeLayoutDto();
}

export function parseHomeLayout(value: unknown): FeyloreSurfaceLayout | null {
  return parseHomeLayoutDto(value);
}

export function homeLayoutCacheKey(userId: string): string {
  return `${ACCOUNT_LAYOUT_PREFIX}${userId}`;
}

export function homeLayoutMigratedKey(userId: string): string {
  return `${ACCOUNT_MIGRATED_PREFIX}${userId}`;
}

export function homeLayoutDefaultCacheKey(userId: string): string {
  return `${ACCOUNT_DEFAULT_CACHE_PREFIX}${userId}`;
}

function readStorageItem(key: string): {
  value: string | null;
  diagnostics: string[];
} {
  try {
    return { value: localStorage.getItem(key), diagnostics: [] };
  } catch {
    return {
      value: null,
      diagnostics: ["Browser storage is unavailable for Home layout reads."],
    };
  }
}

function writeStorageItem(key: string, value: string): BrowserCacheResult {
  try {
    localStorage.setItem(key, value);
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: "Browser storage write failed for Home layout.",
    };
  }
}

function removeStorageItem(key: string): BrowserCacheResult {
  try {
    localStorage.removeItem(key);
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: "Browser storage delete failed for Home layout.",
    };
  }
}

/**
 * Loads the account-scoped Home layout cache.
 * Unscoped legacy keys are ignored and never treated as migration candidates.
 */
export function loadLocalHomeLayout(userId: string): {
  layout: FeyloreSurfaceLayout | null;
  diagnostics: string[];
  isDefaultCache: boolean;
} {
  const diagnostics: string[] = [];
  const defaultMarker = readStorageItem(homeLayoutDefaultCacheKey(userId));
  diagnostics.push(...defaultMarker.diagnostics);
  const isDefaultCache = defaultMarker.value === "1";

  const raw = readStorageItem(homeLayoutCacheKey(userId));
  diagnostics.push(...raw.diagnostics);
  if (!raw.value) {
    return { layout: null, diagnostics, isDefaultCache: false };
  }
  try {
    const parsed = parseHomeLayout(JSON.parse(raw.value));
    if (!parsed) {
      return {
        layout: null,
        diagnostics: [
          ...diagnostics,
          `Discarded incompatible local Home layout (expected v${HOME_LAYOUT_CONTRACT_VERSION}).`,
        ],
        isDefaultCache: false,
      };
    }
    return { layout: parsed, diagnostics, isDefaultCache };
  } catch {
    return {
      layout: null,
      diagnostics: [...diagnostics, "Discarded unreadable local Home layout."],
      isDefaultCache: false,
    };
  }
}

/** Loads local cache only. Prefer `resolveHomeLayout` for authenticated sync. */
export function loadHomeLayout(userId: string): FeyloreSurfaceLayout {
  return loadHomeLayoutWithDiagnostics(userId).layout;
}

export function loadHomeLayoutWithDiagnostics(userId: string): {
  layout: FeyloreSurfaceLayout;
  diagnostics: string[];
} {
  const local = loadLocalHomeLayout(userId);
  if (local.layout) {
    return { layout: local.layout, diagnostics: local.diagnostics };
  }
  return {
    layout: cloneDefaultHomeLayout(),
    diagnostics: local.diagnostics,
  };
}

export function saveHomeLayoutCache(
  userId: string,
  layout: FeyloreSurfaceLayout,
  options?: { asDefaultCache?: boolean },
): BrowserCacheResult {
  const written = writeStorageItem(
    homeLayoutCacheKey(userId),
    JSON.stringify(layout),
  );
  if (!written.ok) return written;
  if (options?.asDefaultCache) {
    return writeStorageItem(homeLayoutDefaultCacheKey(userId), "1");
  }
  return removeStorageItem(homeLayoutDefaultCacheKey(userId));
}

/** @deprecated Prefer saveHomeLayoutCache(userId, layout). */
export function saveHomeLayout(layout: FeyloreSurfaceLayout): void {
  // Intentionally unscoped write path is no longer used by sync.
  void layout;
}

export function clearLocalHomeLayout(userId: string): BrowserCacheResult {
  const a = removeStorageItem(homeLayoutCacheKey(userId));
  const b = removeStorageItem(homeLayoutMigratedKey(userId));
  const c = removeStorageItem(homeLayoutDefaultCacheKey(userId));
  if (!a.ok) return a;
  if (!b.ok) return b;
  return c;
}

export function markLocalHomeLayoutMigrated(
  userId: string,
): BrowserCacheResult {
  return writeStorageItem(homeLayoutMigratedKey(userId), "1");
}

export function hasMigratedLocalHomeLayout(userId: string): boolean {
  const raw = readStorageItem(homeLayoutMigratedKey(userId));
  return raw.value === "1";
}

/**
 * True when the account-scoped cache holds a genuine legacy layout that may be
 * offered for create-only migration (not a cached default, not already migrated).
 */
export function isAccountOwnedMigrationCandidate(userId: string): boolean {
  if (hasMigratedLocalHomeLayout(userId)) return false;
  const local = loadLocalHomeLayout(userId);
  return Boolean(local.layout) && !local.isDefaultCache;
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

function overlapsHorizontally(
  a: FeyloreLayoutItem,
  b: FeyloreLayoutItem,
): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x;
}

/** Apply current widget minimums without mutating the persisted layout. */
export function normalizeHomeLayoutItems(
  items: FeyloreLayoutItem[],
): FeyloreLayoutItem[] {
  const normalized = items.map((item) => {
    const minH = getWidgetDefinition(item.definitionId)?.minSize.h ?? 1;
    return {
      ...item,
      h: Math.max(item.h, minH),
      minH: Math.max(item.minH ?? 1, minH),
    };
  });
  const placed: FeyloreLayoutItem[] = [];
  for (const item of [...normalized].sort((a, b) => a.y - b.y || a.x - b.x)) {
    let y = item.y;
    let collision: FeyloreLayoutItem | undefined;
    do {
      collision = placed.find(
        (other) =>
          overlapsHorizontally(item, other) &&
          y < other.y + other.h &&
          y + item.h > other.y,
      );
      if (collision) y = collision.y + collision.h;
    } while (collision);
    placed.push({ ...item, y });
  }
  const yById = new Map(placed.map((item) => [item.id, item.y]));
  return normalized.map((item) => ({
    ...item,
    y: yById.get(item.id) ?? item.y,
  }));
}

/** Keep authored spacing while moving following rows when a rail grows/shrinks. */
export function reflowHomeLayoutForContent(
  baseline: FeyloreLayoutItem[],
  contentSized: FeyloreLayoutItem[],
): FeyloreLayoutItem[] {
  const baseById = new Map(baseline.map((item) => [item.id, item]));
  const sizedById = new Map(contentSized.map((item) => [item.id, item]));
  return contentSized.map((item) => {
    const base = baseById.get(item.id);
    if (!base) return item;
    const heightDelta = baseline
      .filter(
        (prior) =>
          prior.y < base.y &&
          prior.y + prior.h <= base.y &&
          overlapsHorizontally(prior, base),
      )
      .reduce((sum, prior) => {
        const sized = sizedById.get(prior.id);
        return sum + (sized ? sized.h - prior.h : 0);
      }, 0);
    return { ...item, y: Math.max(0, base.y + heightDelta) };
  });
}

function stackHomeLayoutItems(
  items: FeyloreLayoutItem[],
  columns: number,
): FeyloreLayoutItem[] {
  let y = 0;
  return [...normalizeHomeLayoutItems(items)]
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((item) => {
      const stacked = {
        ...item,
        x: 0,
        y,
        w: columns,
        minW: 1,
        maxW: columns,
      };
      y += stacked.h;
      return stacked;
    });
}

/** Responsive layouts are derived until the user edits and saves them. */
export function getHomeBreakpointItems<TItem extends SurfaceGridItem>(
  layout: SurfaceGridLayout<TItem>,
  breakpoint: LayoutBreakpoint,
): TItem[] {
  if (breakpoint === "lg") {
    return normalizeHomeLayoutItems(
      layout.items as unknown as FeyloreLayoutItem[],
    ) as unknown as TItem[];
  }
  const saved = layout.breakpoints?.[breakpoint];
  if (saved) {
    const baseline = normalizeHomeLayoutItems(
      saved as unknown as FeyloreLayoutItem[],
    );
    const visibleHeights = new Map(
      layout.items.map((item) => [item.id, item.h]),
    );
    const contentSized = baseline.map((item) => ({
      ...item,
      h: Math.max(item.h, visibleHeights.get(item.id) ?? item.h),
    }));
    return normalizeHomeLayoutItems(
      reflowHomeLayoutForContent(baseline, contentSized),
    ) as unknown as TItem[];
  }
  if (breakpoint === "md") {
    return normalizeHomeLayoutItems(
      layout.items as unknown as FeyloreLayoutItem[],
    ) as unknown as TItem[];
  }
  return stackHomeLayoutItems(
    layout.items as unknown as FeyloreLayoutItem[],
    HOME_COLS[breakpoint],
  ) as unknown as TItem[];
}

export function fromResponsiveRglLayouts<TLayout extends SurfaceGridLayout>(
  layouts: Partial<Record<LayoutBreakpoint, Layout>>,
  previous: TLayout,
): TLayout {
  const items = fromRglLayout(
    layouts.lg ?? toRglLayout(previous.items as unknown as FeyloreLayoutItem[]),
    previous.items as unknown as FeyloreLayoutItem[],
  );
  const breakpoints = Object.fromEntries(
    (Object.keys(HOME_COLS) as LayoutBreakpoint[])
      .filter((breakpoint) => breakpoint !== "lg")
      .map((breakpoint) => {
        const prior = (previous.breakpoints?.[breakpoint] ??
          previous.items) as unknown as FeyloreLayoutItem[];
        return [
          breakpoint,
          fromRglLayout(layouts[breakpoint] ?? toRglLayout(prior), prior),
        ];
      }),
  ) as NonNullable<FeyloreSurfaceLayout["breakpoints"]>;
  return { ...previous, items, breakpoints } as TLayout;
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

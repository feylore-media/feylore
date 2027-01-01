/**
 * Best-effort browser cache for account-specific appearance preferences.
 *
 * Reuses the Home layout / font-cache pattern: keys are bound to user id,
 * unowned legacy origin keys are never auto-assigned, and storage failures
 * never override successful in-memory or server state.
 */

import type { MotionProfile } from "../motion/registry";
import type { ThemePreference } from "./useTheme";

/** @deprecated Origin-scoped legacy key — do not assign to accounts. */
export const LEGACY_THEME_PREFERENCE_KEY = "feylore-theme";
/** @deprecated Origin-scoped legacy key — do not assign to accounts. */
export const LEGACY_VISUAL_THEME_KEY = "feylore-visual-theme";

const THEME_PREF_PREFIX = "feylore-theme.user.";
const VISUAL_THEME_PREFIX = "feylore-visual-theme.user.";
const DARK_THEME_PREFIX = "feylore-dark-theme.user.";
const LIGHT_THEME_PREFIX = "feylore-light-theme.user.";
const MOTION_PROFILE_PREFIX = "feylore-motion-profile.user.";

export type AppearanceCacheResult =
  { ok: true } | { ok: false; reason: string };

let activeUserId: string | null = null;
let appearanceGeneration = 0;

export function bindAppearanceAccount(userId: string | null): void {
  if (activeUserId === userId) return;
  activeUserId = userId;
  appearanceGeneration += 1;
}

export function getAppearanceAccount(): string | null {
  return activeUserId;
}

export function getAppearanceGeneration(): number {
  return appearanceGeneration;
}

/** Clear in-memory account binding (logout / unauthenticated). */
export function clearAppearanceSession(): void {
  bindAppearanceAccount(null);
}

export function themePreferenceCacheKey(userId: string): string {
  return `${THEME_PREF_PREFIX}${userId}`;
}

export function visualThemeCacheKey(userId: string): string {
  return `${VISUAL_THEME_PREFIX}${userId}`;
}

function readItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeItem(key: string, value: string): AppearanceCacheResult {
  try {
    localStorage.setItem(key, value);
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: "Browser storage write failed for appearance preference.",
    };
  }
}

function isThemePreference(value: string | null): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

export function getCachedThemePreference(
  userId: string,
): ThemePreference | null {
  const raw = readItem(themePreferenceCacheKey(userId));
  return isThemePreference(raw) ? raw : null;
}

export function setCachedThemePreference(
  userId: string,
  preference: ThemePreference,
): AppearanceCacheResult {
  return writeItem(themePreferenceCacheKey(userId), preference);
}

export function getCachedVisualThemeId(userId: string): string | null {
  const raw = readItem(visualThemeCacheKey(userId));
  return raw && raw.length > 0 ? raw : null;
}

export function setCachedVisualThemeId(
  userId: string,
  themeId: string,
): AppearanceCacheResult {
  return writeItem(visualThemeCacheKey(userId), themeId);
}

export function clearCachedVisualThemeId(userId: string): void {
  try {
    localStorage.removeItem(visualThemeCacheKey(userId));
  } catch {
    // ignore
  }
}

/**
 * Active-account helpers used by ThemeProvider/useTheme when a session is bound.
 * Returns null / no-op when unauthenticated so instance defaults own presentation.
 */
export function getActiveCachedThemePreference(): ThemePreference | null {
  if (!activeUserId) return null;
  return getCachedThemePreference(activeUserId);
}

export function cacheActiveThemePreference(
  preference: ThemePreference,
): AppearanceCacheResult {
  if (!activeUserId) return { ok: true };
  return setCachedThemePreference(activeUserId, preference);
}

export function getActiveCachedVisualThemeId(): string | null {
  if (!activeUserId) return null;
  return getCachedVisualThemeId(activeUserId);
}

export function cacheActiveVisualThemeId(
  themeId: string,
): AppearanceCacheResult {
  if (!activeUserId) return { ok: true };
  return setCachedVisualThemeId(activeUserId, themeId);
}

export function getCachedDarkThemeId(userId: string): string | null {
  const raw = readItem(`${DARK_THEME_PREFIX}${userId}`);
  return raw && raw.length > 0 ? raw : null;
}

export function setCachedDarkThemeId(
  userId: string,
  themeId: string,
): AppearanceCacheResult {
  return writeItem(`${DARK_THEME_PREFIX}${userId}`, themeId);
}

export function clearCachedDarkThemeId(userId: string): void {
  try {
    localStorage.removeItem(`${DARK_THEME_PREFIX}${userId}`);
  } catch {
    // ignore
  }
}

export function getCachedLightThemeId(userId: string): string | null {
  const raw = readItem(`${LIGHT_THEME_PREFIX}${userId}`);
  return raw && raw.length > 0 ? raw : null;
}

export function setCachedLightThemeId(
  userId: string,
  themeId: string,
): AppearanceCacheResult {
  return writeItem(`${LIGHT_THEME_PREFIX}${userId}`, themeId);
}

export function clearCachedLightThemeId(userId: string): void {
  try {
    localStorage.removeItem(`${LIGHT_THEME_PREFIX}${userId}`);
  } catch {
    // ignore
  }
}

export function getCachedMotionProfile(userId: string): MotionProfile | null {
  const raw = readItem(`${MOTION_PROFILE_PREFIX}${userId}`);
  return raw === "full" || raw === "reduced" || raw === "off" ? raw : null;
}

export function setCachedMotionProfile(
  userId: string,
  profile: MotionProfile,
): AppearanceCacheResult {
  return writeItem(`${MOTION_PROFILE_PREFIX}${userId}`, profile);
}

export function clearCachedMotionProfile(userId: string): void {
  try {
    localStorage.removeItem(`${MOTION_PROFILE_PREFIX}${userId}`);
  } catch {
    // ignore
  }
}

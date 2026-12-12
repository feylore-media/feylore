import { useCallback, useEffect, useState } from "react";
import {
  cacheActiveThemePreference,
  getActiveCachedThemePreference,
} from "./appearanceCache";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

/**
 * Startup / unauthenticated preference before instance settings load.
 * Resolves through the device OS appearance signal when set to "system".
 * Never reads origin-scoped legacy personal caches.
 */
export const STARTUP_THEME_PREFERENCE: ThemePreference = "system";

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  return preference === "system" ? getSystemTheme() : preference;
}

export function applyTheme(preference: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(preference);
  const root = document.documentElement;
  if (resolved === "light") {
    root.dataset.theme = "light";
  } else {
    delete root.dataset.theme;
  }
  return resolved;
}

/**
 * Initial paint preference: account cache when a session is already bound,
 * otherwise startup/system. Does not consume unowned legacy keys.
 */
export function getInitialThemePreference(): ThemePreference {
  if (typeof window === "undefined") return STARTUP_THEME_PREFERENCE;
  return getActiveCachedThemePreference() ?? STARTUP_THEME_PREFERENCE;
}

export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    getInitialThemePreference(),
  );
  const [resolved, setResolved] = useState<ResolvedTheme>(() =>
    resolveTheme(getInitialThemePreference()),
  );

  const setPreference = useCallback((next: ThemePreference) => {
    cacheActiveThemePreference(next);
    setPreferenceState(next);
    setResolved(applyTheme(next));
  }, []);

  const syncFromServer = useCallback((next: ThemePreference) => {
    cacheActiveThemePreference(next);
    setPreferenceState(next);
    setResolved(applyTheme(next));
  }, []);

  useEffect(() => {
    setResolved(applyTheme(preference));
  }, [preference]);

  useEffect(() => {
    if (preference !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setResolved(applyTheme("system"));
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [preference]);

  return { preference, resolved, setPreference, syncFromServer };
}

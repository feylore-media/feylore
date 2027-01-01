import type { ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
} from "react";
import {
  cacheActiveVisualThemeId,
  getActiveCachedVisualThemeId,
} from "./appearanceCache";
import {
  applyVisualTheme,
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  DEFAULT_THEME_ID,
  resolveThemeForAppearance,
} from "./registry";
import { type ResolvedTheme, type ThemePreference, useTheme } from "./useTheme";

interface ThemeContextValue {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
  syncFromServer: (preference: ThemePreference) => void;
  themeId: string;
  setThemeId: (id: string) => void;
  darkThemeId: string | null;
  lightThemeId: string | null;
  setDarkThemeId: (id: string | null) => void;
  setLightThemeId: (id: string | null) => void;
  setInstanceThemeDefaults: (defaults: {
    dark?: string | null;
    light?: string | null;
  }) => void;
  diagnostics: string[];
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function initialVisualThemeId(): string {
  if (typeof window === "undefined") return DEFAULT_THEME_ID;
  return getActiveCachedVisualThemeId() ?? DEFAULT_THEME_ID;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const value = useTheme();
  const [themeId, updateThemeId] = useState(initialVisualThemeId);
  const [darkThemeId, setDarkThemeId] = useState<string | null>(null);
  const [lightThemeId, setLightThemeId] = useState<string | null>(null);
  const [instanceDefaults, setInstanceThemeDefaults] = useState<{
    dark?: string | null;
    light?: string | null;
  }>({
    dark: DEFAULT_DARK_THEME_ID,
    light: DEFAULT_LIGHT_THEME_ID,
  });
  const [diagnostics, setDiagnostics] = useState<string[]>([]);

  const setThemeId = useCallback((id: string) => {
    updateThemeId(id);
    cacheActiveVisualThemeId(id);
  }, []);

  useLayoutEffect(() => {
    // Legacy explicit theme override (e.g., monochrome dev fixture) takes precedence if set
    const hasExplicitLegacyOverride = themeId && themeId !== DEFAULT_THEME_ID;
    const categoryPreferred =
      value.resolved === "dark" ? darkThemeId : lightThemeId;
    const categoryInstanceDefault =
      value.resolved === "dark"
        ? instanceDefaults.dark
        : instanceDefaults.light;

    if (categoryPreferred || !hasExplicitLegacyOverride) {
      const resolvedCategory = resolveThemeForAppearance({
        appearance: value.resolved,
        preferredId: categoryPreferred,
        instanceId: categoryInstanceDefault,
      });
      const result = applyVisualTheme(resolvedCategory.theme.id);
      setDiagnostics([...resolvedCategory.diagnostics, ...result.diagnostics]);
      return;
    }

    const result = applyVisualTheme(themeId);
    setDiagnostics(result.diagnostics);
  }, [value.resolved, themeId, darkThemeId, lightThemeId, instanceDefaults]);

  return (
    <ThemeContext.Provider
      value={{
        ...value,
        themeId,
        setThemeId,
        darkThemeId,
        lightThemeId,
        setDarkThemeId,
        setLightThemeId,
        setInstanceThemeDefaults,
        diagnostics,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useThemeContext(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useThemeContext must be used within ThemeProvider");
  }
  return ctx;
}

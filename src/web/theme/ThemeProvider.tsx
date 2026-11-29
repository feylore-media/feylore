import type { ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
} from "react";
import { applyVisualTheme, DEFAULT_THEME_ID } from "./registry";
import { type ResolvedTheme, type ThemePreference, useTheme } from "./useTheme";

interface ThemeContextValue {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
  syncFromServer: (preference: ThemePreference) => void;
  themeId: string;
  setThemeId: (id: string) => void;
  diagnostics: string[];
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const value = useTheme();
  const [themeId, updateThemeId] = useState(DEFAULT_THEME_ID);
  const [diagnostics, setDiagnostics] = useState<string[]>([]);
  const setThemeId = useCallback((id: string) => {
    const result = applyVisualTheme(id);
    updateThemeId(result.id);
    setDiagnostics(result.diagnostics);
    localStorage.setItem("feylore-visual-theme", result.id);
  }, []);
  useLayoutEffect(() => {
    setThemeId(
      localStorage.getItem("feylore-visual-theme") ?? DEFAULT_THEME_ID,
    );
  }, [setThemeId]);
  return (
    <ThemeContext.Provider
      value={{ ...value, themeId, setThemeId, diagnostics }}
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

import { useEffect, useRef, useState } from "react";
import { useAuth } from "../app/auth-context";
import { useInstance } from "../app/instance-context";
import { api } from "../app/api";
import { loadFontFamily } from "./loadFontFamily";
import {
  getCachedFontDescriptor,
  setCachedFontDescriptor,
  clearCachedFontDescriptor,
  clearAllFontCaches,
} from "./fontCache";
import { APPLICATION_FONT_CHANGE_EVENT } from "./font-events";
import type { FontFamilyResponse } from "@shared/fonts";
import type { CachedFontDescriptor } from "./types";

/**
 * Apply resolved font family CSS variables to the document root.
 * Only --font-ui and --font-display are overridden; reading and mono
 * remain controlled by tokens.css defaults.
 */
function applyFontVariables(cssFamily: string, category: string): void {
  const fallback =
    category === "serif"
      ? "Georgia, serif"
      : category === "monospace"
        ? "ui-monospace, monospace"
        : "system-ui, sans-serif";
  const stack = `"${cssFamily}", ${fallback}`;
  document.documentElement.dataset.customFont = "true";
  document.documentElement.style.setProperty("--font-ui", stack);
  document.documentElement.style.setProperty("--font-display", stack);
}

function clearFontVariables(): void {
  delete document.documentElement.dataset.customFont;
  document.documentElement.style.removeProperty("--font-ui");
  document.documentElement.style.removeProperty("--font-display");
}

/**
 * FontSync — resolves and applies the user's application font preference.
 *
 * Resolution order: user preference → instance default → tokens.css defaults.
 * Loads font faces via the FontFace API and caches descriptors in localStorage
 * for instant application on next page load.
 *
 * Place this component next to ThemeSync in the app shell.
 */
export function FontSync() {
  const { user, loading } = useAuth();
  const { defaultApplicationFontFamilyId } = useInstance();
  const appliedRef = useRef<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    const onChanged = () => {
      appliedRef.current = null;
      setReloadNonce((n) => n + 1);
    };
    window.addEventListener(APPLICATION_FONT_CHANGE_EVENT, onChanged);
    return () =>
      window.removeEventListener(APPLICATION_FONT_CHANGE_EVENT, onChanged);
  }, []);

  useEffect(() => {
    if (loading) return;
    let active = true;

    if (!user) {
      clearFontVariables();
      appliedRef.current = null;
      return;
    }

    const cached = getCachedFontDescriptor(user.id);
    if (cached) {
      applyFontVariables(cached.cssFamily, cached.category);
      void loadFontFamily(cached.cssFamily, cached.faces, {
        credentials: cached.group !== "built_in",
      });
      appliedRef.current = cached.familyId;
    }

    void (async () => {
      try {
        const { data } = await api<{
          data: { applicationFontFamilyId: string | null };
        }>("/settings/appearance");

        if (!active) return;

        const familyId =
          data.applicationFontFamilyId ??
          defaultApplicationFontFamilyId ??
          null;

        if (!familyId) {
          clearCachedFontDescriptor();
          clearFontVariables();
          appliedRef.current = null;
          return;
        }

        if (appliedRef.current === familyId) return;

        const { data: fonts } = await api<{ data: FontFamilyResponse[] }>(
          "/fonts?includeFaces=true",
        );
        if (!active) return;

        const family = fonts.find((f) => f.id === familyId);
        if (!family?.faces?.length) {
          clearFontVariables();
          appliedRef.current = null;
          return;
        }

        const faces = family.faces.map((f) => ({
          url: f.url,
          format: f.format,
          weightMin: f.weightMin,
          weightMax: f.weightMax,
          style: f.style,
        }));

        await loadFontFamily(family.cssFamily, faces, {
          credentials: family.group !== "built_in",
        });

        if (!active) return;

        applyFontVariables(family.cssFamily, family.category);
        appliedRef.current = familyId;

        const descriptor: CachedFontDescriptor = {
          familyId: family.id,
          cssFamily: family.cssFamily,
          category: family.category,
          group: family.group,
          faces,
          cachedAt: new Date().toISOString(),
          userId: user.id,
        };
        setCachedFontDescriptor(descriptor);
      } catch {
        // Font loading is best-effort; fall through to CSS defaults
      }
    })();

    return () => {
      active = false;
    };
  }, [user, loading, defaultApplicationFontFamilyId, reloadNonce]);

  useEffect(() => {
    if (!loading && !user) {
      void clearAllFontCaches();
      clearFontVariables();
    }
  }, [user, loading]);

  return null;
}

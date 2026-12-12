import { useEffect } from "react";
import { useAuth } from "../app/auth-context";
import { useInstance } from "../app/instance-context";
import { useThemeContext } from "./ThemeProvider";
import { api } from "../app/api";
import { resolveThemeIdentity } from "./registry";
import type { ThemePreference } from "./useTheme";
import type { AnimationPreference } from "@shared/settings";
import { useAnimationPolicy } from "../animation/useAnimationPolicy";
import {
  bindAppearanceAccount,
  clearAppearanceSession,
  getAppearanceAccount,
  getCachedThemePreference,
  getCachedVisualThemeId,
} from "./appearanceCache";

function isThemePreference(
  value: string | undefined | null,
): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

/** Applies theme: authenticated user preference, else installation default. */
export function ThemeSync() {
  const { user, loading } = useAuth();
  const { defaultTheme, defaultThemeId } = useInstance();
  const { syncFromServer, setThemeId } = useThemeContext();
  const { setUserPreference } = useAnimationPolicy();

  useEffect(() => {
    if (loading) return;
    let active = true;

    if (!user) {
      clearAppearanceSession();
      setThemeId(resolveThemeIdentity(null, defaultThemeId).id);
      setUserPreference("follow-instance");
      syncFromServer(defaultTheme);
      return () => {
        active = false;
      };
    }

    const userId = user.id;
    bindAppearanceAccount(userId);

    // Apply account-scoped cache immediately to reduce flash before the API returns.
    const cachedPref = getCachedThemePreference(userId);
    const cachedVisual = getCachedVisualThemeId(userId);
    if (cachedPref) {
      syncFromServer(cachedPref);
    } else if (isThemePreference(user.theme)) {
      syncFromServer(user.theme);
    }
    if (cachedVisual) {
      setThemeId(resolveThemeIdentity(cachedVisual, defaultThemeId).id);
    }

    void api<{
      data: {
        theme: ThemePreference;
        themeId: string | null;
        animationPreference: AnimationPreference;
      };
    }>("/settings/appearance")
      .then(({ data }) => {
        if (!active || getAppearanceAccount() !== userId) return;
        setThemeId(resolveThemeIdentity(data.themeId, defaultThemeId).id);
        setUserPreference(data.animationPreference);
        if (isThemePreference(data.theme)) {
          syncFromServer(data.theme);
        }
      })
      .catch((error: unknown) => {
        if (!active || getAppearanceAccount() !== userId) return;
        if (!getCachedVisualThemeId(userId)) {
          setThemeId(resolveThemeIdentity(null, defaultThemeId).id);
        }
        setUserPreference("reduced");
        console.error(
          "Could not load personal animation preference; decorative motion remains disabled.",
          error,
        );
      });

    return () => {
      active = false;
    };
  }, [
    user,
    loading,
    defaultTheme,
    defaultThemeId,
    setThemeId,
    setUserPreference,
    syncFromServer,
  ]);

  return null;
}

import { useEffect } from "react";
import { useAuth } from "../app/auth-context";
import { useInstance } from "../app/instance-context";
import { useThemeContext } from "./ThemeProvider";
import { api } from "../app/api";
import {
  expectedAccountHeaders,
  sessionMatchesExpectedAccount,
} from "../app/session-account";
import { resolveThemeIdentity } from "./registry";
import type { ThemePreference } from "./useTheme";
import type {
  AnimationPreference,
  MotionProfileSetting,
} from "@shared/settings";
import { useAnimationPolicy } from "../animation/useAnimationPolicy";
import {
  bindAppearanceAccount,
  clearAppearanceSession,
  clearCachedDarkThemeId,
  clearCachedLightThemeId,
  clearCachedMotionProfile,
  clearCachedVisualThemeId,
  getAppearanceAccount,
  getAppearanceGeneration,
  getCachedDarkThemeId,
  getCachedLightThemeId,
  getCachedMotionProfile,
  getCachedThemePreference,
  getCachedVisualThemeId,
  setCachedDarkThemeId,
  setCachedLightThemeId,
  setCachedMotionProfile,
  setCachedThemePreference,
  setCachedVisualThemeId,
} from "./appearanceCache";

function isThemePreference(
  value: string | undefined | null,
): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

/** Applies categorized themes and motion profile: authenticated user preference, else instance default. */
export function ThemeSync() {
  const { user, loading } = useAuth();
  const {
    defaultTheme,
    defaultThemeId,
    defaultDarkThemeId,
    defaultLightThemeId,
  } = useInstance();
  const {
    syncFromServer,
    setThemeId,
    setDarkThemeId,
    setLightThemeId,
    setInstanceThemeDefaults,
  } = useThemeContext();
  const { setUserPreference, setUserMotionProfile } = useAnimationPolicy();

  useEffect(() => {
    setInstanceThemeDefaults({
      dark: defaultDarkThemeId,
      light: defaultLightThemeId,
    });
  }, [defaultDarkThemeId, defaultLightThemeId, setInstanceThemeDefaults]);

  useEffect(() => {
    if (loading) return;
    let active = true;

    if (!user) {
      clearAppearanceSession();
      setThemeId(resolveThemeIdentity(null, defaultThemeId).id);
      setDarkThemeId(null);
      setLightThemeId(null);
      setUserPreference("follow-instance");
      setUserMotionProfile(null);
      syncFromServer(defaultTheme);
      return () => {
        active = false;
      };
    }

    const userId = user.id;
    bindAppearanceAccount(userId);
    const generation = getAppearanceGeneration();

    // Apply account-scoped cache immediately to reduce flash before the API returns.
    const cachedPref = getCachedThemePreference(userId);
    const cachedVisual = getCachedVisualThemeId(userId);
    const cachedDark = getCachedDarkThemeId(userId);
    const cachedLight = getCachedLightThemeId(userId);
    const cachedMotion = getCachedMotionProfile(userId);
    if (cachedPref) {
      syncFromServer(cachedPref);
    } else if (isThemePreference(user.theme)) {
      syncFromServer(user.theme);
    }
    if (cachedVisual) {
      setThemeId(resolveThemeIdentity(cachedVisual, defaultThemeId).id);
    }
    setDarkThemeId(cachedDark);
    setLightThemeId(cachedLight);
    if (cachedMotion) {
      setUserMotionProfile(cachedMotion);
    }

    void (async () => {
      try {
        if (
          !active ||
          getAppearanceAccount() !== userId ||
          getAppearanceGeneration() !== generation
        ) {
          return;
        }
        if (!(await sessionMatchesExpectedAccount(userId))) {
          return;
        }
        if (
          !active ||
          getAppearanceAccount() !== userId ||
          getAppearanceGeneration() !== generation
        ) {
          return;
        }

        const { data } = await api<{
          data: {
            theme: ThemePreference;
            themeId: string | null;
            darkThemeId?: string | null;
            lightThemeId?: string | null;
            animationPreference: AnimationPreference;
            motionProfile?: MotionProfileSetting | null;
          };
        }>("/settings/appearance", {
          headers: expectedAccountHeaders(userId),
        });

        if (
          !active ||
          getAppearanceAccount() !== userId ||
          getAppearanceGeneration() !== generation
        ) {
          return;
        }
        // Re-check cookie session before attributing the response to this tab.
        if (!(await sessionMatchesExpectedAccount(userId))) {
          return;
        }
        if (
          !active ||
          getAppearanceAccount() !== userId ||
          getAppearanceGeneration() !== generation
        ) {
          return;
        }

        if (data.themeId) {
          setCachedVisualThemeId(userId, data.themeId);
        } else {
          clearCachedVisualThemeId(userId);
        }
        if (data.darkThemeId) {
          setCachedDarkThemeId(userId, data.darkThemeId);
        } else {
          clearCachedDarkThemeId(userId);
        }
        if (data.lightThemeId) {
          setCachedLightThemeId(userId, data.lightThemeId);
        } else {
          clearCachedLightThemeId(userId);
        }
        if (data.motionProfile) {
          setCachedMotionProfile(userId, data.motionProfile);
        } else {
          clearCachedMotionProfile(userId);
        }

        setThemeId(resolveThemeIdentity(data.themeId, defaultThemeId).id);
        setDarkThemeId(data.darkThemeId ?? null);
        setLightThemeId(data.lightThemeId ?? null);
        setUserPreference(data.animationPreference);
        setUserMotionProfile(data.motionProfile ?? null);
        if (isThemePreference(data.theme)) {
          setCachedThemePreference(userId, data.theme);
          syncFromServer(data.theme);
        }
      } catch (error: unknown) {
        if (
          !active ||
          getAppearanceAccount() !== userId ||
          getAppearanceGeneration() !== generation
        ) {
          return;
        }
        if (!getCachedVisualThemeId(userId)) {
          setThemeId(resolveThemeIdentity(null, defaultThemeId).id);
        }
        setUserPreference("reduced");
        setUserMotionProfile("reduced");
        console.error(
          "Could not load personal animation preference; decorative motion remains disabled.",
          error,
        );
      }
    })();

    return () => {
      active = false;
    };
  }, [
    user,
    loading,
    defaultTheme,
    defaultThemeId,
    setThemeId,
    setDarkThemeId,
    setLightThemeId,
    setUserPreference,
    setUserMotionProfile,
    syncFromServer,
  ]);

  return null;
}

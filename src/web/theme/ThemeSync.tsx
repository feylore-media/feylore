import { useEffect } from "react";
import { useAuth } from "../app/auth-context";
import { useInstance } from "../app/instance-context";
import { useThemeContext } from "./ThemeProvider";
import { api } from "../app/api";
import { resolveThemeIdentity } from "./registry";
import type { ThemePreference } from "./useTheme";
import type { AnimationPreference } from "@shared/settings";
import { useAnimationPolicy } from "../animation/useAnimationPolicy";

function isThemePreference(
  value: string | undefined,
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
      setThemeId(resolveThemeIdentity(null, defaultThemeId).id);
      setUserPreference("follow-instance");
    } else {
      void api<{
        data: {
          themeId: string | null;
          animationPreference: AnimationPreference;
        };
      }>("/settings/appearance")
        .then(({ data }) => {
          if (active) {
            setThemeId(resolveThemeIdentity(data.themeId, defaultThemeId).id);
            setUserPreference(data.animationPreference);
          }
        })
        .catch((error: unknown) => {
          if (active) {
            setThemeId(resolveThemeIdentity(null, defaultThemeId).id);
            setUserPreference("reduced");
            console.error(
              "Could not load personal animation preference; decorative motion remains disabled.",
              error,
            );
          }
        });
    }
    return () => {
      active = false;
    };
  }, [user, loading, defaultThemeId, setThemeId, setUserPreference]);

  useEffect(() => {
    if (loading) return;
    if (user?.theme && isThemePreference(user.theme)) {
      syncFromServer(user.theme);
      return;
    }
    if (!user) {
      syncFromServer(defaultTheme);
    }
  }, [user?.theme, user, loading, defaultTheme, syncFromServer]);

  return null;
}

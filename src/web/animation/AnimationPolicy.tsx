import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import type { AnimationPreference } from "@shared/settings";
import { useAuth } from "../app/auth-context";
import { useInstance } from "../app/instance-context";
import { AnimationPolicyContext } from "./animation-policy-context";

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => window.matchMedia(query).matches,
  );

  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);

  return matches;
}

export function AnimationPolicyProvider({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const { animationsEnabled, loaded: instanceLoaded } = useInstance();
  const [animationPreference, setAnimationPreference] =
    useState<AnimationPreference>("follow-instance");
  const [animationPreferenceLoaded, setAnimationPreferenceLoaded] =
    useState(false);
  const prefersReducedMotion = useMediaQuery(
    "(prefers-reduced-motion: reduce)",
  );
  const isCompactViewport = useMediaQuery("(max-width: 767px)");
  const [documentVisible, setDocumentVisible] = useState(
    () => document.visibilityState === "visible",
  );

  useEffect(() => {
    if (loading) {
      setAnimationPreferenceLoaded(false);
    } else if (!user) {
      setAnimationPreference("follow-instance");
      setAnimationPreferenceLoaded(true);
    } else {
      setAnimationPreferenceLoaded(false);
    }
  }, [loading, user]);

  useEffect(() => {
    const updateVisibility = () =>
      setDocumentVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", updateVisibility);
    return () =>
      document.removeEventListener("visibilitychange", updateVisibility);
  }, []);

  const setUserPreference = useCallback((preference: AnimationPreference) => {
    setAnimationPreference(preference);
    setAnimationPreferenceLoaded(true);
  }, []);

  const decorativeMotionEnabled =
    instanceLoaded &&
    animationsEnabled &&
    !loading &&
    (!user ||
      (animationPreferenceLoaded &&
        animationPreference === "follow-instance")) &&
    !prefersReducedMotion;

  useLayoutEffect(() => {
    document.documentElement.dataset.decorativeMotion = decorativeMotionEnabled
      ? "enabled"
      : "disabled";
    return () => {
      document.documentElement.dataset.decorativeMotion = "disabled";
    };
  }, [decorativeMotionEnabled]);

  return (
    <AnimationPolicyContext.Provider
      value={{
        decorativeMotionEnabled,
        ambientEffectsEnabled: decorativeMotionEnabled && !isCompactViewport,
        animationPreference,
        animationPreferenceLoaded,
        documentVisible,
        setUserPreference,
      }}
    >
      {children}
    </AnimationPolicyContext.Provider>
  );
}

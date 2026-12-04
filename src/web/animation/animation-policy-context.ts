import { createContext } from "react";
import type { AnimationPreference } from "@shared/settings";

export interface AnimationPolicyValue {
  decorativeMotionEnabled: boolean;
  ambientEffectsEnabled: boolean;
  animationPreference: AnimationPreference;
  animationPreferenceLoaded: boolean;
  documentVisible: boolean;
  setUserPreference: (preference: AnimationPreference) => void;
}

export const AnimationPolicyContext =
  createContext<AnimationPolicyValue | null>(null);

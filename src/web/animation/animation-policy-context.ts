import { createContext } from "react";
import type { AnimationPreference } from "@shared/settings";
import type { MotionProfile } from "../motion/registry";

export interface AnimationPolicyValue {
  decorativeMotionEnabled: boolean;
  ambientEffectsEnabled: boolean;
  animationPreference: AnimationPreference;
  animationPreferenceLoaded: boolean;
  motionProfile: MotionProfile;
  userMotionProfile: MotionProfile | null;
  documentVisible: boolean;
  setUserPreference: (preference: AnimationPreference) => void;
  setUserMotionProfile: (profile: MotionProfile | null) => void;
}

export const AnimationPolicyContext =
  createContext<AnimationPolicyValue | null>(null);

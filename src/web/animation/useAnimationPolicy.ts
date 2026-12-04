import { useContext } from "react";
import { AnimationPolicyContext } from "./animation-policy-context";

export function useAnimationPolicy() {
  const value = useContext(AnimationPolicyContext);
  if (!value) {
    throw new Error(
      "useAnimationPolicy must be used within AnimationPolicyProvider",
    );
  }
  return value;
}

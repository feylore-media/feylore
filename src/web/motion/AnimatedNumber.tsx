import { useContext, useEffect, useState } from "react";
import type { MotionProfile } from "./registry";
import { AnimationPolicyContext } from "../animation/animation-policy-context";

/**
 * Bounded animated statistic number (Motion Primitives pattern).
 * Reads the active MotionProfile from AnimationPolicyContext by default
 * (overridable via prop) and animates only under MotionProfile "full".
 */
export function AnimatedNumber({
  value,
  motionProfile,
  durationMs = 360,
  className = "",
}: {
  value: number;
  motionProfile?: MotionProfile;
  durationMs?: number;
  className?: string;
}) {
  const policy = useContext(AnimationPolicyContext);
  const effectiveProfile = motionProfile ?? policy?.motionProfile ?? "full";
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    if (
      effectiveProfile !== "full" ||
      typeof requestAnimationFrame !== "function"
    ) {
      setDisplay(value);
      return;
    }
    let frameId = 0;
    const start = performance.now();
    const from = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(from + (value - from) * eased));
      if (progress < 1) frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [value, effectiveProfile, durationMs]);

  return (
    <span className={className} style={{ fontVariantNumeric: "tabular-nums" }}>
      {display.toLocaleString()}
    </span>
  );
}

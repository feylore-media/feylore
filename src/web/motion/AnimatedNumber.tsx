import { useEffect, useState } from "react";
import type { MotionProfile } from "./registry";

/**
 * Bounded animated statistic number (Motion Primitives pattern).
 * Animates only under MotionProfile "full"; renders instantaneously under "reduced" / "off".
 */
export function AnimatedNumber({
  value,
  motionProfile = "full",
  durationMs = 360,
  className = "",
}: {
  value: number;
  motionProfile?: MotionProfile;
  durationMs?: number;
  className?: string;
}) {
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    if (
      motionProfile !== "full" ||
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
  }, [value, motionProfile, durationMs]);

  return (
    <span className={className} style={{ fontVariantNumeric: "tabular-nums" }}>
      {display.toLocaleString()}
    </span>
  );
}

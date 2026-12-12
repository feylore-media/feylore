import type { HTMLAttributes } from "react";
import "./effects.css";
import type { MotionEffectId } from "./registry";

type InteractionEffect = Extract<
  MotionEffectId,
  "lift" | "pop" | "press" | "glow" | "reveal"
>;

export function MotionSurface({
  effect = "lift",
  active = false,
  className = "",
  children,
  ...props
}: {
  effect?: InteractionEffect;
  active?: boolean;
  children: React.ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`motionSurface ${className}`}
      data-effect={effect}
      data-active={active ? "true" : undefined}
      {...props}
    >
      {children}
    </div>
  );
}

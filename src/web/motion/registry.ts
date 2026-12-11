/** Declarative motion contract — application owns implementations in effects.css. */

export const MOTION_CONTRACT_VERSION = 1;

export const MOTION_EFFECTS = [
  "lift",
  "pop",
  "press",
  "glow",
  "reveal",
  "falling-particles",
] as const;

export type MotionEffectId = (typeof MOTION_EFFECTS)[number];

export type MotionTrigger =
  | "hover"
  | "press"
  | "enter"
  | "ambient"
  | "celebration";

export interface MotionPreset {
  effect: MotionEffectId;
  durationMs?: number;
  distancePx?: number;
  scale?: number;
  intensity?: "subtle" | "balanced" | "expressive";
}

export interface DecorativeSlotDefinition {
  effect: Extract<MotionEffectId, "falling-particles">;
  asset: string;
  maxParticles: number;
  /** CSS mask/image URL relative to public root when using mask assets. */
}

/** Built-in presets. Theme overrides may replace values within bounds later. */
export const motionPresets = {
  "mediaCard.hover": { effect: "lift", durationMs: 180, distancePx: 4 },
  "button.press": { effect: "press", scale: 0.97 },
  "dialog.enter": { effect: "reveal", durationMs: 220 },
  "surface.glow": { effect: "glow" },
  "surface.pop": { effect: "pop" },
} as const satisfies Record<string, MotionPreset>;

export const decorativeSlots = {
  "login.background": {
    effect: "falling-particles",
    asset: "/brand/login/leaf.svg",
    maxParticles: 8,
  },
} as const satisfies Record<string, DecorativeSlotDefinition>;

export function isMotionEffect(id: string): id is MotionEffectId {
  return (MOTION_EFFECTS as readonly string[]).includes(id);
}

export function resolveMotionPreset(
  id: keyof typeof motionPresets,
): MotionPreset {
  return motionPresets[id];
}

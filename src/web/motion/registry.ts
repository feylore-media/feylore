/**
 * Declarative motion contract — application owns implementations in effects.css
 * and src/web/motion/*. Themes select bounded presets; they never supply
 * executable animation code or arbitrary keyframes.
 */

export const MOTION_CONTRACT_VERSION = 1;

export const MOTION_PROFILES = ["full", "reduced", "off"] as const;
export type MotionProfile = (typeof MOTION_PROFILES)[number];

export interface MotionProfileCapabilities {
  movingSelection: "smooth" | "brief" | "instant";
  animatedIcons: "full" | "simplified" | "none";
  dialogTransitions: "full" | "fade" | "instant";
  continuousShelves: boolean;
  artworkHoverLift: boolean;
  animatedStats: boolean;
  decorativeBlossom: boolean;
  staggeredEntrances: "limited" | "none";
  loadingFeedback: "animated" | "simplified" | "static";
}

export const MOTION_PROFILE_CAPABILITIES: Record<
  MotionProfile,
  MotionProfileCapabilities
> = {
  full: {
    movingSelection: "smooth",
    animatedIcons: "full",
    dialogTransitions: "full",
    continuousShelves: true,
    artworkHoverLift: true,
    animatedStats: true,
    decorativeBlossom: true,
    staggeredEntrances: "limited",
    loadingFeedback: "animated",
  },
  reduced: {
    movingSelection: "brief",
    animatedIcons: "simplified",
    dialogTransitions: "fade",
    continuousShelves: false,
    artworkHoverLift: false,
    animatedStats: false,
    decorativeBlossom: false,
    staggeredEntrances: "none",
    loadingFeedback: "simplified",
  },
  off: {
    movingSelection: "instant",
    animatedIcons: "none",
    dialogTransitions: "instant",
    continuousShelves: false,
    artworkHoverLift: false,
    animatedStats: false,
    decorativeBlossom: false,
    staggeredEntrances: "none",
    loadingFeedback: "static",
  },
};

export const MOTION_EFFECTS = [
  "lift",
  "pop",
  "press",
  "glow",
  "reveal",
  "falling-particles",
  "bubble",
  "icon-pop",
  "panel",
  "continuous-slider",
  "count-up",
] as const;

export type MotionEffectId = (typeof MOTION_EFFECTS)[number];

export type MotionTrigger =
  | "hover"
  | "press"
  | "enter"
  | "ambient"
  | "celebration"
  | "selection"
  | "state-change";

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
}

/** Built-in presets. Theme overrides may select bounded preset parameters only. */
export const motionPresets = {
  "mediaCard.hover": { effect: "lift", durationMs: 180, distancePx: 4 },
  "button.press": { effect: "press", scale: 0.97 },
  "dialog.enter": { effect: "reveal", durationMs: 220 },
  "surface.glow": { effect: "glow" },
  "surface.pop": { effect: "pop" },
  "selection.bubble": { effect: "bubble", durationMs: 200 },
  "icon.toggle": { effect: "icon-pop", durationMs: 210, scale: 1.16 },
  "panel.switch": { effect: "panel", durationMs: 170 },
  "discovery.slider": { effect: "continuous-slider", durationMs: 36000 },
  "stat.count": { effect: "count-up", durationMs: 380 },
} as const satisfies Record<string, MotionPreset>;

export const decorativeSlots = {
  "login.background": {
    effect: "falling-particles",
    asset: "/brand/login/leaf.svg",
    maxParticles: 8,
  },
} as const satisfies Record<string, DecorativeSlotDefinition>;

/**
 * Resolves effective motion profile: user choice -> instance default -> "full".
 * System `prefers-reduced-motion: reduce` downgrades "full" to "reduced" while
 * preserving an explicit "off" selection.
 */
export function resolveMotionProfile(options: {
  userProfile?: MotionProfile | null;
  instanceDefault?: MotionProfile | null;
  prefersReducedMotion?: boolean;
}): MotionProfile {
  const base: MotionProfile =
    options.userProfile ?? options.instanceDefault ?? "full";
  if (options.prefersReducedMotion && base === "full") {
    return "reduced";
  }
  return base;
}

export function getMotionCapabilities(
  profile: MotionProfile,
): MotionProfileCapabilities {
  return MOTION_PROFILE_CAPABILITIES[profile];
}

export function isMotionEffect(id: string): id is MotionEffectId {
  return (MOTION_EFFECTS as readonly string[]).includes(id);
}

export function resolveMotionPreset(
  id: keyof typeof motionPresets,
): MotionPreset {
  return motionPresets[id];
}

import { z } from "zod";

export const SIMPLE_RATING_SCALES = [
  "5_star_half",
  "5_star_whole",
  "10_point",
  "10_point_whole",
] as const;

export type SimpleRatingScale = (typeof SIMPLE_RATING_SCALES)[number];

export const RATING_SOURCE_SCALES = [
  ...SIMPLE_RATING_SCALES,
  "advanced",
] as const;

export type RatingSourceScale = (typeof RATING_SOURCE_SCALES)[number];

export const USER_RATING_MODES = ["disabled", "simple", "advanced"] as const;
export type UserRatingMode = (typeof USER_RATING_MODES)[number];

export const RATING_MODULE_IDS = [
  "movies",
  "tv",
  "live_tv",
  "books",
  "audiobooks",
  "music",
  "comics",
  "podcasts",
  "ttrpg",
  "general",
] as const;

export type RatingModuleId = (typeof RATING_MODULE_IDS)[number];

export const USER_RATING_PREFERENCES_KEY = "ratingPreferences";
export const INSTANCE_USER_RATING_DEFAULTS_KEY = "ratings.user_defaults.v1";

export const moduleRatingOverrideSchema = z.object({
  mode: z.enum(USER_RATING_MODES).optional(),
  simpleScale: z.enum(SIMPLE_RATING_SCALES).optional(),
  templateId: z.string().uuid().nullable().optional(),
});

export const userRatingPreferencesSchema = z.object({
  mode: z.enum(USER_RATING_MODES).default("simple"),
  simpleScale: z.enum(SIMPLE_RATING_SCALES).default("5_star_half"),
  defaultTemplateId: z.string().uuid().nullable().default(null),
  moduleOverrides: z.record(z.string(), moduleRatingOverrideSchema).default({}),
});

export type UserRatingPreferences = z.infer<typeof userRatingPreferencesSchema>;

export const DEFAULT_USER_RATING_PREFERENCES: UserRatingPreferences =
  userRatingPreferencesSchema.parse({
    mode: "simple",
    simpleScale: "5_star_half",
    defaultTemplateId: null,
    moduleOverrides: {
      music: { mode: "disabled" },
      podcasts: { mode: "disabled" },
      live_tv: { mode: "disabled" },
    },
  });

export const ratingCriterionSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_]+$/),
  name: z.string().trim().min(1).max(100),
  description: z.string().max(400).nullable().optional(),
  weight: z.number().min(0).max(10).default(1),
  minScore: z.number().min(0).max(10).default(1),
  maxScore: z.number().min(1).max(10).default(10),
  displayOrder: z.number().int().min(0).default(0),
});

export type RatingCriterion = z.infer<typeof ratingCriterionSchema>;

export const createRatingTemplateSchema = z.object({
  moduleId: z.enum(RATING_MODULE_IDS),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).nullable().optional(),
  isDefault: z.boolean().optional(),
  criteria: z.array(ratingCriterionSchema).min(2).max(16),
});

export const updateRatingTemplateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).nullable().optional(),
  isDefault: z.boolean().optional(),
  criteria: z.array(ratingCriterionSchema).min(2).max(16).optional(),
});

export const externalRatingProvenanceSchema = z.object({
  provider: z.string().min(1).max(64),
  originalValue: z.number(),
  originalScale: z.string().min(1).max(64),
  syncedAt: z.string().datetime(),
});

export type ExternalRatingProvenance = z.infer<
  typeof externalRatingProvenanceSchema
>;

export const RATING_EVENT_TYPES = [
  "initial",
  "correction",
  "re_rating",
  "occurrence_rating",
  "removed",
] as const;
export type RatingEventType = (typeof RATING_EVENT_TYPES)[number];

export const upsertSimpleRatingSchema = z
  .object({
    mode: z.literal("simple").default("simple"),
    scale: z.enum(SIMPLE_RATING_SCALES).default("5_star_half"),
    value: z.number().min(0.5).max(10),
    externalProvenance: externalRatingProvenanceSchema.optional(),
    eventType: z.enum(RATING_EVENT_TYPES).optional(),
    occurrenceId: z.string().uuid().nullable().optional(),
    note: z.string().max(500).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.scale === "5_star_whole") {
      if (data.value < 1 || data.value > 5 || !Number.isInteger(data.value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["value"],
          message: "5-star whole ratings must be an integer between 1 and 5",
        });
      }
    } else if (data.scale === "5_star_half") {
      if (
        data.value < 0.5 ||
        data.value > 5 ||
        !Number.isInteger(data.value * 2)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["value"],
          message: "5-star ratings must be between 0.5 and 5 in 0.5 increments",
        });
      }
    } else if (data.scale === "10_point_whole") {
      if (data.value < 1 || data.value > 10 || !Number.isInteger(data.value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["value"],
          message: "10-point whole ratings must be an integer between 1 and 10",
        });
      }
    } else if (data.scale === "10_point") {
      if (
        data.value < 0.5 ||
        data.value > 10 ||
        !Number.isInteger(data.value * 2)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["value"],
          message:
            "10-point ratings must be between 0.5 and 10 in 0.5 increments",
        });
      }
    }
  });

export const upsertAdvancedRatingSchema = z.object({
  mode: z.literal("advanced"),
  templateId: z.string().uuid(),
  criteriaScores: z.record(z.string(), z.number().min(0).max(10)),
  manualOverrideCanonicalScore: z
    .number()
    .min(0)
    .max(100)
    .nullable()
    .optional(),
  notes: z.string().max(4000).nullable().optional(),
  eventType: z.enum(RATING_EVENT_TYPES).optional(),
  occurrenceId: z.string().uuid().nullable().optional(),
});

export const experienceAttributeInputSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_]+$/),
  label: z.string().trim().min(1).max(80),
  valueNumber: z.number().min(0).max(10).nullable().optional(),
  valueText: z.string().trim().max(120).nullable().optional(),
  scaleMax: z.number().int().min(1).max(10).nullable().optional(),
});

export const upsertExperienceAttributesSchema = z.object({
  attributes: z.array(experienceAttributeInputSchema).max(20),
});

export interface UserRatingEventPublic {
  id: string;
  eventType: RatingEventType;
  rating: number | null;
  canonicalScore: number | null;
  sourceScale: string | null;
  sourceValue: number | null;
  templateId: string | null;
  templateRevisionId: string | null;
  criteriaScores: Record<string, number> | null;
  occurrenceId: string | null;
  note: string | null;
  recordedAt: string;
}

export interface UserExperienceAttributePublic {
  id: string;
  key: string;
  label: string;
  valueNumber: number | null;
  valueText: string | null;
  scaleMax: number | null;
  updatedAt: string;
}

export const upsertRatingInputSchema = z.union([
  upsertAdvancedRatingSchema,
  upsertSimpleRatingSchema,
]);

export interface RatingTemplatePublic {
  id: string;
  ownerUserId: string | null;
  isBuiltIn: boolean;
  moduleId: RatingModuleId;
  name: string;
  description: string | null;
  isDefault: boolean;
  currentRevisionId: string;
  versionNumber: number;
  criteria: RatingCriterion[];
}

export interface UserAdvancedRatingPublic {
  id: string;
  templateId: string;
  templateRevisionId: string;
  templateName: string;
  templateVersionNumber: number;
  criteria: RatingCriterion[];
  criteriaScores: Record<string, number>;
  calculatedCanonicalScore: number;
  manualOverrideCanonicalScore: number | null;
  effectiveCanonicalScore: number;
  notes: string | null;
  updatedAt: string;
}

export interface SubjectRatingSummary {
  subjectType: string;
  subjectId: string;
  userRating: {
    canonicalScore: number;
    starValue: number;
    sourceScale: RatingSourceScale;
    sourceValue: number;
    externalProvenance: ExternalRatingProvenance | null;
    advanced: UserAdvancedRatingPublic | null;
    updatedAt: string;
  } | null;
  aggregate: {
    count: number;
    averageCanonicalScore: number | null;
    averageStarValue: number | null;
  };
}

/**
 * Convert a rating value from a simple scale onto Feylore's canonical 0..100 scale.
 */
export function toCanonicalScore(
  value: number,
  scale: SimpleRatingScale,
): number {
  if (scale === "10_point" || scale === "10_point_whole") {
    return Math.round(Math.max(0, Math.min(100, value * 10)) * 100) / 100;
  }
  return Math.round(Math.max(0, Math.min(100, value * 20)) * 100) / 100;
}

/**
 * Convert canonical 0..100 score into the 0..5 star representation (preserving fractional precision).
 */
export function canonicalToStars(canonicalScore: number): number {
  return Math.round((canonicalScore / 20) * 100) / 100;
}

/**
 * Format canonical 0..100 score for display in a user's preferred simple scale without
 * mutating the underlying canonical value.
 */
export function displayOnSimpleScale(
  canonicalScore: number,
  scale: SimpleRatingScale,
): { value: number; max: number; formatted: string } {
  if (scale === "10_point" || scale === "10_point_whole") {
    const v = Math.round((canonicalScore / 10) * 10) / 10;
    const rounded = Math.round(v);
    if (scale === "10_point_whole") {
      return {
        value: v,
        max: 10,
        formatted: Number.isInteger(v) ? `${rounded}/10` : `${v}/10`,
      };
    }
    return { value: v, max: 10, formatted: `${v}/10` };
  }
  if (scale === "5_star_whole") {
    const exact = Math.round((canonicalScore / 20) * 100) / 100;
    const rounded = Math.round(exact);
    // Preserve display clarity if underlying rating is fractional
    return {
      value: exact,
      max: 5,
      formatted: Number.isInteger(exact) ? `${rounded}/5` : `${exact}/5`,
    };
  }
  const v = Math.round((canonicalScore / 20) * 100) / 100;
  return { value: v, max: 5, formatted: `${v}/5` };
}

/**
 * Weighted average of criterion scores normalized to canonical 0..100.
 */
export function calculateWeightedCanonicalScore(
  criteria: readonly RatingCriterion[],
  scores: Record<string, number>,
): number | null {
  let weightedSum = 0;
  let totalWeight = 0;
  for (const c of criteria) {
    const raw = scores[c.key];
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    if (c.weight <= 0) continue;
    const clamped = Math.max(c.minScore, Math.min(c.maxScore, raw));
    const normalized = (clamped / c.maxScore) * 100;
    weightedSum += normalized * c.weight;
    totalWeight += c.weight;
  }
  if (totalWeight <= 0) return null;
  return Math.round((weightedSum / totalWeight) * 100) / 100;
}

/**
 * Prevents external sync from overwriting a more precise local Feylore rating
 * with its rounded equivalent on an external provider's coarser scale.
 */
export function shouldPreserveMorePreciseLocalRating(
  localCanonical: number,
  incomingValue: number,
  incomingScale: SimpleRatingScale,
): boolean {
  if (incomingScale === "10_point") {
    const localAs10 = localCanonical / 10;
    return (
      Math.round(localAs10) === Math.round(incomingValue) &&
      Math.abs(localAs10 - Math.round(localAs10)) > 0.001
    );
  }
  if (incomingScale === "5_star_whole") {
    const localAs5 = localCanonical / 20;
    return (
      Math.round(localAs5) === Math.round(incomingValue) &&
      Math.abs(localAs5 - Math.round(localAs5)) > 0.001
    );
  }
  // 5_star_half
  const localAsHalf = Math.round((localCanonical / 20) * 2) / 2;
  return (
    Math.abs(localAsHalf - incomingValue) < 0.001 &&
    Math.abs(localCanonical - incomingValue * 20) > 0.01
  );
}

/**
 * Built-in starter templates (CAWPILE-inspired, module-appropriate, non-mandatory).
 */
export const BUILTIN_RATING_TEMPLATES: Array<{
  moduleId: RatingModuleId;
  name: string;
  description: string;
  criteria: RatingCriterion[];
}> = [
  {
    moduleId: "movies",
    name: "Film Breakdown (CAWPILE-Inspired)",
    description:
      "Balanced seven-dimension film rating covering screenplay, acting, direction, cinematography, sound, emotional impact, and rewatchability.",
    criteria: [
      {
        key: "story",
        name: "Story & Screenplay",
        description: "Plot structure, dialogue, and themes",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 0,
      },
      {
        key: "acting",
        name: "Acting & Performances",
        description: "Lead and supporting cast delivery",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 1,
      },
      {
        key: "direction",
        name: "Direction & Pacing",
        description: "Vision, rhythm, and editorial flow",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 2,
      },
      {
        key: "visuals",
        name: "Cinematography & Visuals",
        description: "Framing, lighting, production design, and VFX",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 3,
      },
      {
        key: "sound",
        name: "Sound & Score",
        description: "Musical score, sound design, and mix",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 4,
      },
      {
        key: "impact",
        name: "Emotional Impact",
        description: "Resonance, tension, or memorability",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 5,
      },
      {
        key: "rewatchability",
        name: "Rewatchability",
        description: "Desire to revisit or recommend",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 6,
      },
    ],
  },
  {
    moduleId: "tv",
    name: "Television Breakdown (CAWPILE-Inspired)",
    description:
      "Six-dimension TV rating tailored for serialized storytelling, character arcs, pacing, world-building, craft, and payoff.",
    criteria: [
      {
        key: "writing",
        name: "Writing & Plot",
        description: "Episode scripts and overarching narrative",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 0,
      },
      {
        key: "characters",
        name: "Characters & Cast",
        description: "Character depth, chemistry, and growth",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 1,
      },
      {
        key: "pacing",
        name: "Pacing & Season Arc",
        description: "Momentum across episodes and seasons",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 2,
      },
      {
        key: "world",
        name: "World & Atmosphere",
        description: "Setting, tone, and immersion",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 3,
      },
      {
        key: "craft",
        name: "Visuals & Sound",
        description: "Direction, cinematography, and score",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 4,
      },
      {
        key: "payoff",
        name: "Engagement & Payoff",
        description: "Hook factor and satisfying resolution",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 5,
      },
    ],
  },
  {
    moduleId: "books",
    name: "Classic CAWPILE",
    description:
      "Characters, Atmosphere, Writing, Plot, Intrigue, Logic, and Enjoyment.",
    criteria: [
      {
        key: "characters",
        name: "Characters",
        description: "Depth, voice, and development",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 0,
      },
      {
        key: "atmosphere",
        name: "Atmosphere",
        description: "Setting, mood, and world-building",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 1,
      },
      {
        key: "writing",
        name: "Writing",
        description: "Prose style, clarity, and craft",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 2,
      },
      {
        key: "plot",
        name: "Plot",
        description: "Narrative arc and pacing",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 3,
      },
      {
        key: "intrigue",
        name: "Intrigue",
        description: "Curiosity and page-turning momentum",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 4,
      },
      {
        key: "logic",
        name: "Logic",
        description: "Internal consistency and believability",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 5,
      },
      {
        key: "enjoyment",
        name: "Enjoyment",
        description: "Personal satisfaction and emotional resonance",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 6,
      },
    ],
  },
  {
    moduleId: "books",
    name: "Classic CAWPILE (Nonfiction)",
    description:
      "Clarity, Accuracy, Writing, Perspective, Insight, Logic, and Enjoyment.",
    criteria: [
      {
        key: "clarity",
        name: "Clarity",
        description: "Structure, accessibility, and explanation of concepts",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 0,
      },
      {
        key: "accuracy",
        name: "Accuracy",
        description: "Research rigor, citations, and factual grounding",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 1,
      },
      {
        key: "writing",
        name: "Writing",
        description: "Prose style, voice, and craft",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 2,
      },
      {
        key: "perspective",
        name: "Perspective",
        description: "Nuance, framing, and depth of analysis",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 3,
      },
      {
        key: "insight",
        name: "Insight",
        description: "Original takeaways and memorable ideas",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 4,
      },
      {
        key: "logic",
        name: "Logic",
        description: "Coherence of argument and evidence",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 5,
      },
      {
        key: "enjoyment",
        name: "Enjoyment",
        description: "Personal engagement and satisfaction",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 6,
      },
    ],
  },
  {
    moduleId: "music",
    name: "Album & Track Breakdown (CAWPILE-Inspired)",
    description:
      "Optional multidimensional music rubric covering songwriting, production, instrumentation, vocals/performance, sequencing, atmosphere, and replay value.",
    criteria: [
      {
        key: "songwriting",
        name: "Songwriting & Melody",
        description: "Composition, hooks, and lyrical craft",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 0,
      },
      {
        key: "production",
        name: "Production & Mix",
        description: "Sonic clarity, dynamics, and mastering",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 1,
      },
      {
        key: "instrumentation",
        name: "Instrumentation & Arrangement",
        description: "Musicianship, arrangement, and texture",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 2,
      },
      {
        key: "performance",
        name: "Vocals & Performance",
        description: "Delivery, expression, and energy",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 3,
      },
      {
        key: "cohesion",
        name: "Cohesion & Sequencing",
        description: "Track flow, pacing, and album arc",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 4,
      },
      {
        key: "replay",
        name: "Replay Value",
        description: "Desire to revisit and return to tracks",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 5,
      },
    ],
  },
  {
    moduleId: "podcasts",
    name: "Podcast Breakdown (CAWPILE-Inspired)",
    description:
      "Optional multidimensional podcast rubric covering hosts & chemistry, research & depth, storytelling, audio production, pacing, and replayability.",
    criteria: [
      {
        key: "hosts",
        name: "Hosts & Delivery",
        description: "Voice, chemistry, interviewing, and clarity",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 0,
      },
      {
        key: "depth",
        name: "Research & Insight",
        description: "Depth, accuracy, and substance of discussion",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 1,
      },
      {
        key: "storytelling",
        name: "Structure & Storytelling",
        description: "Narrative flow, framing, and cohesion",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 2,
      },
      {
        key: "production",
        name: "Audio Production",
        description: "Sound quality, editing, and sound design",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 3,
      },
      {
        key: "engagement",
        name: "Engagement & Value",
        description: "Overall enjoyment and takeaway",
        weight: 1,
        minScore: 1,
        maxScore: 10,
        displayOrder: 4,
      },
    ],
  },
];

/**
 * Instance feature & opt-in modules (Achievements, Challenges, TTRPG) as
 * distinct from the six metadata-configuration media modules in
 * `./media-modules.js`.
 *
 * Feature modules gate instance-wide product behavior and can be enabled or
 * disabled from Admin → Library → Modules. Disabling a module stops its
 * processing and hides its surfaces; stored data is retained so re-enabling
 * restores the feature.
 *
 * TTRPG is a V1 opt-in module disabled by default. Photos is deferred to V2
 * and is not registered as an enableable V1 module.
 */
export const FEATURE_MODULE_IDS = [
  "achievements",
  "challenges",
  "ttrpg",
] as const;

export type FeatureModuleId = (typeof FEATURE_MODULE_IDS)[number];

export const DEFAULT_ENABLED_FEATURE_MODULES: FeatureModuleId[] = [
  "achievements",
  "challenges",
];

export interface FeatureModuleDefinition {
  id: FeatureModuleId;
  name: string;
  i18nKey: string;
  /** Whether the module is opt-in (disabled by default on fresh installs). */
  optIn?: boolean;
}

export const FEATURE_MODULES: FeatureModuleDefinition[] = [
  {
    id: "achievements",
    name: "Achievements",
    i18nKey: "modules.achievements",
  },
  {
    id: "challenges",
    name: "Challenges",
    i18nKey: "modules.challenges",
  },
  {
    id: "ttrpg",
    name: "TTRPG",
    i18nKey: "modules.ttrpg",
    optIn: true,
  },
];

export function isFeatureModuleId(value: string): value is FeatureModuleId {
  return (FEATURE_MODULE_IDS as readonly string[]).includes(value);
}

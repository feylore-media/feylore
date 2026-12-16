import { createContext, useContext } from "react";
import {
  SHELL_NAV_TO_MEDIA_MODULE,
  type MediaModuleId,
} from "@shared/media-modules";
import type { FeatureModuleId } from "@shared/feature-modules";

export type AppModuleId = MediaModuleId | FeatureModuleId;

export const SHELL_NAV_TO_FEATURE_MODULE: Record<string, FeatureModuleId> = {
  ttrpg: "ttrpg",
  challenges: "challenges",
};

export interface ModulesContextValue {
  enabledModules: MediaModuleId[] | null;
  enabledFeatureModules: FeatureModuleId[] | null;
  loading: boolean;
  error: boolean;
  refresh: () => Promise<void>;
  isModuleEnabled: (moduleId: AppModuleId) => boolean;
}

export const ModulesContext = createContext<ModulesContextValue>({
  enabledModules: null,
  enabledFeatureModules: null,
  loading: false,
  error: false,
  refresh: async () => {},
  isModuleEnabled: () => true,
});

export function isNavKeyEnabled(
  navKey: string,
  enabledModules: readonly MediaModuleId[] | null,
  enabledFeatureModules: readonly FeatureModuleId[] | null,
): boolean {
  // Photos is deferred from V1 and must never appear as an active nav entry.
  if (navKey === "photos") return false;

  const featureModule = SHELL_NAV_TO_FEATURE_MODULE[navKey];
  if (featureModule) {
    return enabledFeatureModules?.includes(featureModule) === true;
  }

  const mediaModule = SHELL_NAV_TO_MEDIA_MODULE[navKey];
  if (mediaModule === null || mediaModule === undefined) {
    return true;
  }
  return enabledModules?.includes(mediaModule) === true;
}

export function useModules(): ModulesContextValue {
  return useContext(ModulesContext);
}

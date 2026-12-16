import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { MediaModuleId } from "@shared/media-modules";
import type { FeatureModuleId } from "@shared/feature-modules";
import { api } from "./api";
import { useAuth } from "./auth-context";
import {
  ModulesContext,
  type AppModuleId,
  type ModulesContextValue,
} from "./modules-context";

export function ModulesProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const [enabledModules, setEnabledModules] = useState<MediaModuleId[] | null>(
    null,
  );
  const [enabledFeatureModules, setEnabledFeatureModules] = useState<
    FeatureModuleId[] | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const refresh = useCallback(async () => {
    if (!user) {
      setEnabledModules(null);
      setEnabledFeatureModules(null);
      setLoading(false);
      setError(false);
      return;
    }
    setLoading(true);
    try {
      const res = await api<{
        data: {
          enabledModules: MediaModuleId[];
          enabledFeatureModules?: FeatureModuleId[];
        };
      }>("/modules/enabled");
      setEnabledModules(res.data.enabledModules);
      setEnabledFeatureModules(res.data.enabledFeatureModules ?? []);
      setError(false);
    } catch {
      setEnabledModules([]);
      setEnabledFeatureModules([]);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (authLoading) return;
    void refresh();
  }, [authLoading, refresh]);

  const isModuleEnabled = useCallback(
    (moduleId: AppModuleId): boolean => {
      if (enabledModules?.includes(moduleId as MediaModuleId)) return true;
      if (enabledFeatureModules?.includes(moduleId as FeatureModuleId)) {
        return true;
      }
      return false;
    },
    [enabledModules, enabledFeatureModules],
  );

  const value = useMemo<ModulesContextValue>(
    () => ({
      enabledModules,
      enabledFeatureModules,
      loading,
      error,
      refresh,
      isModuleEnabled,
    }),
    [
      enabledModules,
      enabledFeatureModules,
      loading,
      error,
      refresh,
      isModuleEnabled,
    ],
  );

  return (
    <ModulesContext.Provider value={value}>{children}</ModulesContext.Provider>
  );
}

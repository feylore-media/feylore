export interface PluginCapability {
  id: string;
  pluginId: string;
  name?: string;
  category?: string;
  modules: string[];
  available: boolean;
  unavailableReason?: string;
  configurationStatus?: string | null;
  enabled: boolean;
  state?:
    | "bundled_available"
    | "bundled_disabled"
    | "runtime_required"
    | "unsupported"
    | "unavailable";
  configurable?: boolean;
  settingsPath?: string;
  tasks?: string[];
}

export interface CapabilityImpact {
  token: string;
  profiles: { id: string; name: string }[];
  moduleSettings: string[];
  schedules: number;
  pending: number;
  active: number;
  dependencies: string[];
  activePolicy: "drain_at_safe_boundaries";
}

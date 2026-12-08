/** Stable stage identifiers used in persisted plans and administration. */
export const INGESTION_STAGES = [
  "discovery",
  "validation",
  "extraction",
  "identification",
  "metadata",
  "conversion",
  "enhancement",
  "organization",
  "storage",
  "publication",
] as const;

export type IngestionStage = (typeof INGESTION_STAGES)[number];
export type CapabilityPosition = "before" | "primary" | "after";
export type CapabilityOutcome =
  "completed" | "skipped" | "blocked" | "needs-review" | "failed" | "cancelled";

/** References are resolved by core services; processors do not own source files. */
export interface IngestionArtifact {
  id: string;
  kind: string;
  format: string;
  owner: "source" | "temporary" | "managed";
}

export interface CapabilityDescriptor {
  pluginId: string;
  id: string;
  implementationVersion: string;
  contractVersion: 1;
  configurationVersion?: number;
  stage: IngestionStage;
  operation: string;
  modules: string[];
  formats: string[];
  targets?: string[];
  positions: CapabilityPosition[];
  dependencies: string[];
  incompatibilities: string[];
  permissions: string[];
  resource: string;
  cancellation: "cooperative" | "none";
  available: boolean;
  unavailableReason?: string;
  configurationSchema?: Record<string, unknown>;
  configuration: Record<string, unknown>;
}

export interface CapabilityResult {
  outcome: CapabilityOutcome;
  capabilityId: string;
  implementationVersion: string;
  contractVersion?: number;
  configurationVersion?: number;
  verification?: "unverified";
  value?: unknown;
  reason?: string;
}

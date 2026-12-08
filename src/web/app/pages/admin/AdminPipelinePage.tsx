import { AdminSelectionField } from "./AdminSelectionField";
import { AdminDestinationPreview } from "./AdminDestinationPreview";
import type { IngestionProfile } from "@shared/ingestion-profiles";
import { AdminOperationEditor } from "./AdminOperationEditor";
import { AdminInstanceControls } from "./AdminInstanceControls";
import { MEDIA_FORMATS, capabilityFormat } from "@shared/media-formats";
import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import {
  PROCESSING_MODULE_IDS,
  type ModuleProcessingPolicy,
  type ProcessingModuleId,
} from "@shared/processing-policy";
import {
  INGESTION_STAGES,
  type CapabilityDescriptor,
} from "@shared/ingestion-capabilities";
import type { ResourcePolicy } from "@shared/resource-policy";
import { DEFAULT_EPUB_VALIDATOR } from "@shared/publication-validation";
import { AdminPage } from "./AdminPage";
import styles from "./admin-configuration.module.css";
import { AdminConversionSettings } from "./AdminConversionSettings";
import { AdminStageDefaults } from "./AdminStageDefaults";
import { AdminMountSelect } from "./AdminMountSelector";

const stageNames = [
  "Discovery & intake",
  "Validation & classification",
  "Extraction",
  "Identification & matching",
  "Metadata enrichment",
  "Conversion",
  "Enhancement",
  "Organization",
  "Storage & verification",
  "Publication & reporting",
];
const stageDetails: Record<
  string,
  { input: string; output: string; gate: string }
> = {
  discovery: {
    input: "Authorized upload or watched mount",
    output: "Observed source and batch",
    gate: "Intake authorization and stable source",
  },
  validation: {
    input: "Observed source",
    output: "Classified format and module",
    gate: "Supported format and safe container validation",
  },
  extraction: {
    input: "Classified source",
    output: "Embedded metadata and companion evidence",
    gate: "Untrusted container limits",
  },
  identification: {
    input: "Local evidence",
    output: "Candidate identity or review",
    gate: "Deduplication and identity safety",
  },
  metadata: {
    input: "Local evidence and eligible sources",
    output: "Canonical metadata candidates",
    gate: "Provider budgets and user field authority",
  },
  conversion: {
    input: "Validated publication",
    output: "Verified derivative or original",
    gate: "Output conformance and source integrity",
  },
  enhancement: {
    input: "Verified content",
    output: "Optional enhancements",
    gate: "Only registered available operations",
  },
  organization: {
    input: "Resolved identity and destination",
    output: "Provisional destination name",
    gate: "Authorized destination and naming containment",
  },
  storage: {
    input: "Verified source or derivative",
    output: "Durable file reference",
    gate: "Transfer verification and mount permissions",
  },
  publication: {
    input: "Durable file reference and metadata",
    output: "Library membership and report",
    gate: "Canonical registration before source retirement",
  },
};
type Effective = {
  policy: ModuleProcessingPolicy;
  profile: { id: string; version: number } | null;
  sources: string[];
  constraints: {
    source: { name: string; kind: string } | null;
    warnings: string[];
  };
  metadataEligibility: {
    effectiveMode: string;
    bulkThreshold: number;
    bulkMode: string;
    requiredIdentity: string[];
    desiredFields: string[];
  };
  inheritedResources: ResourcePolicy;
};

export function AdminPipelinePage() {
  const { stage } = useParams();
  const { t } = useTranslation("admin");
  const canRead = usePermission(PERMISSIONS.SYSTEM_SETTINGS_READ);
  const [params, setParams] = useSearchParams();
  const moduleId = PROCESSING_MODULE_IDS.includes(
    params.get("module") as ProcessingModuleId,
  )
    ? (params.get("module") as ProcessingModuleId)
    : "books";
  const format = params.get("format") || "epub";
  const mountId = params.get("mount") || "";
  const profileId = params.get("profile") || "";
  const [profiles, setProfiles] = useState<IngestionProfile[]>([]);
  const [effective, setEffective] = useState<Effective | null>(null);
  const [capabilities, setCapabilities] = useState<
    CapabilityDescriptor[] | null
  >(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!canRead) return;
    const query = new URLSearchParams({
      moduleId,
      filename: `sample.${format}`,
    });
    if (mountId) query.set("mountId", mountId);
    if (profileId) query.set("profileId", profileId);
    void Promise.all([
      api<{ data: Effective }>(`/processing/effective?${query}`),
      api<{ data: CapabilityDescriptor[] }>("/ingest/capabilities"),
      api<{ data: { profiles: IngestionProfile[] } }>("/processing/profiles"),
    ])
      .then(([policy, caps, profileDocument]) => {
        setProfiles(profileDocument.data.profiles);
        setEffective(policy.data);
        setCapabilities(caps.data);
        setError("");
      })
      .catch(() => {
        setError("Could not load the effective pipeline.");
        setEffective(null);
      });
  }, [canRead, moduleId, format, mountId, profileId]);
  if (!canRead) return <p>System settings permission required.</p>;
  const stageIndex = stage
    ? INGESTION_STAGES.indexOf(stage as (typeof INGESTION_STAGES)[number])
    : -1;
  const stages =
    stageIndex >= 0 ? [INGESTION_STAGES[stageIndex]!] : INGESTION_STAGES;
  const context = new URLSearchParams({ module: moduleId, format });
  if (mountId) context.set("mount", mountId);
  if (profileId) context.set("profile", profileId);
  function setContext(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === "module") {
      next.delete("profile");
      if (
        !MEDIA_FORMATS.some(
          (f) =>
            f.id === format && (f.modules as readonly string[]).includes(value),
        )
      )
        next.set(
          "format",
          MEDIA_FORMATS.find((f) =>
            (f.modules as readonly string[]).includes(value),
          )?.id ?? "epub",
        );
    }
    setParams(next);
  }
  return (
    <AdminPage
      title={
        stageIndex >= 0
          ? `${String(stageIndex + 1).padStart(2, "0")} · ${stageNames[stageIndex]}`
          : "Pipeline overview"
      }
      description="Effective configuration for a hypothetical import. No media is read, written or fetched for this preview."
    >
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <AdminSelectionField
            label={t("waveA.module")}
            value={moduleId}
            onChange={(value) => setContext("module", value)}
            options={PROCESSING_MODULE_IDS.map((id) => ({
              value: id,
              label: t(`waveA.moduleNames.${id}`),
            }))}
          />
          <AdminSelectionField
            label={t("waveA.fileType")}
            value={format}
            onChange={(value) => setContext("format", value)}
            options={MEDIA_FORMATS.filter(
              (f) =>
                f.role === "transport" ||
                (f.modules as readonly string[]).includes(moduleId),
            ).map((f) => ({ value: f.id, label: f.id }))}
          />
          <AdminSelectionField
            label={t("waveA.profileContext")}
            value={profileId}
            onChange={(value) => setContext("profile", value)}
            options={[
              { value: "", label: t("waveA.inherit") },
              ...profiles.map((p) => ({
                value: p.id,
                label: `${p.name} v${p.version}`,
              })),
            ]}
          />
          <AdminMountSelect
            value={mountId}
            onChange={(value) => setContext("mount", value)}
          />
        </div>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        {!effective && !error && <p role="status">Loading effective policy…</p>}
        {effective && (
          <section className={styles.panel}>
            <h3>Effective policy</h3>
            <p>
              Selected profile:{" "}
              {effective.profile
                ? `${effective.profile.id} v${effective.profile.version}`
                : "Module default"}
            </p>
            <p className={styles.hint}>
              Sources: {effective.sources.join(" → ")}. Stored intake snapshots
              keep their selected policy; live permissions and safety limits
              still apply.
            </p>
            <p>
              {t("waveA.metadata")}:{" "}
              {effective.metadataEligibility.effectiveMode};{" "}
              {effective.metadataEligibility.bulkThreshold} /{" "}
              {effective.metadataEligibility.bulkMode}.{" "}
              {effective.metadataEligibility.requiredIdentity.join(", ")} /{" "}
              {effective.metadataEligibility.desiredFields.join(", ")}
            </p>
            <div className={styles.grid}>
              <p>
                Metadata processing:{" "}
                {effective.policy.metadataProcessingEnabled ? "On" : "Off"}
              </p>
              <p>
                Conversion:{" "}
                {effective.policy.conversion.enabled
                  ? effective.policy.conversion.target
                  : "Off"}
              </p>
              <p>Identity hashing: {effective.policy.identityHashing}</p>
              <p>
                Original archive:{" "}
                {effective.policy.originalRetention.enabled ? "On" : "Off"}
              </p>
              <p>Source retirement: {effective.policy.sourceRetirement}</p>
              <p>
                Conversion slots:{" "}
                {effective.inheritedResources.classes["publication-conversion"]}
              </p>
            </div>
            {effective.constraints.warnings.map((warning) => (
              <p key={warning} className={styles.notice}>
                {warning}
              </p>
            ))}
            <div className={styles.actions}>
              <Link to={`/admin/ingestion/policies?${context}`}>
                Import policies
              </Link>
              <Link to="/admin/operations/resources">
                Inherited resource limits
              </Link>
              <Link to="/admin/library/storage">Storage constraints</Link>
            </div>
          </section>
        )}
        {stages.map((stageId) => {
          const index = INGESTION_STAGES.indexOf(stageId);
          const matching =
            capabilities?.filter(
              (capability) =>
                capability.stage === stageId &&
                capability.modules.includes(moduleId) &&
                capability.formats.includes(capabilityFormat(moduleId, format)),
            ) ?? [];
          const detail = stageDetails[stageId]!;
          return (
            <section className={styles.panel} key={stageId}>
              <h3>
                {String(index + 1).padStart(2, "0")} · {stageNames[index]}
              </h3>
              {stage && (
                <div className={styles.grid}>
                  <p>Input: {detail.input}</p>
                  <p>Output: {detail.output}</p>
                  <p>Required gate: {detail.gate}</p>
                </div>
              )}
              <p className={styles.hint}>
                {stageId === "enhancement" && matching.length === 0
                  ? "No enhancement capability is registered for this context."
                  : matching.length
                    ? `${matching.length} compatible registered implementation${matching.length === 1 ? "" : "s"}.`
                    : "Core processing or no optional implementation for this context."}
              </p>
              {effective &&
                [...new Set(matching.map((c) => c.operation))].map(
                  (operation) => {
                    const selection =
                      effective.policy.operationSelections?.[operation];
                    return selection ? (
                      <p key={operation}>
                        {operation}:{" "}
                        {[
                          ...selection.before,
                          selection.primary,
                          ...selection.after,
                        ].join(" ? ")}
                      </p>
                    ) : null;
                  },
                )}
              {matching.length > 0 && (
                <ul className={styles.list}>
                  {matching.map((capability) => (
                    <li key={capability.id}>
                      <strong>{capability.id}</strong> · {capability.operation}{" "}
                      ·{" "}
                      {capability.available
                        ? "Available"
                        : `Unavailable: ${capability.unavailableReason ?? "Dependency missing"}`}
                      <br />
                      <span className={styles.hint}>
                        Formats: {capability.formats.join(", ")} · Resource:{" "}
                        {capability.resource} · Version:{" "}
                        {capability.implementationVersion}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {stageId === "conversion" &&
                effective?.policy.conversion.enabled && (
                  <p>
                    Primary converter:{" "}
                    {effective.policy.conversion.implementations?.[
                      format as keyof typeof effective.policy.conversion.implementations
                    ] ??
                      (matching.filter(
                        (capability) =>
                          capability.operation === "publication-convert" &&
                          capability.available,
                      ).length === 1
                        ? matching.find(
                            (capability) =>
                              capability.operation === "publication-convert" &&
                              capability.available,
                          )?.id
                        : "No unambiguous converter")}
                    . Validator:{" "}
                    {effective.policy.conversion.validator?.implementation ??
                      DEFAULT_EPUB_VALIDATOR}
                    .
                  </p>
                )}
              {!stage && (
                <Link to={`/admin/ingestion/stages/${stageId}?${context}`}>
                  Stage settings and details
                </Link>
              )}
              {stage && (
                <div className={styles.actions}>
                  <Link to={`/admin/ingestion/policies?${context}`}>
                    Edit profile overrides
                  </Link>
                </div>
              )}
            </section>
          );
        })}
        {(!stage || stage === "organization" || stage === "storage") && (
          <AdminDestinationPreview moduleId={moduleId} />
        )}
        {stage === "conversion" && capabilities && (
          <AdminConversionSettings
            moduleId={moduleId}
            format={format}
            capabilities={capabilities}
          />
        )}
        {stage && capabilities && (
          <AdminOperationEditor
            moduleId={moduleId}
            format={format}
            stage={stage}
            capabilities={capabilities}
          />
        )}
        {stage === "discovery" && (
          <>
            <AdminInstanceControls upload />
            <p>{t("waveA.stability")}</p>
            <Link to="/admin/library/storage">{t("waveA.routes")}</Link>
          </>
        )}
        {stage === "validation" && <p>{t("waveA.reviewRules")}</p>}
        {stage === "identification" && (
          <Link to="/admin/metadata/general">{t("waveA.metadata")}</Link>
        )}
        {stage === "metadata" && (
          <>
            <p>{t("waveA.metadataLinks")}</p>
            {["general", "providers", "priority", "datasets", "cache"].map(
              (path) => (
                <Link key={path} to={"/admin/metadata/" + path}>
                  {path}
                </Link>
              ),
            )}
          </>
        )}
        {stage === "storage" && <p>{t("waveA.safeCommit")}</p>}
        {stage === "publication" && <p>{t("waveA.publication")}</p>}
        {stage && <AdminStageDefaults stage={stage} moduleId={moduleId} />}
        <div className={styles.actions}>
          <Link to="/admin/operations/reports">{t("waveA.activity")}</Link>
        </div>
      </div>
    </AdminPage>
  );
}

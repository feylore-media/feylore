import { useAdminDraftGuard } from "./useAdminDraftGuard";
import { AdminDestinationPreview } from "./AdminDestinationPreview";
import { AdminReportingPolicyFields } from "./AdminReportingPolicyFields";
import { AdminStoragePolicyFields } from "./AdminStoragePolicyFields";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type {
  ModuleProcessingPolicy,
  ProcessingModuleId,
} from "@shared/processing-policy";
import styles from "./admin-configuration.module.css";
import { AdminCtcSettings } from "./AdminCtcSettings";
import { StepList } from "../../../components/ui";

type EditableStage =
  | "publication"
  | "discovery"
  | "extraction"
  | "identification"
  | "organization"
  | "storage"
  | "enhancement";
type ModuleView = {
  moduleId: ProcessingModuleId;
  policy: ModuleProcessingPolicy;
  token: string;
};

export function AdminStageDefaults({
  stage,
  moduleId,
}: {
  stage: string;
  moduleId: ProcessingModuleId;
}) {
  const canWrite = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const [saved, setSaved] = useState<ModuleProcessingPolicy | null>(null);
  const [draft, setDraft] = useState<ModuleProcessingPolicy | null>(null);
  const [message, setMessage] = useState("");
  const [token, setToken] = useState<string>();
  const editable =
    [
      "discovery",
      "extraction",
      "identification",
      "organization",
      "storage",
      "publication",
    ].includes(stage) ||
    (stage === "enhancement" && moduleId === "books");
  useEffect(() => {
    if (!editable) return;
    void api<{ data: ModuleView[] }>("/processing/policies")
      .then(({ data }) => {
        setToken(data.find((entry) => entry.moduleId === moduleId)?.token);
        const policy =
          data.find((entry) => entry.moduleId === moduleId)?.policy ?? null;
        setSaved(policy);
        setDraft(policy);
        setMessage("");
      })
      .catch(() => setMessage("Could not load module defaults."));
  }, [editable, moduleId, stage]);
  useAdminDraftGuard(JSON.stringify(draft) !== JSON.stringify(saved));
  if (!editable) return null;
  if (!draft || !saved)
    return <p role="status">{message || "Loading module defaults…"}</p>;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  function update(patch: Partial<ModuleProcessingPolicy>) {
    setDraft((current) => current && { ...current, ...patch });
  }
  function stagePatch(policy: ModuleProcessingPolicy) {
    switch (stage as EditableStage) {
      case "publication":
        return { reporting: policy.reporting };
      case "enhancement":
        return { readAlong: policy.readAlong };
      case "discovery":
        return { automaticGrouping: policy.automaticGrouping };
      case "extraction":
        return { metadataProcessingEnabled: policy.metadataProcessingEnabled };
      case "identification":
        return {
          identityHashing: policy.identityHashing,
          duplicateHandling: policy.duplicateHandling,
        };
      case "organization":
        return {
          titleTemplate: policy.titleTemplate,
          pathTemplate: policy.pathTemplate,
          fileOperations: policy.fileOperations,
        };
      case "storage":
        return {
          storage: policy.storage,
          sourceRetirement: policy.sourceRetirement,
        };
    }
  }
  async function save() {
    if (!draft) return;
    try {
      const { data, token: nextToken } = await api<{
        data: ModuleProcessingPolicy;
        token: string;
      }>(`/processing/policies/${moduleId}`, {
        method: "PATCH",
        body: JSON.stringify({ ...stagePatch(draft), expectedToken: token }),
      });
      setToken(nextToken);
      setSaved(data);
      setDraft(data);
      setMessage(
        "Module defaults saved. Existing intake snapshots keep their selected policy.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not save module defaults.",
      );
    }
  }
  return (
    <section className={styles.panel} aria-label="Module defaults">
      <h3>Module defaults</h3>
      <p className={styles.hint}>
        These settings apply when a matching import profile does not override
        them.
      </p>
      <StepList
        currentId={stage}
        steps={[
          { id: "discovery", label: "Discovery" },
          { id: "extraction", label: "Extraction" },
          { id: "identification", label: "Identification" },
          { id: "enhancement", label: "Enhancement" },
          { id: "organization", label: "Organization" },
          { id: "storage", label: "Storage" },
          { id: "publication", label: "Publication" },
        ]}
      />
      <div className={styles.grid}>
        {stage === "publication" && (
          <AdminReportingPolicyFields
            value={draft.reporting}
            disabled={!canWrite}
            onChange={(reporting) => update({ reporting })}
          />
        )}
        {stage === "enhancement" && (
          <AdminCtcSettings
            value={draft.readAlong?.ctc}
            disabled={!canWrite}
            onChange={(ctc) =>
              update({ readAlong: { enabled: ctc.mode !== "disabled", ctc } })
            }
          />
        )}
        {stage === "discovery" && (
          <label className={styles.field}>
            Automatic grouping
            <select
              value={String(draft.automaticGrouping !== false)}
              disabled={!canWrite}
              onChange={(event) =>
                update({ automaticGrouping: event.target.value === "true" })
              }
            >
              <option value="true">On</option>
              <option value="false">Off</option>
            </select>
          </label>
        )}
        {stage === "extraction" && (
          <label className={styles.field}>
            Embedded metadata processing
            <select
              value={String(draft.metadataProcessingEnabled)}
              disabled={!canWrite}
              onChange={(event) =>
                update({
                  metadataProcessingEnabled: event.target.value === "true",
                })
              }
            >
              <option value="true">On</option>
              <option value="false">Off</option>
            </select>
          </label>
        )}
        {stage === "identification" && (
          <>
            <label className={styles.field}>
              Identity hashing
              <select
                value={draft.identityHashing ?? "full"}
                disabled={!canWrite}
                onChange={(event) =>
                  update({
                    identityHashing: event.target
                      .value as ModuleProcessingPolicy["identityHashing"],
                  })
                }
              >
                <option value="full">Full</option>
                <option value="on-demand">On demand</option>
                <option value="disabled">Disabled</option>
              </select>
            </label>
            <label className={styles.field}>
              Duplicate handling
              <select
                value={draft.duplicateHandling ?? "reuse"}
                disabled={!canWrite}
                onChange={(event) =>
                  update({
                    duplicateHandling: event.target
                      .value as ModuleProcessingPolicy["duplicateHandling"],
                  })
                }
              >
                <option value="reuse">Reuse</option>
                <option value="review">Review</option>
                <option value="keep">Keep</option>
              </select>
            </label>
          </>
        )}
        {stage === "organization" && (
          <>
            <label className={styles.field}>
              Title naming pattern
              <input
                value={draft.titleTemplate}
                disabled={!canWrite}
                onChange={(event) =>
                  update({ titleTemplate: event.target.value })
                }
              />
            </label>
            <label className={styles.field}>
              Destination path pattern
              <input
                value={draft.pathTemplate}
                disabled={!canWrite}
                onChange={(event) =>
                  update({ pathTemplate: event.target.value })
                }
              />
            </label>
            <label className={styles.field}>
              Organize into library
              <select
                value={String(draft.fileOperations.organizeIntoLibrary)}
                disabled={!canWrite}
                onChange={(event) =>
                  update({
                    fileOperations: {
                      ...draft.fileOperations,
                      organizeIntoLibrary: event.target.value === "true",
                    },
                  })
                }
              >
                <option value="true">Managed organization</option>
                <option value="false">Flat destination, original name</option>
              </select>
            </label>
            <label className={styles.field}>
              Rename files
              <select
                value={String(draft.fileOperations.renameFiles)}
                disabled={!canWrite}
                onChange={(event) =>
                  update({
                    fileOperations: {
                      ...draft.fileOperations,
                      renameFiles: event.target.value === "true",
                    },
                  })
                }
              >
                <option value="true">Use title pattern</option>
                <option value="false">Keep original name</option>
              </select>
            </label>
          </>
        )}
        {stage === "storage" && (
          <AdminStoragePolicyFields
            value={draft.storage}
            disabled={!canWrite}
            onChange={(storage) =>
              update({ storage, sourceRetirement: "preserve" })
            }
          />
        )}
      </div>
      {stage === "storage" && (
        <p className={styles.hint}>
          Mount permissions and ownership are mandatory. Originals are preserved
          by default. Retirement waits for verified publication and dependent
          processing.
        </p>
      )}
      {stage === "organization" && (
        <AdminDestinationPreview
          moduleId={moduleId}
          override={canWrite ? stagePatch(draft) : undefined}
        />
      )}
      <div className={styles.actions}>
        {canWrite && (
          <>
            <button type="button" disabled={!dirty} onClick={() => void save()}>
              Save defaults
            </button>
            <button
              type="button"
              disabled={!dirty}
              onClick={() => {
                setDraft(saved);
                setMessage("");
              }}
            >
              Cancel
            </button>
          </>
        )}
        <Link to="/admin/ingestion/policies">Profile overrides</Link>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}

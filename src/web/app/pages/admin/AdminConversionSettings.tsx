import { useAdminDraftGuard } from "./useAdminDraftGuard";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type { CapabilityDescriptor } from "@shared/ingestion-capabilities";
import type {
  ModuleProcessingPolicy,
  ProcessingModuleId,
} from "@shared/processing-policy";
import styles from "./admin-configuration.module.css";

type ModuleView = {
  moduleId: ProcessingModuleId;
  policy: ModuleProcessingPolicy;
  token: string;
};
export function AdminConversionSettings({
  moduleId,
  format,
  capabilities,
}: {
  moduleId: ProcessingModuleId;
  format: string;
  capabilities: CapabilityDescriptor[];
}) {
  const canWrite = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const [saved, setSaved] = useState<ModuleProcessingPolicy | null>(null);
  const [draft, setDraft] = useState<ModuleProcessingPolicy | null>(null);
  const [message, setMessage] = useState("");
  const [token, setToken] = useState<string>();
  useEffect(() => {
    void api<{ data: ModuleView[] }>("/processing/policies")
      .then(({ data }) => {
        setToken(data.find((entry) => entry.moduleId === moduleId)?.token);
        const policy = data.find(
          (module) => module.moduleId === moduleId,
        )?.policy;
        setSaved(policy ?? null);
        setDraft(policy ?? null);
      })
      .catch(() => setMessage("Could not load module defaults."));
  }, [moduleId]);
  const converters = capabilities.filter(
    (entry) =>
      entry.operation === "publication-convert" &&
      entry.modules.includes(moduleId) &&
      entry.formats.includes(format) &&
      entry.targets?.includes("epub-3.3"),
  );
  const validators = capabilities.filter(
    (entry) =>
      entry.operation === "publication-conformance" &&
      entry.modules.includes(moduleId) &&
      entry.formats.includes("epub"),
  );
  useAdminDraftGuard(JSON.stringify(draft) !== JSON.stringify(saved));
  if (!draft)
    return (
      <p role="status">{message || "No conversion policy for this module."}</p>
    );
  const selected =
    draft.conversion.implementations?.[
      format as keyof typeof draft.conversion.implementations
    ] ??
    converters.find((entry) => entry.available)?.id ??
    "";
  const validator =
    draft.conversion.validator?.implementation ??
    validators.find((entry) => entry.available)?.id ??
    "";
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  function update(patch: Partial<ModuleProcessingPolicy["conversion"]>) {
    setDraft(
      (current) =>
        current && {
          ...current,
          conversion: { ...current.conversion, ...patch },
        },
    );
  }
  async function save() {
    if (!draft) return;
    try {
      const { data, token: nextToken } = await api<{
        data: ModuleProcessingPolicy;
        token: string;
      }>(`/processing/policies/${moduleId}`, {
        method: "PATCH",
        body: JSON.stringify({
          expectedToken: token,
          conversion: draft.conversion,
        }),
      });
      setToken(nextToken);
      setSaved(data);
      setDraft(data);
      setMessage(
        "Module conversion defaults saved. Existing intake snapshots are unchanged.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not save conversion defaults.",
      );
    }
  }
  return (
    <section className={styles.panel} aria-label="Conversion defaults">
      <h3>Conversion defaults</h3>
      <p className={styles.hint}>
        Module defaults for publication conversion. A matching import profile
        may explicitly override them.
      </p>
      <div className={styles.stack}>
        <div className={styles.grid}>
          <label className={styles.field}>
            Convert publications
            <select
              value={String(draft.conversion.enabled)}
              disabled={
                !canWrite || !converters.some((entry) => entry.available)
              }
              onChange={(event) =>
                update({
                  enabled: event.target.value === "true",
                  target: event.target.value === "true" ? "epub-3.3" : null,
                })
              }
            >
              <option value="false">Off</option>
              <option value="true">EPUB 3.3</option>
            </select>
          </label>
          <label className={styles.field}>
            Primary converter
            <select
              value={selected}
              disabled={!canWrite || !draft.conversion.enabled}
              onChange={(event) =>
                update({
                  implementations: {
                    ...draft.conversion.implementations,
                    [format]: event.target.value,
                  },
                })
              }
            >
              {converters.map((entry) => (
                <option
                  value={entry.id}
                  key={entry.id}
                  disabled={!entry.available}
                >
                  {entry.id}
                  {entry.available
                    ? ""
                    : ` · ${entry.unavailableReason ?? "Unavailable"}`}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            Output validator
            <select
              value={validator}
              disabled={!canWrite || !draft.conversion.enabled}
              onChange={(event) =>
                update({ validator: { implementation: event.target.value } })
              }
            >
              {validators.map((entry) => (
                <option
                  value={entry.id}
                  key={entry.id}
                  disabled={!entry.available}
                >
                  {entry.id}
                  {entry.available
                    ? ""
                    : ` · ${entry.unavailableReason ?? "Unavailable"}`}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            Already compliant EPUB
            <select
              value={String(draft.conversion.skipCompliant !== false)}
              disabled={!canWrite || !draft.conversion.enabled}
              onChange={(event) =>
                update({ skipCompliant: event.target.value === "true" })
              }
            >
              <option value="true">Skip conversion</option>
              <option value="false">Convert again</option>
            </select>
          </label>
          <label className={styles.field}>
            Conversion failure
            <select
              value={draft.conversion.failurePolicy ?? "publish-original"}
              disabled={!canWrite || !draft.conversion.enabled}
              onChange={(event) =>
                update({
                  failurePolicy: event.target.value as
                    "publish-original" | "review",
                })
              }
            >
              <option value="publish-original">Publish original</option>
              <option value="review">Hold for review</option>
            </select>
          </label>
          <label className={styles.field}>
            External destination derivatives
            <select
              value={String(draft.conversion.allowExternalDerivatives === true)}
              disabled={!canWrite || !draft.conversion.enabled}
              onChange={(event) =>
                update({
                  allowExternalDerivatives: event.target.value === "true",
                })
              }
            >
              <option value="false">Do not create</option>
              <option value="true">Create in managed derivative storage</option>
            </select>
          </label>
        </div>
        <p className={styles.hint}>
          Only compatible, available registered implementations may be selected.
          Validation and temporary storage limits remain mandatory.
        </p>
        <div className={styles.actions}>
          {canWrite && (
            <>
              <button
                type="button"
                disabled={!dirty}
                onClick={() => void save()}
              >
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
          <Link to="/admin/operations/resources">
            Inherited resource limits
          </Link>
        </div>
        {message && <p role="status">{message}</p>}
      </div>
    </section>
  );
}

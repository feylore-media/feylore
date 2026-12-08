import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { usePermission } from "../../auth-context";
import { api } from "../../api";
import { PERMISSIONS } from "@shared/permissions";
import {
  resourcePolicySchema,
  type ResourcePolicy,
} from "@shared/resource-policy";
import { AdminPage } from "./AdminPage";
import { AdminOperationsObservation } from "./AdminOperationsObservation";
import styles from "./admin-configuration.module.css";

const labels: Record<keyof ResourcePolicy["classes"], string> = {
  general: "General tasks",
  maintenance: "Maintenance tasks",
  "database-backup": "Database backups",
  library: "Library tasks",
  "metadata-enrichment": "Metadata enrichment",
  "publication-conversion": "Publication conversion",
  "publication-alignment": "Publication alignment",
};

export function AdminResourcesPage() {
  const { t } = useTranslation("admin");
  const [processorText, setProcessorText] = useState("{}");
  const canRead = usePermission(PERMISSIONS.SYSTEM_SETTINGS_READ);
  const canObserve = usePermission(PERMISSIONS.JOBS_READ);
  const canWrite = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const [saved, setSaved] = useState<ResourcePolicy | null>(null);
  const [draft, setDraft] = useState<ResourcePolicy | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!canRead) return;
    void api<{ data: ResourcePolicy }>("/admin/operations/resources")
      .then(({ data }) => {
        setSaved(data);
        setDraft(data);
        setProcessorText(JSON.stringify(data.processors, null, 2));
      })
      .catch(() => setMessage("Could not load resource settings."));
  }, [canRead]);
  if (!canRead) return <p>System settings permission required.</p>;
  if (!draft)
    return <p role="status">{message || "Loading resource settings…"}</p>;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  async function save() {
    let processors: unknown;
    try {
      processors = JSON.parse(processorText);
    } catch {
      setMessage(t("tasks.error"));
      return;
    }
    const result = resourcePolicySchema.safeParse({ ...draft, processors });
    if (!result.success) {
      setMessage(
        result.error.issues[0]?.message ?? "Invalid resource settings.",
      );
      return;
    }
    try {
      const { data } = await api<{ data: ResourcePolicy }>(
        "/admin/operations/resources",
        { method: "PUT", body: JSON.stringify(result.data) },
      );
      setSaved(data);
      setDraft(data);
      setMessage(
        "Resource settings saved. New work uses these limits immediately.",
      );
    } catch {
      setMessage("Could not save resource settings.");
    }
  }
  return (
    <AdminPage
      title="Resource limits"
      description="Instance admission limits for background work. Conversion also respects the deployment temporary storage ceiling."
    >
      <div className={styles.stack}>
        {canObserve && <AdminOperationsObservation />}
        <p className={styles.hint}>
          These limits are safety ceilings. Ingestion profiles and stage
          settings inherit them.
        </p>
        <div className={styles.grid}>
          <label className={styles.field}>
            Concurrent tasks across the instance
            <input
              type="number"
              min="1"
              max="16"
              value={draft.globalConcurrency}
              disabled={!canWrite}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  globalConcurrency: Number(event.target.value),
                })
              }
            />
          </label>
          {(Object.keys(labels) as Array<keyof ResourcePolicy["classes"]>).map(
            (key) => (
              <label className={styles.field} key={key}>
                {labels[key]}
                <input
                  type="number"
                  min={
                    key.startsWith("publication-") ||
                    key === "metadata-enrichment"
                      ? "0"
                      : "1"
                  }
                  max={
                    key.startsWith("publication-")
                      ? "4"
                      : key === "metadata-enrichment"
                        ? "8"
                        : "16"
                  }
                  value={draft.classes[key]}
                  disabled={!canWrite}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      classes: {
                        ...draft.classes,
                        [key]: Number(event.target.value),
                      },
                    })
                  }
                />
              </label>
            ),
          )}
          <label className={styles.field}>
            Temporary processing storage (GiB)
            <input
              type="number"
              min="1"
              max="1024"
              value={draft.temporaryStorage.maxBytes / 1024 ** 3}
              disabled={!canWrite}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  temporaryStorage: {
                    ...draft.temporaryStorage,
                    maxBytes: Number(event.target.value) * 1024 ** 3,
                  },
                })
              }
            />
          </label>
          <label className={styles.field}>
            Minimum free storage (GiB)
            <input
              type="number"
              min="0.5"
              max="1024"
              step="0.5"
              value={draft.temporaryStorage.minimumFreeBytes / 1024 ** 3}
              disabled={!canWrite}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  temporaryStorage: {
                    ...draft.temporaryStorage,
                    minimumFreeBytes: Number(event.target.value) * 1024 ** 3,
                  },
                })
              }
            />
          </label>
        </div>
        <label className={styles.field}>
          {t("tasks.processorLimits")}
          <textarea
            disabled={!canWrite}
            value={processorText}
            onChange={(e) => setProcessorText(e.target.value)}
          />
          <span>{t("tasks.processorHelp")}</span>
        </label>
        <div className={styles.actions}>
          {canWrite && (
            <>
              <button
                type="button"
                disabled={!dirty}
                onClick={() => void save()}
              >
                Save resource limits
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
          <Link to="/admin/jobs">Tasks & jobs</Link>
        </div>
        {message && <p role="status">{message}</p>}
      </div>
    </AdminPage>
  );
}

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../../api";
import { usePermission } from "../../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { datasetConfigSchema } from "@shared/metadata-datasets";
import styles from "../admin-configuration.module.css";
type Configuration = ReturnType<typeof datasetConfigSchema.parse>;
export type DatasetVersion = {
  id: string;
  version: string;
  status: string;
  bytes: string;
  records: string;
  index_bytes: string;
  checkpoint: unknown;
  verification: unknown;
  job_id: string | null;
  error?: string;
  updated_at: string;
};
export function DatasetOperations({
  providerKey,
  datasetId,
  configuration,
  versions,
  reload,
}: {
  providerKey: string;
  datasetId: string;
  configuration: Configuration;
  versions: DatasetVersion[];
  reload: () => Promise<void>;
}) {
  const { t } = useTranslation("metadata");
  const canWrite = usePermission(PERMISSIONS.METADATA_PROVIDERS_WRITE);
  const canStorage = usePermission(PERMISSIONS.STORAGE_READ);
  const canCancel = usePermission(PERMISSIONS.JOBS_CANCEL);
  const canEnqueue = usePermission(PERMISSIONS.JOBS_ENQUEUE);
  const canSettings = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const [draft, setDraft] = useState(configuration);
  const [version, setVersion] = useState("");
  const [storageLocationId, setStorageLocationId] = useState("");
  const [relativePath, setRelativePath] = useState("");
  const [sha256, setSha256] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const base = `/metadata/providers/${encodeURIComponent(providerKey)}/datasets/${encodeURIComponent(datasetId)}`;
  async function perform(
    path: string,
    method: "POST" | "PUT" | "DELETE",
    payload?: unknown,
  ) {
    setBusy(true);
    setMessage("");
    try {
      await api(path, {
        method,
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      });
      await reload();
      setMessage(t("waveB.accepted"));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t("saveError"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.stack}>
      <fieldset disabled={!canWrite || busy}>
        <legend>{t("waveB.datasetConfiguration")}</legend>
        <div className={styles.grid}>
          <label className={styles.field}>
            {t("waveB.updateMode")}
            <select
              value={draft.updatePolicy}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  updatePolicy: e.target.value as Configuration["updatePolicy"],
                })
              }
            >
              {["manual", "notify", "automatic"].map((key) => (
                <option value={key} key={key}>
                  {t(`waveB.${key}`)}
                </option>
              ))}
            </select>
          </label>
          {(
            [
              "maxDownloadBytes",
              "maxExpandedBytes",
              "maxIndexBytes",
              "maxRecords",
              "minFreeBytes",
            ] as const
          ).map((key) => (
            <label key={key} className={styles.field}>
              {t(`waveB.${key}`)}
              <input
                type="number"
                min={key === "minFreeBytes" ? 0 : 1}
                value={draft[key]}
                onChange={(e) =>
                  setDraft({ ...draft, [key]: Number(e.target.value) })
                }
              />
            </label>
          ))}
          <label>
            <input
              type="checkbox"
              checked={draft.retainDownload}
              onChange={(e) =>
                setDraft({ ...draft, retainDownload: e.target.checked })
              }
            />{" "}
            {t("waveB.retainDownload")}
          </label>
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            disabled={JSON.stringify(draft) === JSON.stringify(configuration)}
            onClick={() => {
              const parsed = datasetConfigSchema.safeParse(draft);
              if (!parsed.success) {
                setMessage(parsed.error.issues[0]?.message ?? t("saveError"));
                return;
              }
              void perform(`${base}/configuration`, "PUT", parsed.data);
            }}
          >
            {t("save")}
          </button>
          <button type="button" onClick={() => setDraft(configuration)}>
            {t("cancel")}
          </button>
        </div>
      </fieldset>
      <details>
        <summary>{t("waveB.localImport")}</summary>
        <fieldset disabled={!canWrite || !canStorage || busy}>
          <div className={styles.grid}>
            <label className={styles.field}>
              {t("waveB.version")}
              <input
                value={version}
                onChange={(e) => setVersion(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              {t("waveB.storageLocationId")}
              <input
                value={storageLocationId}
                onChange={(e) => setStorageLocationId(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              {t("waveB.relativePath")}
              <input
                value={relativePath}
                onChange={(e) => setRelativePath(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              {t("waveB.sha256")}
              <input
                value={sha256}
                onChange={(e) => setSha256(e.target.value)}
              />
            </label>
          </div>
          <button
            type="button"
            disabled={!version || !storageLocationId || !relativePath}
            onClick={() =>
              void perform(`${base}/import`, "POST", {
                version,
                source: { kind: "local", storageLocationId, relativePath },
                ...(sha256 ? { sha256 } : {}),
              })
            }
          >
            {t("waveB.localImport")}
          </button>
        </fieldset>
      </details>
      <button
        type="button"
        disabled={busy}
        onClick={() => void reload().catch((e: Error) => setMessage(e.message))}
      >
        {t("waveB.reload")}
      </button>
      <ul className={styles.list}>
        {versions.map((v) => (
          <li key={v.id}>
            <p>
              {v.version} · {v.status} · {v.updated_at}
            </p>
            <p>{v.error}</p>
            <p>
              {t("waveB.versionProgress", {
                bytes: v.bytes,
                records: v.records,
                indexBytes: v.index_bytes,
              })}
            </p>
            <details>
              <summary>{t("waveB.integrity")}</summary>
              <pre className={styles.code}>
                {JSON.stringify(
                  { verification: v.verification, checkpoint: v.checkpoint },
                  null,
                  2,
                )}
              </pre>
            </details>
            <div className={styles.actions}>
              {["failed", "cancelled"].includes(v.status) && (
                <button
                  type="button"
                  disabled={!canWrite || busy}
                  onClick={() =>
                    void perform(`/metadata/datasets/${v.id}/retry`, "POST")
                  }
                >
                  {t("waveB.retry")}
                </button>
              )}
              {["queued", "downloading", "indexing"].includes(v.status) &&
                v.job_id && (
                  <button
                    type="button"
                    disabled={
                      !canWrite ||
                      !canCancel ||
                      !canEnqueue ||
                      !canSettings ||
                      busy
                    }
                    onClick={() =>
                      void perform(
                        `/task-platform/executions/${v.job_id}/control`,
                        "POST",
                        { action: "cancel" },
                      )
                    }
                  >
                    {t("cancel")}
                  </button>
                )}
              {["failed", "cancelled", "superseded"].includes(v.status) && (
                <button
                  type="button"
                  disabled={!canWrite || busy}
                  onClick={() =>
                    void perform(`/metadata/datasets/${v.id}`, "DELETE")
                  }
                >
                  {t("waveB.removeInactive")}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { usePermission } from "../../../auth-context";
import { api } from "../../../api";
import { PERMISSIONS } from "@shared/permissions";
import styles from "../admin-configuration.module.css";
export function MetadataMaintenanceActions({ tasks }: { tasks: string[] }) {
  const { t } = useTranslation("metadata");
  const allowed = usePermission(PERMISSIONS.JOBS_ENQUEUE);
  const settings = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const metadata = usePermission(PERMISSIONS.METADATA_PROVIDERS_WRITE);
  const formatting = usePermission(PERMISSIONS.METADATA_FORMATTING_WRITE);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [entityType, setEntityType] = useState("book");
  async function run(task: string) {
    setBusy(true);
    try {
      await api(`/task-platform/definitions/${task}/run`, {
        method: "POST",
        body: JSON.stringify({
          payload: task === "maintenance.aliases" ? { entityType } : {},
        }),
      });
      setMessage(t("waveB.queued"));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t("saveError"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={styles.stack}>
      <h3>{t("waveB.maintenance")}</h3>
      <p>{t("waveB.maintenanceHelp")}</p>
      {tasks.includes("maintenance.aliases") && (
        <label className={styles.field}>
          {t("waveB.scope")}
          <select
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
          >
            {["book", "audiobook", "album", "movie", "show"].map((key) => (
              <option key={key}>{key}</option>
            ))}
          </select>
        </label>
      )}
      <div className={styles.actions}>
        {tasks
          .filter((task) =>
            task === "maintenance.aliases" ? formatting : metadata,
          )
          .map((task) => (
            <button
              key={task}
              type="button"
              disabled={!allowed || !settings || busy}
              onClick={() => void run(task)}
            >
              {t(`waveB.${task.replaceAll(".", "_")}`)}
            </button>
          ))}
        <Link to="/admin/operations/history">{t("waveB.reports")}</Link>
        <Link to="/admin/operations/schedules">{t("waveB.schedules")}</Link>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}

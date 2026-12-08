import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { AdminPage } from "./AdminPage";
import { AdminOperationsObservation } from "./AdminOperationsObservation";
import { JobsSummaryBanner } from "../../../components/admin/jobs/JobsSummaryBanner";
import { JobsTaskTable } from "../../../components/admin/jobs/JobsTaskTable";
import { useJobsTasks } from "../../../components/admin/jobs/useJobsTasks";
import styles from "../../../components/admin/jobs/jobs.module.css";

export function AdminJobsPage() {
  const { t } = useTranslation("admin");
  const [failuresOnly, setFailuresOnly] = useState(false);
  const [cursor, setCursor] = useState<string>(),
    [pages, setPages] = useState<(string | undefined)[]>([]);
  const { response, loading, error, reload } = useJobsTasks(
    failuresOnly,
    cursor,
  );

  return (
    <AdminPage title={t("jobsTitle")} description={t("jobsDescription")}>
      <p>
        <Link to="/admin/operations/tasks">{t("tasks.definitions")}</Link> /{" "}
        <Link to="/admin/operations/schedules">{t("tasks.schedules")}</Link> /{" "}
        <Link to="/admin/operations/history">{t("tasks.history")}</Link>
      </p>
      <p className={styles.ingestNote}>
        {t("jobsIngestNote")}{" "}
        <Link to="/activity/ingest">{t("jobsIngestLink")}</Link>
      </p>

      <JobsSummaryBanner
        summary={response?.summary ?? null}
        loading={loading}
      />
      <AdminOperationsObservation />

      <div className={styles.jobsToolbar}>
        <span />
        <label className={styles.failuresToggle}>
          <input
            type="checkbox"
            checked={failuresOnly}
            onChange={(e) => {
              setFailuresOnly(e.target.checked);
              setCursor(undefined);
              setPages([]);
            }}
          />
          {t("jobsFailuresOnly")}
        </label>
      </div>

      {error && <p className={styles.errorBanner}>{error}</p>}

      <JobsTaskTable
        tasks={response?.data ?? []}
        loading={loading}
        onAction={() => void reload()}
      />
      <div className={styles.jobsToolbar}>
        {pages.length > 0 && (
          <button
            onClick={() => {
              setCursor(pages.at(-1));
              setPages(pages.slice(0, -1));
            }}
          >
            {t("tasks.previous")}
          </button>
        )}
        {response?.page.nextCursor && (
          <button
            onClick={() => {
              setPages([...pages, cursor]);
              setCursor(response.page.nextCursor);
            }}
          >
            {t("tasks.more")}
          </button>
        )}
      </div>
    </AdminPage>
  );
}

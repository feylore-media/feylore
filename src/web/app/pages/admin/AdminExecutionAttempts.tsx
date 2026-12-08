import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../api";
import type { TaskAttemptPublic } from "@shared/task-platform";
import { Button } from "../../../components/primitives";
import styles from "./admin-configuration.module.css";

export function AdminExecutionAttempts({ runId }: { runId: string }) {
  const { t } = useTranslation("admin"),
    [rows, setRows] = useState<TaskAttemptPublic[]>([]),
    [cursor, setCursor] = useState<string>(),
    [next, setNext] = useState<string | null>(null),
    [error, setError] = useState(false),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void api<{ data: TaskAttemptPublic[]; nextCursor: string | null }>(
      `/task-platform/logs?run=${encodeURIComponent(runId)}${cursor ? `&cursor=${cursor}` : ""}`,
    )
      .then((r) => {
        if (active) {
          setRows(r.data);
          setNext(r.nextCursor);
          setError(false);
        }
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [runId, cursor]);
  return (
    <section>
      <h2>{t("waveC.attempts")}</h2>
      <p>{t("waveC.attemptsHelp")}</p>
      {error && <p role="alert">{t("tasks.error")}</p>}
      {loading ? (
        <p role="status">{t("waveC.loading")}</p>
      ) : rows.length === 0 ? (
        <p>{t("waveC.noAttempts")}</p>
      ) : (
        <ul className={styles.taskList}>
          {rows.map((r) => (
            <li key={r.id}>
              {r.outcome ?? t("tasks.running")} / {r.reason}
              <p>
                {r.startedAt} / {r.durationMs ?? t("waveC.unavailable")} ms
              </p>
              <p>
                {r.id} / {r.workerId}
              </p>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.actions}>
        {cursor && (
          <Button onClick={() => setCursor(undefined)}>
            {t("waveC.firstPage")}
          </Button>
        )}
        {next && (
          <Button onClick={() => setCursor(next)}>{t("tasks.more")}</Button>
        )}
        <a
          href={`/api/v1/task-platform/export?run=${encodeURIComponent(runId)}${cursor ? `&cursor=${cursor}` : ""}`}
        >
          {t("tasks.export")}
        </a>
      </div>
    </section>
  );
}

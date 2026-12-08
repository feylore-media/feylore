import { useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router";
import { useTranslation } from "react-i18next";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type { OperationalLog } from "@shared/operations-monitoring";
import { AdminPage } from "./AdminPage";
import { Button } from "../../../components/primitives";
import styles from "./admin-configuration.module.css";

function localDateTime(iso: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isFinite(date.getTime())
    ? new Date(date.getTime() - date.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
    : "";
}

export function AdminOperationalLogs() {
  const { t } = useTranslation("admin"),
    [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<OperationalLog[]>([]),
    [next, setNext] = useState<string | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const [policy, setPolicy] = useState<{ days: number; maxRows: number }>(),
    [revision, setRevision] = useState(0);
  const canSettings = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE),
    canEnqueue = usePermission(PERMISSIONS.JOBS_ENQUEUE);
  const canWrite = canSettings && canEnqueue;
  const query = params.toString();
  useEffect(() => {
    let active = true;
    setLoading(true);
    void api<{ data: OperationalLog[]; nextCursor: string | null }>(
      `/task-platform/operational-logs?${query}`,
    )
      .then((r) => {
        if (active) {
          setRows(r.data);
          setNext(r.nextCursor);
          setError("");
        }
      })
      .catch(() => {
        if (active) setError(t("tasks.error"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [query, revision, t]);
  useEffect(() => {
    let active = true;
    void api<{ data: { days: number; maxRows: number } }>(
      "/task-platform/operational-logs/retention",
    )
      .then((r) => {
        if (active) setPolicy(r.data);
      })
      .catch(() => {
        if (active) setError(t("tasks.error"));
      });
    return () => {
      active = false;
    };
  }, [t]);
  function filter(key: string, value: string) {
    const p = new URLSearchParams(params);
    p.delete("cursor");
    if (value) p.set(key, value);
    else p.delete(key);
    setParams(p);
  }
  return (
    <AdminPage title={t("tasks.logs")} description={t("waveC.logsHelp")}>
      <Link
        to={`/admin/operations/history${params.get("run") ? `?run=${params.get("run")}` : ""}`}
      >
        {t("tasks.history")}
      </Link>
      {error && <p role="alert">{error}</p>}
      <div className={styles.grid}>
        <label className={styles.field}>
          {t("waveC.severity")}
          <select
            value={params.get("severity") ?? ""}
            onChange={(e) => filter("severity", e.target.value)}
          >
            <option value="">{t("waveC.all")}</option>
            {["info", "warn", "error"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          {t("waveC.component")}
          <input
            key={params.get("component") ?? ""}
            maxLength={100}
            pattern="[a-z0-9.-]+"
            defaultValue={params.get("component") ?? ""}
            onBlur={(e) => filter("component", e.target.value)}
          />
        </label>
        {(["since", "until"] as const).map((key) => (
          <label key={key} className={styles.field}>
            {t(`waveC.${key}`)}
            <input
              key={params.get(key) ?? ""}
              type="datetime-local"
              defaultValue={localDateTime(params.get(key))}
              onBlur={(e) =>
                filter(
                  key,
                  e.target.value ? new Date(e.target.value).toISOString() : "",
                )
              }
            />
          </label>
        ))}
      </div>
      <div className={styles.actions}>
        <Button onClick={() => setRevision(revision + 1)}>
          {t("waveC.refresh")}
        </Button>
        <a href={`/api/v1/task-platform/operational-logs/export?${query}`}>
          {t("tasks.export")}
        </a>
        <Button onClick={() => setParams({})}>{t("waveC.clearFilters")}</Button>
      </div>
      {loading ? (
        <p role="status">{t("waveC.loading")}</p>
      ) : rows.length === 0 ? (
        <p>{t("waveC.emptyLogs")}</p>
      ) : (
        <ul className={styles.taskList}>
          {rows.map((row) => (
            <li key={row.id}>
              <strong>
                {row.severity} / {row.component} / {row.event}
              </strong>
              <p>{new Date(row.observedAt).toLocaleString()}</p>
              <pre className={styles.taskEvidence}>
                {JSON.stringify(row.context, null, 2)}
              </pre>
              {typeof row.context.runId === "string" && (
                <Link to={`/admin/operations/history?run=${row.context.runId}`}>
                  {t("tasks.history")}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.actions}>
        {params.has("cursor") && (
          <Button onClick={() => filter("cursor", "")}>
            {t("waveC.firstPage")}
          </Button>
        )}
        {next && (
          <Button
            onClick={() => {
              const p = new URLSearchParams(params);
              p.set("cursor", next);
              setParams(p);
            }}
          >
            {t("tasks.more")}
          </Button>
        )}
      </div>
      {canWrite && policy && (
        <fieldset disabled={busy}>
          <legend>{t("waveC.logRetention")}</legend>
          <div className={styles.grid}>
            <label className={styles.field}>
              {t("waveC.days")}
              <input
                type="number"
                min={1}
                max={365}
                value={policy.days}
                onChange={(e) =>
                  setPolicy({ ...policy, days: Number(e.target.value) })
                }
              />
            </label>
            <label className={styles.field}>
              {t("waveC.maxRows")}
              <input
                type="number"
                min={100}
                max={100000}
                value={policy.maxRows}
                onChange={(e) =>
                  setPolicy({ ...policy, maxRows: Number(e.target.value) })
                }
              />
            </label>
          </div>
          <Button
            onClick={() => {
              if (!window.confirm(t("waveC.retentionConfirm"))) return;
              setBusy(true);
              void api("/task-platform/operational-logs/retention", {
                method: "PUT",
                body: JSON.stringify(policy),
              })
                .then(() => setRevision(revision + 1))
                .catch(() => setError(t("tasks.error")))
                .finally(() => setBusy(false));
            }}
          >
            {t("tasks.save")}
          </Button>
        </fieldset>
      )}
    </AdminPage>
  );
}

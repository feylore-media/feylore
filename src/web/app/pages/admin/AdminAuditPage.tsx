import { useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { SecurityAuditEvent } from "@shared/security-audit";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import { AdminPage } from "./AdminPage";
import styles from "./admin.module.css";
import page from "../pages.module.css";

export function AdminAuditPage() {
  const { t } = useTranslation("admin");
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState(Object.fromEntries(params));
  const [result, setResult] = useState<{
    data: SecurityAuditEvent[];
    nextCursor: string | null;
  } | null>(null);
  const [error, setError] = useState("");
  const query = params.toString();
  useEffect(() => {
    let active = true;
    setResult(null);
    setError("");
    setDraft(Object.fromEntries(new URLSearchParams(query)));
    void api<{ data: SecurityAuditEvent[]; nextCursor: string | null }>(
      `/audit?${query}`,
    )
      .then((r) => {
        if (active) setResult(r);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [query]);
  return (
    <AdminPage title={t("audit")} description={t("waveD.auditDescription")}>
      <p>{t("waveD.auditRetention")}</p>
      <p>
        <Link to="/admin/operations/logs">{t("waveD.operationalLogs")}</Link>
        {" · "}
        <Link to="/admin/operations/history">
          {t("waveD.executionHistory")}
        </Link>
      </p>
      <form
        className={page.settingsSection}
        onSubmit={(e) => {
          e.preventDefault();
          setParams(
            Object.fromEntries(
              Object.entries(draft).filter(([k, v]) => k !== "cursor" && v),
            ),
          );
        }}
      >
        {(["actor", "action", "resource", "since", "until"] as const).map(
          (key) => (
            <div className={page.settingsField} key={key}>
              <label htmlFor={`audit-${key}`}>{t(`waveD.audit.${key}`)}</label>
              <input
                id={`audit-${key}`}
                value={draft[key] ?? ""}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                placeholder={
                  key === "since" || key === "until"
                    ? "2026-12-01T00:00:00Z"
                    : undefined
                }
              />
            </div>
          ),
        )}
        <div className={page.settingsField}>
          <label htmlFor="audit-outcome">{t("waveD.audit.outcome")}</label>
          <select
            id="audit-outcome"
            value={draft.outcome ?? ""}
            onChange={(e) => setDraft({ ...draft, outcome: e.target.value })}
          >
            <option value="">{t("waveD.all")}</option>
            {["success", "denied", "failure", "recorded"].map((v) => (
              <option key={v} value={v}>
                {t(`waveD.outcome.${v}`)}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit">{t("waveD.filter")}</Button>{" "}
        <Button type="button" onClick={() => setParams({})}>
          {t("waveD.reset")}
        </Button>
      </form>
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : !result ? (
        <p role="status">{t("waveA.loading")}</p>
      ) : (
        <>
          <a
            href={`/api/v1/audit/export?${query}`}
            download="security-audit.json"
          >
            {t("waveD.exportPage")}
          </a>
          {!result.data.length ? (
            <p>{t("waveD.auditEmpty")}</p>
          ) : (
            <div className={styles.adminTableWrap}>
              <table className={styles.adminTable}>
                <thead>
                  <tr>
                    {["time", "actor", "action", "target", "outcome"].map(
                      (k) => (
                        <th key={k} scope="col">
                          {t(`waveD.audit.${k}`)}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {result.data.map((event) => (
                    <tr key={event.id}>
                      <td>{new Date(event.createdAt).toLocaleString()}</td>
                      <td>{event.actorUserId ?? t("waveD.systemActor")}</td>
                      <td>
                        <details>
                          <summary>{event.type}</summary>
                          <pre
                            style={{
                              whiteSpace: "pre-wrap",
                              overflowWrap: "anywhere",
                            }}
                          >
                            {JSON.stringify(event.payload, null, 2)}
                          </pre>
                          <small>{event.id}</small>
                        </details>
                      </td>
                      <td>
                        {event.resourceType} {event.resourceId}
                      </td>
                      <td>{t(`waveD.outcome.${event.outcome}`)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {result.nextCursor && (
            <Button
              type="button"
              onClick={() =>
                setParams({
                  ...Object.fromEntries(params),
                  cursor: result.nextCursor!,
                })
              }
            >
              {t("waveD.next")}
            </Button>
          )}
        </>
      )}
    </AdminPage>
  );
}

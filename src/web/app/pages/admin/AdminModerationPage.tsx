import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ContentReportPublic, ModerationActionType } from "@shared/social";
import { api } from "../../api";
import { Button, Select, TextArea } from "../../../components/primitives";
import { AdminPage } from "./AdminPage";
import styles from "./admin.module.css";

type ReportStatusFilter = "open" | "resolved" | "dismissed" | "all";

export function AdminModerationPage() {
  const { t } = useTranslation("admin");
  const [status, setStatus] = useState<ReportStatusFilter>("open");
  const [reports, setReports] = useState<ContentReportPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ data: ContentReportPublic[] }>(
        `/admin/moderation/reports?status=${encodeURIComponent(status)}&limit=100`,
      );
      setReports(res.data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("moderation.loadError", {
              defaultValue: "Could not load moderation reports.",
            }),
      );
    } finally {
      setLoading(false);
    }
  }, [status, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function takeAction(
    reportId: string,
    actionType: ModerationActionType,
  ) {
    setBusyId(reportId);
    setError(null);
    try {
      const reason = reasons[reportId]?.trim();
      await api(`/admin/moderation/reports/${reportId}/action`, {
        method: "POST",
        body: JSON.stringify({
          actionType,
          reason: reason && reason.length > 0 ? reason : undefined,
        }),
      });
      await load();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("moderation.actionError", {
              defaultValue: "Could not apply moderation decision.",
            }),
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <AdminPage
      title={t("moderation.title", { defaultValue: "Content Moderation" })}
      description={t("moderation.description", {
        defaultValue:
          "Review user-submitted reports and snapshots. Private messages are never browsable outside reported snapshots.",
      })}
    >
      <div className={styles.toolbar}>
        <Select
          aria-label={t("moderation.statusFilter", {
            defaultValue: "Report status",
          })}
          value={status}
          onChange={(e) => setStatus(e.target.value as ReportStatusFilter)}
        >
          <option value="open">
            {t("moderation.statusOpen", { defaultValue: "Open" })}
          </option>
          <option value="resolved">
            {t("moderation.statusResolved", { defaultValue: "Resolved" })}
          </option>
          <option value="dismissed">
            {t("moderation.statusDismissed", { defaultValue: "Dismissed" })}
          </option>
          <option value="all">
            {t("moderation.statusAll", { defaultValue: "All" })}
          </option>
        </Select>
      </div>

      {error && (
        <p role="alert" className={styles.errorText}>
          {error}
        </p>
      )}

      {loading ? (
        <p>{t("loading", { defaultValue: "Loading..." })}</p>
      ) : reports.length === 0 ? (
        <p className={styles.muted}>
          {t("moderation.emptyBody", {
            defaultValue: "There are no reports matching the selected status.",
          })}
        </p>
      ) : (
        <div className={styles.list}>
          {reports.map((report) => (
            <article key={report.id} className={styles.card}>
              <header className={styles.cardHeader}>
                <div>
                  <strong>
                    {report.targetType} · {report.reason}
                  </strong>
                  <p className={styles.muted}>
                    {t("moderation.reportedBy", {
                      defaultValue: "Reported by {{name}} on {{date}}",
                      name: report.reporter.displayName,
                      date: new Date(report.createdAt).toLocaleString(),
                    })}
                  </p>
                </div>
                <span className={styles.badge}>{report.status}</span>
              </header>

              {report.details && <p>{report.details}</p>}

              {report.reportedSnapshot && (
                <pre className={styles.codeBlock}>
                  {JSON.stringify(report.reportedSnapshot, null, 2)}
                </pre>
              )}

              {report.status === "open" && (
                <div className={styles.actionsColumn}>
                  <label htmlFor={`mod-note-${report.id}`}>
                    {t("moderation.decisionNote", {
                      defaultValue: "Audit note (optional)",
                    })}
                  </label>
                  <TextArea
                    id={`mod-note-${report.id}`}
                    rows={2}
                    value={reasons[report.id] ?? ""}
                    onChange={(e) =>
                      setReasons((prev) => ({
                        ...prev,
                        [report.id]: e.target.value,
                      }))
                    }
                  />
                  <div className={styles.actionRow}>
                    <Button
                      variant="default"
                      disabled={busyId === report.id}
                      onPress={() => void takeAction(report.id, "dismiss")}
                    >
                      {t("moderation.dismiss", { defaultValue: "Dismiss" })}
                    </Button>
                    <Button
                      variant="default"
                      disabled={busyId === report.id}
                      onPress={() => void takeAction(report.id, "hide_content")}
                    >
                      {t("moderation.hideContent", {
                        defaultValue: "Hide content",
                      })}
                    </Button>
                    <Button
                      variant="primary"
                      disabled={busyId === report.id}
                      onPress={() =>
                        void takeAction(report.id, "delete_content")
                      }
                    >
                      {t("moderation.deleteContent", {
                        defaultValue: "Delete content",
                      })}
                    </Button>
                    <Button
                      variant="default"
                      disabled={busyId === report.id}
                      onPress={() => void takeAction(report.id, "warn")}
                    >
                      {t("moderation.warnUser", { defaultValue: "Warn user" })}
                    </Button>
                    <Button
                      variant="primary"
                      disabled={busyId === report.id}
                      onPress={() => void takeAction(report.id, "suspend")}
                    >
                      {t("moderation.suspendUser", {
                        defaultValue: "Suspend user",
                      })}
                    </Button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </AdminPage>
  );
}

export default AdminModerationPage;

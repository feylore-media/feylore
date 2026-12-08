import { useEffect, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { MaintenancePolicy, MaintenanceReport } from "@shared/maintenance";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import styles from "./admin-configuration.module.css";

export function AdminMaintenancePanel() {
  const { t } = useTranslation("admin");
  const [policy, setPolicy] = useState<MaintenancePolicy>(),
    [destinations, setDestinations] = useState<
      { id: string; name: string; kind: string; writable: boolean }[]
    >([]),
    [tools, setTools] = useState<{
      available: boolean;
      reason: string | null;
      version: string | null;
    }>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false);
  const [backups, setBackups] = useState<
      {
        id: string;
        state: string;
        size: number | null;
        verified_at: string | null;
        reason: string | null;
      }[]
    >([]),
    [next, setNext] = useState<string | null>(null),
    [recipients, setRecipients] = useState("[]");
  const loadBackups = useCallback(async (cursor?: string) => {
    const result = await api<{
      data: typeof backups;
      nextCursor: string | null;
    }>(
      `/task-platform/maintenance/backups?limit=10${cursor ? `&cursor=${cursor}` : ""}`,
    );
    setBackups(result.data);
    setNext(result.nextCursor);
  }, []);
  useEffect(() => {
    let active = true;
    void api<{
      data: {
        policy: MaintenancePolicy;
        destinations: typeof destinations;
        tools: NonNullable<typeof tools>;
      };
    }>("/task-platform/maintenance/policy")
      .then((r) => {
        if (active) {
          setPolicy(r.data.policy);
          setRecipients(JSON.stringify(r.data.policy.recipients));
          setDestinations(r.data.destinations);
          setTools(r.data.tools);
        }
      })
      .catch(() => {
        if (active) setError(t("maintenance.error"));
      });
    void loadBackups().catch(() => {});
    return () => {
      active = false;
    };
  }, [t, loadBackups]);
  if (!policy) return error ? <p role="alert">{error}</p> : null;
  return (
    <details>
      <summary>{t("maintenance.settings")}</summary>
      <p>{t("maintenance.help")}</p>
      <p>{tools?.available ? tools.version : tools?.reason}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          setSaved(false);
          void Promise.resolve()
            .then(() =>
              api<{ data: MaintenancePolicy }>(
                "/task-platform/maintenance/policy",
                {
                  method: "PUT",
                  body: JSON.stringify({
                    ...policy,
                    recipients: JSON.parse(recipients),
                  }),
                },
              ),
            )
            .then((r) => {
              setPolicy(r.data);
              setSaved(true);
            })
            .catch(() => setError(t("maintenance.error")))
            .finally(() => setBusy(false));
        }}
      >
        <fieldset disabled={busy}>
          <legend>{t("maintenance.backups")}</legend>
          <div className={styles.grid}>
            <label>
              <input
                type="checkbox"
                checked={policy.backup.enabled}
                disabled={!tools?.available}
                onChange={(e) =>
                  setPolicy({
                    ...policy,
                    backup: { ...policy.backup, enabled: e.target.checked },
                  })
                }
              />
              {t("maintenance.enableBackup")}
            </label>
            <label className={styles.field}>
              {t("maintenance.destination")}
              <select
                value={policy.backup.storageLocationId ?? ""}
                onChange={(e) =>
                  setPolicy({
                    ...policy,
                    backup: {
                      ...policy.backup,
                      storageLocationId: e.target.value || null,
                    },
                  })
                }
              >
                <option value="">{t("maintenance.chooseDestination")}</option>
                {destinations
                  .filter((d) => d.kind === "managed" && d.writable)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={policy.backup.daily}
                onChange={(e) =>
                  setPolicy({
                    ...policy,
                    backup: { ...policy.backup, daily: e.target.checked },
                  })
                }
              />
              {t("maintenance.daily")}
            </label>
            {(
              [
                "cron",
                "retain",
                "minimumFreeBytes",
                "maxBytes",
                "timeoutMinutes",
              ] as const
            ).map((key) => (
              <label key={key} className={styles.field}>
                {t(`maintenance.${key}`)}
                <input
                  type={key === "cron" ? "text" : "number"}
                  value={policy.backup[key]}
                  onChange={(e) =>
                    setPolicy({
                      ...policy,
                      backup: {
                        ...policy.backup,
                        [key]:
                          key === "cron"
                            ? e.target.value
                            : Number(e.target.value),
                      },
                    })
                  }
                />
              </label>
            ))}
          </div>
          <p>{t("maintenance.verificationHelp")}</p>
        </fieldset>
        <fieldset disabled={busy}>
          <legend>{t("maintenance.integrity")}</legend>
          <label>
            <input
              type="checkbox"
              checked={policy.integrity.sampleEnabled}
              onChange={(e) =>
                setPolicy({
                  ...policy,
                  integrity: {
                    ...policy.integrity,
                    sampleEnabled: e.target.checked,
                  },
                })
              }
            />
            {t("maintenance.sampleEnabled")}
          </label>
          <label className={styles.field}>
            {t("maintenance.sampleSize")}
            <input
              type="number"
              min="1"
              max="1000"
              value={policy.integrity.sampleSize}
              onChange={(e) =>
                setPolicy({
                  ...policy,
                  integrity: {
                    ...policy.integrity,
                    sampleSize: Number(e.target.value),
                  },
                })
              }
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={policy.integrity.comprehensiveEnabled}
              onChange={(e) =>
                setPolicy({
                  ...policy,
                  integrity: {
                    ...policy.integrity,
                    comprehensiveEnabled: e.target.checked,
                  },
                })
              }
            />
            {t("maintenance.comprehensive")}
          </label>
        </fieldset>
        <label className={styles.field}>
          {t("maintenance.recipients")}
          <textarea
            value={recipients}
            onChange={(e) => setRecipients(e.target.value)}
          />
        </label>
        <Button type="submit" disabled={busy}>
          {t("tasks.save")}
        </Button>
        {saved && <p role="status">{t("tasks.saved")}</p>}
        {error && <p role="alert">{error}</p>}
      </form>
      <h3>{t("maintenance.backupHistory")}</h3>
      <ul className={styles.taskList}>
        {backups.map((b) => (
          <li key={b.id}>
            <strong>{b.state}</strong>
            <p>
              {b.id} / {b.size ?? 0} bytes /{" "}
              {b.verified_at ?? t("maintenance.notVerified")} / {b.reason}
            </p>
          </li>
        ))}
      </ul>
      <div className={styles.actions}>
        <Button
          onClick={() =>
            void loadBackups().catch(() => setError(t("maintenance.error")))
          }
        >
          {t("tasks.refresh")}
        </Button>
        {next && (
          <Button
            onClick={() =>
              void loadBackups(next).catch(() =>
                setError(t("maintenance.error")),
              )
            }
          >
            {t("tasks.more")}
          </Button>
        )}
      </div>
    </details>
  );
}
export function MaintenanceReportView({ runId }: { runId: string }) {
  const { t } = useTranslation("admin"),
    [report, setReport] = useState<MaintenanceReport>(),
    [error, setError] = useState(""),
    [previous, setPrevious] = useState<(string | undefined)[]>([]),
    [cursor, setCursor] = useState<string>();
  async function load(next?: string) {
    const r = await api<{ data: MaintenanceReport }>(
      `/task-platform/maintenance/reports/${runId}?limit=25${next ? `&cursor=${next}` : ""}`,
    );
    setReport(r.data);
    setCursor(next);
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !report)
          void load().catch(() => setError(t("maintenance.error")));
      }}
    >
      <summary>{t("maintenance.report")}</summary>
      {error && <p role="alert">{error}</p>}
      {report && (
        <>
          <p>
            {t("maintenance.counts", {
              examined: report.examined,
              updated: report.updated,
              skipped: report.skipped,
              unresolved: report.unresolved,
            })}
          </p>
          <ul>
            {report.reasons.map((r) => (
              <li key={r.reason}>
                {r.reason}: {r.count}
              </li>
            ))}
          </ul>
          <ul className={styles.taskList}>
            {report.items.map((item) => (
              <li key={item.id}>
                {item.reason} / {item.subjectType} / {item.subjectId}
                {item.subjectType === "storage" && (
                  <a href="/admin/library/storage">
                    {t("maintenance.reviewStorage")}
                  </a>
                )}
              </li>
            ))}
          </ul>
          <div className={styles.actions}>
            <a
              href={`/api/v1/task-platform/maintenance/reports/${runId}/export?limit=100`}
            >
              {t("maintenance.export")}
            </a>
            {previous.length > 0 && (
              <Button
                onClick={() => {
                  void load(previous.at(-1))
                    .then(() => setPrevious(previous.slice(0, -1)))
                    .catch(() => setError(t("maintenance.error")));
                }}
              >
                {t("tasks.previous")}
              </Button>
            )}
            {report.nextCursor && (
              <Button
                onClick={() => {
                  void load(report.nextCursor!)
                    .then(() => setPrevious([...previous, cursor]))
                    .catch(() => setError(t("maintenance.error")));
                }}
              >
                {t("tasks.more")}
              </Button>
            )}
          </div>
        </>
      )}
    </details>
  );
}

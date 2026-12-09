import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import {
  OFFICIAL_RELEASES,
  OFFICIAL_DEPLOYMENT,
  type UpdateSettings,
  type UpdateObservation,
} from "@shared/application-updates";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { Button } from "../../../components/primitives";
import { AdminPage } from "./AdminPage";
import { useAdminDraftGuard } from "./useAdminDraftGuard";
import styles from "./admin.module.css";
import page from "../pages.module.css";

interface UpdateData {
  installed: {
    version: string;
    channel: string;
    commit: string;
    buildDate: string;
    architecture: string;
    installationType: string;
  };
  settings: UpdateSettings;
  observation: UpdateObservation | null;
}
export function AdminUpdatePage() {
  const { t } = useTranslation("admin");
  const canWrite = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE),
    canEnqueue = usePermission(PERMISSIONS.JOBS_ENQUEUE);
  const canReadJobs = usePermission(PERMISSIONS.JOBS_READ);
  const [data, setData] = useState<UpdateData | null>(null),
    [draft, setDraft] = useState<UpdateSettings | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [run, setRun] = useState<string | null>(null);
  const dirty =
    !!data &&
    !!draft &&
    JSON.stringify(data.settings) !== JSON.stringify(draft);
  useAdminDraftGuard(dirty);
  useEffect(() => {
    let active = true;
    void api<{ data: UpdateData }>("/admin/system/updates")
      .then((r) => {
        if (active) {
          setData(r.data);
          setDraft(r.data.settings);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!run) return;
    let active = true;
    let polls = 0;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      if (++polls > 40) {
        window.clearInterval(timer);
        return;
      }
      void api<{ data: UpdateData }>("/admin/system/updates")
        .then((r) => {
          if (active)
            setData((previous) =>
              previous
                ? { ...previous, observation: r.data.observation }
                : r.data,
            );
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
      if (canReadJobs)
        void api<{ data: { id: string; status: string }[] }>(
          `/task-platform/history?run=${run}&limit=1`,
        )
          .then((r) => {
            if (
              active &&
              r.data[0] &&
              !["queued", "running"].includes(r.data[0].status)
            )
              window.clearInterval(timer);
          })
          .catch(() => window.clearInterval(timer));
    }, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [run, canReadJobs]);
  async function save() {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      const r = await api<{ data: UpdateSettings }>("/admin/system/updates", {
        method: "PUT",
        body: JSON.stringify(draft),
      });
      setDraft(r.data);
      setData((d) => (d ? { ...d, settings: r.data } : d));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function check() {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ data: { id: string } }>(
        "/admin/system/updates/check",
        { method: "POST", body: "{}" },
      );
      setRun(r.data.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const observation = data?.observation;
  return (
    <AdminPage title={t("update")} description={t("waveD.updateDescription")}>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {!data || !draft ? (
        !error && <p role="status">{t("waveA.loading")}</p>
      ) : (
        <>
          <h3>{t("waveD.installed")}</h3>
          <dl>
            {Object.entries(data.installed).map(([key, value]) => (
              <div key={key}>
                <dt>{t(`waveD.build.${key}`)}</dt>
                <dd style={{ overflowWrap: "anywhere" }}>{value}</dd>
              </div>
            ))}
          </dl>
          <p>{t("waveD.buildMeaning")}</p>
          <p>
            <a href={OFFICIAL_RELEASES} target="_blank" rel="noreferrer">
              {t("waveD.officialReleases")}
            </a>
            {" · "}
            <a href={OFFICIAL_DEPLOYMENT} target="_blank" rel="noreferrer">
              {t("waveD.deployment")}
            </a>
          </p>
          <h3>{t("waveD.latest")}</h3>
          {!observation ? (
            <p>{t("waveD.neverChecked")}</p>
          ) : (
            <>
              <p>
                {t("waveD.lastAttempt")}: {observation.lastAttemptAt}
              </p>
              <p>
                {t("waveD.lastSuccess")}:{" "}
                {observation.lastSuccessAt ?? t("waveD.neverChecked")}
              </p>
              {observation.failure && (
                <p role="status">
                  {t(`waveD.failure.${observation.failure}`, {
                    defaultValue: t("waveD.checkFailed"),
                  })}
                </p>
              )}
              <p>
                {t("waveD.retryAfter")}: {observation.retryAt}
              </p>
              {observation.stale && <p>{t("waveD.staleChannel")}</p>}
              {observation.catalogTruncated && <p>{t("waveD.catalogLimit")}</p>}
              {observation.latest ? (
                <>
                  <a
                    href={observation.latest.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {observation.latest.version}
                  </a>
                  <p>
                    {observation.available === null
                      ? t("waveD.comparisonUnknown")
                      : observation.available
                        ? t("waveD.available")
                        : t("waveD.current")}
                  </p>
                  <details>
                    <summary>{t("waveD.notes")}</summary>
                    <pre
                      style={{
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {observation.latest.notes || t("waveD.noNotes")}
                    </pre>
                  </details>
                </>
              ) : (
                <p>{t("waveD.noRelease")}</p>
              )}
            </>
          )}
          {canWrite && canEnqueue && (
            <p>
              <Button
                type="button"
                disabled={busy || dirty}
                onClick={() => void check()}
              >
                {t("waveD.check")}
              </Button>
            </p>
          )}
          {run && (
            <p role="status">
              <Link to={`/admin/operations/history?run=${run}`}>
                {t("waveD.checkQueued")}
              </Link>
            </p>
          )}
          <form
            className={page.settingsSection}
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <h3>{t("waveD.checkSettings")}</h3>
            <fieldset disabled={!canWrite || !canEnqueue || busy}>
              <div className={page.settingsField}>
                <label htmlFor="release-channel">{t("waveD.channel")}</label>
                <select
                  id="release-channel"
                  value={draft.channel}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      channel: e.target.value as UpdateSettings["channel"],
                    })
                  }
                >
                  <option value="stable">{t("waveD.stable")}</option>
                  <option value="prerelease">{t("waveD.prerelease")}</option>
                </select>
              </div>
              <label>
                <input
                  type="checkbox"
                  checked={draft.notifications}
                  onChange={(e) =>
                    setDraft({ ...draft, notifications: e.target.checked })
                  }
                />
                {t("waveD.notifications")}
              </label>
              <br />
              <label>
                <input
                  type="checkbox"
                  checked={draft.scheduleEnabled}
                  onChange={(e) =>
                    setDraft({ ...draft, scheduleEnabled: e.target.checked })
                  }
                />
                {t("waveD.scheduleEnabled")}
              </label>
              <div className={page.settingsField}>
                <label htmlFor="updates-trigger">{t("waveD.trigger")}</label>
                <select
                  id="updates-trigger"
                  value={draft.scheduleTrigger}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      scheduleTrigger: e.target
                        .value as UpdateSettings["scheduleTrigger"],
                      intervalMinutes: draft.intervalMinutes ?? 1440,
                    })
                  }
                >
                  <option value="cron">{t("waveD.cron")}</option>
                  <option value="interval">{t("waveD.interval")}</option>
                </select>
              </div>
              {draft.scheduleTrigger === "interval" && (
                <div className={page.settingsField}>
                  <label htmlFor="updates-interval">
                    {t("waveD.interval")}
                  </label>
                  <input
                    id="updates-interval"
                    type="number"
                    min={1}
                    max={525600}
                    required
                    value={draft.intervalMinutes ?? 1440}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        intervalMinutes: Number(e.target.value),
                      })
                    }
                  />
                </div>
              )}
              {(draft.scheduleTrigger === "cron"
                ? (["cron", "timezone"] as const)
                : (["timezone"] as const)
              ).map((key) => (
                <div className={page.settingsField} key={key}>
                  <label htmlFor={`updates-${key}`}>{t(`waveD.${key}`)}</label>
                  <input
                    id={`updates-${key}`}
                    required
                    value={draft[key]}
                    onChange={(e) =>
                      setDraft({ ...draft, [key]: e.target.value })
                    }
                  />
                </div>
              ))}
              <Button type="submit" disabled={!dirty}>
                {t("waveA.save")}
              </Button>{" "}
              <Button
                type="button"
                disabled={!dirty}
                onClick={() => {
                  setDraft(data.settings);
                  setError("");
                }}
              >
                {t("waveA.cancel")}
              </Button>
            </fieldset>
          </form>
          <p>
            <Link to="/admin/operations/schedules">
              {t("waveD.sharedSchedules")}
            </Link>
          </p>
        </>
      )}
    </AdminPage>
  );
}

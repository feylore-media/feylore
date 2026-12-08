import {
  AdminMaintenancePanel,
  MaintenanceReportView,
} from "./AdminMaintenancePanel";
import { AdminOperationsObservation } from "./AdminOperationsObservation";
import { AdminExecutionAttempts } from "./AdminExecutionAttempts";
import { useCallback, useEffect, useState, useRef } from "react";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type {
  TaskDefinitionPublic,
  TaskRunPublic,
  TaskSchedulePublic,
  TaskScheduleInput,
  MaintenancePreset,
} from "@shared/task-platform";
import { AdminPage } from "./AdminPage";
import { Button } from "../../../components/primitives";
import styles from "./admin-configuration.module.css";

type View = "definitions" | "schedules" | "history";
function localTime(iso: string, timezone: string) {
  try {
    return new Date(iso).toLocaleString(undefined, { timeZone: timezone });
  } catch {
    return iso;
  }
}
function presetDocument(preset: MaintenancePreset) {
  return JSON.stringify(
    {
      ...preset,
      rows: preset.rows.map(
        ({ category, day, task, cron, enabled, payload }) => ({
          category,
          day,
          task,
          cron,
          enabled,
          payload,
        }),
      ),
    },
    null,
    2,
  );
}
const newSchedule: TaskScheduleInput = {
  name: "",
  task: "metadata.cache.cleanup",
  definitionVersion: 1,
  enabled: true,
  trigger: "cron",
  cron: "0 3 * * 2",
  timezone: "UTC",
  missed: "skip",
  payload: {},
  configuration: {},
  revision: 0,
};
export function AdminTaskPlatformPage({ view }: { view: View }) {
  const { t } = useTranslation("admin"),
    [params, setParams] = useSearchParams(),
    [definitions, setDefinitions] = useState<TaskDefinitionPublic[]>([]),
    [schedules, setSchedules] = useState<TaskSchedulePublic[]>([]),
    [history, setHistory] = useState<TaskRunPublic[]>([]);
  const [next, setNext] = useState<string | null>(null),
    [selectedRetries, setSelectedRetries] = useState<string[]>([]),
    [previous, setPrevious] = useState<(string | undefined)[]>([]),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<TaskScheduleInput | null>(null),
    [editing, setEditing] = useState<string>(),
    [payload, setPayload] = useState("{}"),
    [configuration, setConfiguration] = useState("{}"),
    [preview, setPreview] = useState<string[]>([]),
    [runTask, setRunTask] = useState<string>();
  const [settings, setSettings] = useState<{
      version: 1;
      revision: number;
      timezone: string;
      paused: boolean;
      historyDays: number;
    }>(),
    [workers, setWorkers] = useState<
      { id: string; stale: boolean; draining: boolean }[]
    >([]),
    [preset, setPreset] = useState<MaintenancePreset>(),
    [presetText, setPresetText] = useState("");
  const canSettings = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE),
    canEnqueue = usePermission(PERMISSIONS.JOBS_ENQUEUE),
    canConfigure = canSettings && canEnqueue,
    canCancel = usePermission(PERMISSIONS.JOBS_CANCEL);
  const requestVersion = useRef(0);
  const cursor = params.get("cursor") ?? undefined,
    task = params.get("task") ?? "",
    status = params.get("status") ?? "",
    failures = params.get("failures") === "true";
  const query = params.toString();
  const exceptionGroups = [
    ...history
      .filter((r) => r.status === "failed")
      .reduce((groups, row) => {
        const key = `${row.type}:${row.reason ?? "unknown"}`;
        const group = groups.get(key) ?? {
          task: row.type,
          reason: row.reason,
          count: 0,
        };
        group.count++;
        groups.set(key, group);
        return groups;
      }, new Map<string, { task: string; reason: string | null; count: number }>())
      .values(),
  ];
  const reload = useCallback(async () => {
    const version = ++requestVersion.current;
    const defs = await api<{ data: TaskDefinitionPublic[] }>(
      "/task-platform/definitions",
    );
    if (version !== requestVersion.current) return;
    setDefinitions(defs.data);
    const settingsResponse = await api<{ data: NonNullable<typeof settings> }>(
      "/task-platform/settings",
    );
    if (version !== requestVersion.current) return;
    setSettings((current) => current ?? settingsResponse.data);
    if (view === "definitions") {
      const [s, w] = await Promise.all([
        api<{ data: NonNullable<typeof settings> }>("/task-platform/settings"),
        api<{ data: typeof workers }>("/task-platform/workers"),
      ]);
      setSettings((current) => current ?? s.data);
      setWorkers(w.data);
      return;
    }
    if (view === "schedules") {
      const r = await api<{
        data: TaskSchedulePublic[];
        nextCursor: string | null;
      }>(`/task-platform/schedules?${query}`);
      if (version !== requestVersion.current) return;
      setSchedules(r.data);
      setNext(r.nextCursor);
    }
    if (view === "history") {
      const r = await api<{ data: TaskRunPublic[]; nextCursor: string | null }>(
        `/task-platform/history?${query}`,
      );
      if (version !== requestVersion.current) return;
      setHistory(r.data);
      setSelectedRetries([]);
      setNext(r.nextCursor);
    }
  }, [view, query]);
  useEffect(() => {
    let active = true;
    const requests = requestVersion;
    let refreshing = false;
    const refresh = () => {
      if (refreshing) return;
      refreshing = true;
      void reload()
        .catch(() => {
          if (active) setError(t("tasks.error"));
        })
        .finally(() => {
          refreshing = false;
        });
    };
    refresh();
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, 30000);
    return () => {
      active = false;
      requests.current++;
      clearInterval(timer);
    };
  }, [reload, t]);
  function filter(key: string, value: string) {
    const p = new URLSearchParams(params);
    p.delete("cursor");
    if (value) p.set(key, value);
    else p.delete(key);
    setParams(p);
    setPrevious([]);
  }
  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await work();
      setMessage(typeof result === "string" ? result : t("tasks.saved"));
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("tasks.error"));
    } finally {
      setBusy(false);
    }
  }
  function edit(row?: TaskSchedulePublic) {
    setEditing(row?.id);
    setDraft(
      row
        ? {
            name: row.name,
            task: row.task,
            definitionVersion: 1,
            enabled: row.enabled,
            trigger: row.trigger,
            cron: row.cron,
            intervalMinutes: row.intervalMinutes,
            timezone: row.timezone,
            missed: row.missed,
            payload: row.payload,
            configuration: row.configuration,
            revision: row.revision,
          }
        : { ...newSchedule, timezone: settings?.timezone ?? "UTC" },
    );
    setPayload(JSON.stringify(row?.payload ?? {}, null, 2));
    setConfiguration(JSON.stringify(row?.configuration ?? {}, null, 2));
    setPreview([]);
  }
  function body() {
    return {
      ...draft!,
      payload: JSON.parse(payload),
      configuration: JSON.parse(configuration),
    };
  }
  return (
    <AdminPage title={t(`tasks.${view}`)} description={t("tasks.description")}>
      <nav className={styles.actions} aria-label={t("tasks.navigation")}>
        <Link to="/admin/operations/tasks">{t("tasks.definitions")}</Link>
        <Link to="/admin/operations/schedules">{t("tasks.schedules")}</Link>
        <Link to="/admin/operations/history">{t("tasks.history")}</Link>
        <Link to="/admin/operations/logs">{t("tasks.logs")}</Link>
        <Link to="/admin/operations/resources">{t("tasks.resources")}</Link>
        <Link to="/activity/ingest">{t("tasks.ingestion")}</Link>
      </nav>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {view === "definitions" && canConfigure && <AdminMaintenancePanel />}
      {view === "definitions" && (
        <>
          <AdminOperationsObservation />
          <Link to="/admin/operations/history?status=running">
            {t("waveC.inspectActive")}
          </Link>
        </>
      )}
      {view !== "definitions" && (
        <div className={styles.grid}>
          <label className={styles.field}>
            {t("tasks.task")}
            <select
              value={task}
              onChange={(e) => filter("task", e.target.value)}
            >
              <option value="">{t("tasks.all")}</option>
              {definitions.map((d) => (
                <option key={d.key}>{d.key}</option>
              ))}
            </select>
          </label>
          {view === "history" && (
            <label className={styles.field}>
              {t("tasks.status")}
              <select
                value={status}
                onChange={(e) => filter("status", e.target.value)}
              >
                <option value="">{t("tasks.all")}</option>
                {["queued", "running", "completed", "failed", "cancelled"].map(
                  (s) => (
                    <option key={s}>{s}</option>
                  ),
                )}
              </select>
            </label>
          )}
          {view !== "schedules" && (
            <label>
              <input
                type="checkbox"
                checked={failures}
                onChange={(e) => filter("failures", String(e.target.checked))}
              />
              {t("tasks.failures")}
            </label>
          )}
        </div>
      )}
      {view === "definitions" && (
        <>
          {settings && (
            <fieldset disabled={!canConfigure || busy}>
              <legend>{t("tasks.admission")}</legend>
              <p>{t("tasks.pauseHelp")}</p>
              <div className={styles.grid}>
                <label>
                  <input
                    type="checkbox"
                    checked={settings.paused}
                    onChange={(e) =>
                      setSettings({ ...settings, paused: e.target.checked })
                    }
                  />
                  {t("tasks.pause")}
                </label>
                <label className={styles.field}>
                  {t("tasks.timezone")}
                  <input
                    value={settings.timezone}
                    onChange={(e) =>
                      setSettings({ ...settings, timezone: e.target.value })
                    }
                  />
                </label>
                <label className={styles.field}>
                  {t("tasks.retention")}
                  <input
                    type="number"
                    min="1"
                    max="3650"
                    value={settings.historyDays}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        historyDays: Number(e.target.value),
                      })
                    }
                  />
                </label>
              </div>
              <Button
                onClick={() =>
                  void act(async () => {
                    const r = await api<{ data: NonNullable<typeof settings> }>(
                      "/task-platform/settings",
                      { method: "PUT", body: JSON.stringify(settings) },
                    );
                    setSettings(r.data);
                  })
                }
              >
                {t("tasks.save")}
              </Button>
            </fieldset>
          )}
          <p>
            {t("tasks.workers", {
              active: workers.filter((w) => !w.stale).length,
              stale: workers.filter((w) => w.stale).length,
            })}
          </p>
          <ul className={styles.taskList}>
            {definitions.map((d) => (
              <li key={d.key}>
                <h3>{d.key}</h3>
                <p>
                  {d.owner} / {d.resource} /{" "}
                  {d.available ? t("tasks.available") : d.reason}
                </p>
                <p>
                  {t("tasks.triggers")}: {d.triggers.join(", ")}.{" "}
                  {t("tasks.cancellation")}: {d.cancellation}
                </p>
                <p>
                  {t("tasks.last")}: {d.lastRun ?? t("waveC.noRecentRun")} /{" "}
                  {t("tasks.next")}: {d.nextRun ?? t("tasks.never")}
                </p>
                {canConfigure && d.manual && (
                  <Button
                    disabled={busy || !d.available}
                    onClick={() => {
                      setRunTask(d.key);
                      setPayload("{}");
                      setConfiguration(
                        JSON.stringify(d.configuration, null, 2),
                      );
                    }}
                  >
                    {t("tasks.run")}
                  </Button>
                )}
                {runTask === d.key && (
                  <fieldset disabled={busy}>
                    <label className={styles.field}>
                      {t("tasks.parameters")}
                      <textarea
                        value={payload}
                        onChange={(e) => setPayload(e.target.value)}
                      />
                    </label>
                    <label className={styles.field}>
                      {t("tasks.configuration")}
                      <textarea
                        value={configuration}
                        onChange={(e) => setConfiguration(e.target.value)}
                      />
                    </label>
                    <Button
                      onClick={() =>
                        void act(() =>
                          api(
                            `/task-platform/definitions/${encodeURIComponent(d.key)}/run`,
                            {
                              method: "POST",
                              body: JSON.stringify({
                                payload: JSON.parse(payload),
                                configuration: JSON.parse(configuration),
                              }),
                            },
                          ),
                        )
                      }
                    >
                      {t("tasks.run")}
                    </Button>
                  </fieldset>
                )}
              </li>
            ))}
          </ul>
          <p>{t("waveC.definitionWindow")}</p>
        </>
      )}
      {view === "schedules" && (
        <>
          {canConfigure && (
            <div className={styles.actions}>
              <Button onClick={() => edit()}>{t("tasks.create")}</Button>
              <Button
                onClick={() =>
                  void act(async () => {
                    const r = await api<{ data: MaintenancePreset }>(
                      "/task-platform/preset",
                    );
                    setPreset(r.data);
                    setPresetText(
                      JSON.stringify(
                        {
                          schemaVersion: r.data.schemaVersion,
                          version: r.data.version,
                          revision: r.data.revision,
                          timezone: r.data.timezone,
                          rows: r.data.rows.map(
                            ({
                              category,
                              day,
                              task,
                              cron,
                              enabled,
                              payload,
                            }) => ({
                              category,
                              day,
                              task,
                              cron,
                              enabled,
                              payload,
                            }),
                          ),
                        },
                        null,
                        2,
                      ),
                    );
                  })
                }
              >
                {t("tasks.preset")}
              </Button>
            </div>
          )}
          {draft && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act(async () => {
                  await api(
                    editing
                      ? `/task-platform/schedules/${editing}`
                      : "/task-platform/schedules",
                    {
                      method: editing ? "PUT" : "POST",
                      body: JSON.stringify(body()),
                    },
                  );
                  setDraft(null);
                });
              }}
            >
              <fieldset disabled={busy || !canConfigure}>
                <legend>{t("tasks.edit")}</legend>
                <div className={styles.grid}>
                  <label className={styles.field}>
                    {t("tasks.name")}
                    <input
                      required
                      value={draft.name}
                      onChange={(e) =>
                        setDraft({ ...draft, name: e.target.value })
                      }
                    />
                  </label>
                  <label className={styles.field}>
                    {t("tasks.task")}
                    <select
                      value={draft.task}
                      onChange={(e) =>
                        setDraft({ ...draft, task: e.target.value })
                      }
                    >
                      {definitions
                        .filter((d) => d.triggers.includes("cron") && d.manual)
                        .map((d) => (
                          <option key={d.key}>{d.key}</option>
                        ))}
                    </select>
                  </label>
                  <label className={styles.field}>
                    {t("tasks.trigger")}
                    <select
                      value={draft.trigger}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          trigger: e.target.value as "cron" | "interval",
                          cron:
                            e.target.value === "cron" ? "0 3 * * 2" : undefined,
                          intervalMinutes:
                            e.target.value === "interval" ? 60 : undefined,
                        })
                      }
                    >
                      <option value="cron">{t("tasks.cron")}</option>
                      <option value="interval">{t("tasks.interval")}</option>
                    </select>
                  </label>
                  {draft.trigger === "cron" ? (
                    <>
                      <label className={styles.field}>
                        {t("tasks.cadence")}
                        <select
                          value=""
                          onChange={(e) =>
                            setDraft({ ...draft, cron: e.target.value })
                          }
                        >
                          <option value="">{t("tasks.custom")}</option>
                          <option value="0 3 * * *">{t("tasks.daily")}</option>
                          <option value="0 3 * * 2">{t("tasks.weekly")}</option>
                        </select>
                      </label>
                      <label className={styles.field}>
                        {t("tasks.cron")}
                        <input
                          required
                          value={draft.cron}
                          onChange={(e) =>
                            setDraft({ ...draft, cron: e.target.value })
                          }
                        />
                      </label>
                    </>
                  ) : (
                    <label className={styles.field}>
                      {t("tasks.minutes")}
                      <input
                        type="number"
                        min="1"
                        max="525600"
                        value={draft.intervalMinutes}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            intervalMinutes: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                  )}
                  <label className={styles.field}>
                    {t("tasks.timezone")}
                    <input
                      required
                      value={draft.timezone}
                      onChange={(e) =>
                        setDraft({ ...draft, timezone: e.target.value })
                      }
                    />
                  </label>
                  <label className={styles.field}>
                    {t("tasks.missed")}
                    <select
                      value={draft.missed}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          missed: e.target.value as "skip" | "run_once",
                        })
                      }
                    >
                      <option value="skip">{t("tasks.skip")}</option>
                      <option value="run_once">{t("tasks.runOnce")}</option>
                    </select>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={draft.enabled}
                      onChange={(e) =>
                        setDraft({ ...draft, enabled: e.target.checked })
                      }
                    />
                    {t("tasks.enabled")}
                  </label>
                </div>
                <label className={styles.field}>
                  {t("tasks.parameters")}
                  <textarea
                    value={payload}
                    onChange={(e) => setPayload(e.target.value)}
                  />
                </label>
                <label className={styles.field}>
                  {t("tasks.configuration")}
                  <textarea
                    value={configuration}
                    onChange={(e) => setConfiguration(e.target.value)}
                  />
                </label>
                <div className={styles.actions}>
                  <Button
                    type="button"
                    onClick={() =>
                      void act(async () =>
                        setPreview(
                          (
                            await api<{ data: string[] }>(
                              "/task-platform/schedules/preview",
                              { method: "POST", body: JSON.stringify(body()) },
                            )
                          ).data,
                        ),
                      )
                    }
                  >
                    {t("tasks.preview")}
                  </Button>
                  <Button type="submit">{t("tasks.save")}</Button>
                  <Button type="button" onClick={() => setDraft(null)}>
                    {t("tasks.close")}
                  </Button>
                </div>
                <ul>
                  {preview.map((p) => (
                    <li key={p}>
                      {localTime(p, draft.timezone)} ({draft.timezone})
                    </li>
                  ))}
                </ul>
              </fieldset>
            </form>
          )}
          {preset && (
            <details open>
              <summary>
                {t("tasks.preset")} v{preset.version}
              </summary>
              <p>{t("tasks.presetHelp")}</p>
              <ol
                className={styles.taskList}
                aria-label={t("tasks.weeklyCalendar")}
              >
                {preset.rows.map((row) => (
                  <li key={row.category}>
                    <strong>
                      {new Intl.DateTimeFormat(undefined, {
                        weekday: "long",
                        timeZone: "UTC",
                      }).format(new Date(Date.UTC(2026, 0, 4 + row.day)))}
                    </strong>
                    <p>
                      {t(`tasks.categories.${row.category}`, {
                        defaultValue: row.category.replaceAll("_", " "),
                      })}
                    </p>
                    <p>
                      {row.task ?? t("tasks.maintenanceUnavailable")} /{" "}
                      {row.reason} / {row.cron} / {preset.timezone} /{" "}
                      {row.enabled ? t("tasks.enabled") : t("tasks.disabled")}
                    </p>
                  </li>
                ))}
              </ol>
              <label className={styles.field}>
                {t("tasks.presetDocument")}
                <textarea
                  value={presetText}
                  onChange={(e) => setPresetText(e.target.value)}
                />
              </label>
              <div className={styles.actions}>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      const r = await api<{ data: MaintenancePreset }>(
                        "/task-platform/preset",
                        { method: "PUT", body: presetText },
                      );
                      setPreset(r.data);
                      setPresetText(presetDocument(r.data));
                    })
                  }
                >
                  {t("tasks.savePreset")}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void act(() =>
                      api("/task-platform/preset/apply", {
                        method: "POST",
                        body: JSON.stringify({ version: preset.version }),
                      }),
                    )
                  }
                >
                  {t("tasks.applyPreset")}
                </Button>
              </div>
            </details>
          )}
          <ul className={styles.taskList}>
            {schedules.map((s) => (
              <li key={s.id}>
                <h3>{s.name}</h3>
                <p>
                  {s.task} /{" "}
                  {s.enabled ? t("tasks.enabled") : t("tasks.disabled")} /{" "}
                  {s.cron ?? `${s.intervalMinutes} min`} / {s.timezone}
                </p>
                <p>
                  {t("tasks.next")}:{" "}
                  {new Date(s.nextRun).toLocaleString(undefined, {
                    timeZone: s.timezone,
                  })}{" "}
                  / {s.reason}
                </p>
                <p>
                  {t("waveC.scheduleRules", {
                    missed: s.missed,
                    overlap: s.overlap,
                    availability: s.available
                      ? t("tasks.available")
                      : s.availabilityReason,
                  })}
                </p>
                <p>
                  {t("waveC.previousOutcome", {
                    outcome: s.previousOutcome ?? t("tasks.never"),
                    duration: s.previousDurationMs ?? t("waveC.unavailable"),
                  })}{" "}
                  {s.previousRunId && (
                    <Link
                      to={`/admin/operations/history?run=${s.previousRunId}`}
                    >
                      {t("tasks.history")}
                    </Link>
                  )}
                </p>
                {canConfigure && (
                  <div className={styles.actions}>
                    <Button onClick={() => edit(s)}>{t("tasks.edit")}</Button>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void act(() =>
                          api(`/task-platform/schedules/${s.id}/run`, {
                            method: "POST",
                          }),
                        )
                      }
                    >
                      {t("tasks.run")}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {view === "history" && (
        <>
          {params.get("run") && (
            <AdminExecutionAttempts
              key={params.get("run")}
              runId={params.get("run")!}
            />
          )}
          <p>{t("waveC.exceptionsHelp")}</p>
          {exceptionGroups.length > 0 && (
            <details>
              <summary>{t("waveC.exceptionGroups")}</summary>
              <ul>
                {exceptionGroups.map((g) => (
                  <li key={`${g.task}:${g.reason}`}>
                    {g.task} / {g.reason ?? t("waveC.unavailable")}: {g.count}{" "}
                    <Link
                      to={`/admin/operations/history?failures=true&task=${encodeURIComponent(g.task)}`}
                    >
                      {t("waveC.inspectFailures")}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {canConfigure && failures && (
            <Button
              disabled={busy || selectedRetries.length === 0}
              onClick={() => {
                if (
                  !window.confirm(
                    t("waveC.bulkRetryConfirm", {
                      count: selectedRetries.length,
                    }),
                  )
                )
                  return;
                void act(async () => {
                  let accepted = 0,
                    failed = 0;
                  for (const id of selectedRetries) {
                    try {
                      await api(`/jobs/${id}/retry`, { method: "POST" });
                      accepted++;
                    } catch {
                      failed++;
                    }
                  }
                  return t("waveC.bulkRetryResult", { accepted, failed });
                });
              }}
            >
              {t("waveC.retrySelected", { count: selectedRetries.length })}
            </Button>
          )}
          <ul className={styles.taskList}>
            {history.map((r) => (
              <li key={r.id}>
                <h3>{r.type}</h3>
                {canConfigure && failures && r.retryEligible && (
                  <label>
                    <input
                      type="checkbox"
                      checked={selectedRetries.includes(r.id)}
                      onChange={(e) =>
                        setSelectedRetries(
                          e.target.checked
                            ? [...selectedRetries, r.id]
                            : selectedRetries.filter((id) => id !== r.id),
                        )
                      }
                    />
                    {t("waveC.selectRetry")}
                  </label>
                )}
                <p>
                  {r.status} / {r.reason} /{" "}
                  {r.progress === null
                    ? t("tasks.unknownProgress")
                    : `${r.progress}%`}
                </p>
                <p>
                  {r.id} / {r.correlationId}
                </p>
                <p>
                  {r.trigger} / {r.resource} / {r.priority} / {r.createdAt} /{" "}
                  {r.durationMs ?? "-"} ms
                </p>
                <p>
                  {t("tasks.children", { count: r.children })} / {r.control}
                </p>
                <p>
                  {r.bossJobId
                    ? `${t("waveC.dispatched")}: ${r.bossJobId}`
                    : r.status === "queued"
                      ? t("waveC.pending")
                      : ""}{" "}
                  /{" "}
                  {t("waveC.eligible", {
                    at: r.eligibleAt,
                    count: r.attemptCount,
                  })}
                </p>
                {r.children > 0 && (
                  <Link to={`/admin/operations/history?parent=${r.id}`}>
                    {t("waveC.childWork")}
                  </Link>
                )}
                {r.ingestionBatchId && (
                  <Link to={`/activity/ingest?batch=${r.ingestionBatchId}`}>
                    {t("tasks.ingestion")}
                  </Link>
                )}
                <details>
                  <summary>{t("tasks.configuration")}</summary>
                  <pre className={styles.taskEvidence}>
                    {JSON.stringify(
                      {
                        configuration: r.configuration,
                        definition: r.definition,
                      },
                      null,
                      2,
                    )}
                  </pre>
                </details>
                {canSettings && r.type.startsWith("maintenance.") && (
                  <MaintenanceReportView runId={r.id} />
                )}
                <Link
                  to={`/admin/operations/logs?task=${encodeURIComponent(r.type)}&run=${r.id}`}
                >
                  {t("tasks.logs")}
                </Link>
                <Link to={`/admin/operations/history?run=${r.id}`}>
                  {t("waveC.attempts")}
                </Link>
                {canConfigure && (
                  <div className={styles.actions}>
                    {(["pause", "resume", "stop", "cancel"] as const).map(
                      (action) => (
                        <Button
                          disabled={busy || (action === "cancel" && !canCancel)}
                          key={action}
                          onClick={() =>
                            void act(async () => {
                              const result = await api<{
                                data: { accepted: boolean; reason: string };
                              }>(`/task-platform/executions/${r.id}/control`, {
                                method: "POST",
                                body: JSON.stringify({ action }),
                              });
                              return result.data.reason;
                            })
                          }
                        >
                          {t(`tasks.${action}`)}
                        </Button>
                      ),
                    )}
                    {r.retryEligible && (
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void act(() =>
                            api(`/jobs/${r.id}/retry`, { method: "POST" }),
                          )
                        }
                      >
                        {t("tasks.retry")}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {view !== "definitions" && (
        <div className={styles.actions}>
          {previous.length > 0 && (
            <Button
              onClick={() => {
                const p = new URLSearchParams(params),
                  last = previous.at(-1);
                if (last) p.set("cursor", last);
                else p.delete("cursor");
                setParams(p);
                setPrevious(previous.slice(0, -1));
              }}
            >
              {t("tasks.previous")}
            </Button>
          )}
          {next && (
            <Button
              onClick={() => {
                setPrevious([...previous, cursor]);
                const p = new URLSearchParams(params);
                p.set("cursor", next);
                setParams(p);
              }}
            >
              {t("tasks.more")}
            </Button>
          )}
        </div>
      )}
    </AdminPage>
  );
}

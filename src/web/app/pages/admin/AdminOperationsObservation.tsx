import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { OperationsObservation } from "@shared/operations-monitoring";
import { api } from "../../api";
import styles from "./admin-configuration.module.css";

export function AdminOperationsObservation() {
  const { t } = useTranslation("admin");
  const [data, setData] = useState<OperationsObservation>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true,
      pending = false;
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const r = await api<{ data: OperationsObservation }>(
          "/task-platform/observations",
        );
        if (active) {
          setData(r.data);
          setError(false);
        }
      } catch {
        if (active) setError(true);
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <section aria-label={t("waveC.observations")}>
      <h2>{t("waveC.observations")}</h2>
      {error && <p role="alert">{t("waveC.stale")}</p>}
      {!data ? (
        <p role="status">{t(error ? "tasks.error" : "waveC.loading")}</p>
      ) : (
        <>
          <p>
            {t("waveC.observed", {
              at: new Date(data.observedAt).toLocaleString(),
              seconds: data.windowSeconds,
              limit: data.sampleLimit,
            })}
          </p>
          {data.sampleTruncated && <p>{t("waveC.truncated")}</p>}
          <dl className={styles.grid}>
            <div>
              <dt>{t("waveC.pending")}</dt>
              <dd>{data.pending}</dd>
            </div>
            <div>
              <dt>{t("waveC.dispatched")}</dt>
              <dd>{data.dispatched}</dd>
            </div>
            <div>
              <dt>{t("waveC.active")}</dt>
              <dd>{data.active}</dd>
            </div>
            <div>
              <dt>{t("waveC.oldest")}</dt>
              <dd>
                {data.oldestPendingSeconds?.toFixed(0) ??
                  t("waveC.unavailable")}
              </dd>
            </div>
            <div>
              <dt>{t("waveC.throughput")}</dt>
              <dd>{data.ingestion.publicationsPerMinute.toFixed(2)}</dd>
            </div>
            <div>
              <dt>{t("waveC.failureRate")}</dt>
              <dd>
                {data.attempts.failureRate === null
                  ? t("waveC.unavailable")
                  : `${(data.attempts.failureRate * 100).toFixed(1)}%`}{" "}
                ({data.attempts.failures}/{data.attempts.count})
              </dd>
            </div>
            <div>
              <dt>{t("waveC.retryRate")}</dt>
              <dd>
                {data.attempts.retryRate === null
                  ? t("waveC.unavailable")
                  : `${(data.attempts.retryRate * 100).toFixed(1)}%`}{" "}
                ({data.attempts.retries}/{data.attempts.count})
              </dd>
            </div>
            <div>
              <dt>{t("waveC.temporary")}</dt>
              <dd>{data.temporary.recordedBytes.toLocaleString()}</dd>
            </div>
            <div>
              <dt>{t("waveC.reservations")}</dt>
              <dd>{data.temporary.reservedBytes.toLocaleString()}</dd>
            </div>
            <div>
              <dt>{t("waveC.free")}</dt>
              <dd>
                {data.temporary.freeBytes?.toLocaleString() ??
                  t("waveC.unavailable")}
              </dd>
            </div>
          </dl>
          <p>{t("waveC.pendingHelp")}</p>
          <Link to="/admin/operations/history?status=queued">
            {t("waveC.inspectPending")}
          </Link>
          <details>
            <summary>{t("waveC.details")}</summary>
            <p>{t("waveC.ingestionSample", data.ingestion)}</p>
            <ul>
              {data.queue.map((q) => (
                <li key={q.state}>
                  {q.state}: {q.count} / {q.oldestSeconds.toFixed(0)} s
                </li>
              ))}
            </ul>
            <ul>
              {data.workers.map((w) => (
                <li key={w.id}>
                  {w.id}:{" "}
                  {w.stale
                    ? t("waveC.staleWorker")
                    : w.draining
                      ? t("waveC.draining")
                      : t("tasks.available")}{" "}
                  / {new Date(w.heartbeatAt).toLocaleString()}
                  <details>
                    <summary>{t("waveC.handlers")}</summary>
                    {w.handlers.join(", ")}
                  </details>
                </li>
              ))}
            </ul>
            {data.workers.length === 0 && <p>{t("waveC.noWorkers")}</p>}
            <ul>
              {data.resources.map((r) => (
                <li key={`${r.resource}:${r.processor}`}>
                  {r.resource} / {r.processor}: {r.used}
                </li>
              ))}
            </ul>
            <ul>
              {data.stages.map((s) => (
                <li key={`${s.stage}:${s.processor}`}>
                  {s.stage} / {s.processor}: {s.averageMs.toFixed(0)} ms (
                  {s.count})
                </li>
              ))}
            </ul>
            <p>{t("waveC.measurementHelp")}</p>
            <Link to="/admin/operations/resources">{t("tasks.resources")}</Link>
            {" / "}
            <Link to="/admin/metadata/providers">{t("waveC.providers")}</Link>
          </details>
        </>
      )}
    </section>
  );
}

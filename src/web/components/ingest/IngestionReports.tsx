import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  IngestionBatchReport,
  IngestionOutcome,
} from "@shared/ingestion-reporting";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../../app/api";
import { usePermission } from "../../app/auth-context";
import { Button, Checkbox } from "../primitives";
import { IngestReprocessActions } from "./IngestReprocessActions";
import styles from "./ingest.module.css";

export function IngestionReports() {
  const { t } = useTranslation("ingest"),
    [params, setParams] = useSearchParams();
  const batchId = params.get("batch") ?? "";
  const canRetry = usePermission(PERMISSIONS.INGEST_RETRY);
  const [batches, setBatches] = useState<{
    items: { id: string; startedAt: string }[];
    nextCursor: string | null;
  }>({ items: [], nextCursor: null });
  const [batchCursor, setBatchCursor] = useState<string>();
  const [report, setReport] = useState<IngestionBatchReport | null>(null);
  const [cursor, setCursor] = useState<string>();
  const [history, setHistory] = useState<(string | undefined)[]>([]);
  const [exceptions, setExceptions] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [reason, setReason] = useState<string>();
  useEffect(() => {
    let active = true;
    void api<{ data: typeof batches }>(
      `/ingest/reports?limit=50${batchCursor ? `&cursor=${batchCursor}` : ""}`,
    )
      .then((r) => {
        if (active) setBatches(r.data);
      })
      .catch(() => {
        if (active) setError(t("reportError"));
      });
    return () => {
      active = false;
    };
  }, [batchCursor, t]);
  const query = new URLSearchParams({
    limit: "50",
    exceptions: String(exceptions),
    ...(cursor ? { cursor } : {}),
    ...(reason ? { reason } : {}),
  }).toString();
  const load = useCallback(async () => {
    if (!batchId) return;
    const r = await api<{ data: IngestionBatchReport }>(
      `/ingest/reports/${batchId}?${query}`,
    );
    return r.data;
  }, [batchId, query]);
  useEffect(() => {
    if (!batchId) {
      setReport(null);
      return;
    }
    let active = true;
    void load()
      .then((data) => {
        if (active) {
          setReport(data ?? null);
          setError("");
        }
      })
      .catch(() => {
        if (active) {
          setReport(null);
          setError(t("reportError"));
        }
      });
    return () => {
      active = false;
    };
  }, [batchId, load, t]);
  useEffect(() => {
    if (!batchId || report?.id !== batchId || report.complete) return;
    let active = true;
    let refreshing = false;
    const refresh = () => {
      if (refreshing) return;
      refreshing = true;
      void load()
        .then((data) => {
          if (active) {
            setReport(data ?? null);
            setError("");
          }
        })
        .catch(() => {
          if (active) {
            setReport(null);
            setError(t("reportError"));
          }
        })
        .finally(() => {
          refreshing = false;
        });
    };
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [batchId, load, report?.complete, report?.id, t]);
  function reset() {
    setCursor(undefined);
    setHistory([]);
    setReport(null);
  }
  async function action(
    ids: string[],
    kind: "dismiss" | "accept_partial" | "retry",
  ) {
    setBusy(true);
    setError("");
    try {
      if (kind === "retry")
        await api(`/ingest/items/${ids[0]}/retry`, { method: "POST" });
      else
        await api("/ingest/exceptions/acknowledge", {
          method: "POST",
          body: JSON.stringify({ ids, action: kind }),
        });
      const data = await load();
      if (data) setReport(data);
    } catch {
      setError(t("reportActionFailed"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label={t("reports")}>
      <h2>{t("reports")}</h2>
      <label>
        {t("selectBatch")}
        <select
          className={styles.reportSelect}
          value={batchId}
          onChange={(e) => {
            reset();
            setParams(e.target.value ? { batch: e.target.value } : {});
          }}
        >
          <option value="">{t("selectBatch")}</option>
          {batchId && !batches.items.some((b) => b.id === batchId) && (
            <option value={batchId}>{batchId}</option>
          )}
          {batches.items.map((b) => (
            <option key={b.id} value={b.id}>
              {new Date(b.startedAt).toLocaleString()} · {b.id}
            </option>
          ))}
        </select>
      </label>
      {batches.nextCursor && (
        <Button onClick={() => setBatchCursor(batches.nextCursor!)}>
          {t("reportNext")}
        </Button>
      )}
      {batchCursor && (
        <Button onClick={() => setBatchCursor(undefined)}>
          {t("reportPrevious")}
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
      {report && (
        <>
          <p role="status">
            {t(report.complete ? "reportSettled" : "reportRunning")} ·{" "}
            {t("reportSummary", {
              settled: report.settled,
              total: report.total,
              published: report.published,
              deferred: report.deferred,
            })}
          </p>
          <ul>
            {Object.entries(report.outcomes).map(([key, count]) => (
              <li key={key}>
                {t(`outcome_${key as IngestionOutcome}`)}: {count}
              </li>
            ))}
          </ul>
          {report.exceptions.length > 0 && (
            <>
              <h3>{t("reportExceptions")}</h3>
              <ul>
                {report.exceptions.map((e) => (
                  <li key={e.reason}>
                    <Button
                      aria-label={`${t("reportReasonFilter")}: ${e.reason} (${e.count})`}
                      onClick={() => {
                        reset();
                        setExceptions(true);
                        setReason(e.reason);
                      }}
                    >
                      {e.reason}: {e.count}
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <Checkbox
            isSelected={exceptions}
            onChange={(selected) => {
              reset();
              setExceptions(selected);
              if (!selected) setReason(undefined);
            }}
          >
            {t("reportExceptions")}
          </Checkbox>
          {reason && (
            <Button
              onClick={() => {
                reset();
                setReason(undefined);
              }}
            >
              {t("reportClearReason")}
            </Button>
          )}
          <div className={styles.reportActions}>
            <a
              href={`/api/v1/ingest/reports/${batchId}/export?${query}&format=json`}
            >
              {t("reportExportJson")}
            </a>
            <a
              href={`/api/v1/ingest/reports/${batchId}/export?${query}&format=csv`}
            >
              {t("reportExportCsv")}
            </a>
            {canRetry &&
              report.items.some((i) => i.reason && !i.acknowledged) && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void action(
                      report.items
                        .filter((i) => i.reason && !i.acknowledged)
                        .map((i) => i.id),
                      "dismiss",
                    )
                  }
                >
                  {t("reportDismissPage")}
                </Button>
              )}
          </div>
          <ul className={styles.activityList}>
            {report.items.map((item) => (
              <li key={item.id} className={styles.activityItem}>
                <div className={styles.activityItemHeader}>
                  <strong className={styles.activityFilename}>
                    {item.filename}
                  </strong>
                  <span>
                    {item.outcome
                      ? t(`outcome_${item.outcome}`)
                      : t("reportProcessing")}
                  </span>
                </div>
                {item.reason && (
                  <p>
                    {item.reason}
                    {item.acknowledged ? ` · ${t("reportAcknowledged")}` : ""}
                  </p>
                )}
                <details>
                  <summary>{t("reportDetails")}</summary>
                  <p>
                    {item.id} · {item.source} · {item.startedAt} ·{" "}
                    {item.completedAt}
                  </p>
                  <p>{t("reportDuration", { duration: item.processingMs })}</p>
                  <ul>
                    {item.stages.map((s) => (
                      <li key={s.id}>
                        {s.stage}: {s.outcome} · {s.reason} ·{" "}
                        {s.durationMs ?? 0} ms
                        <br />
                        {s.runId} · {s.executionId}
                      </li>
                    ))}
                  </ul>
                  <p>
                    {t("reportRetention")}: {item.retention?.state} ·{" "}
                    {item.retention?.cleanup} · {item.retention?.reason}
                  </p>
                  <p>
                    {t("reportDeferred")}: {item.enrichment}
                  </p>
                  <ul>
                    {item.operations.map((o) => (
                      <li key={o.id}>
                        {o.type}: {o.status} · {o.id}
                      </li>
                    ))}
                  </ul>
                  <ul>
                    {item.representations.map((r) => (
                      <li key={r.id}>
                        {r.id} · {r.storageId}
                      </li>
                    ))}
                  </ul>
                  <details>
                    <summary>{t("reportPolicy")}</summary>
                    <pre className={styles.reportPolicy}>
                      {JSON.stringify(item.policy, null, 2)}
                    </pre>
                  </details>
                </details>
                <div className={styles.reportActions}>
                  {canRetry &&
                    ["failed", "needs_attention", "unsupported"].includes(
                      item.outcome ?? "",
                    ) && (
                      <Button
                        disabled={busy}
                        onClick={() => void action([item.id], "retry")}
                      >
                        {t("reportRetry")}
                      </Button>
                    )}
                  {canRetry && item.reason && !item.acknowledged && (
                    <Button
                      disabled={busy}
                      onClick={() => void action([item.id], "dismiss")}
                    >
                      {t("reportDismiss")}
                    </Button>
                  )}
                  {canRetry &&
                    item.outcome === "partial" &&
                    !item.acknowledged && (
                      <Button
                        disabled={busy}
                        onClick={() => void action([item.id], "accept_partial")}
                      >
                        {t("reportAcceptPartial")}
                      </Button>
                    )}
                  {item.workType === "book" && item.workId && (
                    <Link to={`/books/${item.workId}`}>
                      {t("reportCorrectMetadata")}
                    </Link>
                  )}
                  {canRetry &&
                    item.groups
                      .filter((g) => g.state === "needs-review")
                      .map((g) => (
                        <Button
                          key={g.id}
                          disabled={busy}
                          onClick={() => {
                            setBusy(true);
                            void api(`/ingest/groups/${g.id}/retry`, {
                              method: "POST",
                            })
                              .then(() => load())
                              .then((data) => {
                                if (data) setReport(data);
                              })
                              .catch(() => setError(t("reportActionFailed")))
                              .finally(() => setBusy(false));
                          }}
                        >
                          {t("reportRetryGroup")}
                        </Button>
                      ))}
                </div>
                {item.workId && <IngestReprocessActions id={item.id} />}
              </li>
            ))}
          </ul>
          <div className={styles.reportActions}>
            {history.length > 0 && (
              <Button
                onClick={() => {
                  setCursor(history.at(-1));
                  setHistory(history.slice(0, -1));
                }}
              >
                {t("reportPrevious")}
              </Button>
            )}
            {report.nextCursor && (
              <Button
                onClick={() => {
                  setHistory([...history, cursor]);
                  setCursor(report.nextCursor!);
                }}
              >
                {t("reportNext")}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

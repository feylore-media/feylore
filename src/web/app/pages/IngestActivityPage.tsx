import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { IngestionReportItem } from "@shared/ingestion-reporting";
import { PERMISSIONS } from "@shared/permissions";
import { useAuth, usePermission } from "../auth-context";
import { api } from "../api";
import {
  Button,
  Checkbox,
  SegmentedControl,
} from "../../components/primitives";
import { IngestReprocessActions } from "../../components/ingest/IngestReprocessActions";
import { IdentityResolutionActions } from "../../components/ingest/IdentityResolutionActions";
import styles from "../../components/ingest/ingest.module.css";

type ActivityFilter = "all" | "processing" | "available" | "issues";
interface ActivityPage {
  items: IngestionReportItem[];
  nextCursor: string | null;
}
interface AdminDiagnostics {
  sourcePath: string | null;
  sourceStoragePath: string | null;
  destinationPath: string | null;
  jobs: {
    id: string;
    type: string;
    status: string;
    error: string | null;
    logExcerpt: string | null;
  }[];
}

function mediaHref(item: IngestionReportItem): string | null {
  return item.mediaUrl;
}

export function IngestActivityPage() {
  const { t } = useTranslation("ingest");
  const { user } = useAuth();
  const canRetry = usePermission(PERMISSIONS.INGEST_RETRY);
  const isAdmin = user?.roleNames.includes("admin") ?? false;
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [cursor, setCursor] = useState<string>();
  const [history, setHistory] = useState<(string | undefined)[]>([]);
  const [page, setPage] = useState<ActivityPage>({
    items: [],
    nextCursor: null,
  });
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [actionSummary, setActionSummary] = useState("");
  const [diagnostics, setDiagnostics] = useState<
    Record<string, AdminDiagnostics>
  >({});
  const queryGeneration = useRef(0);
  const queryRef = useRef({ filter, cursor });
  queryRef.current = { filter, cursor };

  const load = useCallback(async () => {
    const generation = queryGeneration.current;
    const current = queryRef.current;
    const query = new URLSearchParams({ status: current.filter, limit: "50" });
    if (current.cursor) query.set("cursor", current.cursor);
    const response = await api<{ data: ActivityPage }>(
      `/ingest/activity?${query}`,
    );
    if (generation !== queryGeneration.current) return;
    setPage(response.data);
    setSelected([]);
    setError("");
  }, []);

  useEffect(() => {
    const generation = ++queryGeneration.current;
    let active = true;
    setSelected([]);
    const refresh = async () => {
      try {
        const query = new URLSearchParams({ status: filter, limit: "50" });
        if (cursor) query.set("cursor", cursor);
        const response = await api<{ data: ActivityPage }>(
          `/ingest/activity?${query}`,
        );
        if (active && generation === queryGeneration.current) {
          setPage(response.data);
          setError("");
        }
      } catch {
        if (active && generation === queryGeneration.current)
          setError(t("activityLoadError"));
      }
    };
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [cursor, filter, t]);

  const selectedItems = useMemo(
    () => page.items.filter((item) => selected.includes(item.id)),
    [page.items, selected],
  );
  const bulkRetry =
    canRetry &&
    selectedItems.length > 0 &&
    selectedItems.every((item) => item.availableActions.includes("retry"));
  const bulkCancel =
    canRetry &&
    selectedItems.length > 0 &&
    selectedItems.every((item) => item.availableActions.includes("cancel"));

  async function runBulkAction(action: "retry" | "cancel", ids: string[]) {
    const validatedIds = page.items
      .filter(
        (item) =>
          ids.includes(item.id) && item.availableActions.includes(action),
      )
      .map((item) => item.id);
    if (validatedIds.length !== ids.length || !validatedIds.length) return;
    setBusy(true);
    setActionSummary("");
    try {
      const results = await Promise.allSettled(
        validatedIds.map((id) =>
          api(`/ingest/items/${id}/${action}`, { method: "POST" }),
        ),
      );
      const succeeded = results.filter(
        (result) => result.status === "fulfilled",
      ).length;
      setActionSummary(
        t("bulkActionSummary", { succeeded, total: validatedIds.length }),
      );
      await load();
    } catch {
      setError(t("reportActionFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function loadDiagnostics(id: string) {
    if (!isAdmin || diagnostics[id]) return;
    try {
      const result = await api<{ data: AdminDiagnostics }>(
        `/ingest/items/${id}/diagnostics`,
      );
      setDiagnostics((current) => ({ ...current, [id]: result.data }));
    } catch {
      setError(t("diagnosticsLoadError"));
    }
  }

  const filters: ActivityFilter[] = [
    "all",
    "processing",
    "available",
    "issues",
  ];

  return (
    <div>
      <h1>{t("activityTitle")}</h1>
      <p className={styles.hint}>{t("activityDescription")}</p>
      <SegmentedControl
        name="ingest-activity-filter"
        aria-label={t("activityFilters")}
        value={filter}
        options={filters.map((key) => ({
          value: key,
          label: t(`activityFilter_${key}`),
        }))}
        onChange={(value) => {
          setSelected([]);
          setFilter(value);
          setCursor(undefined);
          setHistory([]);
        }}
      />

      {selectedItems.length > 0 ? (
        <div className={styles.reportActions} aria-label={t("bulkActions")}>
          <span>{t("selectedCount", { count: selectedItems.length })}</span>
          {bulkRetry ? (
            <Button
              disabled={busy}
              onClick={() =>
                void runBulkAction(
                  "retry",
                  selectedItems.map((item) => item.id),
                )
              }
            >
              {t("retrySelected")}
            </Button>
          ) : null}
          {bulkCancel ? (
            <Button
              disabled={busy}
              onClick={() =>
                void runBulkAction(
                  "cancel",
                  selectedItems.map((item) => item.id),
                )
              }
            >
              {t("cancelSelected")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {actionSummary ? <p role="status">{actionSummary}</p> : null}
      {error ? <p role="alert">{error}</p> : null}

      <ul className={styles.activityList}>
        {page.items.map((item) => {
          const href = mediaHref(item);
          const selectable = item.availableActions.some((action) =>
            ["retry", "cancel"].includes(action),
          );
          return (
            <li key={item.id} className={styles.activityItem}>
              <div className={styles.activityItemHeader}>
                <div className={styles.activityItemIdentity}>
                  {selectable ? (
                    <Checkbox
                      aria-label={t("selectActivityItem", {
                        filename: item.filename,
                      })}
                      isSelected={selected.includes(item.id)}
                      onChange={(checked) =>
                        setSelected((current) =>
                          checked
                            ? [...current, item.id]
                            : current.filter((id) => id !== item.id),
                        )
                      }
                    />
                  ) : null}
                  <strong className={styles.activityFilename}>
                    {item.filename}
                  </strong>
                </div>
                <span aria-live="polite">
                  {t(`userStatus_${item.userStatus}`)}
                </span>
              </div>
              <p className={styles.activityMeta}>
                {item.policy.module
                  ? t(`domain_${String(item.policy.module)}`, {
                      defaultValue: String(item.policy.module),
                    })
                  : item.source}
                {isAdmin && item.submittedBy?.displayName
                  ? ` · ${item.submittedBy.displayName}`
                  : ""}
              </p>
              <p className={styles.activityMeta}>
                {t("executionState", { state: item.executionState })} ·{" "}
                {t(`issueResolution_${item.issueResolution}`)}
              </p>
              {item.issue ? (
                <div className={styles.issueSummary}>
                  <p>{item.issue.message}</p>
                  <p className={styles.activityMeta}>
                    {t("issueAvailability", {
                      availability: item.mediaAvailable
                        ? t("mediaAvailable")
                        : t("mediaUnavailable"),
                    })}
                    {" · "}
                    {item.issue.sourceRetained
                      ? t("sourceRetained")
                      : t("sourceNotRetained")}
                  </p>
                </div>
              ) : null}
              {href && item.mediaAvailable ? (
                <Link to={href}>{t("openImportedMedia")}</Link>
              ) : null}
              <details
                onToggle={(event) =>
                  event.currentTarget.open && void loadDiagnostics(item.id)
                }
              >
                <summary>{t("reportDetails")}</summary>
                <p>
                  {t("compatibilityStatus", {
                    status: t(`compatibility_${item.playbackCompatibility}`),
                  })}
                </p>
                <p>
                  {t("reportRetention")}:{" "}
                  {item.retention?.state ?? t("sourceRetained")}
                </p>
                {item.issue?.stage ? (
                  <p>{t("issueStage", { stage: item.issue.stage })}</p>
                ) : null}
                {item.issue?.failureClass ? (
                  <p>
                    {t(`failureClass_${item.issue.failureClass}`, {
                      defaultValue: t("unknownCause"),
                    })}
                  </p>
                ) : null}
                {item.stages.length > 0 ? (
                  <ul>
                    {item.stages.map((stage) => (
                      <li key={stage.id}>
                        {stage.stage}: {stage.outcome}
                        {stage.reason ? ` · ${stage.reason}` : ""}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {isAdmin && diagnostics[item.id] ? (
                  <div>
                    <p>
                      {t("adminSourcePath", {
                        path:
                          diagnostics[item.id]!.sourcePath ?? t("unknownCause"),
                      })}
                    </p>
                    <p>
                      {t("adminStoragePath", {
                        path:
                          diagnostics[item.id]!.sourceStoragePath ??
                          t("unknownCause"),
                      })}
                    </p>
                    {diagnostics[item.id]!.destinationPath ? (
                      <p>
                        {t("adminDestinationPath", {
                          path: diagnostics[item.id]!.destinationPath,
                        })}
                      </p>
                    ) : null}
                    <ul>
                      {diagnostics[item.id]!.jobs.map((job) => (
                        <li key={job.id}>
                          {job.type} · {job.status}
                          {job.error ? ` · ${job.error}` : ""}
                          {job.logExcerpt ? (
                            <pre>{job.logExcerpt}</pre>
                          ) : null}{" "}
                          · {job.id}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </details>
              <div className={styles.reportActions}>
                {item.availableActions.includes("retry") ? (
                  <Button
                    disabled={busy}
                    onClick={() => void runBulkAction("retry", [item.id])}
                  >
                    {t("retry")}
                  </Button>
                ) : null}
                {item.availableActions.includes("cancel") ? (
                  <Button
                    disabled={busy}
                    onClick={() => void runBulkAction("cancel", [item.id])}
                  >
                    {t("cancelImport")}
                  </Button>
                ) : null}
                {item.issue?.actions.includes("resolve_identity") ? (
                  <IdentityResolutionActions
                    id={item.id}
                    onResolved={() => void load()}
                  />
                ) : null}
                {item.mediaAvailable ? (
                  <IngestReprocessActions id={item.id} />
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {page.items.length === 0 ? (
        <p className={styles.hint}>{t("noItems")}</p>
      ) : null}
      <div className={styles.reportActions}>
        {history.length > 0 ? (
          <Button
            disabled={busy}
            onClick={() => {
              setSelected([]);
              const previous = history.at(-1);
              setHistory((current) => current.slice(0, -1));
              setCursor(previous);
            }}
          >
            {t("reportPrevious")}
          </Button>
        ) : null}
        {page.nextCursor ? (
          <Button
            disabled={busy}
            onClick={() => {
              setSelected([]);
              setHistory((current) => [...current, cursor]);
              setCursor(page.nextCursor ?? undefined);
            }}
          >
            {t("reportNext")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

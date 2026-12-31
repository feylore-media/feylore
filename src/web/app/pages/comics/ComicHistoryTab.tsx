import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ComicDetail } from "@shared/comics";
import { PERMISSIONS } from "@shared/permissions";
import type {
  ManualReadingPosition,
  ReadingStatus,
  WorkReadingHistoryPublic,
} from "@shared/reading-history";
import { usePermission } from "../../auth-context";
import { api } from "../../api";
import { Button, Input, Select } from "../../../components/primitives";
import { LoadingState } from "../../../components/states";
import { Badge, FormField, Notice, Tag } from "../../../components/ui";
import { WorkDetailSection } from "../../../components/work-detail/WorkDetailSection";
import { ManualProgressControl } from "../../../components/journal/ManualProgressControl";
import workStyles from "../../../components/work-detail/work-detail.module.css";

export function ComicHistoryTab({ comic }: { comic: ComicDetail }) {
  const { t } = useTranslation("comics");
  const canWrite = usePermission(PERMISSIONS.COMICS_WRITE);
  const client = useQueryClient();
  const historyKey = ["account", "comics", comic.id, "reading-history"];

  const historyQuery = useQuery({
    queryKey: historyKey,
    queryFn: ({ signal }) =>
      api<{ data: WorkReadingHistoryPublic }>(
        `/comics/${encodeURIComponent(comic.id)}/reading-history`,
        { signal },
      ),
  });

  const [selectedStatus, setSelectedStatus] =
    useState<ReadingStatus>("to_read");
  const [pageInput, setPageInput] = useState("");
  const [totalPagesInput, setTotalPagesInput] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const status = historyQuery.data?.data?.record?.status;
    if (status) setSelectedStatus(status);
  }, [historyQuery.data?.data?.record?.status]);

  const invalidate = async () => {
    await client.invalidateQueries({ queryKey: historyKey });
    await client.invalidateQueries({ queryKey: ["account", "comics"] });
  };

  const statusMutation = useMutation({
    mutationFn: (status: ReadingStatus) =>
      api(`/comics/${encodeURIComponent(comic.id)}/reading-status`, {
        method: "PUT",
        body: JSON.stringify({ status }),
      }),
    onSuccess: invalidate,
    onError: (e) => setErrorMsg(e instanceof Error ? e.message : "Failed"),
  });

  const rereadMutation = useMutation({
    mutationFn: () =>
      api(
        `/comics/${encodeURIComponent(comic.id)}/reading-history/occurrences`,
        {
          method: "POST",
          body: JSON.stringify({ status: "reading" }),
        },
      ),
    onSuccess: invalidate,
    onError: (e) => setErrorMsg(e instanceof Error ? e.message : "Failed"),
  });

  const positionMutation = useMutation({
    mutationFn: (payload: ManualReadingPosition) =>
      api(`/comics/${encodeURIComponent(comic.id)}/reading-positions`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: async () => {
      setPageInput("");
      await invalidate();
    },
    onError: (e) => setErrorMsg(e instanceof Error ? e.message : "Failed"),
  });

  if (historyQuery.isPending) return <LoadingState />;

  const history = historyQuery.data?.data;
  const record = history?.record ?? null;
  const currentOcc = record?.currentOccurrence ?? null;
  const occurrences = history?.occurrences ?? [];
  const positions = occurrences.flatMap((occ) => occ.positions);

  return (
    <>
      {errorMsg && <Notice tone="danger">{errorMsg}</Notice>}

      <WorkDetailSection
        label={t("readingStatusSection", { defaultValue: "Reading status" })}
      >
        <ManualProgressControl
          workType="comic"
          workId={comic.id}
          mediaType="comics"
          initialStatus={
            record?.status === "finished"
              ? "completed"
              : record?.status === "reading"
                ? "in_progress"
                : null
          }
          repeatCount={record?.completedReadCount ?? occurrences.length}
          onUpdated={() => {
            void client.invalidateQueries({ queryKey: historyKey });
          }}
        />
        <div className={workStyles.historySummaryGrid}>
          <div className={workStyles.heroFactItem}>
            <dt>{t("statusLabel", { defaultValue: "Status" })}</dt>
            <dd>
              <Tag role={record?.status === "finished" ? "success" : "neutral"}>
                {record?.status ? record.status.replace("_", " ") : t("unread")}
              </Tag>
            </dd>
          </div>
          <div className={workStyles.heroFactItem}>
            <dt>{t("occurrencesCount", { defaultValue: "Reads" })}</dt>
            <dd>{record?.completedReadCount ?? occurrences.length}</dd>
          </div>
          {currentOcc?.startedAt && (
            <div className={workStyles.heroFactItem}>
              <dt>{t("startedAt", { defaultValue: "Started" })}</dt>
              <dd>{currentOcc.startedAt.slice(0, 10)}</dd>
            </div>
          )}
          {currentOcc?.completedAt && (
            <div className={workStyles.heroFactItem}>
              <dt>{t("finishedAt", { defaultValue: "Finished" })}</dt>
              <dd>{currentOcc.completedAt.slice(0, 10)}</dd>
            </div>
          )}
        </div>

        {canWrite && (
          <div className={workStyles.heroActionBar}>
            <Select
              aria-label={t("statusLabel", { defaultValue: "Reading status" })}
              value={selectedStatus}
              onChange={(e) =>
                setSelectedStatus(e.target.value as ReadingStatus)
              }
            >
              <option value="to_read">To read</option>
              <option value="reading">Reading</option>
              <option value="finished">Finished</option>
              <option value="paused">Paused</option>
              <option value="abandoned">Abandoned</option>
            </Select>
            <Button
              variant="primary"
              isDisabled={statusMutation.isPending}
              onPress={() => statusMutation.mutate(selectedStatus)}
            >
              {t("saveStatus", { defaultValue: "Update status" })}
            </Button>
            <Button
              isDisabled={rereadMutation.isPending}
              onPress={() => rereadMutation.mutate()}
            >
              {t("logReread", { defaultValue: "Log reread" })}
            </Button>
          </div>
        )}
      </WorkDetailSection>

      {canWrite && (
        <WorkDetailSection
          label={t("manualPositionHeading", {
            defaultValue: "Record manual reading position",
          })}
          rule
        >
          <form
            className={workStyles.heroActionBar}
            onSubmit={(e) => {
              e.preventDefault();
              const page = Number(pageInput);
              if (!Number.isInteger(page) || page <= 0) return;
              const total = Number(totalPagesInput);
              positionMutation.mutate({
                position: {
                  kind: "page",
                  page,
                  ...(Number.isInteger(total) && total > 0
                    ? { totalPages: total }
                    : {}),
                },
                mappingQuality: "independent",
              });
            }}
          >
            <FormField label={t("pageLabel", { defaultValue: "Page" })}>
              <Input
                type="number"
                min={1}
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                placeholder="1"
              />
            </FormField>
            <FormField
              label={t("totalPagesLabel", { defaultValue: "Total pages" })}
            >
              <Input
                type="number"
                min={1}
                value={totalPagesInput}
                onChange={(e) => setTotalPagesInput(e.target.value)}
                placeholder="Optional"
              />
            </FormField>
            <Button
              type="submit"
              isDisabled={positionMutation.isPending || !pageInput.trim()}
            >
              {t("recordPosition", { defaultValue: "Record page" })}
            </Button>
          </form>
        </WorkDetailSection>
      )}

      {occurrences.length > 0 && (
        <WorkDetailSection
          label={t("readingOccurrencesHeading", {
            defaultValue: "Reading occurrences",
          })}
          rule
        >
          <ul className={workStyles.historyTimeline}>
            {occurrences.map((occ, idx) => (
              <li key={occ.id} className={workStyles.historyEventRow}>
                <Badge>#{occurrences.length - idx}</Badge>
                <span>{occ.status.replace("_", " ")}</span>
                {occ.startedAt && (
                  <span>
                    {t("startedAt", { defaultValue: "Started" })}{" "}
                    {occ.startedAt.slice(0, 10)}
                  </span>
                )}
                {occ.completedAt && (
                  <span>
                    {t("finishedAt", { defaultValue: "Finished" })}{" "}
                    {occ.completedAt.slice(0, 10)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </WorkDetailSection>
      )}

      {positions.length > 0 && (
        <WorkDetailSection
          label={t("manualPositionsHeading", {
            defaultValue: "Recorded positions",
          })}
          rule
        >
          <ul className={workStyles.historyTimeline}>
            {positions.map((pos) => (
              <li key={pos.id} className={workStyles.historyEventRow}>
                <span>
                  {pos.position.kind === "page"
                    ? pos.position.totalPages
                      ? `Page ${pos.position.page} of ${pos.position.totalPages}`
                      : `Page ${pos.position.page}`
                    : pos.position.kind}
                </span>
                <span>{pos.observedAt.slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        </WorkDetailSection>
      )}
    </>
  );
}

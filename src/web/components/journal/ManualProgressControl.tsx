import { useEffect, useState } from "react";
import type { ConsumptionMediaType } from "@shared/consumption";
import { api, formatApiError } from "../../app/api";
import { Button, Input } from "../primitives";
import { Notice, SegmentedControl, Slider, Tag } from "../ui";
import styles from "./journal.module.css";

type ProgressUnit = "percent" | "page" | "chapter" | "timestamp" | "episode";

export interface ManualProgressControlProps {
  workType: string;
  workId: string;
  mediaType: ConsumptionMediaType;
  representationId?: string | null;
  totalPages?: number | null;
  durationSeconds?: number | null;
  initialPercent?: number;
  initialStatus?: string | null;
  repeatCount?: number;
  onUpdated?: () => void;
}

function unitsForMedia(mediaType: ConsumptionMediaType): Array<{
  value: ProgressUnit;
  label: string;
}> {
  switch (mediaType) {
    case "books":
    case "comics":
      return [
        { value: "page", label: "Page" },
        { value: "percent", label: "% Percent" },
        { value: "chapter", label: "Chapter" },
      ];
    case "audiobooks":
    case "podcasts":
    case "movies":
    case "music":
      return [
        { value: "timestamp", label: "Timestamp" },
        { value: "percent", label: "% Percent" },
      ];
    case "tv":
      return [
        { value: "episode", label: "Episode" },
        { value: "percent", label: "% Percent" },
      ];
    default:
      return [{ value: "percent", label: "% Percent" }];
  }
}

function repeatActionLabel(mediaType: ConsumptionMediaType): string {
  switch (mediaType) {
    case "audiobooks":
    case "podcasts":
    case "music":
      return "Start relisten";
    case "movies":
    case "tv":
      return "Start rewatch";
    default:
      return "Start reread";
  }
}

export function ManualProgressControl({
  workType,
  workId,
  mediaType,
  representationId = null,
  totalPages = null,
  durationSeconds = null,
  initialPercent = 0,
  initialStatus = null,
  repeatCount = 0,
  onUpdated,
}: ManualProgressControlProps) {
  const unitOptions = unitsForMedia(mediaType);
  const [unit, setUnit] = useState<ProgressUnit>(
    unitOptions.some((u) => u.value === "percent")
      ? "percent"
      : unitOptions[0]!.value,
  );
  const [percent, setPercent] = useState(
    Math.max(0, Math.min(100, Math.round(initialPercent))),
  );
  const [pageInput, setPageInput] = useState(
    totalPages && initialPercent > 0
      ? String(Math.round((initialPercent / 100) * totalPages))
      : "0",
  );
  const [chapterInput, setChapterInput] = useState("");
  const [timestampMinutes, setTimestampMinutes] = useState(
    durationSeconds && initialPercent > 0
      ? String(Math.round(((initialPercent / 100) * durationSeconds) / 60))
      : "0",
  );
  const [episodeInput, setEpisodeInput] = useState("1");
  const [status, setStatus] = useState<string | null>(initialStatus);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    setPercent(Math.max(0, Math.min(100, Math.round(initialPercent))));
  }, [initialPercent]);

  useEffect(() => {
    setStatus(initialStatus);
  }, [initialStatus]);

  function computeTotalProgression(): number {
    if (unit === "page") {
      const p = Number(pageInput);
      if (Number.isFinite(p) && totalPages && totalPages > 0) {
        return Math.max(0, Math.min(1, p / totalPages));
      }
    }
    if (unit === "timestamp") {
      const mins = Number(timestampMinutes);
      if (Number.isFinite(mins) && durationSeconds && durationSeconds > 0) {
        return Math.max(0, Math.min(1, (mins * 60) / durationSeconds));
      }
    }
    return Math.max(0, Math.min(1, percent / 100));
  }

  async function saveProgress(completed = false) {
    setBusy(true);
    setFeedback(null);
    const totalProgression = completed ? 1 : computeTotalProgression();
    const locations: Record<string, unknown> = {
      totalProgression,
    };
    if (unit === "page" && Number(pageInput) > 0) {
      locations.position = Math.round(Number(pageInput));
    }
    if (unit === "chapter" && chapterInput.trim()) {
      locations.position = Number(chapterInput) || undefined;
    }
    if (unit === "episode" && Number(episodeInput) > 0) {
      locations.position = Math.round(Number(episodeInput));
    }
    const href =
      unit === "chapter" && chapterInput.trim()
        ? `#chapter-${chapterInput.trim()}`
        : unit === "timestamp"
          ? `#t=${Math.max(0, Math.round((Number(timestampMinutes) || 0) * 60))}`
          : unit === "episode"
            ? `#episode-${episodeInput.trim() || "1"}`
            : representationId
              ? "urn:feylore:manual"
              : "urn:feylore:physical";

    try {
      await api("/progress", {
        method: "PUT",
        body: JSON.stringify({
          workType,
          workId,
          representationId,
          mediaType,
          sourceType: "manual",
          completed,
          locator: {
            href,
            type: representationId
              ? "application/vnd.feylore.manual"
              : "application/vnd.feylore.physical",
            title:
              unit === "chapter" && chapterInput.trim()
                ? `Chapter ${chapterInput.trim()}`
                : unit === "episode"
                  ? `Episode ${episodeInput.trim() || "1"}`
                  : undefined,
            locations,
          },
        }),
      });
      if (completed) {
        setPercent(100);
        setStatus("completed");
        setFeedback({ text: "Marked as completed.", isError: false });
      } else {
        setPercent(Math.round(totalProgression * 100));
        setStatus("in_progress");
        setFeedback({ text: "Progress updated.", isError: false });
      }
      onUpdated?.();
    } catch (err) {
      setFeedback({
        text: formatApiError(err, "Could not update progress."),
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function startRepeat() {
    setBusy(true);
    setFeedback(null);
    try {
      await api("/occurrences/repeat", {
        method: "POST",
        body: JSON.stringify({ workType, workId, representationId }),
      });
      setStatus("in_progress");
      setPercent(0);
      setFeedback({
        text: `${repeatActionLabel(mediaType)} started.`,
        isError: false,
      });
      onUpdated?.();
    } catch (err) {
      setFeedback({
        text: formatApiError(err, "Could not start repeat consumption."),
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function dismissContinue() {
    setBusy(true);
    setFeedback(null);
    try {
      await api("/progress/dismiss-continue", {
        method: "POST",
        body: JSON.stringify({ workType, workId }),
      });
      setFeedback({
        text: "Dismissed from Continue without deleting history.",
        isError: false,
      });
      onUpdated?.();
    } catch (err) {
      setFeedback({
        text: formatApiError(err, "Could not dismiss from Continue."),
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.manualProgressCard}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "var(--space-2)",
          flexWrap: "wrap",
        }}
      >
        <div
          style={{
            display: "flex",
            gap: "var(--space-2)",
            alignItems: "center",
          }}
        >
          <Tag role={status === "completed" ? "accent" : "neutral"}>
            {status === "completed"
              ? "Completed"
              : status === "in_progress"
                ? "In progress"
                : "Not started"}
          </Tag>
          {repeatCount > 1 ? <Tag role="neutral">{repeatCount}x</Tag> : null}
          {!representationId ? (
            <Tag role="neutral">Physical / Fileless</Tag>
          ) : null}
        </div>
      </div>

      <Slider
        aria-label="Progress percentage"
        value={percent}
        minValue={0}
        maxValue={100}
        step={1}
        onChange={(v) => {
          setPercent(v);
          if (totalPages)
            setPageInput(String(Math.round((v / 100) * totalPages)));
          if (durationSeconds)
            setTimestampMinutes(
              String(Math.round(((v / 100) * durationSeconds) / 60)),
            );
        }}
        formatValue={(v) => `${v}%`}
      />

      {unitOptions.length > 1 ? (
        <SegmentedControl
          name={`progress-unit-${workType}-${workId}`}
          aria-label="Progress unit"
          value={unit}
          options={unitOptions}
          onChange={setUnit}
        />
      ) : null}

      <div className={styles.manualNumericRow}>
        {unit === "percent" ? (
          <>
            <span>You&apos;re</span>
            <Input
              type="number"
              min={0}
              max={100}
              value={String(percent)}
              onChange={(e) =>
                setPercent(
                  Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                )
              }
              style={{ width: "80px", textAlign: "center" }}
              aria-label="Percent complete"
            />
            <span>% done</span>
          </>
        ) : unit === "page" ? (
          <>
            <span>Page</span>
            <Input
              type="number"
              min={0}
              max={totalPages ?? undefined}
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              style={{ width: "90px", textAlign: "center" }}
              aria-label="Page number"
            />
            {totalPages ? <span>of {totalPages}</span> : null}
          </>
        ) : unit === "chapter" ? (
          <>
            <span>Chapter</span>
            <Input
              type="text"
              value={chapterInput}
              onChange={(e) => setChapterInput(e.target.value)}
              placeholder="e.g. 12"
              style={{ width: "110px", textAlign: "center" }}
              aria-label="Chapter"
            />
          </>
        ) : unit === "timestamp" ? (
          <>
            <span>At</span>
            <Input
              type="number"
              min={0}
              value={timestampMinutes}
              onChange={(e) => setTimestampMinutes(e.target.value)}
              style={{ width: "90px", textAlign: "center" }}
              aria-label="Minutes elapsed"
            />
            <span>min</span>
          </>
        ) : (
          <>
            <span>Episode</span>
            <Input
              type="number"
              min={1}
              value={episodeInput}
              onChange={(e) => setEpisodeInput(e.target.value)}
              style={{ width: "90px", textAlign: "center" }}
              aria-label="Episode number"
            />
          </>
        )}
      </div>

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-2)",
        }}
      >
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => void saveProgress(false)}
        >
          Update progress
        </Button>
        <Button
          variant="default"
          disabled={busy}
          onClick={() => void saveProgress(true)}
        >
          {mediaType === "books" || mediaType === "comics"
            ? "I'm done reading!"
            : mediaType === "movies" || mediaType === "tv"
              ? "I'm done watching!"
              : "Mark completed"}
        </Button>
        <div
          style={{
            display: "flex",
            gap: "var(--space-2)",
            justifyContent: "space-between",
            flexWrap: "wrap",
          }}
        >
          {status === "completed" ? (
            <Button
              variant="subtle"
              size="sm"
              disabled={busy}
              onClick={() => void startRepeat()}
            >
              {repeatActionLabel(mediaType)}
            </Button>
          ) : null}
          {status === "in_progress" ? (
            <Button
              variant="subtle"
              size="sm"
              disabled={busy}
              onClick={() => void dismissContinue()}
            >
              Dismiss from Continue
            </Button>
          ) : null}
        </div>
      </div>

      {feedback ? (
        <Notice tone={feedback.isError ? "danger" : "info"}>
          {feedback.text}
        </Notice>
      ) : null}
    </div>
  );
}

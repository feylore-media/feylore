import { useState } from "react";
import { useTranslation } from "react-i18next";
import { eventDay, type UpcomingEvent } from "@shared/upcoming";
import { localTimeKey } from "@shared/timezone";
import { Button, ButtonLink } from "../primitives";
import {
  Badge,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui";
import { CalendarCover } from "./CalendarCover";
import { domainLabel, kindLabel, reasonLabels } from "./calendar-display";
import { formatDayHeader } from "../../lib/dates";
import { api } from "../../app/api";
import styles from "./calendar.module.css";

export function EventDetailDialog({
  event,
  open,
  onOpenChange,
  timeZone = "UTC",
  onUpdated,
}: {
  event: UpcomingEvent | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  timeZone?: string;
  onUpdated: () => void;
}) {
  const { t } = useTranslation("calendar");
  const [busy, setBusy] = useState(false);

  if (!event) return null;
  const day = eventDay(event, timeZone);
  const timeStr =
    event.datePrecision === "timestamp" && event.startsAt
      ? localTimeKey(new Date(event.startsAt), timeZone)
      : null;

  async function handleHide() {
    if (!event) return;
    setBusy(true);
    try {
      await api(`/calendar/events/${encodeURIComponent(event.id)}/override`, {
        method: "PUT",
        body: JSON.stringify({ hidden: true }),
      });
      onUpdated();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePersonal() {
    if (!event) return;
    const rawId =
      event.recurrenceParentId ?? event.id.replace(/^personal:/, "");
    setBusy(true);
    try {
      await api(`/calendar/personal-events/${encodeURIComponent(rawId)}`, {
        method: "DELETE",
      });
      onUpdated();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelOccurrence() {
    if (!event || !event.recurrenceParentId || !day) return;
    setBusy(true);
    try {
      await api(
        `/calendar/personal-events/${encodeURIComponent(event.recurrenceParentId)}/exceptions/${day}`,
        {
          method: "PUT",
          body: JSON.stringify({ kind: "cancelled" }),
        },
      );
      onUpdated();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="default">
        <DialogHeader>
          <DialogTitle>{event.title ?? event.label}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div className={styles.detailLayout}>
            <CalendarCover
              artworkFileId={event.artworkFileId}
              title={event.title ?? event.label}
              size="popover"
            />
            <div className={styles.detailMeta}>
              <div className={styles.eventTop}>
                <Badge>{domainLabel(t, event.domain)}</Badge>
                <Badge variant="soft">{kindLabel(t, event.kind)}</Badge>
                {event.status !== "confirmed" && (
                  <Badge variant="soft">{event.status}</Badge>
                )}
              </div>
              <p className={styles.detailDate}>
                {day
                  ? `${formatDayHeader(day)}${timeStr ? ` · ${timeStr}` : ""}`
                  : (event.releaseWindowLabel ??
                    event.releaseBucket ??
                    t("tbd"))}
              </p>
              {event.people.length > 0 && (
                <p className={styles.detailSub}>
                  {event.people.map((p) => p.name).join(", ")}
                </p>
              )}
              {event.description && (
                <p className={styles.detailDesc}>{event.description}</p>
              )}
              <div className={styles.eventTop}>
                {reasonLabels(t, event.reasons).map((r) => (
                  <span key={r} className={styles.reasonTag}>
                    {r}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          {event.source === "personal" ? (
            <>
              {event.isRecurring && event.recurrenceParentId && (
                <Button
                  type="button"
                  variant="default"
                  disabled={busy}
                  onClick={handleCancelOccurrence}
                >
                  Skip this occurrence
                </Button>
              )}
              <Button
                type="button"
                variant="default"
                disabled={busy}
                onClick={handleDeletePersonal}
              >
                {event.isRecurring ? "Delete series" : "Delete event"}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="default"
              disabled={busy}
              onClick={handleHide}
            >
              Hide from calendar
            </Button>
          )}
          {event.source !== "personal" && (
            <ButtonLink to={event.href}>{t("open")}</ButtonLink>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

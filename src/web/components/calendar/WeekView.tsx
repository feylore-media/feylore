import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { eventDay, type UpcomingEvent } from "@shared/upcoming";
import { localTimeKey } from "@shared/timezone";
import { addDays, formatDayCell, todayIso } from "../../lib/dates";
import { CalendarCover } from "./CalendarCover";
import { domainLabel, kindLabel } from "./calendar-display";
import styles from "./calendar.module.css";

export function WeekView({
  anchorDay,
  events,
  timeZone = "UTC",
  onSelectEvent,
}: {
  anchorDay: string;
  events: UpcomingEvent[];
  timeZone?: string;
  onSelectEvent: (event: UpcomingEvent) => void;
}) {
  const { t } = useTranslation("calendar");
  const today = todayIso();

  const weekDays = useMemo(() => {
    const [y, m, d] = anchorDay.split("-").map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const start = addDays(anchorDay, -dow);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [anchorDay]);

  const byDay = useMemo(() => {
    const map = new Map<string, UpcomingEvent[]>();
    for (const ev of events) {
      const day = eventDay(ev, timeZone);
      if (!day) continue;
      const list = map.get(day) ?? [];
      list.push(ev);
      map.set(day, list);
    }
    return map;
  }, [events, timeZone]);

  return (
    <div className={styles.weekGrid} role="region" aria-label={t("viewWeek")}>
      {weekDays.map((day) => {
        const dayEvents = byDay.get(day) ?? [];
        const [y, m, d] = day.split("-").map(Number);
        const weekday = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(
          undefined,
          { weekday: "short", timeZone: "UTC" },
        );
        return (
          <div
            key={day}
            className={`${styles.weekCol} ${day === today ? styles.monthCellToday : ""}`}
          >
            <div className={styles.weekColHeader}>
              <span>{weekday}</span>
              <span className={styles.weekColDay}>{formatDayCell(day)}</span>
            </div>
            <div className={styles.weekColBody}>
              {dayEvents.length === 0 ? (
                <p className={styles.weekEmpty}>—</p>
              ) : (
                dayEvents.map((ev) => {
                  const timeStr =
                    ev.datePrecision === "timestamp" && ev.startsAt
                      ? localTimeKey(new Date(ev.startsAt), timeZone)
                      : null;
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      className={styles.weekEventCard}
                      data-domain={ev.colorToken ?? ev.domain}
                      onClick={() => onSelectEvent(ev)}
                    >
                      <CalendarCover
                        artworkFileId={ev.artworkFileId}
                        title={ev.title ?? ev.label}
                        size="cell"
                      />
                      <div className={styles.weekEventInfo}>
                        <span className={styles.weekEventMeta}>
                          {timeStr ? `${timeStr} · ` : ""}
                          {kindLabel(t, ev.kind)} · {domainLabel(t, ev.domain)}
                        </span>
                        <span className={styles.weekEventTitle}>
                          {ev.title ?? ev.label}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

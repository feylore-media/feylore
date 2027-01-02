import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { UpcomingEvent } from "@shared/upcoming";
import { eventDay } from "@shared/upcoming";
import { localTimeKey } from "@shared/timezone";
import { EmptyState, LoadingState } from "../states";
import { Icon } from "../icons/Icon";
import { CalendarCover } from "./CalendarCover";
import { EventPreviewHoverCard } from "./EventPreviewHoverCard";
import {
  buildAgendaSections,
  domainLabel,
  kindLabel,
  reasonLabels,
} from "./calendar-display";
import { domainIcon, eventCategoryTone } from "./calendar-presentation";
import { formatDayHeader } from "../../lib/dates";
import styles from "./calendar.module.css";

export function AgendaView({
  events,
  loading,
  timeZone = "UTC",
  onSelectEvent,
}: {
  events: UpcomingEvent[];
  loading: boolean;
  timeZone?: string;
  onSelectEvent?: (event: UpcomingEvent) => void;
}) {
  const { t } = useTranslation("calendar");

  if (loading && events.length === 0) return <LoadingState />;
  if (events.length === 0) {
    return (
      <EmptyState ns="calendar" titleKey="emptyTitle" detailKey="emptyDetail" />
    );
  }

  const sections = buildAgendaSections(events, t("tbd"), timeZone);

  return (
    <div className={styles.sections}>
      {sections.map((section) => (
        <section key={section.key} className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>{section.title}</h2>
            {section.isPartial && (
              <span className={styles.sectionTag}>{t("tentative")}</span>
            )}
          </div>
          <ul className={styles.events}>
            {section.events.map((event) => (
              <EventRow
                key={event.id}
                event={event}
                timeZone={timeZone}
                onSelectEvent={onSelectEvent}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function EventRow({
  event,
  timeZone,
  onSelectEvent,
}: {
  event: UpcomingEvent;
  timeZone: string;
  onSelectEvent?: (event: UpcomingEvent) => void;
}) {
  const { t } = useTranslation("calendar");
  const day = eventDay(event, timeZone);
  const reasons = reasonLabels(t, event.reasons);
  const tone = eventCategoryTone(event);
  const timeStr =
    event.datePrecision === "timestamp" && event.startsAt
      ? localTimeKey(new Date(event.startsAt), timeZone)
      : null;

  return (
    <li className={styles.eventRow}>
      <EventPreviewHoverCard event={event}>
        <CalendarCover
          artworkFileId={event.artworkFileId}
          title={event.title ?? event.label}
          size="list"
        />
      </EventPreviewHoverCard>
      <div className={styles.eventBody}>
        <div className={styles.eventTop}>
          <span className={styles.eventToneBadge} data-tone={tone}>
            <Icon icon={domainIcon(event.domain)} size={14} />
          </span>
          <span className={styles.eventKind}>
            {kindLabel(t, event.kind)}
            <span aria-hidden> · </span>
            {domainLabel(t, event.domain)}
          </span>
          {reasons.map((reason) => (
            <span key={reason} className={styles.reasonTag}>
              {reason}
            </span>
          ))}
        </div>
        {onSelectEvent ? (
          <button
            type="button"
            className={styles.eventTitleButton}
            onClick={() => onSelectEvent(event)}
          >
            {event.title ?? event.label}
          </button>
        ) : (
          <Link to={event.href} className={styles.eventTitle}>
            {event.title ?? event.label}
          </Link>
        )}
        <p className={styles.eventMeta}>
          {day ? formatDayHeader(day) : dateLine(event)}
          {timeStr ? ` · ${timeStr}` : ""}
          {event.people.length > 0 &&
            ` · ${event.people.map((person) => person.name).join(", ")}`}
        </p>
      </div>
    </li>
  );
}

function dateLine(event: UpcomingEvent): string {
  if (event.releaseWindowLabel) return event.releaseWindowLabel;
  if (event.releaseBucket) return event.releaseBucket;
  return "";
}

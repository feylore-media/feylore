import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { UpcomingEvent } from "@shared/upcoming";
import { ButtonLink } from "../primitives";
import { HoverCard } from "../ui";
import { CalendarCover } from "./CalendarCover";
import { domainLabel, kindLabel, reasonLabels } from "./calendar-display";
import styles from "./calendar.module.css";

export function EventPreviewHoverCard({
  event,
  children,
}: {
  event: UpcomingEvent;
  children: ReactNode;
}) {
  const { t } = useTranslation("calendar");
  const title = event.title ?? event.label;
  const reasons = reasonLabels(t, event.reasons);

  return (
    <HoverCard
      ariaLabel={title}
      trigger={children}
      content={
        <div className={styles.popoverCard}>
          <div className={styles.popoverHeader}>
            <CalendarCover
              artworkFileId={event.artworkFileId}
              title={title}
              size="popover"
            />
            <div className={styles.popoverMeta}>
              <p className={styles.eventKind}>
                {kindLabel(t, event.kind)} · {domainLabel(t, event.domain)}
              </p>
              <p className={styles.popoverTitle}>{title}</p>
              {event.people.length > 0 && (
                <p className={styles.popoverSub}>
                  {event.people.map((p) => p.name).join(", ")}
                </p>
              )}
            </div>
          </div>
          {event.description && (
            <p className={styles.popoverDescription}>{event.description}</p>
          )}
          <div className={styles.popoverFooter}>
            <div className={styles.popoverReasons}>
              {reasons.map((r) => (
                <span key={r} className={styles.reasonTag}>
                  {r}
                </span>
              ))}
            </div>
            <ButtonLink to={event.href} size="sm">
              {t("open")}
            </ButtonLink>
          </div>
        </div>
      }
    />
  );
}

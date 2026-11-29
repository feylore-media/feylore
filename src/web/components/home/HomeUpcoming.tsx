import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { UpcomingEvent } from "@shared/upcoming";
import { api } from "../../app/api";
import { useTranslation } from "react-i18next";
import styles from "./home.module.css";

export function HomeUpcoming({ events }: { events?: UpcomingEvent[] }) {
  const { t } = useTranslation("home");
  const [loaded, setLoaded] = useState<UpcomingEvent[]>([]);
  useEffect(() => {
    if (events) return;
    let active = true;
    void api<{ data: UpcomingEvent[] }>("/upcoming")
      .then((response) => {
        if (active) setLoaded(response.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [events]);
  const visibleEvents = events ?? loaded;
  if (!visibleEvents.length) return null;
  return (
    <section className={styles.shelfRow} aria-label={t("upcoming")}>
      <div className={styles.shelfRowHeader}>
        <h2 className={styles.shelfRowTitle}>{t("upcoming")}</h2>
      </div>
      <ul className={styles.activityPreview}>
        {visibleEvents.map((event) => (
          <li key={event.id} className={styles.activityItem}>
            {event.startsAt ? (
              <>
                <time dateTime={event.startsAt}>
                  {new Date(event.startsAt).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </time>
                {" · "}
              </>
            ) : null}
            <Link to={event.href}>{event.label}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

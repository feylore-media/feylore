import { useTranslation } from "react-i18next";
import { lazy, Suspense, useEffect, useState } from "react";
import type { UpcomingEvent } from "@shared/upcoming";
import { api } from "../api";
import { useHomeQuery } from "../../hooks/home/useHomeQuery";
import { BookGridSkeleton } from "../../components/books/BookGrid";
import { HomeWelcome } from "../../components/home/HomeWelcome";
import { HomeRecommendationsSlot } from "../../components/home/HomeRecommendationsSlot";
import styles from "../../components/home/home.module.css";

const HomeWidgetBoard = lazy(() =>
  import("../../components/home/HomeWidgetBoard").then((module) => ({
    default: module.HomeWidgetBoard,
  })),
);

export function HomePage() {
  const { t } = useTranslation("home");
  const { data, loading, error } = useHomeQuery();
  const [upcoming, setUpcoming] = useState<UpcomingEvent[]>([]);
  useEffect(() => {
    let active = true;
    void api<{ data: UpcomingEvent[] }>("/upcoming")
      .then((response) => {
        if (active) setUpcoming(response.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className={styles.loadingSkeleton}>
        <BookGridSkeleton count={6} />
        <BookGridSkeleton count={6} />
      </div>
    );
  }

  if (error || !data) {
    return <p className={styles.welcomeBody}>{t("loadError")}</p>;
  }

  const { sections, isEmpty } = data;

  return (
    <div className={styles.homePage}>
      {!isEmpty && (
        <header className={styles.hero}>
          <h1>{t("homeHeading")}</h1>
          <p>{t("homeIntroduction")}</p>
        </header>
      )}
      <Suspense
        fallback={
          <div className={styles.loadingSkeleton}>
            <BookGridSkeleton count={6} />
          </div>
        }
      >
        <HomeWidgetBoard data={data} upcoming={upcoming} />
      </Suspense>
      <HomeRecommendationsSlot recommendations={sections.recommendations} />
      {isEmpty ? <HomeWelcome /> : null}
    </div>
  );
}

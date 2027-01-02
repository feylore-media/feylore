import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { CalendarDomain, UpcomingEvent } from "@shared/upcoming";
import { CALENDAR_DOMAINS } from "@shared/calendar";
import { CalendarSubNav } from "../../components/calendar/CalendarSubNav";
import { CalendarCover } from "../../components/calendar/CalendarCover";
import {
  bucketLabel,
  domainLabel,
  kindLabel,
  reasonLabels,
} from "../../components/calendar/calendar-display";
import { Button, ButtonLink } from "../../components/primitives";
import { Badge, Notice, ToggleChip } from "../../components/ui";
import { EmptyState, ErrorState, LoadingState } from "../../components/states";
import { api } from "../api";
import { addDays, formatDayHeader, todayIso } from "../../lib/dates";
import styles from "../../components/calendar/calendar.module.css";

const FILTER_DOMAINS = CALENDAR_DOMAINS.filter(
  (d) =>
    d !== "personal" &&
    d !== "ttrpg" &&
    d !== "goal" &&
    d !== "challenge" &&
    d !== "club",
);

export function UpcomingPage() {
  const { t } = useTranslation("calendar");
  const [events, setEvents] = useState<UpcomingEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDomains, setSelectedDomains] = useState<CalendarDomain[]>([]);
  const [wishlistedIds, setWishlistedIds] = useState<Set<string>>(new Set());
  const [wishlistedSubjects, setWishlistedSubjects] = useState<Set<string>>(
    new Set(),
  );
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const today = todayIso();
    const to = addDays(today, 180);
    const mediaParam = selectedDomains.length
      ? selectedDomains.join(",")
      : FILTER_DOMAINS.join(",");
    try {
      const [res, wlRes] = await Promise.all([
        api<{ data: UpcomingEvent[] }>(
          `/calendar?from=${today}&to=${to}&media=${encodeURIComponent(mediaParam)}&sources=library,following,wishlist&limit=400`,
        ),
        api<{
          data: Array<{
            subjectType: string | null;
            subjectId: string | null;
            status: string;
          }>;
        }>("/wishlist-items").catch(() => ({ data: [] })),
      ]);
      setEvents(res.data);
      const keys = new Set<string>();
      for (const item of wlRes.data) {
        if (
          item.subjectType &&
          item.subjectId &&
          item.status !== "acquired" &&
          item.status !== "no_longer_wanted"
        ) {
          keys.add(`${item.subjectType}:${item.subjectId}`);
        }
      }
      setWishlistedSubjects(keys);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load upcoming releases",
      );
    } finally {
      setLoading(false);
    }
  }, [selectedDomains]);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    const today = todayIso();
    const weekEnd = addDays(today, 7);
    const monthPrefix = today.slice(0, 7);

    const thisWeek: UpcomingEvent[] = [];
    const thisMonth: UpcomingEvent[] = [];
    const comingMonths: UpcomingEvent[] = [];
    const partialHorizon: UpcomingEvent[] = [];

    for (const ev of events) {
      if (ev.datePrecision === "day" || ev.datePrecision === "timestamp") {
        const d = ev.releaseDate ?? ev.releaseBucket ?? "";
        if (d <= weekEnd) thisWeek.push(ev);
        else if (d.startsWith(monthPrefix)) thisMonth.push(ev);
        else comingMonths.push(ev);
      } else {
        partialHorizon.push(ev);
      }
    }
    return [
      { key: "week", title: "Releasing this week", items: thisWeek },
      { key: "month", title: "Later this month", items: thisMonth },
      { key: "later", title: "Coming months", items: comingMonths },
      {
        key: "partial",
        title: "Month, season & year horizon",
        items: partialHorizon,
      },
    ].filter((g) => g.items.length > 0);
  }, [events]);

  async function addToWishlist(ev: UpcomingEvent) {
    try {
      await api("/wishlist-items", {
        method: "POST",
        body: JSON.stringify({
          targetKind: ev.workId ? "work" : "manual",
          subjectType: ev.domain,
          subjectId: ev.workId,
          titleSnapshot: ev.title ?? ev.label,
          creatorSnapshot: ev.people.map((p) => p.name).join(", ") || null,
          artworkFileId: ev.artworkFileId,
          status: ev.datePrecision === "unknown" ? "announced" : "wanted",
          expectedReleaseDate: ev.releaseDate,
          expectedReleaseBucket: ev.releaseBucket,
        }),
      });
      setWishlistedIds((prev) => new Set(prev).add(ev.id));
      setFeedback(`Added "${ev.title ?? ev.label}" to your Wishlist.`);
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : "Could not add to Wishlist",
      );
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Upcoming</h1>
        <p className={styles.pageSubtitle}>
          Upcoming releases across your library, followed creators, and
          wishlist.
        </p>
      </div>

      <CalendarSubNav />

      <div className={styles.filters} style={{ marginBottom: "1.5rem" }}>
        <div className={styles.filterGroup}>
          <ToggleChip
            isSelected={selectedDomains.length === 0}
            onChange={() => setSelectedDomains([])}
          >
            {t("allMedia")}
          </ToggleChip>
          {FILTER_DOMAINS.map((domain) => (
            <ToggleChip
              key={domain}
              isSelected={selectedDomains.includes(domain)}
              onChange={(sel) =>
                setSelectedDomains((prev) =>
                  sel ? [...prev, domain] : prev.filter((d) => d !== domain),
                )
              }
            >
              {domainLabel(t, domain)}
            </ToggleChip>
          ))}
        </div>
      </div>

      {feedback && (
        <div style={{ marginBottom: "1rem" }}>
          <Notice tone="info">{feedback}</Notice>
        </div>
      )}

      {error && <ErrorState message={error} onRetry={() => void load()} />}
      {loading && events.length === 0 ? (
        <LoadingState />
      ) : groups.length === 0 ? (
        <EmptyState
          ns="calendar"
          titleKey="emptyTitle"
          detailKey="emptyDetail"
        />
      ) : (
        <div className={styles.sections}>
          {groups.map((group) => (
            <section key={group.key} className={styles.section}>
              <div className={styles.sectionHeader}>
                <h2 className={styles.sectionTitle}>{group.title}</h2>
                <span className={styles.sectionTag}>{group.items.length}</span>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(17rem, 1fr))",
                  gap: "1rem",
                  marginTop: "1rem",
                }}
              >
                {group.items.map((ev) => (
                  <article
                    key={ev.id}
                    style={{
                      border: "1px solid var(--color-border)",
                      borderRadius: "var(--radius-md)",
                      background: "var(--color-surface)",
                      padding: "0.875rem",
                      display: "flex",
                      gap: "0.875rem",
                      alignItems: "flex-start",
                    }}
                  >
                    <CalendarCover
                      artworkFileId={ev.artworkFileId}
                      title={ev.title ?? ev.label}
                      size="popover"
                    />
                    <div
                      style={{
                        minWidth: 0,
                        flex: 1,
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.35rem",
                      }}
                    >
                      <div className={styles.eventTop}>
                        <Badge variant="soft">
                          {domainLabel(t, ev.domain)}
                        </Badge>
                        {ev.status !== "confirmed" && (
                          <Badge variant="soft">{ev.status}</Badge>
                        )}
                      </div>
                      <Link to={ev.href} className={styles.eventTitle}>
                        {ev.title ?? ev.label}
                      </Link>
                      <p className={styles.eventMeta}>
                        {ev.releaseDate
                          ? formatDayHeader(ev.releaseDate)
                          : (ev.releaseWindowLabel ??
                            bucketLabel(ev.releaseBucket))}
                        {ev.releaseType ? ` · ${ev.releaseType}` : ""}
                        {ev.region ? ` (${ev.region})` : ""}
                      </p>
                      {ev.people.length > 0 && (
                        <p className={styles.detailSub}>
                          {ev.people.map((p) => p.name).join(", ")}
                        </p>
                      )}
                      <div className={styles.eventTop}>
                        {reasonLabels(t, ev.reasons).map((r) => (
                          <span key={r} className={styles.reasonTag}>
                            {r}
                          </span>
                        ))}
                        <span className={styles.reasonTag}>
                          {kindLabel(t, ev.kind)}
                        </span>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          gap: "0.5rem",
                          marginTop: "0.35rem",
                        }}
                      >
                        {wishlistedIds.has(ev.id) ||
                        (ev.workId
                          ? wishlistedSubjects.has(`${ev.domain}:${ev.workId}`)
                          : false) ? (
                          <ButtonLink
                            to="/wishlist"
                            size="sm"
                            variant="default"
                          >
                            On wishlist
                          </ButtonLink>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="default"
                            onClick={() => void addToWishlist(ev)}
                          >
                            + Wishlist
                          </Button>
                        )}
                        <ButtonLink to={ev.href} size="sm" variant="subtle">
                          {t("open")}
                        </ButtonLink>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

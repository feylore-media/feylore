import { useEffect, useMemo, useState } from "react";
import type { UpcomingEvent } from "@shared/upcoming";
import type { HomeResponse } from "@shared/home";
import type { StatsResponse } from "@shared/stats";
import { api } from "../../app/api";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../app/auth-context";
import {
  WidgetContainer,
  WidgetEditToolbar,
  WidgetSurface,
} from "../../widgets";
import { WidgetDragHandle, WidgetGrid } from "../../widgets/WidgetGrid";
import {
  cloneDefaultHomeLayout,
  normalizeHomeLayoutItems,
  reflowHomeLayoutForContent,
  type FeyloreLayoutItem,
  type FeyloreSurfaceLayout,
} from "../../widgets/layout";
import {
  bindHomeLayoutAccount,
  clearHomeLayoutSession,
  persistHomeLayout,
  resolveHomeLayout,
} from "../../widgets/homeLayoutSync";
import { StatusIndicator } from "../ui";
import {
  HomeContinueListening,
  HomeContinueReading,
  HomeContinueSection,
  HomeContinueWatching,
  HomeLibraryRail,
} from "./HomeSections";
import { HomeActivityPreview } from "./HomeActivityPreview";
import { HomeShortcuts } from "./HomeShortcuts";
import { HomeShelfPreviews } from "./HomeShelfPreviews";
import { HomeUpcoming } from "./HomeUpcoming";
import { HomeGoalsPreview } from "./HomeGoalsPreview";
import styles from "./home.module.css";

function hasContent(
  definitionId: string,
  data: HomeResponse,
  upcoming: UpcomingEvent[],
): boolean {
  const sections = data.sections;
  switch (definitionId) {
    case "feylore.continue":
      return (
        sections.continueReading.length > 0 ||
        sections.continueListening.length > 0 ||
        sections.continueWatching.length > 0
      );
    case "feylore.continue-reading":
      return sections.continueReading.length > 0;
    case "feylore.continue-listening":
      return sections.continueListening.length > 0;
    case "feylore.continue-watching":
      return sections.continueWatching.length > 0;
    case "feylore.recently-added":
      return sections.recentlyAdded.length > 0;
    case "feylore.recently-finished":
      return sections.recentlyFinished.length > 0;
    case "feylore.favorites":
      return sections.favorites.length > 0;
    case "feylore.shelves":
      return sections.shelves.length > 0;
    case "feylore.shortcuts":
      return sections.shortcuts.length > 0;
    case "feylore.activity":
      return sections.recentActivity.length > 0;
    case "feylore.upcoming":
      return upcoming.length > 0;
    default:
      return true;
  }
}

function minimumContentHeight(
  item: FeyloreLayoutItem,
  data: HomeResponse,
): number {
  const definitionId = item.definitionId;
  const sections = data.sections;
  if (
    definitionId === "feylore.continue" ||
    definitionId === "feylore.continue-reading" ||
    definitionId === "feylore.continue-watching"
  ) {
    const configured = item.config?.continueSources;
    const enabled = Array.isArray(configured)
      ? new Set(configured)
      : new Set(["feylore.continue-reading", "feylore.continue-watching"]);
    return (enabled.has("feylore.continue-reading") &&
      sections.continueReading.length > 0) ||
      (enabled.has("feylore.continue-watching") &&
        sections.continueWatching.length > 0)
      ? 6
      : 4;
  }
  if (
    definitionId === "feylore.recently-added" ||
    definitionId === "feylore.recently-finished" ||
    definitionId === "feylore.favorites"
  ) {
    const items =
      definitionId === "feylore.recently-added"
        ? sections.recentlyAdded
        : definitionId === "feylore.recently-finished"
          ? sections.recentlyFinished
          : sections.favorites;
    return items.some((entry) => entry.domain === "book") ? 6 : 4;
  }
  return 1;
}

function HomeStatsWidget({
  handle,
  domain,
}: {
  handle?: string | null;
  domain?: string;
}) {
  const [stats, setStats] = useState<StatsResponse | null>(null);

  useEffect(() => {
    if (!handle) return;
    let active = true;
    void api<{ data: StatsResponse }>(
      `/u/${encodeURIComponent(handle)}/stats${domain ? `/${encodeURIComponent(domain)}` : ""}`,
    )
      .then((res) => {
        if (active) setStats(res.data);
      })
      .catch(() => {
        // Non-blocking widget preview
      });
    return () => {
      active = false;
    };
  }, [handle, domain]);

  if (!stats) {
    return (
      <div style={{ padding: "var(--space-2)" }}>
        <a href="/stats">View personal stats, streaks &amp; recaps →</a>
      </div>
    );
  }

  return (
    <div
      style={{
        padding: "var(--space-2)",
        display: "grid",
        gap: "var(--space-2)",
      }}
    >
      <div style={{ display: "flex", gap: "var(--space-4)", flexWrap: "wrap" }}>
        <div>
          <strong>{stats.streaks?.currentOverallStreak ?? 0}d</strong>{" "}
          <span
            style={{ color: "var(--color-text-muted)", fontSize: "0.85rem" }}
          >
            streak
          </span>
        </div>
        <div>
          <strong>{stats.headline.totalCompleted}</strong>{" "}
          <span
            style={{ color: "var(--color-text-muted)", fontSize: "0.85rem" }}
          >
            completed
          </span>
        </div>
        <div>
          <strong>{stats.headline.activeDays}</strong>{" "}
          <span
            style={{ color: "var(--color-text-muted)", fontSize: "0.85rem" }}
          >
            active days
          </span>
        </div>
      </div>
      <a
        href={
          handle
            ? `/u/${encodeURIComponent(handle)}/stats${domain ? `/${encodeURIComponent(domain)}` : ""}`
            : "/stats"
        }
      >
        Open {stats.range.label} stats →
      </a>
    </div>
  );
}

export function HomeWidgetBoard({
  data,
  upcoming,
}: {
  data: HomeResponse;
  upcoming: UpcomingEvent[];
}) {
  const { t } = useTranslation("home");
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const [layoutDiagnostics, setLayoutDiagnostics] = useState<string[]>([]);
  const [draft, setDraft] = useState<FeyloreSurfaceLayout>(() =>
    cloneDefaultHomeLayout(),
  );
  const [saved, setSaved] = useState<FeyloreSurfaceLayout>(() =>
    cloneDefaultHomeLayout(),
  );

  useEffect(() => {
    if (!userId) {
      clearHomeLayoutSession();
      setReady(false);
      return;
    }
    let active = true;
    bindHomeLayoutAccount(userId);
    setReady(false);
    void resolveHomeLayout(userId).then((resolved) => {
      if (!active) return;
      setDraft(structuredClone(resolved.layout));
      setSaved(structuredClone(resolved.layout));
      setLayoutDiagnostics([
        ...resolved.diagnostics,
        ...(resolved.cacheFailure ? [resolved.cacheFailure] : []),
      ]);
      setReady(true);
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const visibleItems = useMemo(() => {
    const source = (editing ? draft : saved).items;
    if (editing) return normalizeHomeLayoutItems(source);

    const isContinueWidget = (definitionId: string) =>
      definitionId.startsWith("feylore.continue");
    const continueItems = source.filter((item) =>
      isContinueWidget(item.definitionId),
    );
    const anchor =
      continueItems.find((item) => item.definitionId === "feylore.continue") ??
      continueItems[0];
    const continueSources = anchor
      ? anchor.definitionId === "feylore.continue"
        ? [
            "feylore.continue-reading",
            "feylore.continue-listening",
            "feylore.continue-watching",
          ]
        : [...new Set(continueItems.map((item) => item.definitionId))]
      : [];
    const continueHasContent = continueSources.some((definitionId) =>
      hasContent(definitionId, data, upcoming),
    );
    const collapsed = continueItems.filter((item) => item.id !== anchor?.id);
    const collapseOffset = (item: FeyloreLayoutItem) =>
      collapsed
        .filter((removed) => removed.y < item.y)
        .reduce((sum, removed) => sum + removed.h, 0);
    const visible = source
      .filter((item) => !isContinueWidget(item.definitionId))
      .filter((item) => hasContent(item.definitionId, data, upcoming))
      .map((item) => ({
        ...item,
        y: Math.max(0, item.y - collapseOffset(item)),
      }));
    if (anchor && continueHasContent) {
      visible.push({
        ...anchor,
        y: Math.max(0, anchor.y - collapseOffset(anchor)),
        definitionId: "feylore.continue",
        config: { ...anchor.config, continueSources },
      });
    }
    const contentSized = visible.map((item) => ({
      ...item,
      h: Math.max(item.h, minimumContentHeight(item, data)),
    }));
    return normalizeHomeLayoutItems(
      reflowHomeLayoutForContent(visible, contentSized),
    );
  }, [editing, draft, saved, data, upcoming]);

  function renderWidget(item: FeyloreLayoutItem) {
    const sections = data.sections;
    switch (item.definitionId) {
      case "feylore.continue": {
        const configured = item.config?.continueSources;
        const sources = Array.isArray(configured)
          ? new Set(configured)
          : new Set([
              "feylore.continue-reading",
              "feylore.continue-listening",
              "feylore.continue-watching",
            ]);
        return (
          <HomeContinueSection
            reading={
              sources.has("feylore.continue-reading")
                ? sections.continueReading
                : []
            }
            listening={
              sources.has("feylore.continue-listening")
                ? sections.continueListening
                : []
            }
            watching={
              sources.has("feylore.continue-watching")
                ? sections.continueWatching
                : []
            }
          />
        );
      }
      case "feylore.continue-reading":
        return (
          <HomeContinueReading
            items={sections.continueReading}
            title={t("continueReading")}
            seeAllHref="/books/continue"
            seeAllLabel={t("seeAll")}
          />
        );
      case "feylore.continue-listening":
        return (
          <HomeContinueListening
            items={sections.continueListening}
            title={t("continueListening")}
            seeAllHref="/audiobooks/continue"
            seeAllLabel={t("seeAll")}
          />
        );
      case "feylore.continue-watching":
        return (
          <HomeContinueWatching
            items={sections.continueWatching}
            title={t("continueWatching")}
            seeAllHref="/movies/continue"
            seeAllLabel={t("seeAll")}
          />
        );
      case "feylore.recently-added":
        return (
          <HomeLibraryRail
            items={sections.recentlyAdded}
            title={t("recentlyAdded")}
            seeAllHref="/search"
            seeAllLabel={t("seeAll")}
          />
        );
      case "feylore.recently-finished":
        return (
          <HomeLibraryRail
            items={sections.recentlyFinished}
            title={t("recentlyFinished")}
            seeAllHref="/activity"
            seeAllLabel={t("seeAll")}
          />
        );
      case "feylore.favorites":
        return (
          <HomeLibraryRail
            items={sections.favorites}
            title={t("favorites")}
            seeAllHref="/books/favorites"
            seeAllLabel={t("seeAll")}
          />
        );
      case "feylore.shelves":
        return <HomeShelfPreviews shelves={sections.shelves} />;
      case "feylore.shortcuts":
        return <HomeShortcuts shortcuts={sections.shortcuts} />;
      case "feylore.activity":
        return <HomeActivityPreview events={sections.recentActivity} />;
      case "feylore.upcoming":
        return <HomeUpcoming events={upcoming} />;
      case "feylore.goals":
        return <HomeGoalsPreview goals={sections.goals ?? []} />;
      case "feylore.reading-challenge-bingo":
      case "feylore.challenges":
        return (
          <div style={{ padding: "var(--space-2)" }}>
            <a href="/challenges">
              View active challenges &amp; Bingo boards →
            </a>
          </div>
        );
      case "feylore.achievements":
        return (
          <div style={{ padding: "var(--space-2)" }}>
            <a href="/achievements">View collectible achievements →</a>
          </div>
        );
      case "feylore.stats.summary":
        return <HomeStatsWidget handle={user?.profileHandle ?? user?.id} />;
      case "feylore.stats.domain":
        return (
          <HomeStatsWidget
            handle={user?.profileHandle ?? user?.id}
            domain={
              typeof item.config?.domain === "string"
                ? item.config.domain
                : undefined
            }
          />
        );
      default:
        return null;
    }
  }

  return (
    <WidgetSurface
      editing={editing}
      aria-label={t("homeHeading")}
      toolbar={
        <div className={styles.homeToolbar}>
          <WidgetEditToolbar
            editing={editing}
            dirty={dirty}
            saving={saving}
            onEdit={() => {
              if (!ready || saving) return;
              setDraft(structuredClone(saved));
              setEditing(true);
              setDirty(false);
            }}
            onCancel={() => {
              if (saving) return;
              setDraft(structuredClone(saved));
              setEditing(false);
              setDirty(false);
            }}
            onSave={() => {
              if (!ready || saving || !userId) return;
              setSaving(true);
              void persistHomeLayout(userId, draft)
                .then((result) => {
                  setSaved(structuredClone(result.layout));
                  setDraft(structuredClone(result.layout));
                  setEditing(false);
                  setDirty(false);
                  setLayoutDiagnostics(
                    result.diagnostics.filter(
                      (entry) => !entry.startsWith("Could not save"),
                    ),
                  );
                })
                .catch((error: unknown) => {
                  setLayoutDiagnostics([
                    error instanceof Error
                      ? `Could not save Home layout: ${error.message}`
                      : "Could not save Home layout.",
                  ]);
                })
                .finally(() => setSaving(false));
            }}
            onReset={() => {
              if (saving) return;
              const next = cloneDefaultHomeLayout();
              setDraft(next);
              setDirty(true);
            }}
          />
          {editing ? (
            <StatusIndicator
              label={saving ? "Saving layout" : "Editing layout"}
              role="active"
              variant="dot"
            />
          ) : null}
        </div>
      }
    >
      {layoutDiagnostics.length > 0 ? (
        <p role="status" className={styles.layoutDiagnostics}>
          {layoutDiagnostics.join(" ")}
        </p>
      ) : null}
      <div className={styles.homeWidgetBoard}>
        <WidgetGrid
          items={{ ...(editing ? draft : saved), items: visibleItems }}
          editing={editing && ready && !saving}
          onLayoutChange={(layout) => {
            setDraft(layout);
            setDirty(true);
          }}
        >
          {visibleItems.map((item) => (
            <div key={item.id} className={styles.homeWidgetItem}>
              <WidgetDragHandle visible={editing && ready && !saving} />
              <WidgetContainer editing={editing}>
                {renderWidget(item)}
              </WidgetContainer>
            </div>
          ))}
        </WidgetGrid>
      </div>
    </WidgetSurface>
  );
}

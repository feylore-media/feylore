import { useEffect, useMemo, useState } from "react";
import type { UpcomingEvent } from "@shared/upcoming";
import type { HomeResponse } from "@shared/home";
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
  type FeyloreLayoutItem,
  type FeyloreSurfaceLayout,
} from "../../widgets/layout";
import {
  bindHomeLayoutAccount,
  clearHomeLayoutSession,
  persistHomeLayout,
  resolveHomeLayout,
} from "../../widgets/homeLayoutSync";
import { CollectionDensityControl } from "../ui/CollectionDensity";
import { StatusIndicator } from "../ui";
import {
  HomeContinueListening,
  HomeContinueReading,
  HomeContinueWatching,
  HomeLibraryRail,
} from "./HomeSections";
import { HomeActivityPreview } from "./HomeActivityPreview";
import { HomeShortcuts } from "./HomeShortcuts";
import { HomeShelfPreviews } from "./HomeShelfPreviews";
import { HomeUpcoming } from "./HomeUpcoming";
import styles from "./home.module.css";

function hasContent(
  definitionId: string,
  data: HomeResponse,
  upcoming: UpcomingEvent[],
): boolean {
  const sections = data.sections;
  switch (definitionId) {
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
  const [density, setDensity] = useState<"comfortable" | "compact">(
    "comfortable",
  );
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

  const visibleItems = useMemo(
    () =>
      (editing ? draft : saved).items.filter((item) =>
        editing ? true : hasContent(item.definitionId, data, upcoming),
      ),
    [editing, draft, saved, data, upcoming],
  );

  function renderWidget(item: FeyloreLayoutItem) {
    const sections = data.sections;
    switch (item.definitionId) {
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
          <CollectionDensityControl value={density} onChange={setDensity} />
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
      <div data-density={density} className={styles.homeWidgetBoard}>
        <WidgetGrid
          items={visibleItems}
          editing={editing && ready && !saving}
          onItemsChange={(items) => {
            setDraft((current) => ({ ...current, items }));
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

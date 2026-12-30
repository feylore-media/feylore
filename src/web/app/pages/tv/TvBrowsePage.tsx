import { useTranslation } from "react-i18next";
import { useState } from "react";
import { useTvShows } from "../../../hooks/tv/useTvShows";
import { ShowCard } from "../../../components/tv/ShowCard";
import { ShowGrid, ShowGridSkeleton } from "../../../components/tv/ShowGrid";
import {
  Button,
  Input,
  SearchField,
  Select,
} from "../../../components/primitives";
import { VirtualizedGrid } from "../../../components/ui/VirtualizedGrid";
import { SaveLibraryView } from "../../../components/shelves/SaveLibraryView";
import { ShelfSelectionBar } from "../../../components/shelves/ShelfSelectionBar";
import { SelectableCard } from "../../../components/shelves/SelectableCard";
import { useShelfBulkSelection } from "../../../hooks/shelves/useShelfBulkSelection";
import {
  tvUnsupportedFilters,
  tvViewFilter,
  tvViewSort,
} from "../../../components/shelves/saved-view-filter";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import {
  LibraryFilters,
  LibrarySearch,
  LibraryToolbar,
} from "../../../components/ui/LibraryToolbar";
import styles from "../../../components/tv/tv.module.css";

interface TvBrowsePageProps {
  defaultView?: "all" | "continue" | "recent";
  defaultFavorite?: boolean;
  titleKey?: string;
  lockView?: boolean;
}

export function TvBrowsePage({
  defaultView = "all",
  defaultFavorite,
  titleKey,
  lockView = false,
}: TvBrowsePageProps) {
  const { t } = useTranslation("tv");
  const canSaveShelf = usePermission(PERMISSIONS.SHELVES_WRITE);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const {
    selectionMode,
    selected,
    selectedIds,
    toggleSelectionMode,
    toggleItem,
    selectPage,
    clearSelection,
    cancel: cancelSelection,
  } = useShelfBulkSelection();

  const {
    shows,
    loading,
    loadingMore,
    error,
    nextCursor,
    filters,
    rawQ,
    loadMore,
    reload,
    setFilter,
    clearFilters,
    setSearchInput,
    hasActiveFilters,
  } = useTvShows({
    defaultView,
    defaultFavorite,
    debounceSearch: true,
  });

  const pageTitleKey =
    titleKey ??
    (defaultFavorite
      ? "favorites"
      : defaultView === "continue"
        ? "continue"
        : defaultView === "recent"
          ? "recent"
          : "browse");
  const collectionLabel = t(pageTitleKey);

  const showEmptyLibrary =
    !loading &&
    shows.length === 0 &&
    !hasActiveFilters &&
    defaultView === "all" &&
    !defaultFavorite;

  return (
    <div>
      <h1 className={styles.pageTitle}>{collectionLabel}</h1>

      <LibraryToolbar>
        <LibrarySearch>
          <SearchField
            value={rawQ}
            onChange={setSearchInput}
            label={t("searchPlaceholder")}
            clearLabel={t("clearSearch")}
          />
        </LibrarySearch>
        <Select
          className={styles.filterInput}
          value={filters.sort ?? "title"}
          onChange={(e) =>
            setFilter({
              sort: e.target.value as typeof filters.sort,
            })
          }
          aria-label={t("sortLabel")}
        >
          <option value="title">{t("sortTitle")}</option>
          <option value="addedAt">{t("sortAdded")}</option>
          <option value="updatedAt">{t("sortUpdated")}</option>
          <option value="premiereDate">{t("sortPremiere")}</option>
        </Select>
        <Select
          className={styles.filterInput}
          value={filters.order ?? "asc"}
          onChange={(e) =>
            setFilter({
              order: e.target.value as "asc" | "desc",
            })
          }
          aria-label={t("orderLabel")}
        >
          <option value="asc">{t("orderAsc")}</option>
          <option value="desc">{t("orderDesc")}</option>
        </Select>
        <LibraryFilters
          open={filtersOpen}
          onOpenChange={setFiltersOpen}
          label={t("filters")}
          description={t("filtersImmediate")}
          clearLabel={t("clearFilters")}
          doneLabel={t("filtersDone")}
          activeCount={
            [
              filters.genre,
              filters.favorite === true,
              filters.view === "continue" && !lockView,
            ].filter(Boolean).length
          }
          onClear={clearFilters}
        >
          <Input
            className={styles.filterInput}
            placeholder={t("filterGenre")}
            value={filters.genre ?? ""}
            onChange={(e) => setFilter({ genre: e.target.value })}
            aria-label={t("filterGenre")}
          />
          <label>
            <input
              type="checkbox"
              checked={filters.favorite === true}
              onChange={(e) =>
                setFilter({
                  favorite: e.target.checked,
                })
              }
            />{" "}
            {t("favoritesOnly")}
          </label>
          {!lockView && (
            <Select
              className={styles.filterInput}
              value={filters.view ?? "all"}
              onChange={(e) =>
                setFilter({
                  view: e.target.value as typeof filters.view,
                })
              }
              aria-label={t("watchStateAll")}
            >
              <option value="all">{t("watchStateAll")}</option>
              <option value="continue">{t("watchStateInProgress")}</option>
            </Select>
          )}
        </LibraryFilters>
        {canSaveShelf && (
          <>
            <Button
              type="button"
              variant={selectionMode ? "primary" : "default"}
              aria-pressed={selectionMode}
              onClick={toggleSelectionMode}
            >
              {t("select", { ns: "books", defaultValue: "Select" })}
            </Button>
            <SaveLibraryView
              scope="tv"
              disabled={!!filters.q?.trim()}
              unsupportedFilters={tvUnsupportedFilters(filters)}
              expression={tvViewFilter(filters)}
              sortLevels={tvViewSort(filters)}
            />
          </>
        )}
      </LibraryToolbar>

      {canSaveShelf && selectionMode && (
        <ShelfSelectionBar
          scope="tv"
          subjectType="show"
          selectedIds={selectedIds}
          currentPageIds={shows.map((s) => s.id)}
          onSelectPage={() => selectPage(shows.map((s) => s.id))}
          onClearSelection={clearSelection}
          onCancel={cancelSelection}
          onDone={cancelSelection}
        />
      )}

      {error && (
        <div className={styles.errorBanner} role="alert">
          <span>{t("loadError")}</span>
          <Button type="button" onClick={reload}>
            {t("retry")}
          </Button>
        </div>
      )}

      {loading ? (
        <ShowGridSkeleton />
      ) : error && shows.length === 0 ? null : shows.length === 0 ? (
        <div className={styles.emptyInline}>
          <h2 className={styles.emptyInlineTitle}>
            {showEmptyLibrary ? t("noShows") : t("noResults")}
          </h2>
          <p className={styles.emptyInlineDetail}>
            {showEmptyLibrary ? t("noShowsDetail") : t("noResultsDetail")}
          </p>
          {hasActiveFilters && (
            <div className={styles.emptyInlineActions}>
              <Button type="button" onClick={clearFilters}>
                {t("clearFilters")}
              </Button>
            </div>
          )}
        </div>
      ) : shows.length > 100 ? (
        <VirtualizedGrid
          items={shows}
          label={collectionLabel}
          getItemKey={(show) => show.id}
          resetKey={JSON.stringify(filters)}
          minItemWidth={152}
          gap={16}
          renderItem={(show) => (
            <SelectableCard
              selectionMode={canSaveShelf && selectionMode}
              selected={selected.has(show.id)}
              label={show.title}
              onToggle={() => toggleItem(show.id)}
            >
              <ShowCard show={show} />
            </SelectableCard>
          )}
        />
      ) : (
        <ShowGrid>
          {shows.map((show) => (
            <SelectableCard
              key={show.id}
              selectionMode={canSaveShelf && selectionMode}
              selected={selected.has(show.id)}
              label={show.title}
              onToggle={() => toggleItem(show.id)}
            >
              <ShowCard show={show} />
            </SelectableCard>
          ))}
        </ShowGrid>
      )}

      {nextCursor !== null && (
        <div className={styles.loadMore}>
          <Button type="button" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? t("loadingMore") : t("loadMore")}
          </Button>
        </div>
      )}
    </div>
  );
}

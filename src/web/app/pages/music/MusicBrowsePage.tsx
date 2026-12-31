import { useTranslation } from "react-i18next";
import { useAlbumsQuery } from "../../../hooks/music/useAlbumsQuery";
import { useLibraryLayoutPreference } from "../../../hooks/useLibraryViewDefaults";
import { AlbumCard } from "../../../components/music/AlbumCard";
import { AlbumGridSkeleton } from "../../../components/music/AlbumGrid";
import { AlbumListRow } from "../../../components/music/AlbumListRow";
import { VirtualizedList } from "../../../components/ui/VirtualizedList";
import { VirtualizedGrid } from "../../../components/ui/VirtualizedGrid";
import { MusicFilterBar } from "../../../components/music/MusicFilterBar";
import { Button } from "../../../components/primitives";
import { SaveLibraryView } from "../../../components/shelves/SaveLibraryView";
import { ShelfSelectionBar } from "../../../components/shelves/ShelfSelectionBar";
import { SelectableCard } from "../../../components/shelves/SelectableCard";
import { useShelfBulkSelection } from "../../../hooks/shelves/useShelfBulkSelection";
import {
  albumsUnsupportedFilters,
  albumsViewFilter,
  albumsViewSort,
} from "../../../components/shelves/saved-view-filter";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import styles from "../../../components/music/music.module.css";

interface MusicBrowsePageProps {
  defaultView?: "all" | "recent";
  defaultFavorite?: boolean;
  titleKey?: string;
}

export function MusicBrowsePage({
  defaultView = "all",
  defaultFavorite,
  titleKey,
}: MusicBrowsePageProps) {
  const { t } = useTranslation("music");
  const canSaveShelf = usePermission(PERMISSIONS.SHELVES_WRITE);
  const [layout, setLayout] = useLibraryLayoutPreference("grid");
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
    albums,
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
  } = useAlbumsQuery({
    defaultView,
    defaultFavorite,
    debounceSearch: true,
  });

  const pageTitleKey =
    titleKey ??
    (defaultFavorite
      ? "favorites"
      : defaultView === "recent"
        ? "recent"
        : "albums");

  const showEmptyLibrary =
    !loading &&
    albums.length === 0 &&
    !hasActiveFilters &&
    defaultView === "all" &&
    !defaultFavorite;

  return (
    <div>
      <h1 className={styles.pageTitle}>{t(pageTitleKey)}</h1>

      <MusicFilterBar
        rawQ={rawQ}
        filters={filters}
        onSearchChange={setSearchInput}
        onFilterChange={setFilter}
        onClearFilters={clearFilters}
        hasActiveFilters={hasActiveFilters}
        layout={layout}
        onLayoutChange={setLayout}
        selectionMode={canSaveShelf && selectionMode}
        onToggleSelectionMode={canSaveShelf ? toggleSelectionMode : undefined}
        toolbarAction={
          canSaveShelf ? (
            <SaveLibraryView
              scope="music"
              disabled={!!filters.q?.trim()}
              unsupportedFilters={albumsUnsupportedFilters(filters)}
              expression={albumsViewFilter(filters)}
              sortLevels={albumsViewSort(filters)}
            />
          ) : undefined
        }
      />

      {canSaveShelf && selectionMode && (
        <ShelfSelectionBar
          scope="music"
          subjectType="album"
          selectedIds={selectedIds}
          currentPageIds={albums.map((a) => a.id)}
          onSelectPage={() => selectPage(albums.map((a) => a.id))}
          onClearSelection={clearSelection}
          onCancel={cancelSelection}
          onDone={cancelSelection}
        />
      )}

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "var(--space-2)",
          alignItems: "center",
          marginBottom: "var(--space-3)",
        }}
      >
        {(["", "album", "ep", "single", "live", "compilation"] as const).map(
          (rt) => (
            <Button
              key={rt || "all"}
              type="button"
              size="sm"
              variant={
                (filters.releaseType ?? "") === rt ? "primary" : "default"
              }
              onClick={() => setFilter({ releaseType: rt || undefined })}
            >
              {rt === ""
                ? "All releases"
                : rt === "ep"
                  ? "EPs"
                  : rt === "live"
                    ? "Live"
                    : rt.charAt(0).toUpperCase() + rt.slice(1) + "s"}
            </Button>
          ),
        )}
        <Button
          type="button"
          size="sm"
          variant={filters.groupByReleaseGroup === false ? "primary" : "subtle"}
          aria-pressed={filters.groupByReleaseGroup === false}
          onClick={() =>
            setFilter({
              groupByReleaseGroup:
                filters.groupByReleaseGroup === false ? true : false,
            })
          }
        >
          {filters.groupByReleaseGroup === false
            ? "Showing all pressings"
            : "Show all pressings"}
        </Button>
      </div>

      {error && (
        <div className={styles.errorBanner} role="alert">
          <span>{t("loadError")}</span>
          <Button type="button" onClick={reload}>
            {t("retry")}
          </Button>
        </div>
      )}

      {loading ? (
        <AlbumGridSkeleton />
      ) : albums.length === 0 ? (
        <div className={styles.emptyInline}>
          <h2 className={styles.emptyInlineTitle}>
            {showEmptyLibrary ? t("noAlbums") : t("noResults")}
          </h2>
          <p className={styles.emptyInlineDetail}>
            {showEmptyLibrary ? t("noAlbumsDetail") : t("noResultsDetail")}
          </p>
          {hasActiveFilters && (
            <div className={styles.emptyInlineActions}>
              <Button type="button" onClick={clearFilters}>
                {t("clearFilters")}
              </Button>
            </div>
          )}
        </div>
      ) : layout === "grid" ? (
        <VirtualizedGrid
          items={albums}
          label={t(pageTitleKey)}
          getItemKey={(album) => album.id}
          resetKey={`${filters.q ?? ""}:${filters.sort}:${filters.order}:${filters.artist ?? ""}:${filters.genre ?? ""}:${filters.releaseType ?? ""}:${String(filters.groupByReleaseGroup ?? true)}`}
          renderItem={(album) => (
            <SelectableCard
              selectionMode={canSaveShelf && selectionMode}
              selected={selected.has(album.id)}
              label={album.title}
              onToggle={() => toggleItem(album.id)}
            >
              <AlbumCard
                album={album}
                showEditionLabel={filters.groupByReleaseGroup === false}
              />
            </SelectableCard>
          )}
        />
      ) : (
        <VirtualizedList
          items={albums}
          label={t(pageTitleKey)}
          className={styles.albumList}
          ordered={false}
          resetKey={`${filters.q ?? ""}:${filters.sort}:${filters.order}:${filters.artist ?? ""}:${filters.genre ?? ""}`}
          estimateSize={76}
          renderItem={(album, _index, itemLayout) => (
            <SelectableCard
              key={album.id}
              selectionMode={canSaveShelf && selectionMode}
              selected={selected.has(album.id)}
              label={album.title}
              onToggle={() => toggleItem(album.id)}
            >
              <AlbumListRow album={album} layout={itemLayout} />
            </SelectableCard>
          )}
        />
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

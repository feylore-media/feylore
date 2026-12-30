import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMoviesQuery } from "../../../hooks/movies/useMoviesQuery";
import { api } from "../../api";
import { MovieCard } from "../../../components/movies/MovieCard";
import {
  MovieGrid,
  MovieGridSkeleton,
} from "../../../components/movies/MovieGrid";
import { MoviesFilterBar } from "../../../components/movies/MoviesFilterBar";
import { Button } from "../../../components/primitives";
import { SaveLibraryView } from "../../../components/shelves/SaveLibraryView";
import { ShelfSelectionBar } from "../../../components/shelves/ShelfSelectionBar";
import { SelectableCard } from "../../../components/shelves/SelectableCard";
import { useShelfBulkSelection } from "../../../hooks/shelves/useShelfBulkSelection";
import {
  moviesUnsupportedFilters,
  moviesViewFilter,
  moviesViewSort,
} from "../../../components/shelves/saved-view-filter";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type { MovieCollectionPublic } from "@shared/movies";
import { VirtualizedGrid } from "../../../components/ui/VirtualizedGrid";
import styles from "../../../components/movies/movies.module.css";

interface MoviesBrowsePageProps {
  defaultView?: "all" | "continue" | "recent";
  defaultFavorite?: boolean;
  titleKey?: string;
  lockView?: boolean;
}

export function MoviesBrowsePage({
  defaultView = "all",
  defaultFavorite,
  titleKey,
  lockView = false,
}: MoviesBrowsePageProps) {
  const { t } = useTranslation("movies");
  const canSaveShelf = usePermission(PERMISSIONS.SHELVES_WRITE);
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
  const [movieCollectionId, setMovieCollectionId] = useState<string | null>(
    null,
  );

  const {
    movies,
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
  } = useMoviesQuery({
    defaultView,
    defaultFavorite,
    debounceSearch: true,
  });

  useEffect(() => {
    let active = true;
    setMovieCollectionId(null);
    if (!filters.collection) {
      setMovieCollectionId(null);
      return () => {
        active = false;
      };
    }
    void api<{ data: MovieCollectionPublic }>(
      `/movies/collections/${encodeURIComponent(filters.collection)}`,
    )
      .then(({ data }) => {
        if (active) setMovieCollectionId(data.id);
      })
      .catch(() => {
        if (active) setMovieCollectionId(null);
      });
    return () => {
      active = false;
    };
  }, [filters.collection]);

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
    movies.length === 0 &&
    !hasActiveFilters &&
    defaultView === "all" &&
    !defaultFavorite;

  return (
    <div>
      <h1 className={styles.pageTitle}>{collectionLabel}</h1>
      <MoviesFilterBar
        rawQ={rawQ}
        filters={filters}
        onSearchChange={setSearchInput}
        onFilterChange={setFilter}
        onClearFilters={clearFilters}
        hasActiveFilters={hasActiveFilters}
        lockView={lockView}
        selectionMode={canSaveShelf && selectionMode}
        onToggleSelectionMode={canSaveShelf ? toggleSelectionMode : undefined}
        toolbarAction={
          canSaveShelf &&
          (!filters.collection || movieCollectionId !== null) ? (
            <SaveLibraryView
              scope="movies"
              disabled={!!filters.q?.trim()}
              unsupportedFilters={moviesUnsupportedFilters(filters)}
              expression={moviesViewFilter({
                ...filters,
                collection: movieCollectionId ?? undefined,
              })}
              sortLevels={moviesViewSort(filters)}
            />
          ) : undefined
        }
      />

      {canSaveShelf && selectionMode && (
        <ShelfSelectionBar
          scope="movies"
          subjectType="movie"
          selectedIds={selectedIds}
          currentPageIds={movies.map((m) => m.id)}
          onSelectPage={() => selectPage(movies.map((m) => m.id))}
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
        <MovieGridSkeleton />
      ) : error && movies.length === 0 ? null : movies.length === 0 ? (
        <div className={styles.emptyInline}>
          <h2 className={styles.emptyInlineTitle}>
            {showEmptyLibrary ? t("noMovies") : t("noResults")}
          </h2>
          <p className={styles.emptyInlineDetail}>
            {showEmptyLibrary ? t("noMoviesDetail") : t("noResultsDetail")}
          </p>
          {hasActiveFilters && (
            <div className={styles.emptyInlineActions}>
              <Button type="button" onClick={clearFilters}>
                {t("clearFilters")}
              </Button>
            </div>
          )}
        </div>
      ) : movies.length > 100 ? (
        <VirtualizedGrid
          items={movies}
          label={collectionLabel}
          getItemKey={(movie) => movie.id}
          resetKey={JSON.stringify(filters)}
          minItemWidth={152}
          gap={16}
          renderItem={(movie) => (
            <SelectableCard
              selectionMode={canSaveShelf && selectionMode}
              selected={selected.has(movie.id)}
              label={movie.title}
              onToggle={() => toggleItem(movie.id)}
            >
              <MovieCard movie={movie} />
            </SelectableCard>
          )}
        />
      ) : (
        <MovieGrid>
          {movies.map((movie) => (
            <SelectableCard
              key={movie.id}
              selectionMode={canSaveShelf && selectionMode}
              selected={selected.has(movie.id)}
              label={movie.title}
              onToggle={() => toggleItem(movie.id)}
            >
              <MovieCard movie={movie} />
            </SelectableCard>
          ))}
        </MovieGrid>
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

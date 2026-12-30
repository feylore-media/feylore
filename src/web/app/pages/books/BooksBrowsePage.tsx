import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { useBooksQuery } from "../../../hooks/books/useBooksQuery";
import { api } from "../../api";
import { BookCard } from "../../../components/books/BookCard";
import { BookListRow } from "../../../components/books/BookListRow";
import { BookGrid, BookGridSkeleton } from "../../../components/books/BookGrid";
import { BooksFilterBar } from "../../../components/books/BooksFilterBar";
import { BooksSelectionBar } from "../../../components/books/BooksSelectionBar";
import { Pagination, type CollectionDensity } from "../../../components/ui";
import {
  DraggableBookCard,
  DraggableBookListRow,
} from "../../../components/shelves/DraggableBook";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type { LibrarySettings } from "@shared/settings";
import { Button, ButtonLink } from "../../../components/primitives";
import { SaveLibraryView } from "../../../components/shelves/SaveLibraryView";
import {
  booksUnsupportedFilters,
  booksViewFilter,
  booksViewSort,
} from "../../../components/shelves/saved-view-filter";
import styles from "../../../components/books/books.module.css";

interface BooksBrowsePageProps {
  defaultView?: "all" | "continue" | "recent";
  defaultFavorite?: boolean;
  titleKey?: string;
  lockView?: boolean;
}

const TITLE_KEYS = {
  all: "library",
  continue: "continue",
  recent: "recent",
  favorites: "favorites",
} as const;

export function BooksBrowsePage({
  defaultView = "all",
  defaultFavorite,
  titleKey,
  lockView = false,
}: BooksBrowsePageProps) {
  const { t } = useTranslation("books");
  const canWrite = usePermission(PERMISSIONS.BOOKS_WRITE);
  const canSaveShelf = usePermission(PERMISSIONS.SHELVES_WRITE);
  const canManagePhysical = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
  const [searchParams, setSearchParams] = useSearchParams();
  const [librarySettings, setLibrarySettings] =
    useState<LibrarySettings | null>(null);
  const [librarySettingsLoaded, setLibrarySettingsLoaded] = useState(false);
  const [density, setDensityState] = useState<CollectionDensity>(() =>
    typeof document !== "undefined" &&
    document.documentElement.dataset.density === "compact"
      ? "compact"
      : "comfortable",
  );
  const setDensity = (next: CollectionDensity) => {
    setDensityState(next);
    if (typeof document !== "undefined") {
      document.documentElement.dataset.density = next;
    }
  };
  const [selectionMode, setSelectionMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    let active = true;
    void api<{ data: LibrarySettings }>("/settings/library")
      .then(({ data }) => {
        if (!active) return;
        setLibrarySettings(data);
      })
      .catch(() => {
        if (active) setLibrarySettings(null);
      })
      .finally(() => {
        if (active) setLibrarySettingsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Apply density attribute cleanly for compact/comfortable browsing
  useEffect(() => {
    const prev = document.documentElement.getAttribute("data-density");
    if (density === "compact") {
      document.documentElement.setAttribute("data-density", "compact");
    } else {
      document.documentElement.removeAttribute("data-density");
    }
    return () => {
      if (prev) document.documentElement.setAttribute("data-density", prev);
      else document.documentElement.removeAttribute("data-density");
    };
  }, [density]);

  const layoutParam = searchParams.get("layout");
  const layout: "grid" | "list" =
    layoutParam === "list" || layoutParam === "grid"
      ? layoutParam
      : (librarySettings?.libraryLayout ?? "grid");

  function setLayout(nextLayout: "grid" | "list") {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("layout", nextLayout);
        return next;
      },
      { replace: true },
    );
  }

  const {
    books,
    loading,
    fetching,
    error,
    page,
    pageSize,
    total,
    totalPages,
    filters,
    rawQ,
    setPage,
    setPageSize,
    reload,
    setFilter,
    clearFilters,
    setSearchInput,
    hasActiveFilters,
  } = useBooksQuery({
    defaultView,
    defaultFavorite,
    defaultSort: librarySettings?.librarySort ?? "title",
    defaultAvailability:
      librarySettings?.defaultMediaAvailability ?? "accessible-digital",
    enabled: librarySettingsLoaded,
    debounceSearch: true,
  });

  // Clear selection when filter criteria change (keep selection across page turns)
  const filterKey = useMemo(() => JSON.stringify(filters), [filters]);
  const prevFilterKeyRef = useRef(filterKey);
  useEffect(() => {
    if (prevFilterKeyRef.current !== filterKey) {
      prevFilterKeyRef.current = filterKey;
      setSelected(new Set());
    }
  }, [filterKey]);

  const pageTitleKey =
    titleKey ??
    (defaultFavorite
      ? "favorites"
      : defaultView === "continue"
        ? "continue"
        : defaultView === "recent"
          ? "recent"
          : "library");
  const collectionLabel = t(
    TITLE_KEYS[pageTitleKey as keyof typeof TITLE_KEYS] ?? pageTitleKey,
  );

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectCurrentPage() {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const b of books) next.add(b.id);
      return next;
    });
  }

  const showEmptyLibrary =
    !loading &&
    books.length === 0 &&
    !hasActiveFilters &&
    defaultView === "all" &&
    !defaultFavorite;

  return (
    <div className={selectionMode ? styles.browseWithSelection : undefined}>
      <div className={styles.pageHeaderRow}>
        <h1 className={styles.pageTitle}>
          {collectionLabel}
          {!loading && !error && (
            <span className={styles.pageCount}>
              {t("bookCount", { count: total })}
            </span>
          )}
        </h1>
        {fetching && !loading && (
          <span className={styles.updatingHint} role="status">
            {t("updating", { defaultValue: "Updating…" })}
          </span>
        )}
      </div>

      <BooksFilterBar
        rawQ={rawQ}
        filters={filters}
        onSearchChange={setSearchInput}
        onFilterChange={setFilter}
        onClearFilters={clearFilters}
        layout={layout}
        onLayoutChange={setLayout}
        density={density}
        onDensityChange={setDensity}
        selectionMode={canSaveShelf && selectionMode}
        onToggleSelectionMode={
          canSaveShelf
            ? () => {
                setSelectionMode((m) => !m);
                setSelected(new Set());
              }
            : undefined
        }
        lockView={lockView}
        showPhysicalFilters={
          canManagePhysical &&
          librarySettings?.physicalMediaManagementEnabled === true
        }
        toolbarAction={
          canSaveShelf ? (
            <SaveLibraryView
              scope="books"
              disabled={!!filters.q?.trim()}
              unsupportedFilters={booksUnsupportedFilters(filters)}
              expression={booksViewFilter(filters)}
              sortLevels={booksViewSort(filters)}
            />
          ) : undefined
        }
      />

      {error && (
        <div className={styles.errorBanner} role="alert">
          <span>{t("loadError")}</span>
          <Button type="button" onClick={reload}>
            {t("retry")}
          </Button>
        </div>
      )}

      {loading ? (
        <BookGridSkeleton />
      ) : error && books.length === 0 ? null : books.length === 0 ? (
        <div className={styles.emptyInline}>
          <h2 className={styles.emptyInlineTitle}>
            {showEmptyLibrary ? t("noBooks") : t("noResults")}
          </h2>
          <p className={styles.emptyInlineDetail}>
            {showEmptyLibrary ? t("noBooksDetail") : t("noResultsDetail")}
          </p>
          <div className={styles.emptyInlineActions}>
            {hasActiveFilters && (
              <Button type="button" onClick={clearFilters}>
                {t("clearFilters")}
              </Button>
            )}
            {canWrite && (
              <ButtonLink to="/add" variant="primary">
                {t("import")}
              </ButtonLink>
            )}
            {showEmptyLibrary && canWrite && (
              <ButtonLink to="/books/new">{t("newBook")}</ButtonLink>
            )}
          </div>
        </div>
      ) : layout === "grid" ? (
        <BookGrid>
          {books.map((book) =>
            selectionMode ? (
              <BookCard
                key={book.id}
                book={book}
                selected={selected.has(book.id)}
                onToggleSelect={toggleSelect}
                selectionMode={selectionMode}
              />
            ) : (
              <DraggableBookCard key={book.id} book={book} />
            ),
          )}
        </BookGrid>
      ) : (
        <ul className={styles.list}>
          {books.map((book) => (
            <li key={book.id}>
              {selectionMode ? (
                <BookListRow
                  book={book}
                  selected={selected.has(book.id)}
                  onToggleSelect={toggleSelect}
                  selectionMode={selectionMode}
                />
              ) : (
                <DraggableBookListRow book={book} />
              )}
            </li>
          ))}
        </ul>
      )}

      {!loading && books.length > 0 && (
        <Pagination
          page={page}
          totalPages={totalPages}
          totalItems={total}
          pageSize={pageSize}
          onPageChange={(nextPage) => {
            setPage(nextPage);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
          pageSizeOptions={[12, 24, 48, 96]}
          onPageSizeChange={setPageSize}
        />
      )}

      {selectionMode && (
        <BooksSelectionBar
          bookIds={Array.from(selected)}
          currentPageBookIds={books.map((b) => b.id)}
          onSelectPage={selectCurrentPage}
          onClearSelection={() => setSelected(new Set())}
          onCancel={() => {
            setSelectionMode(false);
            setSelected(new Set());
          }}
          onDone={() => {
            setSelectionMode(false);
            setSelected(new Set());
          }}
        />
      )}
    </div>
  );
}

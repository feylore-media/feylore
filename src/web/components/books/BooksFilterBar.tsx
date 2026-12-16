import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../app/api";
import type { BooksQueryFilters } from "../../hooks/books/useBooksQuery";
import { Button, Input, SearchField, Select } from "../primitives";
import type { MediaAvailability } from "@shared/settings";
import {
  LibraryFilters,
  LibraryLayoutControl,
  LibrarySearch,
  LibraryToolbar,
} from "../ui/LibraryToolbar";
import styles from "./books.module.css";

interface SeriesOption {
  id: string;
  name: string;
}

interface BooksFilterBarProps {
  rawQ: string;
  filters: BooksQueryFilters;
  onSearchChange: (q: string) => void;
  onFilterChange: (patch: Partial<BooksQueryFilters>) => void;
  onClearFilters: () => void;
  layout: "grid" | "list";
  onLayoutChange: (layout: "grid" | "list") => void;
  selectionMode: boolean;
  onToggleSelectionMode: () => void;
  lockView?: boolean;
  showPhysicalFilters: boolean;
  toolbarAction?: ReactNode;
}

export function BooksFilterBar({
  rawQ,
  filters,
  onSearchChange,
  onFilterChange,
  onClearFilters,
  layout,
  onLayoutChange,
  selectionMode,
  onToggleSelectionMode,
  lockView = false,
  showPhysicalFilters,
  toolbarAction,
}: BooksFilterBarProps) {
  const { t } = useTranslation("books");
  const [moreOpen, setMoreOpen] = useState(false);
  const [seriesList, setSeriesList] = useState<SeriesOption[]>([]);
  const activeFilterCount = [
    filters.author,
    filters.series,
    filters.genre,
    filters.favorite === true,
    filters.view === "continue" && !lockView,
    showPhysicalFilters && filters.physicalFormat,
    showPhysicalFilters && filters.physicalLocation,
    showPhysicalFilters && filters.onLoan,
    showPhysicalFilters && filters.signed,
  ].filter(Boolean).length;

  useEffect(() => {
    if (moreOpen) {
      void api<{ data: SeriesOption[] }>("/books/series")
        .then((r) => setSeriesList(r.data))
        .catch(() => setSeriesList([]));
    }
  }, [moreOpen]);

  return (
    <LibraryToolbar
      options={
        <>
          <div className={styles.filterSortGroup}>
            <Select
              className={styles.filterInput}
              value={filters.availability ?? "accessible-digital"}
              onChange={(e) =>
                onFilterChange({
                  availability: e.target.value as MediaAvailability,
                })
              }
              aria-label={t("availabilityLabel")}
            >
              <option value="accessible-digital">
                {t("availabilityAccessibleDigital")}
              </option>
              <option value="accessible-digital-and-physical">
                {t("availabilityDigitalAndPhysical")}
              </option>
              <option value="physical-only">
                {t("availabilityPhysicalOnly")}
              </option>
              <option value="all">{t("availabilityAllKnown")}</option>
            </Select>
            <Select
              className={styles.filterInput}
              value={filters.sort ?? "title"}
              onChange={(e) =>
                onFilterChange({
                  sort: e.target.value as BooksQueryFilters["sort"],
                })
              }
              aria-label={t("sortLabel")}
            >
              <option value="title">{t("sortTitle")}</option>
              <option value="addedAt">{t("sortAdded")}</option>
              <option value="updatedAt">{t("sortUpdated")}</option>
            </Select>
            <Select
              className={styles.filterInput}
              value={filters.order ?? "asc"}
              onChange={(e) =>
                onFilterChange({
                  order: e.target.value as "asc" | "desc",
                })
              }
              aria-label={t("orderLabel")}
            >
              <option value="asc">{t("orderAsc")}</option>
              <option value="desc">{t("orderDesc")}</option>
            </Select>
          </div>
        </>
      }
      optionsLabel={t("browseOptions")}
      doneLabel={t("filtersDone")}
    >
      <LibrarySearch>
        <SearchField
          value={rawQ}
          onChange={onSearchChange}
          label={t("searchPlaceholder")}
          clearLabel={t("clearSearch")}
        />
      </LibrarySearch>
      <LibraryLayoutControl
        value={layout}
        onChange={onLayoutChange}
        gridLabel={t("gridView")}
        listLabel={t("listView")}
      />
      <Button type="button" onClick={onToggleSelectionMode}>
        {selectionMode ? t("cancelSelection") : t("selectMode")}
      </Button>
      {toolbarAction}
      <LibraryFilters
        open={moreOpen}
        onOpenChange={setMoreOpen}
        label={t("moreFilters")}
        description={t("filtersImmediate")}
        clearLabel={t("clearFilters")}
        doneLabel={t("filtersDone")}
        activeCount={activeFilterCount}
        onClear={onClearFilters}
      >
        <Input
          className={styles.filterInput}
          placeholder={t("filterAuthor")}
          value={filters.author ?? ""}
          onChange={(e) => onFilterChange({ author: e.target.value })}
          aria-label={t("filterAuthor")}
        />
        <Select
          className={styles.filterInput}
          value={filters.series ?? ""}
          onChange={(e) => onFilterChange({ series: e.target.value })}
          aria-label={t("filterSeries")}
        >
          <option value="">{t("filterSeriesAny")}</option>
          {seriesList.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Input
          className={styles.filterInput}
          placeholder={t("filterGenre")}
          value={filters.genre ?? ""}
          onChange={(e) => onFilterChange({ genre: e.target.value })}
          aria-label={t("filterGenre")}
        />
        <label>
          <input
            type="checkbox"
            checked={filters.favorite === true}
            onChange={(e) =>
              onFilterChange({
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
              onFilterChange({
                view: e.target.value as BooksQueryFilters["view"],
              })
            }
            aria-label={t("filterReadingState")}
          >
            <option value="all">{t("readingStateAll")}</option>
            <option value="continue">{t("readingStateInProgress")}</option>
          </Select>
        )}
        {showPhysicalFilters && (
          <>
            <Input
              className={styles.filterInput}
              placeholder={t("filterPhysicalFormat")}
              value={filters.physicalFormat ?? ""}
              onChange={(e) =>
                onFilterChange({ physicalFormat: e.target.value })
              }
              aria-label={t("filterPhysicalFormat")}
            />
            <Input
              className={styles.filterInput}
              placeholder={t("filterPhysicalLocation")}
              value={filters.physicalLocation ?? ""}
              onChange={(e) =>
                onFilterChange({ physicalLocation: e.target.value })
              }
              aria-label={t("filterPhysicalLocation")}
            />
            <label>
              <input
                type="checkbox"
                checked={filters.onLoan === true}
                onChange={(e) => onFilterChange({ onLoan: e.target.checked })}
              />{" "}
              {t("filterOnLoan")}
            </label>
            <label>
              <input
                type="checkbox"
                checked={filters.signed === true}
                onChange={(e) => onFilterChange({ signed: e.target.checked })}
              />{" "}
              {t("filterSigned")}
            </label>
          </>
        )}
      </LibraryFilters>
    </LibraryToolbar>
  );
}

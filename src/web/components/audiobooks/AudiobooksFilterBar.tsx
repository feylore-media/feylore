import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../app/api";
import type { AudiobooksQueryFilters } from "../../hooks/audiobooks/useAudiobooksQuery";
import { Button, Input, SearchField, Select } from "../primitives";
import {
  LibraryFilters,
  LibraryLayoutControl,
  LibrarySearch,
  LibraryToolbar,
} from "../ui/LibraryToolbar";
import styles from "./audiobooks.module.css";

interface SeriesOption {
  id: string;
  name: string;
}

interface AudiobooksFilterBarProps {
  rawQ: string;
  filters: AudiobooksQueryFilters;
  onSearchChange: (q: string) => void;
  onFilterChange: (patch: Partial<AudiobooksQueryFilters>) => void;
  onClearFilters: () => void;
  layout: "grid" | "list";
  onLayoutChange: (layout: "grid" | "list") => void;
  lockView?: boolean;
  selectionMode?: boolean;
  onToggleSelectionMode?: () => void;
  toolbarAction?: ReactNode;
}

export function AudiobooksFilterBar({
  rawQ,
  filters,
  onSearchChange,
  onFilterChange,
  onClearFilters,
  layout,
  onLayoutChange,
  lockView = false,
  selectionMode,
  onToggleSelectionMode,
  toolbarAction,
}: AudiobooksFilterBarProps) {
  const { t } = useTranslation("audiobooks");
  const [moreOpen, setMoreOpen] = useState(false);
  const [seriesList, setSeriesList] = useState<SeriesOption[]>([]);
  const activeFilterCount = [
    filters.author,
    filters.narrator,
    filters.series,
    filters.genre,
    filters.favorite === true,
    filters.view === "continue" && !lockView,
  ].filter(Boolean).length;

  useEffect(() => {
    if (moreOpen) {
      void api<{ data: SeriesOption[] }>("/audiobooks/series")
        .then((r) => setSeriesList(r.data))
        .catch(() => setSeriesList([]));
    }
  }, [moreOpen]);

  return (
    <LibraryToolbar
      options={
        <>
          <Select
            className={styles.filterInput}
            value={filters.sort ?? "title"}
            onChange={(e) =>
              onFilterChange({
                sort: e.target.value as AudiobooksQueryFilters["sort"],
              })
            }
            aria-label={t("sortLabel")}
          >
            <option value="title">{t("sortTitle")}</option>
            <option value="author">{t("sortAuthor")}</option>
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
      {onToggleSelectionMode && (
        <Button
          type="button"
          variant={selectionMode ? "primary" : "default"}
          aria-pressed={selectionMode}
          onClick={onToggleSelectionMode}
        >
          {t("select", { ns: "books", defaultValue: "Select" })}
        </Button>
      )}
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
        <Input
          className={styles.filterInput}
          placeholder={t("filterNarrator")}
          value={filters.narrator ?? ""}
          onChange={(e) => onFilterChange({ narrator: e.target.value })}
          aria-label={t("filterNarrator")}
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
                view: e.target.value as AudiobooksQueryFilters["view"],
              })
            }
            aria-label={t("filterListeningState")}
          >
            <option value="all">{t("listeningStateAll")}</option>
            <option value="continue">{t("listeningStateInProgress")}</option>
          </Select>
        )}
      </LibraryFilters>
    </LibraryToolbar>
  );
}

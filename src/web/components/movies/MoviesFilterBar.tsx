import { useTranslation } from "react-i18next";
import { useState } from "react";
import type { ReactNode } from "react";
import type { MoviesQueryFilters } from "../../hooks/movies/useMoviesQuery";
import { Button, Input, SearchField, Select } from "../primitives";
import {
  LibraryFilters,
  LibrarySearch,
  LibraryToolbar,
} from "../ui/LibraryToolbar";
import styles from "./movies.module.css";

interface MoviesFilterBarProps {
  rawQ: string;
  filters: MoviesQueryFilters;
  onSearchChange: (q: string) => void;
  onFilterChange: (patch: Partial<MoviesQueryFilters>) => void;
  onClearFilters: () => void;
  hasActiveFilters: boolean;
  lockView?: boolean;
  selectionMode?: boolean;
  onToggleSelectionMode?: () => void;
  toolbarAction?: ReactNode;
}

export function MoviesFilterBar({
  rawQ,
  filters,
  onSearchChange,
  onFilterChange,
  onClearFilters,
  lockView = false,
  selectionMode,
  onToggleSelectionMode,
  toolbarAction,
}: MoviesFilterBarProps) {
  const { t } = useTranslation("movies");
  const [open, setOpen] = useState(false);
  const activeCount = [
    filters.director,
    filters.genre,
    filters.favorite === true,
    filters.view === "continue" && !lockView,
  ].filter(Boolean).length;

  return (
    <LibraryToolbar>
      <LibrarySearch>
        <SearchField
          value={rawQ}
          onChange={onSearchChange}
          label={t("searchPlaceholder")}
          clearLabel={t("clearSearch")}
        />
      </LibrarySearch>
      <Select
        className={styles.filterInput}
        value={filters.sort ?? "title"}
        onChange={(e) =>
          onFilterChange({
            sort: e.target.value as MoviesQueryFilters["sort"],
          })
        }
        aria-label={t("sortLabel")}
      >
        <option value="title">{t("sortTitle")}</option>
        <option value="addedAt">{t("sortAdded")}</option>
        <option value="updatedAt">{t("sortUpdated")}</option>
        <option value="releaseDate">{t("sortRelease")}</option>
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
      <LibraryFilters
        open={open}
        onOpenChange={setOpen}
        label={t("filters")}
        description={t("filtersImmediate")}
        clearLabel={t("clearFilters")}
        doneLabel={t("filtersDone")}
        activeCount={activeCount}
        onClear={onClearFilters}
      >
        <Input
          className={styles.filterInput}
          placeholder={t("filterDirector")}
          value={filters.director ?? ""}
          onChange={(e) => onFilterChange({ director: e.target.value })}
          aria-label={t("filterDirector")}
        />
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
                view: e.target.value as MoviesQueryFilters["view"],
              })
            }
            aria-label={t("watchStateAll")}
          >
            <option value="all">{t("watchStateAll")}</option>
            <option value="continue">{t("watchStateInProgress")}</option>
          </Select>
        )}
      </LibraryFilters>
      {toolbarAction}
    </LibraryToolbar>
  );
}

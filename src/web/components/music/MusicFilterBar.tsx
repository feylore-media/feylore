import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AlbumsQueryFilters } from "../../hooks/music/useAlbumsQuery";
import { Button, Input, Select } from "../primitives";
import {
  LibraryLayoutControl,
  LibrarySearch,
  LibraryToolbar,
} from "../ui/LibraryToolbar";

interface MusicFilterBarProps {
  rawQ: string;
  filters: AlbumsQueryFilters;
  onSearchChange: (q: string) => void;
  onFilterChange: (patch: Partial<AlbumsQueryFilters>) => void;
  onClearFilters: () => void;
  hasActiveFilters: boolean;
  layout: "grid" | "list";
  onLayoutChange: (layout: "grid" | "list") => void;
  selectionMode?: boolean;
  onToggleSelectionMode?: () => void;
  toolbarAction?: ReactNode;
}

export function MusicFilterBar({
  rawQ,
  filters,
  onSearchChange,
  onFilterChange,
  onClearFilters,
  hasActiveFilters,
  layout,
  onLayoutChange,
  selectionMode,
  onToggleSelectionMode,
  toolbarAction,
}: MusicFilterBarProps) {
  const { t } = useTranslation("music");

  return (
    <LibraryToolbar>
      <LibrarySearch>
        <Input
          type="search"
          placeholder={t("searchPlaceholder")}
          value={rawQ}
          onChange={(e) => onSearchChange(e.target.value)}
          aria-label={t("searchPlaceholder")}
        />
      </LibrarySearch>
      <Select
        value={filters.sort ?? "title"}
        onChange={(e) =>
          onFilterChange({
            sort: e.target.value as AlbumsQueryFilters["sort"],
          })
        }
        aria-label={t("sortLabel")}
      >
        <option value="title">{t("sortTitle")}</option>
        <option value="artist">{t("sortArtist")}</option>
        <option value="addedAt">{t("sortAdded")}</option>
        <option value="updatedAt">{t("sortUpdated")}</option>
        <option value="releaseDate">{t("sortRelease")}</option>
      </Select>
      <Select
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
      {hasActiveFilters && (
        <Button type="button" onClick={onClearFilters}>
          {t("clearFilters")}
        </Button>
      )}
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
    </LibraryToolbar>
  );
}

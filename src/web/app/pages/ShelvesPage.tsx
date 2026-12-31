import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import {
  ACTIVE_SHELF_SCOPE_IDS,
  type ShelfScopeId,
} from "@shared/shelf-scopes";
import { SHELF_VISIBILITY_MODES, type ShelfVisibility } from "@shared/shelves";
import { Button, SearchField, Select } from "../../components/primitives";
import { EmptyState, LoadingState } from "../../components/states";
import { useLibraryLayoutPreference } from "../../hooks/useLibraryViewDefaults";
import { useShelves } from "../../hooks/shelves/useShelves";
import { ShelvesList } from "../../components/shelves/ShelvesList";
import {
  LibraryLayoutControl,
  LibrarySearch,
  LibraryToolbar,
} from "../../components/ui/LibraryToolbar";
import styles from "./pages.module.css";

export function ShelvesPage() {
  const { t } = useTranslation(["shelves", "empty"]);
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<ShelfScopeId | "">("");
  const [visibility, setVisibility] = useState<ShelfVisibility | "">("");
  const [capability, setCapability] = useState<
    "all" | "owned" | "rules" | "mirrors"
  >("all");
  const [sort, setSort] = useState<"name" | "updatedAt" | "createdAt">("name");
  const [order, setOrder] = useState<"asc" | "desc">("asc");
  const [layout, setLayout] = useLibraryLayoutPreference("grid");

  const { shelves, loading, error, reload } = useShelves({
    q: q.trim() || undefined,
    scope: scope || undefined,
    visibility: visibility || undefined,
    ownedOnly: capability === "owned" ? true : undefined,
    hasRules: capability === "rules" ? true : undefined,
    mirrorOnly: capability === "mirrors" ? true : undefined,
    sort,
    order,
    limit: 100,
  });

  const hasFilters = Boolean(
    q.trim() || scope || visibility || capability !== "all",
  );

  if (loading) return <LoadingState />;
  if (error) {
    return (
      <p role="alert">
        {t("shelves:loadError")}{" "}
        <Button type="button" onClick={() => void reload()}>
          {t("shelves:retry")}
        </Button>
      </p>
    );
  }

  return (
    <div className={styles.page}>
      <h1>{t("shelves:title")}</h1>
      <LibraryToolbar>
        <LibrarySearch>
          <SearchField
            value={q}
            onChange={setQ}
            label={t("shelves:searchShelves", {
              defaultValue: "Search shelves",
            })}
            clearLabel={t("shelves:clearSearch", { defaultValue: "Clear" })}
          />
        </LibrarySearch>
        <Select
          aria-label={t("shelves:scope")}
          value={scope}
          onChange={(e) => setScope(e.target.value as ShelfScopeId | "")}
        >
          <option value="">
            {t("shelves:allScopes", { defaultValue: "All scopes" })}
          </option>
          {ACTIVE_SHELF_SCOPE_IDS.map((id) => (
            <option key={id} value={id}>
              {t(`shelves:scopes.${id}`)}
            </option>
          ))}
        </Select>
        <Select
          aria-label={t("shelves:visibility")}
          value={visibility}
          onChange={(e) =>
            setVisibility(e.target.value as ShelfVisibility | "")
          }
        >
          <option value="">
            {t("shelves:allVisibility", { defaultValue: "All visibility" })}
          </option>
          {SHELF_VISIBILITY_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {t(`shelves:visibility_${mode}`)}
            </option>
          ))}
        </Select>
        <Select
          aria-label={t("shelves:filterCapability", { defaultValue: "Filter" })}
          value={capability}
          onChange={(e) => setCapability(e.target.value as typeof capability)}
        >
          <option value="all">
            {t("shelves:filterAll", { defaultValue: "All shelves" })}
          </option>
          <option value="owned">
            {t("shelves:filterOwned", { defaultValue: "Owned by me" })}
          </option>
          <option value="rules">
            {t("shelves:filterWithRules", {
              defaultValue: "With membership rules",
            })}
          </option>
          <option value="mirrors">
            {t("shelves:filterMirrors", { defaultValue: "Live mirrors" })}
          </option>
        </Select>
        <Select
          aria-label={t("shelves:sortField")}
          value={`${sort}:${order}`}
          onChange={(e) => {
            const [s, o] = e.target.value.split(":") as [
              typeof sort,
              typeof order,
            ];
            setSort(s);
            setOrder(o);
          }}
        >
          <option value="name:asc">
            {t("shelves:sortNameAsc", { defaultValue: "Name (A–Z)" })}
          </option>
          <option value="name:desc">
            {t("shelves:sortNameDesc", { defaultValue: "Name (Z–A)" })}
          </option>
          <option value="updatedAt:desc">
            {t("shelves:sortUpdatedDesc", { defaultValue: "Recently updated" })}
          </option>
          <option value="createdAt:desc">
            {t("shelves:sortCreatedDesc", { defaultValue: "Recently created" })}
          </option>
        </Select>
        {hasFilters && (
          <Button
            type="button"
            onClick={() => {
              setQ("");
              setScope("");
              setVisibility("");
              setCapability("all");
            }}
          >
            {t("shelves:clearFilters", { defaultValue: "Clear" })}
          </Button>
        )}
        <Link to="/shelves/new">
          <Button variant="primary">{t("shelves:create")}</Button>
        </Link>
        <LibraryLayoutControl
          value={layout}
          onChange={setLayout}
          gridLabel={t("shelves:gridView")}
          listLabel={t("shelves:listView")}
        />
      </LibraryToolbar>

      {shelves.length === 0 ? (
        <EmptyState
          titleKey={hasFilters ? "noResults" : "noShelves"}
          detailKey={hasFilters ? "noResultsDetail" : "noShelvesDetail"}
        />
      ) : (
        <ShelvesList shelves={shelves} layout={layout} />
      )}
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { Tab, TabList, TabPanel, Tabs } from "react-aria-components";
import type { ShelfDetail } from "@shared/shelves";
import type { ShelfWorkSummary } from "@shared/shelves";
import { api } from "../api";
import { EmptyState, LoadingState } from "../../components/states";
import { SortableShelfGrid } from "../../components/shelves/SortableShelfGrid";
import { ShelfDropZone } from "../../components/shelves/ShelfDropPanel";
import { ShelfVisibilityIndicator } from "../../components/shelves/ShelfVisibilityIndicator";
import { ShelfOrdersPanel } from "../components/shelves/ShelfOrdersPanel";
import { ShelfIcon } from "../../components/icons/ShelfIcon";
import { Button } from "../../components/primitives";
import {
  LibraryLayoutControl,
  LibraryToolbar,
} from "../../components/ui/LibraryToolbar";
import pageStyles from "./pages.module.css";

export function ShelfDetailPage({ universe = false }: { universe?: boolean }) {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation(["shelves", "books"]);
  const [detail, setDetail] = useState<ShelfDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState<"items" | "orders">("items");
  const [layout, setLayout] = useState<"grid" | "list">("grid");

  const load = useCallback(() => {
    if (!id) return;
    setLoading(true);
    setError(false);
    void api<{ data: ShelfDetail }>(`/shelves/${id}`)
      .then((r) => setDetail(r.data))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingState />;
  if (
    error ||
    !detail ||
    !id ||
    (universe && detail.shelf.kind !== "universe")
  ) {
    return (
      <EmptyState titleKey="notFound" ns="shelves" detailKey="backToShelves" />
    );
  }

  const hasResolvableItems = detail.items.some(
    (item) =>
      item.book ??
      (item.subjectType === "movie" &&
      item.work != null &&
      "directors" in item.work
        ? item.work
        : null) ??
      (isShelfCardSummary(item.subjectType, item.work) ? item.work : null),
  );
  const unresolvedItemCount = detail.items.filter(
    (item) =>
      !item.book &&
      !(
        item.subjectType === "movie" &&
        item.work != null &&
        "directors" in item.work
      ) &&
      !isShelfCardSummary(item.subjectType, item.work),
  ).length;

  return (
    <ShelfDropZone shelfId={id} className={pageStyles.page}>
      <p>
        <Link to={universe ? "/universes" : "/shelves"}>
          {t(universe ? "shelves:backToUniverses" : "shelves:backToShelves")}
        </Link>
      </p>
      <h1>
        <ShelfIcon
          iconId={detail.shelf.icon}
          identity
          className={pageStyles.titleIcon}
        />
        {detail.shelf.name}
        <ShelfVisibilityIndicator
          visibility={detail.shelf.visibility}
          canEdit={detail.canEdit}
          isOwner={detail.shelf.isOwner}
        />
      </h1>
      {detail.shelf.description && (
        <p className={pageStyles.lead}>{detail.shelf.description}</p>
      )}
      <p className={pageStyles.lead}>
        {universe ? `${t("shelves:collection")} · ` : ""}
        {t("shelves:itemCount", { count: detail.items.length })} ·{" "}
        {t(`shelves:scopes.${detail.shelf.scope}`)}
      </p>
      {detail.canEdit && (
        <p>
          <Link to={`/shelves/${id}/edit`}>
            <Button>{t("shelves:editShelf")}</Button>
          </Link>
        </p>
      )}

      <Tabs
        className={pageStyles.shelfTabs}
        selectedKey={tab}
        onSelectionChange={(key) => setTab(key as "items" | "orders")}
      >
        <TabList
          className={pageStyles.shelfTabList}
          aria-label={t("shelves:shelfContentTabs")}
        >
          <Tab
            id="items"
            className={({ isSelected }) =>
              isSelected ? pageStyles.shelfTabActive : pageStyles.shelfTab
            }
          >
            {t("shelves:shelfItemsTab")}
          </Tab>
          <Tab
            id="orders"
            className={({ isSelected }) =>
              isSelected ? pageStyles.shelfTabActive : pageStyles.shelfTab
            }
          >
            {t("shelves:ordersTitle")}
          </Tab>
        </TabList>
        <TabPanel id="items">
          {!hasResolvableItems ? (
            detail.items.length === 0 ? (
              <EmptyState
                titleKey="emptyShelf"
                detailKey="emptyShelfDetail"
                ns="shelves"
              />
            ) : (
              <p role="status">{t("shelves:unsupportedShelfItems")}</p>
            )
          ) : (
            <>
              <LibraryToolbar>
                <LibraryLayoutControl
                  value={layout}
                  onChange={setLayout}
                  gridLabel={t("shelves:gridView")}
                  listLabel={t("shelves:listView")}
                />
              </LibraryToolbar>
              <SortableShelfGrid
                shelfId={id}
                items={detail.items}
                canEdit={detail.canEdit}
                onChanged={load}
                layout={layout}
              />
              {unresolvedItemCount > 0 && (
                <p role="status">
                  {t("shelves:unsupportedShelfItemsCount", {
                    count: unresolvedItemCount,
                  })}
                </p>
              )}
            </>
          )}
        </TabPanel>
        <TabPanel id="orders">
          <ShelfOrdersPanel shelfId={id} canCreate={detail.canEdit} />
        </TabPanel>
      </Tabs>
    </ShelfDropZone>
  );
}

function isShelfCardSummary(
  subjectType: string,
  work: ShelfDetail["items"][number]["work"],
): work is ShelfWorkSummary {
  return (
    work != null &&
    "subjectType" in work &&
    work.subjectType === subjectType &&
    typeof work.slug === "string" &&
    (subjectType === "audiobook" || subjectType === "album")
  );
}

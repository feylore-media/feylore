import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { ShelfDetail } from "@shared/shelves";
import { api } from "../api";
import { EmptyState, LoadingState } from "../../components/states";
import { SortableShelfGrid } from "../../components/shelves/SortableShelfGrid";
import { ShelfDropZone } from "../../components/shelves/ShelfDropPanel";
import { ShelfVisibilityIndicator } from "../../components/shelves/ShelfVisibilityIndicator";
import { ShelfOrdersPanel } from "../components/shelves/ShelfOrdersPanel";
import { ShelfIcon } from "../../components/icons/ShelfIcon";
import { Button } from "../../components/primitives";
import pageStyles from "./pages.module.css";

export function ShelfDetailPage({ universe = false }: { universe?: boolean }) {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation(["shelves", "books"]);
  const [detail, setDetail] = useState<ShelfDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState<"items" | "orders">("items");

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
    (item) => item.book ?? item.work,
  );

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

      <nav
        className={pageStyles.shelfTabs}
        role="tablist"
        aria-label={t("shelves:shelfContentTabs")}
      >
        {(["items", "orders"] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={
              tab === key ? pageStyles.shelfTabActive : pageStyles.shelfTab
            }
            onClick={() => setTab(key)}
          >
            {t(`shelves:${key === "items" ? "shelfItemsTab" : "ordersTitle"}`)}
          </button>
        ))}
      </nav>

      {tab === "items" ? (
        <div role="tabpanel">
          {!hasResolvableItems ? (
            <EmptyState
              titleKey="emptyShelf"
              detailKey="emptyShelfDetail"
              ns="shelves"
            />
          ) : (
            <SortableShelfGrid
              shelfId={id}
              items={detail.items}
              canEdit={detail.canEdit}
              onChanged={load}
            />
          )}
        </div>
      ) : (
        <div role="tabpanel">
          <ShelfOrdersPanel shelfId={id} canCreate={detail.canEdit} />
        </div>
      )}
    </ShelfDropZone>
  );
}

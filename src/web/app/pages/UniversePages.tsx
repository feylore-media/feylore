import { Link } from "react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Input } from "../../components/primitives";
import { EmptyState, LoadingState } from "../../components/states";
import { useLibraryLayoutPreference } from "../../hooks/useLibraryViewDefaults";
import { ShelvesList } from "../../components/shelves/ShelvesList";
import {
  LibraryLayoutControl,
  LibrarySearch,
  LibraryToolbar,
} from "../../components/ui/LibraryToolbar";
import { useAccountApi } from "../useAccountApi";
import { useAuth } from "../auth-context";
import { accountQueryScope } from "../../query/query-keys";
import type { ShelfPublic } from "@shared/shelves";
import pageStyles from "./pages.module.css";
import { ShelfDetailPage } from "./ShelfDetailPage";

export function UniversesPage() {
  const { t } = useTranslation("shelves");
  const { user, loading: authLoading } = useAuth();
  const api = useAccountApi();
  const [layout, setLayout] = useLibraryLayoutPreference("grid");
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | undefined>();
  const [cursorHistory, setCursorHistory] = useState<Array<string | undefined>>(
    [],
  );
  const account = user ? accountQueryScope(user) : null;
  const query = useQuery({
    queryKey: ["universe-directory", account, search, cursor],
    enabled: !authLoading && !!account,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ limit: "30" });
      if (search.trim()) params.set("q", search.trim());
      if (cursor) params.set("cursor", cursor);
      return api<{ data: { items: ShelfPublic[]; nextCursor: string | null } }>(
        `/universes?${params}`,
        { signal },
      );
    },
  });
  const shelves = query.data?.data.items ?? [];

  if (authLoading || query.isPending) return <LoadingState />;
  if (query.isError) {
    return <p role="alert">{t("universesLoadError")}</p>;
  }

  return (
    <div className={pageStyles.page}>
      <h1>{t("universesTitle")}</h1>
      <p className={pageStyles.lead}>{t("universesLead")}</p>
      <LibraryToolbar>
        <LibrarySearch>
          <Input
            type="search"
            value={search}
            placeholder={t("universeSearch")}
            aria-label={t("universeSearch")}
            onChange={(event) => {
              setSearch(event.target.value);
              setCursor(undefined);
              setCursorHistory([]);
            }}
          />
        </LibrarySearch>
        <Link to="/shelves/new?kind=universe">
          <Button>{t("createUniverse")}</Button>
        </Link>
        <LibraryLayoutControl
          value={layout}
          onChange={setLayout}
          gridLabel={t("gridView")}
          listLabel={t("listView")}
        />
      </LibraryToolbar>
      {shelves.length ? (
        <ShelvesList shelves={shelves} layout={layout} />
      ) : (
        <EmptyState
          titleKey="noUniverses"
          detailKey="noUniversesDetail"
          ns="shelves"
        />
      )}
      <div className={pageStyles.pagination}>
        {cursor && (
          <Button
            onClick={() => {
              setCursor(cursorHistory.at(-1));
              setCursorHistory((history) => history.slice(0, -1));
            }}
          >
            {t("previousPage")}
          </Button>
        )}
        {query.data?.data.nextCursor && (
          <Button
            onClick={() => {
              setCursorHistory((history) => [...history, cursor]);
              setCursor(query.data!.data.nextCursor ?? undefined);
            }}
          >
            {t("nextPage")}
          </Button>
        )}
      </div>
    </div>
  );
}

export function UniverseDetailPage() {
  return <ShelfDetailPage universe />;
}

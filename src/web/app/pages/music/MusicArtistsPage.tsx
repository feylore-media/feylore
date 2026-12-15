import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { ArtistPublic } from "@shared/music";
import { artistPath } from "../../../routes/paths";
import { Button, Input, Select } from "../../../components/primitives";
import {
  LibraryLayoutControl,
  LibrarySearch,
  LibraryToolbar,
} from "../../../components/ui/LibraryToolbar";
import { useArtistsQuery } from "../../../hooks/music/useArtistsQuery";
import { useArtistPeopleQuery } from "../../../hooks/music/useArtistPeopleQuery";
import { VirtualizedList } from "../../../components/ui/VirtualizedList";
import { PeopleEntityCollection } from "../../../components/people/PeopleEntityCollection";
import { PeoplePagination } from "../../../components/people/PeoplePagination";
import { useDebouncedValue } from "../../../hooks/books/useDebouncedSearchParam";
import styles from "../../../components/music/music.module.css";

export function MusicArtistsPage() {
  const { t } = useTranslation("music");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"name" | "addedAt">("name");
  const [order, setOrder] = useState<"asc" | "desc">("asc");
  const [layout, setLayout] = useState<"grid" | "list">("list");
  const [creatorPage, setCreatorPage] = useState(1);
  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const {
    artists,
    isPending,
    isError,
    error,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    refetch,
  } = useArtistsQuery({ q: debouncedSearch, sort, order });
  const creatorQuery = useArtistPeopleQuery({
    q: debouncedSearch,
    page: creatorPage,
    order,
    enabled: layout === "grid",
  });

  const grouped = useMemo(() => {
    const map = new Map<string, ArtistPublic[]>();
    for (const artist of artists) {
      const letter = artist.name.charAt(0).toUpperCase() || "#";
      const key = /[A-Z]/.test(letter) ? letter : "#";
      const list = map.get(key) ?? [];
      list.push(artist);
      map.set(key, list);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [artists]);

  return (
    <div>
      <h1 className={styles.pageTitle}>{t("artists")}</h1>
      <p className={styles.artistPeopleLink}>
        <Link to="/music/artists/people">Browse artists with photos →</Link>
      </p>
      <LibraryToolbar>
        <LibrarySearch>
          <Input
            type="search"
            placeholder={t("searchArtists")}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setCreatorPage(1);
            }}
            aria-label={t("searchArtists")}
          />
        </LibrarySearch>
        <Select
          aria-label={t("sortLabel")}
          value={sort}
          onChange={(event) => {
            setSort(event.target.value as typeof sort);
            setCreatorPage(1);
          }}
        >
          <option value="name">{t("sortTitle")}</option>
          {layout === "list" && (
            <option value="addedAt">{t("sortAdded")}</option>
          )}
        </Select>
        <Select
          aria-label={t("orderLabel")}
          value={order}
          onChange={(event) => {
            setOrder(event.target.value as typeof order);
            setCreatorPage(1);
          }}
        >
          <option value="asc">{t("orderAsc")}</option>
          <option value="desc">{t("orderDesc")}</option>
        </Select>
        <LibraryLayoutControl
          value={layout}
          onChange={(next) => {
            setLayout(next);
            if (next === "grid") setSort("name");
            setCreatorPage(1);
          }}
          gridLabel={t("gridView")}
          listLabel={t("listView")}
        />
      </LibraryToolbar>
      {(layout === "list" ? isError : creatorQuery.isError) && (
        <div className={styles.errorBanner} role="alert">
          <span>
            {(layout === "list" ? error : creatorQuery.error) instanceof Error
              ? (layout === "list" ? error : creatorQuery.error)?.message
              : t("loadError")}
          </span>
          <Button
            type="button"
            onClick={() =>
              void (layout === "list" ? refetch() : creatorQuery.refetch())
            }
          >
            {t("retry")}
          </Button>
        </div>
      )}
      {(layout === "list" ? isPending : creatorQuery.isPending) ? (
        <p className={styles.cardMeta}>{t("loading")}</p>
      ) : layout === "list" && artists.length === 0 ? (
        <p className={styles.cardMeta}>{t("noArtists")}</p>
      ) : layout === "grid" ? (
        <PeopleEntityCollection
          items={creatorQuery.data?.items ?? []}
          layout="grid"
        />
      ) : sort === "name" && order === "asc" && artists.length <= 100 ? (
        grouped.map(([letter, names]) => (
          <section key={letter} className={styles.artistGroup}>
            <h2 className={styles.artistGroupLetter}>{letter}</h2>
            <ul className={styles.artistList}>
              {names.map((artist) => (
                <li key={artist.id}>
                  <Link
                    to={artistPath(artist.slug)}
                    className={styles.artistLink}
                  >
                    {artist.name}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))
      ) : (
        <VirtualizedList
          items={artists}
          label={t("artists")}
          className={styles.artistVirtualList}
          resetKey={`${debouncedSearch}:${sort}:${order}`}
          estimateSize={44}
          renderItem={(artist, _index, layout) => (
            <li
              key={artist.id}
              ref={layout.measureRef}
              data-index={layout.index}
              data-virtual-index={layout.index}
              style={layout.style}
            >
              <Link to={artistPath(artist.slug)} className={styles.artistLink}>
                {artist.name}
              </Link>
            </li>
          )}
        />
      )}
      {layout === "grid" && creatorQuery.data && (
        <PeoplePagination
          page={creatorQuery.data.pagination.page}
          totalPages={creatorQuery.data.pagination.totalPages}
          onPageChange={setCreatorPage}
        />
      )}
      {layout === "list" && hasNextPage && (
        <div className={styles.loadMore}>
          <Button
            type="button"
            disabled={isFetchingNextPage}
            onClick={() => void fetchNextPage()}
          >
            {isFetchingNextPage ? t("loadingMore") : t("loadMore")}
          </Button>
        </div>
      )}
    </div>
  );
}

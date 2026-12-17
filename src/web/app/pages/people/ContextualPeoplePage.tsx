import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { PeopleEntityCollection } from "../../../components/people/PeopleEntityCollection";
import { PeopleAlphabetNav } from "../../../components/people/PeopleAlphabetNav";
import { PeoplePagination } from "../../../components/people/PeoplePagination";
import {
  LibraryLayoutControl,
  LibraryToolbar,
} from "../../../components/ui/LibraryToolbar";
import { LoadingState } from "../../../components/states";
import { Notice } from "../../../components/ui";
import { usePeopleList } from "../../hooks/usePeopleList";
import styles from "../../../components/people/people.module.css";

interface Props {
  endpoint: string;
  title: string;
}

export function ContextualPeoplePage({ endpoint, title }: Props) {
  const { t } = useTranslation("people");
  const [searchParams, setSearchParams] = useSearchParams();
  const layout: "grid" | "list" =
    searchParams.get("layout") === "list" ? "list" : "grid";
  const initialPage = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);
  const initialLetter = searchParams.get("letter") || undefined;

  const { data, loading, error, query, setPage, setLetter } = usePeopleList(
    endpoint,
    { page: initialPage, size: 42, sort: "az", letter: initialLetter },
  );

  useEffect(() => {
    if (
      data &&
      data.pagination.totalPages > 0 &&
      query.page > data.pagination.totalPages
    ) {
      setPage(data.pagination.totalPages);
    }
  }, [data, query.page, setPage]);

  function updateLayout(next: "grid" | "list") {
    const params = new URLSearchParams(searchParams);
    if (next === "list") params.set("layout", "list");
    else params.delete("layout");
    setSearchParams(params, { replace: true });
  }

  function handlePageChange(nextPage: number) {
    setPage(nextPage);
    const params = new URLSearchParams(searchParams);
    if (nextPage > 1) params.set("page", String(nextPage));
    else params.delete("page");
    setSearchParams(params, { replace: true });
  }

  function handleLetterSelect(letter: string | undefined) {
    setLetter(letter);
    const params = new URLSearchParams(searchParams);
    if (letter) params.set("letter", letter);
    else params.delete("letter");
    params.delete("page");
    setSearchParams(params, { replace: true });
  }

  return (
    <div>
      <h1 className={styles.pageTitle}>{title}</h1>

      <LibraryToolbar>
        <LibraryLayoutControl
          value={layout}
          onChange={updateLayout}
          gridLabel={t("gridView")}
          listLabel={t("listView")}
        />
      </LibraryToolbar>

      {error && <Notice tone="danger">{error}</Notice>}

      {data && (
        <>
          <PeopleAlphabetNav
            activeLetter={query.letter}
            availableLetters={data.availableLetters}
            onSelect={handleLetterSelect}
          />

          {loading ? (
            <LoadingState />
          ) : (
            <PeopleEntityCollection items={data.items} layout={layout} />
          )}

          <PeoplePagination
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={handlePageChange}
          />
        </>
      )}
    </div>
  );
}

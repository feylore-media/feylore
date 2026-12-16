import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PeopleEntityCollection } from "../../../components/people/PeopleEntityCollection";
import { PeopleAlphabetNav } from "../../../components/people/PeopleAlphabetNav";
import { PeoplePagination } from "../../../components/people/PeoplePagination";
import {
  LibraryLayoutControl,
  LibraryToolbar,
} from "../../../components/ui/LibraryToolbar";
import { usePeopleList } from "../../hooks/usePeopleList";
import styles from "../../../components/people/people.module.css";

interface Props {
  endpoint: string;
  title: string;
}

export function ContextualPeoplePage({ endpoint, title }: Props) {
  const { t } = useTranslation("people");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const { data, loading, error, query, setPage, setLetter } = usePeopleList(
    endpoint,
    { page: 1, size: 42, sort: "az" },
  );

  return (
    <div>
      <h1 className={styles.pageTitle}>{title}</h1>

      <LibraryToolbar>
        <LibraryLayoutControl
          value={layout}
          onChange={setLayout}
          gridLabel={t("gridView")}
          listLabel={t("listView")}
        />
      </LibraryToolbar>

      {error && <p className={styles.empty}>{error}</p>}

      {data && (
        <>
          <PeopleAlphabetNav
            activeLetter={query.letter}
            availableLetters={data.availableLetters}
            onSelect={setLetter}
          />

          {loading ? (
            <p className={styles.loading}>Loading…</p>
          ) : (
            <PeopleEntityCollection items={data.items} layout={layout} />
          )}

          <PeoplePagination
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}

import type { HomeLibraryItem } from "@shared/home";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { BookCover } from "../books/BookCover";
import { BookCard } from "../books/BookCard";
import { AudiobookCard } from "../audiobooks/AudiobookCard";
import { MovieCard } from "../movies/MovieCard";
import { ShowCard } from "../tv/ShowCard";
import styles from "./home.module.css";

interface HomeLibraryCardProps {
  entry: HomeLibraryItem;
}

export function HomeLibraryCard({ entry }: HomeLibraryCardProps) {
  const { t } = useTranslation("comics");
  if (entry.domain === "book") {
    return <BookCard book={entry.item} />;
  }
  if (entry.domain === "audiobook") {
    return <AudiobookCard audiobook={entry.item} />;
  }
  if (entry.domain === "movie") {
    return <MovieCard movie={entry.item} />;
  }
  if (entry.domain === "show") return <ShowCard show={entry.item} />;
  return (
    <article className={styles.comicHomeCard}>
      <Link
        to={`/comics/${entry.item.slug}`}
        className={styles.comicHomeCardLink}
      >
        <BookCover
          coverFileId={entry.item.coverFileId}
          title={entry.item.title}
        />
        <strong>{entry.item.title}</strong>
        {entry.item.issueNumberText ? (
          <span>
            {t("issueNumberLabel", { number: entry.item.issueNumberText })}
          </span>
        ) : null}
      </Link>
    </article>
  );
}

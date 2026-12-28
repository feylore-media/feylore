import type { BookListItem } from "@shared/books";
import type { AudiobookListItem } from "@shared/audiobooks";
import type { HomeContinueWatchingItem, HomeLibraryItem } from "@shared/home";
import type { HomeContinueReadingItem } from "@shared/home";
import type { ComicListItem } from "@shared/comics";
import { Link } from "react-router";
import { BookCover } from "../books/BookCover";
import { BookCard } from "../books/BookCard";
import { AudiobookCard } from "../audiobooks/AudiobookCard";
import { MovieCard } from "../movies/MovieCard";
import { TvContinueCard } from "../tv/TvContinueCard";
import { ShelfRow } from "./ShelfRow";
import { HomeLibraryCard } from "./HomeLibraryCard";
import { useTranslation } from "react-i18next";
import styles from "./home.module.css";

type ContinueEntry =
  | { kind: "book"; item: BookListItem }
  | { kind: "comic"; item: ComicListItem }
  | { kind: "audiobook"; item: AudiobookListItem }
  | { kind: "watching"; item: HomeContinueWatchingItem };

export function HomeContinueSection({
  reading,
  listening,
  watching,
}: {
  reading: HomeContinueReadingItem[];
  listening: AudiobookListItem[];
  watching: HomeContinueWatchingItem[];
}) {
  const { t } = useTranslation("home");
  const groups: ContinueEntry[][] = [
    reading.map((entry) =>
      entry.kind === "book"
        ? { kind: "book" as const, item: entry.item }
        : { kind: "comic" as const, item: entry.item },
    ),
    listening.map((item) => ({ kind: "audiobook", item })),
    watching.map((item) => ({ kind: "watching", item })),
  ];
  const entries: ContinueEntry[] = [];
  for (
    let index = 0;
    groups.some((group) => index < group.length);
    index += 1
  ) {
    for (const group of groups) {
      const entry = group[index];
      if (entry) entries.push(entry);
    }
  }
  return (
    <ShelfRow title={t("continue")}>
      {entries.map((entry, index) => {
        if (entry.kind === "book")
          return <BookCard key={`book-${entry.item.id}`} book={entry.item} />;
        if (entry.kind === "comic")
          return (
            <ComicContinueCard
              key={`comic-${entry.item.id}`}
              comic={entry.item}
            />
          );
        if (entry.kind === "audiobook")
          return (
            <AudiobookCard
              key={`audiobook-${entry.item.id}`}
              audiobook={entry.item}
            />
          );
        return entry.item.kind === "movie" ? (
          <MovieCard
            key={`movie-${entry.item.item.id}-${index}`}
            movie={entry.item.item}
          />
        ) : (
          <TvContinueCard
            key={`episode-${entry.item.item.episodeId}`}
            item={entry.item.item}
          />
        );
      })}
    </ShelfRow>
  );
}

interface HomeContinueReadingProps {
  items: HomeContinueReadingItem[];
  title: string;
  seeAllHref: string;
  seeAllLabel: string;
}

export function HomeContinueReading({
  items,
  title,
  seeAllHref,
  seeAllLabel,
}: HomeContinueReadingProps) {
  if (items.length === 0) return null;
  return (
    <ShelfRow title={title} seeAllHref={seeAllHref} seeAllLabel={seeAllLabel}>
      {items.map((entry) =>
        entry.kind === "book" ? (
          <BookCard key={entry.item.id} book={entry.item} />
        ) : (
          <ComicContinueCard key={entry.item.id} comic={entry.item} />
        ),
      )}
    </ShelfRow>
  );
}

function ComicContinueCard({ comic }: { comic: ComicListItem }) {
  const { t } = useTranslation("home");
  const href = comic.readingState?.digital
    ? `/read/comic/${encodeURIComponent(comic.slug)}`
    : `/comics/${encodeURIComponent(comic.slug)}`;
  return (
    <Link
      className={styles.comicContinueCard}
      to={href}
      aria-label={t("continueComic", { title: comic.title })}
    >
      <BookCover coverFileId={comic.coverFileId} title={comic.title} />
      <span className={styles.comicContinueTitle}>{comic.title}</span>
      {comic.issueNumberText ? (
        <span className={styles.comicContinueMeta}>
          #{comic.issueNumberText}
        </span>
      ) : null}
    </Link>
  );
}

interface HomeContinueListeningProps {
  items: AudiobookListItem[];
  title: string;
  seeAllHref: string;
  seeAllLabel: string;
}

export function HomeContinueListening({
  items,
  title,
  seeAllHref,
  seeAllLabel,
}: HomeContinueListeningProps) {
  if (items.length === 0) return null;
  return (
    <ShelfRow title={title} seeAllHref={seeAllHref} seeAllLabel={seeAllLabel}>
      {items.map((audiobook) => (
        <AudiobookCard key={audiobook.id} audiobook={audiobook} />
      ))}
    </ShelfRow>
  );
}

interface HomeContinueWatchingProps {
  items: HomeContinueWatchingItem[];
  title: string;
  seeAllHref: string;
  seeAllLabel: string;
}

export function HomeContinueWatching({
  items,
  title,
  seeAllHref,
  seeAllLabel,
}: HomeContinueWatchingProps) {
  if (items.length === 0) return null;
  return (
    <ShelfRow title={title} seeAllHref={seeAllHref} seeAllLabel={seeAllLabel}>
      {items.map((entry) =>
        entry.kind === "movie" ? (
          <MovieCard key={`movie-${entry.item.id}`} movie={entry.item} />
        ) : (
          <TvContinueCard
            key={`tv-${entry.item.episodeId}`}
            item={entry.item}
          />
        ),
      )}
    </ShelfRow>
  );
}

interface HomeLibraryRailProps {
  items: HomeLibraryItem[];
  title: string;
  seeAllHref: string;
  seeAllLabel: string;
}

export function HomeLibraryRail({
  items,
  title,
  seeAllHref,
  seeAllLabel,
}: HomeLibraryRailProps) {
  if (items.length === 0) return null;
  return (
    <ShelfRow title={title} seeAllHref={seeAllHref} seeAllLabel={seeAllLabel}>
      {items.map((entry) => (
        <HomeLibraryCard
          key={`${entry.domain}-${entry.item.id}`}
          entry={entry}
        />
      ))}
    </ShelfRow>
  );
}

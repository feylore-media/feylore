import type { BookListItem } from "@shared/books";
import type { AudiobookListItem } from "@shared/audiobooks";
import type { HomeContinueWatchingItem, HomeLibraryItem } from "@shared/home";
import { BookCard } from "../books/BookCard";
import { AudiobookCard } from "../audiobooks/AudiobookCard";
import { MovieCard } from "../movies/MovieCard";
import { TvContinueCard } from "../tv/TvContinueCard";
import { ShelfRow } from "./ShelfRow";
import { HomeLibraryCard } from "./HomeLibraryCard";
import { useTranslation } from "react-i18next";

type ContinueEntry =
  | { kind: "book"; item: BookListItem }
  | { kind: "audiobook"; item: AudiobookListItem }
  | { kind: "watching"; item: HomeContinueWatchingItem };

export function HomeContinueSection({
  reading,
  listening,
  watching,
}: {
  reading: BookListItem[];
  listening: AudiobookListItem[];
  watching: HomeContinueWatchingItem[];
}) {
  const { t } = useTranslation("home");
  const groups: ContinueEntry[][] = [
    reading.map((item) => ({ kind: "book", item })),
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
  items: BookListItem[];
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
      {items.map((book) => (
        <BookCard key={book.id} book={book} />
      ))}
    </ShelfRow>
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

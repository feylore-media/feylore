import type { HomeLibraryItem } from "@shared/home";
import { BookCard } from "../books/BookCard";
import { AudiobookCard } from "../audiobooks/AudiobookCard";
import { MovieCard } from "../movies/MovieCard";
import { ShowCard } from "../tv/ShowCard";

interface HomeLibraryCardProps {
  entry: HomeLibraryItem;
}

export function HomeLibraryCard({ entry }: HomeLibraryCardProps) {
  if (entry.domain === "book") {
    return <BookCard book={entry.item} />;
  }
  if (entry.domain === "audiobook") {
    return <AudiobookCard audiobook={entry.item} />;
  }
  if (entry.domain === "movie") {
    return <MovieCard movie={entry.item} />;
  }
  return <ShowCard show={entry.item} />;
}

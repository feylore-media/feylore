import type { BooksQueryFilters } from "../../hooks/books/useBooksQuery";
import type { MoviesQueryFilters } from "../../hooks/movies/useMoviesQuery";
import type { AudiobooksQueryFilters } from "../../hooks/audiobooks/useAudiobooksQuery";
import type { AlbumsQueryFilters } from "../../hooks/music/useAlbumsQuery";
import type { TvShowsQueryFilters } from "../../hooks/tv/useTvShows";
import type { ShelfExpression } from "@shared/shelf-expression";
import type { ShelfSortLevel } from "@shared/shelf-sort";

type Rule = Extract<ShelfExpression, { type: "rule" }>;
const rule = (
  field: string,
  operator: Rule["operator"],
  value: unknown,
): Rule => ({
  type: "rule",
  field,
  operator,
  value,
});

function expression(rules: ShelfExpression[]): ShelfExpression {
  return {
    type: "group",
    operator: "and",
    children: rules.length ? rules : [rule("inLibrary", "eq", true)],
  };
}

export function booksViewFilter(filters: BooksQueryFilters): ShelfExpression {
  const rules: ShelfExpression[] = [];
  if (filters.series) rules.push(rule("bookSeriesId", "eq", filters.series));
  if (filters.author) rules.push(rule("creator", "contains", filters.author));
  if (filters.genre) rules.push(rule("genre", "contains", filters.genre));
  if (filters.favorite !== undefined)
    rules.push(rule("favorite", "eq", filters.favorite));
  if (filters.view === "continue") {
    rules.push(rule("status", "eq", "in_progress"));
  } else if (filters.readingStatus === "to_read") {
    rules.push(rule("status", "eq", "unread"));
  } else if (
    filters.readingStatus === "reading" ||
    filters.readingStatus === "paused"
  ) {
    rules.push(rule("status", "eq", "in_progress"));
  } else if (filters.readingStatus === "finished") {
    rules.push(rule("status", "eq", "completed"));
  }
  if (filters.availability)
    rules.push(rule("availability", "eq", filters.availability));
  if (filters.physicalFormat)
    rules.push(rule("physicalFormat", "contains", filters.physicalFormat));
  if (filters.physicalLocation)
    rules.push(rule("physicalLocation", "contains", filters.physicalLocation));
  if (filters.onLoan !== undefined)
    rules.push(rule("onLoan", "eq", filters.onLoan));
  if (filters.signed !== undefined)
    rules.push(rule("signed", "eq", filters.signed));
  return expression(rules);
}

export function booksViewSort(filters: BooksQueryFilters): ShelfSortLevel[] {
  return [
    {
      field:
        filters.view === "recent"
          ? "addedAt"
          : filters.sort === "author"
            ? "creator"
            : (filters.sort ?? "title"),
      order: filters.view === "recent" ? "desc" : (filters.order ?? "asc"),
    },
  ];
}

export function booksUnsupportedFilters(filters: BooksQueryFilters): string[] {
  const unsupported: string[] = [];
  if (filters.q?.trim()) unsupported.push("Search query");
  if (
    filters.readingStatus &&
    !["to_read", "reading", "paused", "finished"].includes(
      filters.readingStatus,
    )
  ) {
    unsupported.push(`Reading status (${filters.readingStatus})`);
  }
  return unsupported;
}

export function moviesViewFilter(filters: MoviesQueryFilters): ShelfExpression {
  const rules: ShelfExpression[] = [];
  if (filters.director)
    rules.push(rule("creator", "contains", filters.director));
  if (filters.genre) rules.push(rule("genre", "contains", filters.genre));
  if (filters.collection && isMovieCollectionId(filters.collection))
    rules.push(rule("movieCollectionId", "eq", filters.collection));
  if (filters.favorite !== undefined)
    rules.push(rule("favorite", "eq", filters.favorite));
  if (filters.view === "continue")
    rules.push(rule("status", "eq", "in_progress"));
  return expression(rules);
}

export function isMovieCollectionId(value: string | undefined): boolean {
  return value !== undefined && /^[a-z0-9]{6}$/.test(value);
}

export function moviesViewSort(filters: MoviesQueryFilters): ShelfSortLevel[] {
  return [
    {
      field: filters.view === "recent" ? "addedAt" : (filters.sort ?? "title"),
      order: filters.view === "recent" ? "desc" : (filters.order ?? "asc"),
    },
  ];
}

export function moviesUnsupportedFilters(
  filters: MoviesQueryFilters,
): string[] {
  const unsupported: string[] = [];
  if (filters.q?.trim()) unsupported.push("Search query");
  return unsupported;
}

const UUID_REGEX = /^[0-9a-f-]{36}$/i;

export function audiobooksViewFilter(
  filters: AudiobooksQueryFilters,
): ShelfExpression {
  const rules: ShelfExpression[] = [];
  if (filters.series) {
    if (UUID_REGEX.test(filters.series)) {
      rules.push(rule("audiobookSeriesId", "eq", filters.series));
    } else {
      rules.push(rule("collection", "contains", filters.series));
    }
  }
  if (filters.author) rules.push(rule("creator", "contains", filters.author));
  if (filters.genre) rules.push(rule("genre", "contains", filters.genre));
  if (filters.favorite !== undefined)
    rules.push(rule("favorite", "eq", filters.favorite));
  if (filters.view === "continue")
    rules.push(rule("status", "eq", "in_progress"));
  return expression(rules);
}

export function audiobooksViewSort(
  filters: AudiobooksQueryFilters,
): ShelfSortLevel[] {
  return [
    {
      field:
        filters.view === "recent"
          ? "addedAt"
          : filters.sort === "author"
            ? "creator"
            : (filters.sort ?? "title"),
      order: filters.view === "recent" ? "desc" : (filters.order ?? "asc"),
    },
  ];
}

export function audiobooksUnsupportedFilters(
  filters: AudiobooksQueryFilters,
): string[] {
  const unsupported: string[] = [];
  if (filters.q?.trim()) unsupported.push("Search query");
  if (filters.narrator?.trim()) unsupported.push("Narrator filter");
  return unsupported;
}

export function albumsViewFilter(
  filters: AlbumsQueryFilters,
): ShelfExpression {
  const rules: ShelfExpression[] = [];
  if (filters.artist) rules.push(rule("creator", "contains", filters.artist));
  if (filters.genre) rules.push(rule("genre", "contains", filters.genre));
  if (filters.favorite !== undefined)
    rules.push(rule("favorite", "eq", filters.favorite));
  return expression(rules);
}

export function albumsViewSort(filters: AlbumsQueryFilters): ShelfSortLevel[] {
  return [
    {
      field:
        filters.view === "recent"
          ? "addedAt"
          : filters.sort === "artist"
            ? "creator"
            : (filters.sort ?? "title"),
      order: filters.view === "recent" ? "desc" : (filters.order ?? "asc"),
    },
  ];
}

export function albumsUnsupportedFilters(
  filters: AlbumsQueryFilters,
): string[] {
  const unsupported: string[] = [];
  if (filters.q?.trim()) unsupported.push("Search query");
  if (filters.releaseType?.trim()) unsupported.push("Release type");
  return unsupported;
}

export function tvViewFilter(filters: TvShowsQueryFilters): ShelfExpression {
  const rules: ShelfExpression[] = [];
  if (filters.genre) rules.push(rule("genre", "contains", filters.genre));
  if (filters.favorite !== undefined)
    rules.push(rule("favorite", "eq", filters.favorite));
  if (filters.view === "continue")
    rules.push(rule("status", "eq", "in_progress"));
  return expression(rules);
}

export function tvViewSort(filters: TvShowsQueryFilters): ShelfSortLevel[] {
  return [
    {
      field:
        filters.view === "recent"
          ? "addedAt"
          : filters.sort === "premiereDate"
            ? "releaseDate"
            : (filters.sort ?? "title"),
      order: filters.view === "recent" ? "desc" : (filters.order ?? "asc"),
    },
  ];
}

export function tvUnsupportedFilters(filters: TvShowsQueryFilters): string[] {
  const unsupported: string[] = [];
  if (filters.q?.trim()) unsupported.push("Search query");
  return unsupported;
}

export function comicsViewFilter(filters: {
  view?: "continue";
  readingStatus?: "all" | "unread" | "read";
}): ShelfExpression {
  const rules: ShelfExpression[] = [];
  if (filters.view === "continue") {
    rules.push(rule("status", "eq", "in_progress"));
  } else if (filters.readingStatus === "unread") {
    rules.push(rule("status", "eq", "unread"));
  } else if (filters.readingStatus === "read") {
    rules.push(rule("status", "eq", "completed"));
  }
  return expression(rules);
}

export function comicsViewSort(): ShelfSortLevel[] {
  return [{ field: "title", order: "asc" }];
}

export function comicsUnsupportedFilters(filters: {
  q?: string;
}): string[] {
  const unsupported: string[] = [];
  if (filters.q?.trim()) unsupported.push("Search query");
  return unsupported;
}

export function podcastsViewFilter(): ShelfExpression {
  return expression([]);
}

export function podcastsViewSort(): ShelfSortLevel[] {
  return [{ field: "title", order: "asc" }];
}

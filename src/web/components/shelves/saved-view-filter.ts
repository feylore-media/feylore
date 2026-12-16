import type { BooksQueryFilters } from "../../hooks/books/useBooksQuery";
import type { MoviesQueryFilters } from "../../hooks/movies/useMoviesQuery";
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
  if (filters.q) rules.push(rule("title", "contains", filters.q));
  if (filters.author) rules.push(rule("creator", "contains", filters.author));
  if (filters.genre) rules.push(rule("genre", "contains", filters.genre));
  if (filters.favorite !== undefined)
    rules.push(rule("favorite", "eq", filters.favorite));
  if (filters.view === "continue")
    rules.push(rule("status", "eq", "in_progress"));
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

export function moviesViewFilter(filters: MoviesQueryFilters): ShelfExpression {
  const rules: ShelfExpression[] = [];
  if (filters.q) rules.push(rule("title", "contains", filters.q));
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

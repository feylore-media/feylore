import { describe, expect, it } from "vitest";
import { accountQueryScope, queryKeys } from "../../src/web/query/query-keys";
import { createFeyloreQueryClient } from "../../src/web/query/query-client";
import { getNextPageCursor } from "../../src/web/query/pagination";
import { shouldVirtualizeCollection } from "../../src/web/components/ui/virtualization";
import type { User } from "../../src/web/app/api";

const account = (id: string, permissions: string[]): User =>
  ({ id, permissions }) as User;

describe("server-state account isolation", () => {
  it("separates users and permission contexts while normalizing permission order", () => {
    const first = accountQueryScope(
      account("a", ["music:read", "files:stream"]),
    );
    const reordered = accountQueryScope(
      account("a", ["files:stream", "music:read"]),
    );
    const reduced = accountQueryScope(account("a", ["music:read"]));
    const other = accountQueryScope(
      account("b", ["music:read", "files:stream"]),
    );

    expect(queryKeys.music.artists(first, { q: "x" })).toEqual(
      queryKeys.music.artists(reordered, { q: "x" }),
    );
    expect(queryKeys.music.artists(first, { q: "x" })).not.toEqual(
      queryKeys.music.artists(reduced, { q: "x" }),
    );
    expect(queryKeys.music.artists(first, { q: "x" })).not.toEqual(
      queryKeys.music.artists(other, { q: "x" }),
    );
  });

  it("scopes Books and Audiobooks collection keys to account, permissions and filters", () => {
    const first = accountQueryScope(account("a", ["books:read"]));
    const other = accountQueryScope(account("b", ["books:read"]));
    const filters = { q: "Dune", order: "asc" };

    const bookList = queryKeys.books.list(first, filters);
    const audiobookList = queryKeys.audiobooks.list(first, filters);
    expect(bookList).not.toEqual(queryKeys.books.list(other, filters));
    expect(bookList).not.toEqual(
      queryKeys.books.list(first, { ...filters, order: "desc" }),
    );
    expect(bookList).not.toEqual(audiobookList);
    expect(bookList.slice(0, queryKeys.books.listRoot(first).length)).toEqual(
      queryKeys.books.listRoot(first),
    );
  });

  it("scopes Movie and TV collection keys to account, permission and filters", () => {
    const first = accountQueryScope(account("a", ["movies:read"]));
    const other = accountQueryScope(account("b", ["movies:read"]));
    const filters = { q: "Arrival", order: "asc" };

    expect(queryKeys.movies.list(first, filters)).not.toEqual(
      queryKeys.movies.list(other, filters),
    );
    expect(queryKeys.movies.list(first, filters)).not.toEqual(
      queryKeys.movies.list(first, { ...filters, order: "desc" }),
    );
    expect(queryKeys.tv.shows(first, filters)).not.toEqual(
      queryKeys.tv.shows(other, filters),
    );
    expect(queryKeys.movies.list(first, filters)).not.toEqual(
      queryKeys.tv.shows(first, filters),
    );
  });

  it("invalidates only the scoped Books collection after a Books mutation", async () => {
    const client = createFeyloreQueryClient();
    const scope = accountQueryScope(account("a", ["books:write"]));
    const otherScope = accountQueryScope(account("b", ["books:write"]));
    const booksKey = queryKeys.books.list(scope, { view: "all" });
    const otherBooksKey = queryKeys.books.list(otherScope, { view: "all" });
    const audiobooksKey = queryKeys.audiobooks.list(scope, { view: "all" });
    client.setQueryData(booksKey, ["book"]);
    client.setQueryData(otherBooksKey, ["other-book"]);
    client.setQueryData(audiobooksKey, ["audiobook"]);

    await client.invalidateQueries({
      queryKey: queryKeys.books.listRoot(scope),
    });

    expect(client.getQueryState(booksKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(otherBooksKey)?.isInvalidated).toBe(false);
    expect(client.getQueryState(audiobooksKey)?.isInvalidated).toBe(false);
    client.clear();
  });

  it("invalidates only the scoped Movie collection after a Movie mutation", async () => {
    const client = createFeyloreQueryClient();
    const scope = accountQueryScope(account("a", ["movies:write"]));
    const otherScope = accountQueryScope(account("b", ["movies:write"]));
    const movieKey = queryKeys.movies.list(scope, { view: "all" });
    const otherMovieKey = queryKeys.movies.list(otherScope, { view: "all" });
    const tvKey = queryKeys.tv.shows(scope, { view: "all" });
    client.setQueryData(movieKey, ["movie"]);
    client.setQueryData(otherMovieKey, ["other-movie"]);
    client.setQueryData(tvKey, ["show"]);

    await client.invalidateQueries({
      queryKey: queryKeys.movies.listRoot(scope),
    });

    expect(client.getQueryState(movieKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(otherMovieKey)?.isInvalidated).toBe(false);
    expect(client.getQueryState(tvKey)?.isInvalidated).toBe(false);
    client.clear();
  });

  it("uses the API cursor contract and stops at the final page", () => {
    expect(getNextPageCursor({ page: { nextCursor: "50" } })).toBe("50");
    expect(getNextPageCursor({ page: { nextCursor: null } })).toBeUndefined();
    expect(getNextPageCursor({ page: {} })).toBeUndefined();
  });

  it("crosses the shared virtualization threshold only above 100 items", () => {
    expect(shouldVirtualizeCollection(100)).toBe(false);
    expect(shouldVirtualizeCollection(101)).toBe(true);
    expect(shouldVirtualizeCollection(20, 20)).toBe(false);
    expect(shouldVirtualizeCollection(21, 20)).toBe(true);
  });

  it("uses bounded cache retention and does not retry client errors", async () => {
    const client = createFeyloreQueryClient();
    expect(client.getDefaultOptions().queries?.gcTime).toBe(5 * 60_000);

    let calls = 0;
    await expect(
      client.fetchQuery({
        queryKey: ["expected-client-error"],
        queryFn: async () => {
          calls++;
          throw Object.assign(new Error("unauthorized"), { status: 401 });
        },
      }),
    ).rejects.toThrow("unauthorized");
    expect(calls).toBe(1);
    client.clear();
  });
});

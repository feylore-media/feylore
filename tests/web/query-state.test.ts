import { describe, expect, it } from "vitest";
import { accountQueryScope, queryKeys } from "../../src/web/query/query-keys";
import { createFeyloreQueryClient } from "../../src/web/query/query-client";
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

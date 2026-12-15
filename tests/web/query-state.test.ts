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

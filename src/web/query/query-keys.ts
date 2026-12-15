import type { User } from "../app/api";

export type AccountQueryScope = readonly ["account", string, string];

export function accountQueryScope(user: User): AccountQueryScope {
  return ["account", user.id, [...user.permissions].sort().join("\u001f")];
}

export const queryKeys = {
  account: {
    root: ["account"] as const,
    shelves: (scope: AccountQueryScope, filters: unknown) =>
      [...scope, "shelves", filters] as const,
  },
  music: {
    albums: (scope: AccountQueryScope, filters: unknown) =>
      [...scope, "music", "albums", filters] as const,
    artists: (scope: AccountQueryScope, filters: unknown) =>
      [...scope, "music", "artists", filters] as const,
    artistPeople: (scope: AccountQueryScope, filters: unknown) =>
      [...scope, "music", "artist-people", filters] as const,
    artist: (scope: AccountQueryScope, slug: string) =>
      [...scope, "music", "artist", slug] as const,
    playlist: (scope: AccountQueryScope, slug: string) =>
      [...scope, "music", "playlist", slug] as const,
  },
  podcasts: {
    subscribed: (scope: AccountQueryScope) =>
      [...scope, "podcasts", "subscribed"] as const,
    continueListening: (scope: AccountQueryScope) =>
      [...scope, "podcasts", "continue-listening"] as const,
    discover: (scope: AccountQueryScope, q: string) =>
      [...scope, "podcasts", "discover", q] as const,
    show: (scope: AccountQueryScope, slug: string) =>
      [...scope, "podcasts", "show", slug] as const,
    episodes: (scope: AccountQueryScope, slug: string, limit: number) =>
      [...scope, "podcasts", "episodes", slug, { limit }] as const,
  },
};

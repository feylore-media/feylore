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
  books: {
    root: (scope: AccountQueryScope) => [...scope, "books"] as const,
    listRoot: (scope: AccountQueryScope) =>
      [...scope, "books", "list"] as const,
    list: (scope: AccountQueryScope, filters: unknown) =>
      [...scope, "books", "list", filters] as const,
    detail: (scope: AccountQueryScope, slug: string) =>
      [...scope, "books", "detail", slug] as const,
    shelves: (scope: AccountQueryScope, slug: string) =>
      [...scope, "books", "shelves", slug] as const,
    journal: (scope: AccountQueryScope, slug: string) =>
      [...scope, "books", "journal", slug] as const,
  },
  comics: {
    list: (search: string, page: number, readingStatus = "all") =>
      ["account", "comics", "list", search, readingStatus, page] as const,
    detail: (ref: string) => ["account", "comics", "detail", ref] as const,
    series: (search: string, following: boolean, page: number) =>
      ["account", "comics", "series", search, following, page] as const,
    seriesDetail: (ref: string, page: number) =>
      ["account", "comics", "series-detail", ref, page] as const,
  },
  audiobooks: {
    root: (scope: AccountQueryScope) => [...scope, "audiobooks"] as const,
    listRoot: (scope: AccountQueryScope) =>
      [...scope, "audiobooks", "list"] as const,
    list: (scope: AccountQueryScope, filters: unknown) =>
      [...scope, "audiobooks", "list", filters] as const,
    detail: (scope: AccountQueryScope, slug: string) =>
      [...scope, "audiobooks", "detail", slug] as const,
  },
  people: {
    collection: (
      scope: AccountQueryScope,
      endpoint: string,
      filters: unknown,
    ) => [...scope, "people", endpoint, filters] as const,
  },
  movies: {
    root: (scope: AccountQueryScope) => [...scope, "movies"] as const,
    listRoot: (scope: AccountQueryScope) =>
      [...scope, "movies", "list"] as const,
    list: (scope: AccountQueryScope, filters: unknown) =>
      [...scope, "movies", "list", filters] as const,
    detail: (scope: AccountQueryScope, slug: string) =>
      [...scope, "movies", "detail", slug] as const,
    collections: (scope: AccountQueryScope) =>
      [...scope, "movies", "collections"] as const,
    collection: (scope: AccountQueryScope, slug: string) =>
      [...scope, "movies", "collections", slug] as const,
  },
  tv: {
    root: (scope: AccountQueryScope) => [...scope, "tv"] as const,
    listRoot: (scope: AccountQueryScope) => [...scope, "tv", "shows"] as const,
    shows: (scope: AccountQueryScope, filters: unknown) =>
      [...scope, "tv", "shows", filters] as const,
    show: (scope: AccountQueryScope, slug: string) =>
      [...scope, "tv", "show", slug] as const,
    season: (scope: AccountQueryScope, slug: string, season: string) =>
      [...scope, "tv", "season", slug, season] as const,
    episode: (
      scope: AccountQueryScope,
      slug: string,
      season: string,
      episode: string,
    ) => [...scope, "tv", "episode", slug, season, episode] as const,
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
  identity: {
    self: (scope: AccountQueryScope) => [...scope, "identity", "self"] as const,
    card: (scope: AccountQueryScope, userId: string) =>
      [...scope, "identity", "card", userId] as const,
  },
  social: {
    root: (scope: AccountQueryScope) => [...scope, "social"] as const,
    relationship: (scope: AccountQueryScope, userId: string) =>
      [...scope, "social", "relationship", userId] as const,
    friends: (scope: AccountQueryScope, q?: string) =>
      [...scope, "social", "friends", { q: q ?? "" }] as const,
    followers: (scope: AccountQueryScope, q?: string) =>
      [...scope, "social", "followers", { q: q ?? "" }] as const,
    following: (scope: AccountQueryScope, q?: string) =>
      [...scope, "social", "following", { q: q ?? "" }] as const,
    mutes: (scope: AccountQueryScope) => [...scope, "social", "mutes"] as const,
    subscriptions: (scope: AccountQueryScope, targetUserId: string) =>
      [...scope, "social", "subscriptions", targetUserId] as const,
  },
  notifications: {
    root: (scope: AccountQueryScope) => [...scope, "notifications"] as const,
    list: (scope: AccountQueryScope, unreadOnly = false) =>
      [...scope, "notifications", "list", { unreadOnly }] as const,
  },
};

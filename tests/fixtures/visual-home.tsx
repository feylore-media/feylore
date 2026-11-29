// Isolated visual fixture: all data is local and no application API is contacted.
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import type { HomeResponse } from "../../src/shared/home";
import { HomePage } from "../../src/web/app/pages/HomePage";
import { BooksBrowsePage } from "../../src/web/app/pages/books/BooksBrowsePage";
import { AppShell } from "../../src/web/app/shell";
import { AuthProvider } from "../../src/web/app/auth-context";
import "../../src/web/i18n";
import "../../src/web/styles/tokens.css";
import "../../src/web/styles/themes/feylore.css";
import { applyVisualTheme } from "../../src/web/theme/registry";

const timestamp = "2026-01-01T12:00:00.000Z";
const identity = {
  slugStatus: "canonical" as const,
  subtitle: null,
  description: null,
  coverFileId: null,
  createdAt: timestamp,
  updatedAt: timestamp,
  favorite: false,
  rating: null,
  addedAt: timestamp,
  representationFormats: [],
  genres: [],
};
const book = {
  ...identity,
  id: "visual-book",
  slug: "visual-book",
  title: "The Long Way Through the Quiet Library and Beyond",
  authors: ["Alex Reader"],
  series: null,
  progress: { type: "application/epub+zip", progression: 0.42 },
  coverFileId: "cover-1",
};
const audiobook = {
  ...identity,
  id: "visual-audio",
  slug: "visual-audio",
  title: "The Listening Room",
  authors: ["Morgan Author"],
  narrators: ["Taylor Narrator"],
  series: null,
  runtimeSeconds: 36000,
  progress: {
    kind: "playback" as const,
    positionSeconds: 12000,
    durationSeconds: 36000,
  },
  coverFileId: "cover-2",
};
const movie = {
  ...identity,
  id: "visual-movie",
  slug: "visual-movie",
  title: "A Quiet Evening",
  directors: ["Sam Director"],
  releaseDate: "2024",
  runtimeSeconds: 7200,
  studio: null,
  contentRating: null,
  primaryRepresentationId: null,
  progress: {
    kind: "playback" as const,
    positionSeconds: 2400,
    durationSeconds: 7200,
  },
  coverFileId: "cover-3",
};
const books = [
  book,
  {
    ...book,
    id: "book-2",
    slug: "book-2",
    title: "The Paper Garden",
    coverFileId: "cover-4",
  },
  {
    ...book,
    id: "book-3",
    slug: "book-3",
    title: "The Northern Shore",
    coverFileId: "cover-5",
  },
  {
    ...book,
    id: "book-4",
    slug: "book-4",
    title: "An Untitled Story",
    coverFileId: null,
  },
];
const audiobooks = [
  audiobook,
  {
    ...audiobook,
    id: "audio-2",
    slug: "audio-2",
    title: "Night Train",
    coverFileId: "cover-6",
  },
];
const movies = [
  movie,
  {
    ...movie,
    id: "movie-2",
    slug: "movie-2",
    title: "The Last Light",
    coverFileId: "cover-7",
  },
];
const empty = new URLSearchParams(location.search).has("empty");
const showBooks = new URLSearchParams(location.search).get("page") === "books";
const appearance = new URLSearchParams(location.search).get("appearance");
if (appearance === "light") document.documentElement.dataset.theme = "light";
applyVisualTheme(
  appearance === "alternate" ? "feylore-dev:monochrome" : "feylore:default",
);
const data: HomeResponse = {
  isEmpty: empty,
  sections: {
    continueReading: empty ? [] : books,
    continueListening: empty ? [] : audiobooks,
    continueWatching: empty
      ? []
      : movies.map((item) => ({ kind: "movie", item })),
    recentlyAdded: empty ? [] : books.map((item) => ({ domain: "book", item })),
    recentlyFinished: [],
    favorites: [],
    recentActivity: empty
      ? []
      : [
          {
            id: "activity-1",
            type: "book.reading_finished",
            subjectType: "book",
            subjectId: book.id,
            visibility: "private",
            payload: { title: book.title, slug: book.slug },
            createdAt: timestamp,
          },
        ],
    recentlyPlayedMusic: [],
    recentlyAddedAlbums: [],
    shelves: [],
    shortcuts: [],
    recommendations: [],
  },
};

window.fetch = async (input) => {
  const url = String(input);
  if (url.startsWith("/api/v1/")) {
    let response: unknown;
    if (url === "/api/v1/home") response = { data };
    else if (url === "/api/v1/books/series") response = { data: [] };
    else if (url.startsWith("/api/v1/books?"))
      response = { data: empty ? [] : books, page: { nextCursor: null } };
    else if (url === "/api/v1/upcoming")
      response = {
        data: empty
          ? []
          : [
              {
                id: "event-1",
                label: "Reading circle",
                startsAt: "2026-12-21T12:00:00Z",
                href: "/calendar",
              },
            ],
      };
    else if (url === "/api/v1/auth/me")
      response = {
        data: {
          user: {
            id: "visual-user",
            username: "reader",
            displayName: "Reader",
            email: "reader@example.invalid",
            permissions: [],
            roleNames: [],
          },
        },
      };
    else if (url.startsWith("/api/v1/notifications/unread-count"))
      response = { data: { count: 0 } };
    else if (url.startsWith("/api/v1/notifications"))
      response = { data: [], page: { nextCursor: null } };
    else throw new Error(`Unexpected fixture request: ${url}`);
    return new Response(JSON.stringify(response), {
      headers: { "Content-Type": "application/json" },
    });
  }
  throw new Error(`Unexpected fixture request: ${url}`);
};

createRoot(document.getElementById("root")!).render(
  <MemoryRouter initialEntries={[showBooks ? "/books/library" : "/"]}>
    <AuthProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/books/library" element={<BooksBrowsePage />} />
          <Route path="/" element={<HomePage />} />
        </Route>
      </Routes>
    </AuthProvider>
  </MemoryRouter>,
);

// Isolated visual fixture: all data is local and no application API is contacted.
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import type { HomeResponse } from "../../src/shared/home";
import { HomePage } from "../../src/web/app/pages/HomePage";
import { BooksBrowsePage } from "../../src/web/app/pages/books/BooksBrowsePage";
import { BookDetailLayout } from "../../src/web/app/pages/books/detail/BookDetailLayout";
import { BookOverviewPage } from "../../src/web/app/pages/books/detail/BookOverviewPage";
import { AudiobooksBrowsePage } from "../../src/web/app/pages/audiobooks/AudiobooksBrowsePage";
import { MoviesBrowsePage } from "../../src/web/app/pages/movies/MoviesBrowsePage";
import { TvBrowsePage } from "../../src/web/app/pages/tv/TvBrowsePage";
import { TvShowPage } from "../../src/web/app/pages/tv/TvShowPage";
import { TvEpisodePage } from "../../src/web/app/pages/tv/TvEpisodePage";
import { MovieDetailPage } from "../../src/web/app/pages/movies/MovieDetailPage";
import { AudiobookDetailPage } from "../../src/web/app/pages/audiobooks/AudiobookDetailPage";
import { AppShell } from "../../src/web/app/shell";
import { AuthProvider } from "../../src/web/app/AuthProvider";
import { ShelfDnDProvider } from "../../src/web/components/shelves/ShelfDnDProvider";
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
const browsingBooks = [
  ...books,
  ...Array.from({ length: 8 }, (_, index) => ({
    ...book,
    id: `browse-book-${index + 1}`,
    slug: `browse-book-${index + 1}`,
    title: `Stories from the Library, Volume ${index + 1}`,
    coverFileId: index === 6 ? null : `cover-${(index % 7) + 1}`,
    authors: index === 7 ? [] : ["Alex Reader"],
    progress: index % 2 === 0 ? null : book.progress,
  })),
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
const showDetail =
  new URLSearchParams(location.search).get("page") === "detail";
const showAudiobooks =
  new URLSearchParams(location.search).get("page") === "audiobooks";
const showMovies =
  new URLSearchParams(location.search).get("page") === "movies";
const showTv = new URLSearchParams(location.search).get("page") === "tv";
const showTvDetail =
  new URLSearchParams(location.search).get("page") === "tv-detail";
const showMovieDetail =
  new URLSearchParams(location.search).get("page") === "movie-detail";
const showAudioDetail =
  new URLSearchParams(location.search).get("page") === "audio-detail";
const writeAccess = new URLSearchParams(location.search).has("write");
const failBooks = new URLSearchParams(location.search).has("error");
const pendingBooks = new URLSearchParams(location.search).has("pending");
const playbackFailure = new URLSearchParams(location.search).has(
  "playback-failure",
);
const fixtureRepresentation = {
  id: "00000000-0000-4000-8000-000000000001",
  format: "test",
  domainModule: "test",
  manifestationId: null,
  runtimeSeconds: 3600,
  unavailableAt: null,
  files: [],
};
const appearance = new URLSearchParams(location.search).get("appearance");
if (appearance === "light") document.documentElement.dataset.theme = "light";
applyVisualTheme(
  appearance === "alternate" ? "feylore-dev:monochrome" : "feylore:default",
);
const data: HomeResponse = {
  isEmpty: empty,
  sections: {
    continueReading: empty ? [] : books.map((item) => ({ kind: "book", item })),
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
    else if (
      url ===
      "/api/v1/representations/00000000-0000-4000-8000-000000000001/playback"
    )
      return new Response(
        JSON.stringify({ error: { message: "Fixture playback unavailable" } }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    else if (
      [
        "/api/v1/movies/visual-movie/favorite",
        "/api/v1/audiobooks/visual-audio/favorite",
        "/api/v1/tv/shows/show-1/favorite",
      ].includes(url)
    )
      response = { data: {} };
    else if (url === "/api/v1/books/visual-book")
      response = {
        data: {
          ...book,
          subtitle: "A story of journeys and belonging",
          description:
            "An archivist follows a trail of letters through a quiet library and discovers the stories connecting a community.",
          authors: [
            {
              id: "author-1",
              name: "Alex Reader",
              sortOrder: 0,
              peopleId: null,
              peopleSlug: null,
            },
          ],
          genres: ["Fiction"],
          series: { id: "series-1", name: "Library Stories", position: 1 },
          expressions: [],
          manifestations: [],
          representations: [],
          relationships: [],
          userState: {
            favorite: false,
            rating: null,
            progress: book.progress,
            progressRepresentationId: null,
          },
          overrides: {},
          physicalHolding: null,
          metadataFields: [],
          customFields: [],
          seriesBooks: [],
          journalSummary: {
            bookmarkCount: 0,
            annotationCount: 0,
            journalEntryCount: 0,
            recent: [],
          },
          readingState: {
            progress: book.progress,
            progressRepresentationId: null,
            progressUpdatedAt: null,
            activeRepresentationLabel: "EPUB",
            finished: false,
            started: true,
            canContinueInReader: true,
            readerTargetRepresentationId: null,
          },
        },
      };
    else if (url === "/api/v1/books/visual-book/shelves")
      response = { data: [] };
    else if (url === "/api/v1/books/visual-book/metadata/fetch")
      response = { data: { jobId: null } };
    else if (url === "/api/v1/books/visual-book/review")
      response = { data: { review: null } };
    else if (url === "/api/v1/books/visual-book/review/config")
      response = { data: {} };
    else if (url.startsWith("/api/v1/books/visual-book/history"))
      response = { data: [], page: { nextCursor: null } };
    else if (url === "/api/v1/books/series") response = { data: [] };
    else if (url === "/api/v1/audiobooks/series") response = { data: [] };
    else if (url.startsWith("/api/v1/audiobooks?"))
      response = { data: empty ? [] : audiobooks, page: { nextCursor: null } };
    else if (url === "/api/v1/audiobooks/visual-audio")
      response = {
        data: {
          ...audiobook,
          authors: [{ id: "author", name: "Morgan Author", peopleSlug: null }],
          narrators: [
            { id: "narrator", name: "Taylor Narrator", peopleSlug: null },
          ],
          expressions: [],
          manifestations: [],
          representations: playbackFailure ? [fixtureRepresentation] : [],
          relationships: [],
          userState: {
            favorite: false,
            rating: null,
            progress: audiobook.progress,
            progressRepresentationId: null,
          },
          overrides: {},
        },
      };
    else if (url.startsWith("/api/v1/movies?"))
      response = { data: empty ? [] : movies, page: { nextCursor: null } };
    else if (url === "/api/v1/movies/visual-movie")
      response = {
        data: {
          ...movie,
          credits: [],
          collections: [],
          representations: playbackFailure ? [fixtureRepresentation] : [],
          userState: {
            favorite: false,
            rating: null,
            progress: movie.progress,
            progressRepresentationId: null,
          },
          overrides: {},
        },
      };
    else if (url === "/api/v1/downloads") response = { data: [] };
    else if (url.startsWith("/api/v1/tv/shows?"))
      response = {
        data: empty
          ? []
          : [
              {
                ...movie,
                id: "show-1",
                slug: "show-1",
                title: "A Quiet Series",
                premiereDate: "2024",
                episodeCount: 8,
                continueEpisode: null,
              },
            ],
        page: { nextCursor: null },
      };
    else if (url === "/api/v1/tv/shows/show-1")
      response = {
        data: {
          ...movie,
          id: "show-1",
          slug: "show-1",
          title: "A Quiet Series",
          premiereDate: "2024",
          genres: ["Drama"],
          credits: [],
          seasons: [],
          seasonProgress: [],
          continueEpisode: playbackFailure
            ? {
                episodeId: "episode-1",
                seasonNumber: 1,
                episodeNumber: 1,
                title: "Fixture episode",
                progress: movie.progress,
              }
            : null,
          userState: { favorite: false, rating: null },
          overrides: {},
        },
      };
    else if (url === "/api/v1/tv/shows/show-1/s/1/e/1")
      response = {
        data: {
          id: "episode-1",
          showId: "show-1",
          showSlug: "show-1",
          showTitle: "A Quiet Series",
          seasonId: "season-1",
          seasonNumber: 1,
          episodeNumber: 1,
          title: "Fixture episode",
          description: null,
          airDate: null,
          runtimeSeconds: null,
          coverFileId: null,
          representations: [],
          userState: {
            progress: null,
            progressRepresentationId: null,
            completed: false,
          },
          nextEpisode: null,
          overrides: {},
        },
      };
    else if (url.startsWith("/api/v1/shelves?"))
      response = { data: [{ id: "fixture-shelf", name: "Fixture shelf" }] };
    else if (url === "/api/v1/shelves/fixture-shelf/items") {
      Object.assign(window, { fixtureDropCompleted: true });
      response = { data: {} };
    } else if (url.startsWith("/api/v1/books?")) {
      if (pendingBooks) return new Promise<Response>(() => {});
      if (failBooks)
        return new Response(
          JSON.stringify({ error: { message: "Fixture failure" } }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        );
      const params = new URL(url, location.origin).searchParams;
      const query = (params.get("q") ?? "").toLowerCase();
      const author = (params.get("author") ?? "").toLowerCase();
      const matches = browsingBooks.filter(
        (item) =>
          item.title.toLowerCase().includes(query) &&
          item.authors.some((name) => name.toLowerCase().includes(author)),
      );
      if (!author) {
        for (const item of browsingBooks) {
          if (
            item.authors.length === 0 &&
            item.title.toLowerCase().includes(query)
          )
            matches.push(item);
        }
      }
      if (params.get("order") === "desc") matches.reverse();
      response = { data: empty ? [] : matches, page: { nextCursor: null } };
    } else if (url === "/api/v1/upcoming")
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
            discriminator: "2033",
            profileHandle: "reader",
            displayName: "Reader",
            email: "reader@example.invalid",
            permissions: writeAccess ? ["books.write"] : [],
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
  <MemoryRouter
    initialEntries={[
      showDetail
        ? "/books/visual-book"
        : showBooks
          ? "/books/library"
          : showAudiobooks
            ? "/audiobooks/library"
            : showMovies
              ? "/movies/library"
              : showTv
                ? "/tv/library"
                : showTvDetail
                  ? "/tv/shows/show-1"
                  : showMovieDetail
                    ? "/movies/visual-movie"
                    : showAudioDetail
                      ? "/audiobooks/visual-audio"
                      : "/",
    ]}
  >
    <AuthProvider>
      <ShelfDnDProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/books/library" element={<BooksBrowsePage />} />
            <Route path="/movies/library" element={<MoviesBrowsePage />} />
            <Route path="/tv/library" element={<TvBrowsePage />} />
            <Route path="/tv/shows/:slug" element={<TvShowPage />} />
            <Route
              path="/tv/shows/:slug/s/:season/e/:episode"
              element={<TvEpisodePage />}
            />
            <Route path="/movies/:slug" element={<MovieDetailPage />} />
            <Route path="/audiobooks/:slug" element={<AudiobookDetailPage />} />
            <Route
              path="/audiobooks/library"
              element={<AudiobooksBrowsePage />}
            />
            <Route path="/books/:slug" element={<BookDetailLayout />}>
              <Route index element={<BookOverviewPage />} />
            </Route>
            <Route path="/" element={<HomePage />} />
          </Route>
        </Routes>
      </ShelfDnDProvider>
    </AuthProvider>
  </MemoryRouter>,
);

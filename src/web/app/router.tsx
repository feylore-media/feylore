import { PlaybackHistoryPage } from "./pages/PlaybackHistoryPage";
import { AdminAuditPage } from "./pages/admin/AdminAuditPage";
import { AdminUpdatePage } from "./pages/admin/AdminUpdatePage";
import { AdminTaskPlatformPage } from "./pages/admin/AdminTaskPlatformPage";
import { AdminPluginsPage } from "./pages/admin/AdminPluginsPage";
import { AdminIntegrationsPage } from "./pages/admin/AdminIntegrationsPage";
import { AdminOperationalLogs } from "./pages/admin/AdminOperationalLogs";
import { SettingsConnectionsPage } from "./pages/SettingsConnectionsPage";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useParams,
} from "react-router";
import { OfflineDownloads } from "./pages/DownloadsPage";
import { AuthProvider } from "./AuthProvider";
import { ModulesProvider } from "./ModulesProvider";
import { useAuth } from "./auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { AnimationPolicyProvider } from "../animation/AnimationPolicy";
import {
  AdminSectionRoute,
  RequireAdminAccess,
  RequireAuth,
  RequireMetadataAccess,
  RequirePermission,
  RequireModuleEnabled,
} from "./route-guards";
import { ThemeSync } from "../theme/ThemeSync";
import { FontSync } from "../fonts/FontSync";
import { InstanceLocaleSync } from "./InstanceLocaleSync";
import { AppShell } from "./shell";
import { ShelfDnDProvider } from "../components/shelves/ShelfDnDProvider";
import { LoadingState } from "../components/states";
import { NotFoundPage, UnavailablePage } from "../components/StatusPage";
import { useTranslation } from "react-i18next";
import {
  bootstrapFailure,
  createBootstrapRequest,
  type BootstrapFailure,
} from "./bootstrap-request";
import { HomePage } from "./pages/HomePage";
import { TtrpgPublicationsPage } from "./pages/TtrpgPublicationsPage";
import { DownloadsPage } from "./pages/DownloadsPage";
import { LoginPage, ResetPasswordPage, SetupPage } from "./pages/AuthPages";
import { ShelvesPage } from "./pages/ShelvesPage";
import { ShelfDetailPage } from "./pages/ShelfDetailPage";
import { ShelfEditorPage } from "./pages/ShelfEditorPage";
import { UniverseDetailPage, UniversesPage } from "./pages/UniversePages";
import {
  SettingsLayout,
  SettingsIndexRoute,
  SettingsAppearancePage,
  SettingsAccountPage,
  SettingsPrivacyPage,
  SettingsDevicesPage,
} from "./pages/SettingsPages";
import { SettingsSecurityPage } from "./pages/SettingsSecurityPage";
import { SettingsActivityStatusPage } from "./pages/SettingsActivityStatusPage";
import { SettingsReaderPage } from "./pages/SettingsReaderPage";
import { SettingsProgressSyncPage } from "./pages/SettingsProgressSyncPage";
import { SettingsPlaybackPage } from "./pages/SettingsPlaybackPage";
import { SettingsDownloadsPage } from "./pages/SettingsDownloadsPage";
import { SettingsLibraryPage } from "./pages/SettingsLibraryPage";
import { SettingsImportsPage } from "./pages/SettingsImportsPage";
import { SettingsNotificationsPage } from "./pages/SettingsNotificationsPage";
import { AddContentPage } from "./pages/AddContentPage";
import { IngestActivityPage } from "./pages/IngestActivityPage";
import { ActivityPage } from "./pages/ActivityPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import { GoalsPage, GoalBuilderPage, GoalDetailPage } from "./pages/GoalPages";
import {
  ChallengesPage,
  ChallengeBuilderPage,
  ChallengeDetailPage,
} from "./pages/ChallengePages";
import { AchievementsPage } from "./pages/AchievementsPage";
const CalendarPage = lazy(() =>
  import("./pages/CalendarPage").then((m) => ({ default: m.CalendarPage })),
);
const UpcomingPage = lazy(() =>
  import("./pages/UpcomingPage").then((m) => ({ default: m.UpcomingPage })),
);
const WishlistPage = lazy(() =>
  import("./pages/WishlistPage").then((m) => ({ default: m.WishlistPage })),
);
const FollowingPage = lazy(() =>
  import("./pages/FollowingPage").then((m) => ({ default: m.FollowingPage })),
);
const JournalPage = lazy(() =>
  import("./pages/JournalPage").then((m) => ({ default: m.JournalPage })),
);
import { ClubsPage } from "./pages/ClubsPage";
import { ClubDetailPage } from "./pages/ClubDetailPage";
import { ClubTopicDetailPage } from "./pages/ClubTopicDetailPage";
import { WatchPartyPage } from "./pages/WatchPartyPage";
import { SearchPage } from "./pages/SearchPage";
import { BooksLayout } from "./pages/books/BooksLayout";
import { ComicDiscovery } from "./pages/comics/ComicDiscovery";
import { ComicsLayout } from "./pages/comics/ComicsLayout";
import { ComicsBrowsePage } from "./pages/comics/ComicsBrowsePage";
import { ComicDetailPage } from "./pages/comics/ComicDetailPage";
import { ComicsSeriesPage } from "./pages/comics/ComicsSeriesPage";
import { ComicSeriesDetailPage } from "./pages/comics/ComicSeriesDetailPage";
import { ComicCreatePage } from "./pages/comics/ComicCreatePage";
import { ComicsStoryArcsPage } from "./pages/comics/ComicsStoryArcsPage";
const ComicReaderPage = lazy(() =>
  import("./pages/comics/ComicReaderPage").then((module) => ({
    default: module.ComicReaderPage,
  })),
);
import { BooksHomePage } from "./pages/books/BooksHomePage";
import { BooksBrowsePage } from "./pages/books/BooksBrowsePage";
import { BooksAuthorsPage } from "./pages/books/BooksAuthorsPage";
import { BooksSeriesPage } from "./pages/books/BooksSeriesPage";
import { BookSeriesDetailPage } from "./pages/books/BookSeriesDetailPage";
import { BooksGenresPage } from "./pages/books/BooksGenresPage";
import { BookDetailLayout } from "./pages/books/detail/BookDetailLayout";
import { BookOverviewPage } from "./pages/books/detail/BookOverviewPage";
import { BookFilesEditionsPage } from "./pages/books/detail/BookFilesEditionsPage";
import { BookMetadataPage } from "./pages/books/detail/BookMetadataPage";
import { BookDNAPage } from "./pages/books/detail/BookDNAPage";
const BookHistoryPage = lazy(() =>
  import("./pages/books/detail/BookHistoryPage").then((m) => ({
    default: m.BookHistoryPage,
  })),
);
import { BookMetadataEditPage } from "./pages/books/detail/BookMetadataEditPage";
import { BookReviewPage } from "./pages/books/review/BookReviewPage";
const BookJournalPage = lazy(() =>
  import("./pages/books/BookJournalPage").then((m) => ({
    default: m.BookJournalPage,
  })),
);
import { BookEditPage } from "./pages/books/BookEditPage";
import { AudiobooksLayout } from "./pages/audiobooks/AudiobooksLayout";
import { AudiobooksHomePage } from "./pages/audiobooks/AudiobooksHomePage";
import { AudiobooksBrowsePage } from "./pages/audiobooks/AudiobooksBrowsePage";
import { AudiobooksAuthorsPage } from "./pages/audiobooks/AudiobooksAuthorsPage";
import { AudiobooksNarratorsPage } from "./pages/audiobooks/AudiobooksNarratorsPage";
import { AudiobooksSeriesPage } from "./pages/audiobooks/AudiobooksSeriesPage";
import { AudiobookDetailPage } from "./pages/audiobooks/AudiobookDetailPage";
import { PodcastsLayout } from "./pages/podcasts/PodcastsLayout";
import { PodcastsHomePage } from "./pages/podcasts/PodcastsHomePage";
import { PodcastInboxPage } from "./pages/podcasts/PodcastInboxPage";
import { PodcastShowsPage } from "./pages/podcasts/PodcastShowsPage";
import { PodcastDownloadsPage } from "./pages/podcasts/PodcastDownloadsPage";
import { PodcastHistoryPage } from "./pages/podcasts/PodcastHistoryPage";
import { PodcastDiscoverPage } from "./pages/podcasts/PodcastShowPage";
import { PodcastShowRoutePage } from "./pages/podcasts/PodcastShowRoutePage";
import { PodcastEpisodePage } from "./pages/podcasts/PodcastEpisodePage";
import { AudiobookEditPage } from "./pages/audiobooks/AudiobookEditPage";
import { MusicLayout } from "./pages/music/MusicLayout";
import { MusicHomePage } from "./pages/music/MusicHomePage";
import { MusicBrowsePage } from "./pages/music/MusicBrowsePage";
import { MusicTracksPage } from "./pages/music/MusicTracksPage";
import { MusicArtistsPage } from "./pages/music/MusicArtistsPage";
import { MusicGenresPage } from "./pages/music/MusicGenresPage";
import { PlaylistsPage } from "./pages/music/PlaylistsPage";
import { AlbumDetailPage } from "./pages/music/AlbumDetailPage";
import { ArtistDetailPage } from "./pages/music/ArtistDetailPage";
import { PlaylistDetailPage } from "./pages/music/PlaylistDetailPage";
import { MoviesLayout } from "./pages/movies/MoviesLayout";
import { MoviesHomePage } from "./pages/movies/MoviesHomePage";
import { MoviesBrowsePage } from "./pages/movies/MoviesBrowsePage";
import { MoviesGenresPage } from "./pages/movies/MoviesGenresPage";
import { MovieCollectionsPage } from "./pages/movies/MovieCollectionsPage";
import { MovieCollectionDetailPage } from "./pages/movies/MovieCollectionDetailPage";
import { MovieDetailPage } from "./pages/movies/MovieDetailPage";
import { MoviePersonPage } from "./pages/movies/MoviePersonPage";
import { TvLayout } from "./pages/tv/TvLayout";
import { TvHomePage } from "./pages/tv/TvHomePage";
import { TvBrowsePage } from "./pages/tv/TvBrowsePage";
import { TvShowPage } from "./pages/tv/TvShowPage";
import { TvSeasonPage } from "./pages/tv/TvSeasonPage";
import { TvEpisodePage } from "./pages/tv/TvEpisodePage";
import { TvLivePage } from "./pages/tv/TvLivePage";
import { TvLiveChannelPage } from "./pages/tv/TvLiveChannelPage";
import { ChannelsLayout } from "./pages/channels/ChannelsLayout";
import { ChannelsBrowsePage } from "./pages/channels/ChannelsBrowsePage";
import { ChannelsGuidePage } from "./pages/channels/ChannelsGuidePage";
import { ChannelDestinationPage } from "./pages/channels/ChannelDestinationPage";
import { ChannelStudioPage } from "./pages/channels/ChannelStudioPage";
import { PeopleEntityPage } from "./pages/people/PeopleEntityPage";
import { PeopleEditPage } from "./pages/people/PeopleEditPage";
import { ContextualPeoplePage } from "./pages/people/ContextualPeoplePage";
import { PeopleDirectoryPage } from "./pages/people/PeopleDirectoryPage";
import {
  AdminLayout,
  AdminDashboardPage,
  AdminStatusPage,
  AdminConversionPage,
} from "./pages/AdminPages";
import { UserProfilePage } from "./pages/UserProfilePage";
import { MessagesPage } from "./pages/MessagesPage";
const SocialPage = lazyPage(
  () => import("./pages/social/SocialPage"),
  "SocialPage",
);
const SocialDiscoverPage = lazyPage(
  () => import("./pages/social/SocialDiscoverPage"),
  "SocialDiscoverPage",
);
const StatsPage = lazyPage(
  () => import("./pages/stats/StatsPage"),
  "StatsPage",
);
const StatsRedirect = lazyPage(
  () => import("./pages/stats/StatsPage"),
  "StatsRedirect",
);
import { SettingsProfilePage } from "./pages/SettingsProfilePage";
import { SettingsRatingsPage } from "./pages/SettingsRatingsPage";
import { fetchSetupRequired } from "./api";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
  type ComponentType,
} from "react";
import { PlaybackLabPage } from "./pages/dev/PlaybackLabPage";
import { QueryClientProvider } from "@tanstack/react-query";
import { createFeyloreQueryClient } from "../query/query-client";

const BookReaderPage = lazy(() =>
  import("./pages/books/BookReaderPage").then((module) => ({
    default: module.BookReaderPage,
  })),
);

/** DEV gallery only — keep out of the production entry graph when possible. */
const UiPreviewPage = import.meta.env.DEV
  ? lazy(() =>
      import("./pages/dev/UiPreviewPage").then((module) => ({
        default: module.UiPreviewPage,
      })),
    )
  : null;

function lazyPage<T extends Record<string, unknown>>(
  loader: () => Promise<T>,
  exportName: keyof T,
) {
  return lazy(async () => ({
    default: (await loader())[exportName] as ComponentType,
  }));
}

const AdminModulesPage = lazyPage(
  () => import("./pages/admin/AdminModulesPage"),
  "AdminModulesPage",
);
const AdminConversionSettings = lazyPage(
  () => import("./pages/admin/AdminConversionSettings"),
  "AdminConversionSettings",
);
const AdminResourcesPage = lazyPage(
  () => import("./pages/admin/AdminResourcesPage"),
  "AdminResourcesPage",
);
const MetadataGeneralPage = lazyPage(
  () => import("./pages/admin/metadata/MetadataGeneralPage"),
  "MetadataGeneralPage",
);
const MetadataCachePage = lazyPage(
  () => import("./pages/admin/metadata/MetadataCachePage"),
  "MetadataCachePage",
);
const MetadataDatasetsPage = lazyPage(
  () => import("./pages/admin/metadata/MetadataDatasetsPage"),
  "MetadataDatasetsPage",
);
const AdminStoragePage = lazyPage(
  () => import("./pages/admin/AdminStoragePage"),
  "AdminStoragePage",
);
const AdminJobsPage = lazyPage(
  () => import("./pages/admin/AdminJobsPage"),
  "AdminJobsPage",
);
const AdminRatingsPage = lazyPage(
  () => import("./pages/admin/AdminRatingsPage"),
  "AdminRatingsPage",
);
const AdminUsersPage = lazyPage(
  () => import("./pages/admin/AdminUsersPage"),
  "AdminUsersPage",
);
const AdminModerationPage = lazyPage(
  () => import("./pages/admin/AdminModerationPage"),
  "AdminModerationPage",
);
const AdminRolesPage = lazyPage(
  () => import("./pages/admin/AdminRolesPage"),
  "AdminRolesPage",
);
const AdminPermissionsPage = lazyPage(
  () => import("./pages/admin/AdminPermissionsPage"),
  "AdminPermissionsPage",
);
const AdminConfigurationPage = lazyPage(
  () => import("./pages/admin/AdminConfigurationPage"),
  "AdminConfigurationPage",
);
const AdminAppearancePage = lazyPage(
  () => import("./pages/admin/AdminAppearancePage"),
  "AdminAppearancePage",
);
const AdminFontsPage = lazyPage(
  () => import("./pages/admin/AdminFontsPage"),
  "AdminFontsPage",
);
const MetadataProvidersLayout = lazyPage(
  () => import("./pages/admin/metadata/MetadataProvidersLayout"),
  "MetadataProvidersLayout",
);
const MetadataProvidersPage = lazyPage(
  () => import("./pages/admin/metadata/MetadataProvidersPage"),
  "MetadataProvidersPage",
);
const MetadataAggregationLayout = lazyPage(
  () => import("./pages/admin/metadata/MetadataAggregationLayout"),
  "MetadataAggregationLayout",
);
const MetadataAggregationPage = lazyPage(
  () => import("./pages/admin/metadata/MetadataAggregationPage"),
  "MetadataAggregationPage",
);
const MetadataFormattingPage = lazyPage(
  () => import("./pages/admin/metadata/MetadataFormattingPage"),
  "MetadataFormattingPage",
);

function LegacyMetadataRedirect() {
  const { moduleId } = useParams();
  return (
    <Navigate to={`/admin/metadata/providers/${moduleId ?? ""}`} replace />
  );
}

function Bootstrap() {
  const { offline } = useAuth();
  const [setupRequired, setSetupRequired] = useState<boolean | null>(null);
  const [setupError, setSetupError] = useState<BootstrapFailure | null>(null);
  const [setupRequest] = useState(() =>
    createBootstrapRequest(fetchSetupRequired),
  );
  const { t } = useTranslation("common");
  const refreshSetup = useCallback(() => {
    setSetupError(null);
    void setupRequest
      .run()
      .then((r) => setSetupRequired(r.data.required))
      .catch((error) => {
        if (!(error instanceof DOMException && error.name === "AbortError"))
          setSetupError(bootstrapFailure(error));
      });
  }, [setupRequest]);

  useEffect(() => {
    refreshSetup();
    return () => setupRequest.cancel();
  }, [refreshSetup, setupRequest]);

  if (offline) return <OfflineDownloads />;
  if (setupError)
    return (
      <UnavailablePage
        detail={t(`bootstrap.${setupError}`)}
        onRetry={refreshSetup}
      />
    );
  if (setupRequired === null) return <LoadingState />;
  if (setupRequired) return <SetupPage />;
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
      <Route
        element={
          <RequireAuth>
            <ShelfDnDProvider>
              <AppShell />
            </ShelfDnDProvider>
          </RequireAuth>
        }
      >
        <Route index element={<HomePage />} />
        <Route path="shelves" element={<ShelvesPage />} />
        <Route path="shelves/new" element={<ShelfEditorPage />} />
        <Route path="shelves/:id/edit" element={<ShelfEditorPage />} />
        <Route path="shelves/:id" element={<ShelfDetailPage />} />
        <Route path="universes" element={<UniversesPage />} />
        <Route path="universes/:id" element={<UniverseDetailPage />} />
        <Route
          path="comics"
          element={
            <RequireModuleEnabled moduleId="comics">
              <RequirePermission permission={PERMISSIONS.COMICS_READ}>
                <ComicsLayout />
              </RequirePermission>
            </RequireModuleEnabled>
          }
        >
          <Route index element={<ComicsBrowsePage home />} />
          <Route path="library" element={<ComicsBrowsePage />} />
          <Route path="discover" element={<ComicDiscovery />} />
          <Route path="series" element={<ComicsSeriesPage />} />
          <Route path="series/:ref" element={<ComicSeriesDetailPage />} />
          <Route path="story-arcs" element={<ComicsStoryArcsPage />} />
          <Route path="story-arcs/:ref" element={<ComicsStoryArcsPage />} />
          <Route
            path="creators"
            element={
              <ContextualPeoplePage
                endpoint="/comics/creators/people"
                title="Comics Creators"
              />
            }
          />
          <Route path="new" element={<ComicCreatePage />} />
          <Route path=":ref/*" element={<ComicDetailPage />} />
        </Route>
        <Route
          path="books"
          element={
            <RequireModuleEnabled moduleId="books">
              <BooksLayout />
            </RequireModuleEnabled>
          }
        >
          <Route index element={<BooksHomePage />} />
          <Route path="library" element={<BooksBrowsePage />} />
          <Route path="authors" element={<BooksAuthorsPage />} />
          <Route path="series" element={<BooksSeriesPage />} />
          <Route path="series/:id" element={<BookSeriesDetailPage />} />
          <Route path="genres" element={<BooksGenresPage />} />
          <Route
            path="continue"
            element={<BooksBrowsePage defaultView="continue" lockView />}
          />
          <Route
            path="recent"
            element={<BooksBrowsePage defaultView="recent" lockView />}
          />
          <Route
            path="favorites"
            element={<BooksBrowsePage defaultFavorite lockView />}
          />
          <Route path="import" element={<Navigate to="/add" replace />} />
          <Route path="new" element={<BookEditPage />} />
          <Route path=":slug/edit" element={<BookMetadataEditPage />} />
          <Route path=":slug" element={<BookDetailLayout />}>
            <Route index element={<BookOverviewPage />} />
            <Route path="editions" element={<BookFilesEditionsPage />} />
            <Route path="metadata" element={<BookMetadataPage />} />
            <Route
              path="journal"
              element={
                <Suspense fallback={null}>
                  <BookJournalPage />
                </Suspense>
              }
            />
            <Route path="dna" element={<BookDNAPage />} />
            <Route
              path="history"
              element={
                <Suspense fallback={null}>
                  <BookHistoryPage />
                </Suspense>
              }
            />
            <Route path="review" element={<BookReviewPage />} />
          </Route>
          <Route
            path="authors/people"
            element={<Navigate to="/books/authors" replace />}
          />
        </Route>
        <Route
          path="read/book/:slug"
          element={
            <RequireModuleEnabled moduleId="books">
              <Suspense fallback={<LoadingState />}>
                <BookReaderPage />
              </Suspense>
            </RequireModuleEnabled>
          }
        />
        <Route
          path="read/comic/:ref"
          element={
            <RequireModuleEnabled moduleId="comics">
              <RequirePermission permission={PERMISSIONS.COMICS_READ}>
                <Suspense fallback={<LoadingState />}>
                  <ComicReaderPage />
                </Suspense>
              </RequirePermission>
            </RequireModuleEnabled>
          }
        />
        <Route
          path="audiobooks"
          element={
            <RequireModuleEnabled moduleId="audiobooks">
              <AudiobooksLayout />
            </RequireModuleEnabled>
          }
        >
          <Route index element={<AudiobooksHomePage />} />
          <Route
            path="history"
            element={
              <PlaybackHistoryPage key="audiobooks" domain="audiobooks" />
            }
          />
          <Route path="library" element={<AudiobooksBrowsePage />} />
          <Route path="authors" element={<AudiobooksAuthorsPage />} />
          <Route path="narrators" element={<AudiobooksNarratorsPage />} />
          <Route path="series" element={<AudiobooksSeriesPage />} />
          <Route
            path="continue"
            element={<AudiobooksBrowsePage defaultView="continue" lockView />}
          />
          <Route
            path="recent"
            element={<AudiobooksBrowsePage defaultView="recent" lockView />}
          />
          <Route
            path="favorites"
            element={<AudiobooksBrowsePage defaultFavorite lockView />}
          />
          <Route path="new" element={<AudiobookEditPage />} />
          <Route path=":slug" element={<AudiobookDetailPage />} />
          <Route path=":slug/edit" element={<AudiobookEditPage />} />
          <Route
            path="narrators/people"
            element={<Navigate to="/audiobooks/narrators" replace />}
          />
        </Route>
        <Route path="podcasts" element={<PodcastsLayout />}>
          <Route index element={<PodcastsHomePage />} />
          <Route path="inbox" element={<PodcastInboxPage />} />
          <Route path="shows" element={<PodcastShowsPage />} />
          <Route path="discover" element={<PodcastDiscoverPage />} />
          <Route path="downloads" element={<PodcastDownloadsPage />} />
          <Route path="history" element={<PodcastHistoryPage />} />
          <Route
            path="hosts"
            element={
              <ContextualPeoplePage
                endpoint="/podcasts/hosts/people"
                title="Podcast Hosts"
              />
            }
          />
          <Route path=":slug" element={<PodcastShowRoutePage />} />
          <Route path=":slug/:episodeSlug" element={<PodcastEpisodePage />} />
        </Route>
        <Route
          path="music"
          element={
            <RequireModuleEnabled moduleId="music">
              <MusicLayout />
            </RequireModuleEnabled>
          }
        >
          <Route index element={<MusicHomePage />} />
          <Route
            path="history"
            element={<PlaybackHistoryPage key="music" domain="music" />}
          />
          <Route path="albums" element={<MusicBrowsePage />} />
          <Route path="tracks" element={<MusicTracksPage />} />
          <Route path="artists" element={<MusicArtistsPage />} />
          <Route path="genres" element={<MusicGenresPage />} />
          <Route path="playlists" element={<PlaylistsPage />} />
          <Route path="albums/:slug" element={<AlbumDetailPage />} />
          <Route path="artists/:slug" element={<ArtistDetailPage />} />
          <Route path="playlists/:slug" element={<PlaylistDetailPage />} />
          <Route
            path="artists/people"
            element={
              <ContextualPeoplePage
                endpoint="/music/artists/people"
                title="Artists"
              />
            }
          />
        </Route>
        <Route
          path="movies"
          element={
            <RequireModuleEnabled moduleId="video">
              <MoviesLayout />
            </RequireModuleEnabled>
          }
        >
          <Route index element={<MoviesHomePage />} />
          <Route
            path="history"
            element={<PlaybackHistoryPage key="movies" domain="movies" />}
          />
          <Route path="browse" element={<MoviesBrowsePage />} />
          <Route path="genres" element={<MoviesGenresPage />} />
          <Route path="collections" element={<MovieCollectionsPage />} />
          <Route
            path="collections/:slug"
            element={<MovieCollectionDetailPage />}
          />
          <Route path="people/:slug" element={<MoviePersonPage />} />
          <Route
            path="people/list"
            element={
              <ContextualPeoplePage
                endpoint="/movies/people/list"
                title="Cast & Crew"
              />
            }
          />
          <Route
            path="continue"
            element={<MoviesBrowsePage defaultView="continue" lockView />}
          />
          <Route
            path="recent"
            element={<MoviesBrowsePage defaultView="recent" lockView />}
          />
          <Route
            path="favorites"
            element={<MoviesBrowsePage defaultFavorite lockView />}
          />
          <Route path=":slug" element={<MovieDetailPage />} />
        </Route>
        <Route
          path="tv"
          element={
            <RequireModuleEnabled moduleId="video">
              <TvLayout />
            </RequireModuleEnabled>
          }
        >
          <Route index element={<TvHomePage />} />
          <Route
            path="history"
            element={<PlaybackHistoryPage key="tv" domain="tv" />}
          />
          <Route path="browse" element={<TvBrowsePage />} />
          <Route
            path="people"
            element={
              <ContextualPeoplePage
                endpoint="/tv/people/list"
                title="TV Cast & Crew"
              />
            }
          />
          <Route path="live" element={<TvLivePage />} />
          <Route path="live/:channelId" element={<TvLiveChannelPage />} />
          <Route
            path="continue"
            element={<TvBrowsePage defaultView="continue" lockView />}
          />
          <Route
            path="recent"
            element={<TvBrowsePage defaultView="recent" lockView />}
          />
          <Route
            path="favorites"
            element={<TvBrowsePage defaultFavorite lockView />}
          />
          <Route path="shows/:slug" element={<TvShowPage />} />
          <Route path="shows/:slug/s/:season" element={<TvSeasonPage />} />
          <Route
            path="shows/:slug/s/:season/e/:episode"
            element={<TvEpisodePage />}
          />
        </Route>
        <Route path="channels" element={<ChannelsLayout />}>
          <Route index element={<ChannelsBrowsePage scope="discover" />} />
          <Route path="guide" element={<ChannelsGuidePage />} />
          <Route
            path="following"
            element={<ChannelsBrowsePage scope="following" />}
          />
          <Route path="mine" element={<ChannelsBrowsePage scope="mine" />} />
          <Route path=":slug" element={<ChannelDestinationPage />} />
          <Route path=":slug/edit" element={<ChannelStudioPage />} />
        </Route>
        <Route
          path="photos/*"
          element={
            <UnavailablePage
              code="V2"
              title="Photos is not available in V1"
              detail="Photos is deferred from V1 and planned for a future release. Unfinished photo features are not exposed."
            />
          }
        />
        <Route
          path="photos"
          element={
            <UnavailablePage
              code="V2"
              title="Photos is not available in V1"
              detail="Photos is deferred from V1 and planned for a future release. Unfinished photo features are not exposed."
            />
          }
        />
        <Route
          path="ttrpg"
          element={
            <RequireModuleEnabled moduleId="ttrpg">
              <TtrpgPublicationsPage />
            </RequireModuleEnabled>
          }
        />
        <Route path="add" element={<AddContentPage />} />
        <Route path="u/:handle/stats/:domain" element={<StatsPage />} />
        <Route path="u/:handle/stats" element={<StatsPage />} />
        <Route path="u/:handle" element={<UserProfilePage />} />
        <Route path="social" element={<SocialPage />} />
        <Route path="social/discover" element={<SocialDiscoverPage />} />
        <Route path="social/messages" element={<MessagesPage />} />
        <Route
          path="social/messages/:conversationId"
          element={<MessagesPage />}
        />
        <Route
          path="clubs/:id/topics/:topicId"
          element={<ClubTopicDetailPage />}
        />
        <Route
          path="clubs/:id/nominations"
          element={<ClubDetailPage view="nominations" />}
        />
        <Route
          path="clubs/:id/current-read"
          element={<ClubDetailPage view="current-read" />}
        />
        <Route
          path="clubs/:id/library"
          element={<ClubDetailPage view="library" />}
        />
        <Route
          path="clubs/:id/members"
          element={<ClubDetailPage view="members" />}
        />
        <Route
          path="clubs/:id/stats"
          element={<ClubDetailPage view="stats" />}
        />
        <Route
          path="clubs/:id/activity"
          element={<ClubDetailPage view="activity" />}
        />
        <Route
          path="clubs/:id/settings"
          element={<ClubDetailPage view="settings" />}
        />
        <Route
          path="clubs/:id/reads/:readId"
          element={<ClubDetailPage view="read" />}
        />
        <Route
          path="clubs/:id/selection-rounds/:roundId"
          element={<ClubDetailPage view="selection" />}
        />
        <Route
          path="clubs/:id/discussions"
          element={<ClubDetailPage view="discussions" />}
        />
        <Route
          path="clubs/:id/challenges"
          element={<ClubDetailPage view="challenges" />}
        />
        <Route
          path="clubs/:id/watch-parties/:partyId"
          element={<WatchPartyPage />}
        />
        <Route path="watch-parties/:partyId" element={<WatchPartyPage />} />
        <Route path="clubs/:id" element={<ClubDetailPage />} />
        <Route path="clubs" element={<ClubsPage />} />
        <Route path="activity/ingest" element={<IngestActivityPage />} />
        <Route path="activity" element={<ActivityPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="goals" element={<GoalsPage />} />
        <Route path="goals/new" element={<GoalBuilderPage />} />
        <Route path="goals/:id/edit" element={<GoalBuilderPage />} />
        <Route path="goals/:id" element={<GoalDetailPage />} />
        <Route
          path="challenges"
          element={
            <RequireModuleEnabled moduleId="challenges">
              <ChallengesPage />
            </RequireModuleEnabled>
          }
        />
        <Route
          path="challenges/new"
          element={
            <RequireModuleEnabled moduleId="challenges">
              <ChallengeBuilderPage />
            </RequireModuleEnabled>
          }
        />
        <Route
          path="challenges/:id/edit"
          element={
            <RequireModuleEnabled moduleId="challenges">
              <ChallengeBuilderPage />
            </RequireModuleEnabled>
          }
        />
        <Route
          path="challenges/:id"
          element={
            <RequireModuleEnabled moduleId="challenges">
              <ChallengeDetailPage />
            </RequireModuleEnabled>
          }
        />
        <Route
          path="achievements"
          element={
            <RequireModuleEnabled moduleId="achievements">
              <AchievementsPage />
            </RequireModuleEnabled>
          }
        />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="calendar/following" element={<FollowingPage />} />
        <Route path="upcoming" element={<UpcomingPage />} />
        <Route path="wishlist" element={<WishlistPage />} />
        <Route path="wishlist/:wishlistId" element={<WishlistPage />} />
        <Route
          path="journal/:tab"
          element={
            <Suspense fallback={null}>
              <JournalPage />
            </Suspense>
          }
        />
        <Route
          path="journal"
          element={
            <Suspense fallback={null}>
              <JournalPage />
            </Suspense>
          }
        />
        <Route path="search" element={<SearchPage />} />
        <Route path="downloads" element={<DownloadsPage />} />
        <Route path="stats" element={<StatsRedirect />} />
        <Route path="people" element={<PeopleDirectoryPage />} />
        <Route path="people/:slug/edit" element={<PeopleEditPage />} />
        <Route path="people/:slug" element={<PeopleEntityPage />} />
        <Route
          path="dev/playback"
          element={
            <RequireAdminAccess>
              <PlaybackLabPage />
            </RequireAdminAccess>
          }
        />
        {import.meta.env.DEV && UiPreviewPage ? (
          <Route
            path="dev/ui"
            element={
              <RequireAdminAccess>
                <Suspense fallback={<LoadingState />}>
                  <UiPreviewPage />
                </Suspense>
              </RequireAdminAccess>
            }
          />
        ) : null}
        <Route path="settings" element={<SettingsLayout />}>
          <Route index element={<SettingsIndexRoute />} />
          <Route path="account" element={<SettingsAccountPage />} />
          <Route path="security" element={<SettingsSecurityPage />} />
          <Route path="connections" element={<SettingsConnectionsPage />} />
          <Route path="profile" element={<SettingsProfilePage />} />
          <Route path="appearance" element={<SettingsAppearancePage />} />
          <Route
            path="language"
            element={
              <Navigate to="/settings/appearance#localization" replace />
            }
          />
          <Route path="privacy" element={<SettingsPrivacyPage />} />
          <Route
            path="activity-status"
            element={<SettingsActivityStatusPage />}
          />
          <Route path="notifications" element={<SettingsNotificationsPage />} />
          <Route path="playback" element={<SettingsPlaybackPage />} />
          <Route path="reader" element={<SettingsReaderPage />} />
          <Route path="downloads" element={<SettingsDownloadsPage />} />
          <Route path="progress-sync" element={<SettingsProgressSyncPage />} />
          <Route path="devices" element={<SettingsDevicesPage />} />
          <Route path="library" element={<SettingsLibraryPage />} />
          <Route path="ratings" element={<SettingsRatingsPage />} />
          <Route
            path="metadata"
            element={<Navigate to="/settings/library#metadata" replace />}
          />
          <Route path="imports" element={<SettingsImportsPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
        <Route
          path="admin"
          element={
            <RequireAdminAccess>
              <AdminLayout />
            </RequireAdminAccess>
          }
        >
          <Route index element={<AdminDashboardPage />} />
          <Route path="status" element={<AdminStatusPage />} />

          {/* Library */}
          <Route
            path="library/modules"
            element={
              <AdminSectionRoute sectionId="modules">
                <AdminModulesPage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="library/storage"
            element={
              <AdminSectionRoute sectionId="storage">
                <AdminStoragePage />
              </AdminSectionRoute>
            }
          />

          <Route
            path="library/storage/:id"
            element={
              <AdminSectionRoute sectionId="storage">
                <AdminStoragePage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="library/modules/:moduleId"
            element={
              <AdminSectionRoute sectionId="modules">
                <AdminModulesPage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="processing"
            element={
              <AdminSectionRoute sectionId="processing">
                <AdminConversionSettings />
              </AdminSectionRoute>
            }
          />
          <Route
            path="operations/resources"
            element={
              <AdminSectionRoute sectionId="resources">
                <AdminResourcesPage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="metadata/general"
            element={
              <AdminSectionRoute sectionId="metadataGeneral">
                <MetadataGeneralPage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="metadata/cache"
            element={
              <AdminSectionRoute sectionId="metadataCache">
                <MetadataCachePage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="metadata/datasets"
            element={
              <AdminSectionRoute sectionId="metadataDatasets">
                <MetadataDatasetsPage />
              </AdminSectionRoute>
            }
          />
          {(
            [
              ["extensions/plugins", "plugins"],
              ["system/update", "update"],
            ] as const
          ).map(([path, sectionId]) => (
            <Route
              key={path}
              path={path}
              element={
                <AdminSectionRoute sectionId={sectionId}>
                  {sectionId === "plugins" ? (
                    <AdminPluginsPage />
                  ) : (
                    <AdminUpdatePage />
                  )}
                </AdminSectionRoute>
              }
            />
          ))}
          <Route
            path="operations/tasks"
            element={
              <AdminSectionRoute sectionId="jobs">
                <AdminTaskPlatformPage key="definitions" view="definitions" />
              </AdminSectionRoute>
            }
          />
          <Route
            path="operations/schedules"
            element={
              <AdminSectionRoute sectionId="schedules">
                <AdminTaskPlatformPage key="schedules" view="schedules" />
              </AdminSectionRoute>
            }
          />
          <Route
            path="operations/history"
            element={
              <AdminSectionRoute sectionId="history">
                <AdminTaskPlatformPage key="history" view="history" />
              </AdminSectionRoute>
            }
          />
          <Route
            path="operations/logs"
            element={
              <AdminSectionRoute sectionId="logs">
                <AdminOperationalLogs />
              </AdminSectionRoute>
            }
          />
          <Route
            path="jobs"
            element={
              <AdminSectionRoute sectionId="jobs">
                <AdminJobsPage />
              </AdminSectionRoute>
            }
          />

          {/* Metadata */}
          <Route
            path="metadata/providers"
            element={
              <RequireMetadataAccess>
                <MetadataProvidersLayout />
              </RequireMetadataAccess>
            }
          >
            <Route path=":moduleId" element={<MetadataProvidersPage />} />
          </Route>
          <Route
            path="metadata/aggregation"
            element={
              <RequireMetadataAccess>
                <MetadataAggregationLayout />
              </RequireMetadataAccess>
            }
          >
            <Route path=":moduleId" element={<MetadataAggregationPage />} />
          </Route>
          <Route
            path="metadata/formatting"
            element={
              <AdminSectionRoute sectionId="metadataFormatting">
                <MetadataFormattingPage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="metadata/ratings"
            element={
              <AdminSectionRoute sectionId="ratings">
                <AdminRatingsPage />
              </AdminSectionRoute>
            }
          />

          {/* Conversion */}
          <Route
            path="conversion"
            element={
              <AdminSectionRoute sectionId="stage06">
                <AdminConversionPage />
              </AdminSectionRoute>
            }
          />

          {/* Access */}
          <Route
            path="access/users"
            element={
              <AdminSectionRoute sectionId="users">
                <AdminUsersPage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="access/roles"
            element={
              <AdminSectionRoute sectionId="roles">
                <AdminRolesPage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="access/permissions"
            element={
              <AdminSectionRoute sectionId="permissions">
                <AdminPermissionsPage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="access/moderation"
            element={
              <AdminSectionRoute sectionId="moderation">
                <AdminModerationPage />
              </AdminSectionRoute>
            }
          />

          {/* Integrations */}
          <Route
            path="integrations"
            element={
              <AdminSectionRoute sectionId="integrations">
                <AdminIntegrationsPage />
              </AdminSectionRoute>
            }
          />

          {/* System */}
          <Route
            path="system/configuration"
            element={
              <AdminSectionRoute sectionId="configuration">
                <AdminConfigurationPage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="system/appearance"
            element={
              <AdminSectionRoute sectionId="appearance">
                <AdminAppearancePage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="system/fonts"
            element={
              <AdminSectionRoute sectionId="fonts">
                <AdminFontsPage />
              </AdminSectionRoute>
            }
          />
          <Route
            path="system/audit"
            element={
              <AdminSectionRoute sectionId="audit">
                <AdminAuditPage />
              </AdminSectionRoute>
            }
          />

          {/* Legacy redirects */}
          <Route
            path="modules"
            element={<Navigate to="/admin/library/modules" replace />}
          />
          <Route
            path="users"
            element={<Navigate to="/admin/access/users" replace />}
          />
          <Route
            path="roles"
            element={<Navigate to="/admin/access/roles" replace />}
          />
          <Route
            path="permissions"
            element={<Navigate to="/admin/access/permissions" replace />}
          />
          <Route
            path="audit"
            element={<Navigate to="/admin/system/audit" replace />}
          />
          <Route
            path="metadata"
            element={<Navigate to="/admin/metadata/providers" replace />}
          />
          <Route
            path="metadata/:moduleId"
            element={<LegacyMetadataRedirect />}
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export function AppRouter() {
  const [queryClient] = useState(createFeyloreQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <ModulesProvider>
            <AnimationPolicyProvider>
              <ThemeSync />
              <FontSync />
              <InstanceLocaleSync />
              <Bootstrap />
            </AnimationPolicyProvider>
          </ModulesProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

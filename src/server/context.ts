import { ClubSelectionExperienceService } from "./modules/clubs/selection-experience.js";
import { ClubExperienceService } from "./modules/clubs/experience.js";
import { ClubUpcomingService } from "./modules/clubs/upcoming.js";
import { CalendarService } from "./modules/calendar/service.js";
import { PersonalCalendarService } from "./modules/calendar/personal.js";
import { ReminderService } from "./modules/calendar/reminders.js";
import { CalendarFeedService } from "./modules/calendar/feeds.js";
import { WishlistService } from "./modules/wishlist/service.js";
import { ClubPresenceService } from "./modules/clubs/presence.js";
import { ClubSelectionService } from "./modules/clubs/selection.js";
import { ClubReadsService } from "./modules/clubs/reads.js";
import type { AppConfig } from "./config.js";
import type { Database } from "./db/client.js";
import { StatsService } from "./modules/stats/service.js";
import { AuthService } from "./modules/auth/service.js";
import { AuthPolicyService } from "./modules/auth/auth-policy.js";
import { OidcService } from "./modules/auth/oidc/service.js";
import { AuthorizationService } from "./modules/authorization/service.js";
import { StorageService } from "./modules/storage/adapter.js";
import { FileService, FileReferenceRegistry } from "./modules/files/service.js";
import { MetadataProviderRegistry } from "./modules/metadata/registry.js";
import { MetadataService } from "./modules/metadata/service.js";
import { MetadataProviderInfrastructure } from "./modules/metadata/provider-infrastructure.js";
import { MetadataDatasetService } from "./modules/metadata/datasets.js";
import { MetadataEnrichmentService } from "./modules/metadata/enrichment.js";
import path from "node:path";
import { MetadataPolicyService } from "./modules/metadata/policy.js";
import { MetadataProvenanceService } from "./modules/metadata/provenance.js";
import { MetadataCanonicalService } from "./modules/metadata/canonical.js";
import { CustomFieldService } from "./modules/metadata/custom-fields.js";
import { SharedEditionMetadataService } from "./modules/metadata/editions.js";
import { ReleaseTrackService } from "./modules/user-state/release-tracks.js";
import { MetadataFormattingService } from "./modules/metadata/formatting.js";
import { bootstrapMetadataProviders } from "./modules/metadata/bootstrap.js";
import { getConfigEncryptionSecret } from "./security/secrets.js";
import { RatingConfigService } from "./modules/ratings/config-service.js";
import { UserRatingService } from "./modules/ratings/user-rating-service.js";
import { ReviewService } from "./modules/ratings/review-service.js";
import {
  ExternalPostingService,
  hardcoverExternalPostingAdapter,
  registerExternalPostingAdapter,
} from "./modules/ratings/external-posting.js";
import { JobService } from "./modules/jobs/service.js";
import { PostgresSearchIndex } from "./modules/search/index.js";
import { ShelfService } from "./modules/shelves/service.js";
import { ClubService } from "./modules/clubs/service.js";
import { OrderService } from "./modules/orders/service.js";
import { ImageDiscoveryService } from "./modules/images/discovery.js";
import { UniverseService } from "./modules/universes/service.js";
import { ClubDiscussionService } from "./modules/clubs/discussion.js";
import { ClubWorksService } from "./modules/clubs/works.js";
import { ClubScheduleService } from "./modules/clubs/schedules.js";
import { ClubCheckInService } from "./modules/clubs/check-ins.js";
import { ClubDiscussionAnchorsService } from "./modules/clubs/discussion-anchors.js";
import { ClubPollDiscoveryService } from "./modules/clubs/poll-discovery.js";
import { ClubPollsService } from "./modules/clubs/polls.js";
import { ClubQuotesService } from "./modules/clubs/quotes.js";
import { ClubOverviewService } from "./modules/clubs/overview.js";
import { DownloadService, DeviceService } from "./modules/downloads/service.js";
import { AuditService } from "./modules/audit/service.js";
import { RepresentationService } from "./modules/representations/service.js";
import { LibraryMembershipService } from "./modules/library-membership/service.js";
import { EpubPublicationService } from "./modules/books/epub-publication.js";
import { BooksService } from "./modules/books/service.js";
import { PhysicalHoldingService } from "./modules/books/physical-holdings.js";
import { AudiobooksService } from "./modules/audiobooks/service.js";
import { MusicService } from "./modules/music/service.js";
import { MoviesService } from "./modules/movies/service.js";
import { TvService } from "./modules/tv/service.js";
import { PodcastsService } from "./modules/podcasts/service.js";
import { UserStateService } from "./modules/user-state/service.js";
import { RelationshipService } from "./modules/relationships/service.js";
import { SettingsService } from "./modules/settings/service.js";
import { SystemSettingsService } from "./modules/settings/system-service.js";
import { MetadataPersistenceService } from "./modules/settings/metadata-persistence-service.js";
import { MetadataPersistenceSyncService } from "./modules/metadata/metadata-persistence-sync.js";
import { ApplicationConfigService } from "./modules/settings/application-config-service.js";
import { CoverPipeline } from "./modules/metadata/cover.js";
import { LibraryService } from "./modules/libraries/service.js";
import { IntakeService } from "./modules/intake/service.js";
import { IntakeWatcher } from "./modules/intake/watcher.js";
import { MediaConversionService } from "./modules/media-processing/conversion/service.js";
import { MediaAlignmentService } from "./modules/media-processing/alignment.js";
import { MediaOrganizationService } from "./modules/media-processing/organization.js";
import { ActivityService } from "./modules/activity/service.js";
import { PlaybackService } from "./modules/playback/service.js";
import { ReadingProgressService } from "./modules/reading-progress/service.js";
import { ReadingHistoryService } from "./modules/reading-history/service.js";
import { ReadingJournalService } from "./modules/reading-journal/service.js";
import { ReadingActivityService } from "./modules/reading-activity/service.js";
import { ReadingSessionService } from "./modules/reading-sessions/service.js";
import { getReadingSessionPolicy } from "./modules/reading-sessions/policy.js";
import { createAudiobooksMediaProcessor } from "./modules/playback/processors/audiobooks.js";
import { createPodcastsMediaProcessor } from "./modules/playback/processors/podcasts.js";
import { createMusicMediaProcessor } from "./modules/playback/processors/music.js";
import { createMoviesMediaProcessor } from "./modules/playback/processors/movies.js";
import { createTvMediaProcessor } from "./modules/playback/processors/tv.js";
import { registerMediaProcessor } from "./modules/playback/processors/registry.js";
import { HomeService } from "./modules/home/service.js";
import { GoalService } from "./modules/goals/service.js";
import { ChallengeService } from "./modules/challenges/service.js";
import { ProfileService } from "./modules/users/profile-service.js";
import { ProfilePlatformService } from "./modules/profiles/service.js";
import { SocialRelationshipService } from "./modules/social/relationships.js";
import { SocialCommentService } from "./modules/social/comments.js";
import { ModerationService } from "./modules/social/moderation.js";
import { RecommendationService } from "./modules/social/recommendations.js";
import { InvitationService } from "./modules/social/invitations.js";
import { SocialActivityProjectionService } from "./modules/social/activity.js";
import { SocialDiscoveryService } from "./modules/social/discovery.js";
import { MusicPlaylistSocialService } from "./modules/music/playlists-social.js";
import { MessagingService } from "./modules/messaging/service.js";
import { ConversationExpansionService } from "./modules/messaging/expansion.js";
import { UserAdminService } from "./modules/users/admin-service.js";
import { RoleAdminService } from "./modules/authorization/role-admin-service.js";
import { MailService } from "./modules/mail/service.js";
import { PasswordResetService } from "./modules/auth/password-reset.js";
import { ApplicationUpdates } from "./modules/settings/application-updates.js";
import { PeopleService } from "./modules/people/service.js";
import { PersonCanonicalService } from "./modules/people/person-canonical.js";
import { PresenceService } from "./modules/presence/service.js";
import { PresenceRealtimeHub } from "./modules/presence/realtime.js";
import { DomainEventBus } from "./modules/notifications/events.js";
import {
  NotificationService,
  registerNotificationSource,
} from "./modules/notifications/service.js";
import { NotificationSourceRegistry } from "./modules/notifications/sources.js";
import { PgBossEmailChannel } from "./modules/notifications/channels.js";
import { SystemAnnouncementSource } from "./modules/notifications/sources/system-announcement.js";
import { MentionNotificationSource } from "./modules/notifications/sources/mention.js";
import { UserBlockService } from "./modules/users/blocks-service.js";
import { MentionService } from "./modules/mentions/service.js";
import { PlaybackPartyRealtimeHub } from "./modules/playback/party-realtime.js";
import { PlaybackPartyService } from "./modules/playback/parties.js";
import { createWatchPartyNotificationSources } from "./modules/notifications/sources/playback-party.js";
import { FederationPolicyService } from "./modules/federation/index.js";
import { ContentAudiencePolicyService } from "./modules/audience/policy.js";
import { RealtimeHub } from "./modules/realtime/hub.js";
import { AchievementEarnedSource } from "./modules/notifications/sources/achievement-earned.js";
import { ChallengeInviteSource } from "./modules/notifications/sources/challenge-invite.js";
import {
  ChallengeCompletedSource,
  ChallengeEndingSoonSource,
  ChallengeMilestoneSource,
  ChallengeStartedSource,
} from "./modules/notifications/sources/challenge-lifecycle.js";
import {
  GoalCompletedSource,
  GoalMilestoneSource,
} from "./modules/notifications/sources/goal-lifecycle.js";
import { AchievementService } from "./modules/achievements/service.js";
import {
  createChallengeAchievementGuard,
  createClubAchievementGuard,
  createGoalAchievementGuard,
  createSystemAchievementGuard,
} from "./modules/achievements/source-guards.js";
import { FontRegistryService } from "./modules/fonts/service.js";
import { ReaderTypographyService } from "./modules/fonts/reader-typography.js";
import { VideoTranscodeService } from "./modules/video/transcode.js";
import { VideoDomainService } from "./modules/video/domain-service.js";
import { MusicDomainService } from "./modules/music/music-domain-service.js";
import { PodcastDomainService } from "./modules/podcasts/podcast-domain-service.js";
import { ClientAppCredentialsService } from "./modules/music/client-credentials.js";
import { PersonalScrobbleService } from "./modules/connected-accounts/scrobbling.js";
import { ConnectedAccountsService } from "./modules/connected-accounts/service.js";
import { LiveTvService } from "./modules/tv/live-tv/service.js";
import { ChannelRealtimeHub } from "./modules/channels/realtime-hub.js";
import { FeyloreChannelsService } from "./modules/channels/service.js";
import { ComicsService } from "./modules/comics/service.js";

export interface AppContext {
  updates: ApplicationUpdates;
  config: AppConfig;
  db: Database;
  auth: AuthService;
  authPolicy: AuthPolicyService;
  oidc?: OidcService;
  authz: AuthorizationService;
  storage: StorageService;
  files: FileService;
  fileRegistry: FileReferenceRegistry;
  metadataRegistry: MetadataProviderRegistry;
  metadata: MetadataService;
  metadataPolicy: MetadataPolicyService;
  metadataProvenance: MetadataProvenanceService;
  metadataCanonical: MetadataCanonicalService;
  customFields: CustomFieldService;
  editions: SharedEditionMetadataService;
  releaseTracks: ReleaseTrackService;
  metadataFormatting: MetadataFormattingService;
  systemSettings: SystemSettingsService;
  metadataPersistence: MetadataPersistenceService;
  metadataPersistenceSync: MetadataPersistenceSyncService;
  applicationConfig: ApplicationConfigService;
  jobs: JobService;
  search: PostgresSearchIndex;
  shelves: ShelfService;
  orders: OrderService;
  imageDiscovery: ImageDiscoveryService;
  universes: UniverseService;
  goals: GoalService;
  challenges: ChallengeService;
  achievements: AchievementService;
  clubs: ClubService;
  clubDiscussion: ClubDiscussionService;
  clubWorks: ClubWorksService;
  clubReads: ClubReadsService;
  clubExperience: ClubExperienceService;
  clubUpcoming: ClubUpcomingService;
  calendar: CalendarService;
  personalCalendar: PersonalCalendarService;
  reminders: ReminderService;
  calendarFeeds: CalendarFeedService;
  wishlist: WishlistService;
  clubPresence: ClubPresenceService;
  clubSelection: ClubSelectionService;
  clubSelectionExperience: ClubSelectionExperienceService;
  clubSchedules: ClubScheduleService;
  clubCheckIns: ClubCheckInService;
  clubDiscussionAnchors: ClubDiscussionAnchorsService;
  clubPolls: ClubPollsService;
  clubQuotes: ClubQuotesService;
  clubOverview: ClubOverviewService;
  userBlocks: UserBlockService;
  socialRelationships: SocialRelationshipService;
  socialComments: SocialCommentService;
  moderation: ModerationService;
  socialRecommendations: RecommendationService;
  socialInvitations: InvitationService;
  socialActivity: SocialActivityProjectionService;
  socialDiscovery: SocialDiscoveryService;
  musicPlaylistSocial: MusicPlaylistSocialService;
  messaging: MessagingService;
  conversationExpansion: ConversationExpansionService;
  mentions: MentionService;
  playbackPartyRealtime: PlaybackPartyRealtimeHub;
  playbackParties: PlaybackPartyService;
  federationPolicy: FederationPolicyService;
  audience: ContentAudiencePolicyService;
  realtime: RealtimeHub;
  downloads: DownloadService;
  devices: DeviceService;
  audit: AuditService;
  representations: RepresentationService;
  libraryMembership: LibraryMembershipService;
  physicalHoldings: PhysicalHoldingService;
  books: BooksService;
  comics: ComicsService;
  audiobooks: AudiobooksService;
  music: MusicService;
  movies: MoviesService;
  tv: TvService;
  podcasts: PodcastsService;
  userState: UserStateService;
  relationships: RelationshipService;
  epubPublication: EpubPublicationService;
  settings: SettingsService;
  coverPipeline: CoverPipeline;
  libraries: LibraryService;
  intake: IntakeService;
  intakeWatcher: IntakeWatcher;
  conversion: MediaConversionService;
  alignment: MediaAlignmentService;
  organization: MediaOrganizationService;
  activity: ActivityService;
  playback: PlaybackService;
  readingProgress: ReadingProgressService;
  readingHistory: ReadingHistoryService;
  readingJournal: ReadingJournalService;
  readingActivity: ReadingActivityService;
  readingSessions: ReadingSessionService;
  home: HomeService;
  profiles: ProfileService;
  profilePlatform: ProfilePlatformService;
  userAdmin: UserAdminService;
  roleAdmin: RoleAdminService;
  mail: MailService;
  passwordReset: PasswordResetService;
  people: PeopleService;
  personCanonical: PersonCanonicalService;
  presence: PresenceService;
  presenceRealtime: PresenceRealtimeHub;
  ratingsConfig: RatingConfigService;
  userRatings: UserRatingService;
  reviews: ReviewService;
  externalPosting: ExternalPostingService;
  domainEvents: DomainEventBus;
  notifications: NotificationService;
  stats: StatsService;
  fonts: FontRegistryService;
  readerTypography: ReaderTypographyService;
  videoTranscode: VideoTranscodeService;
  videoDomain: VideoDomainService;
  musicDomain: MusicDomainService;
  podcastDomain: PodcastDomainService;
  clientCredentials: ClientAppCredentialsService;
  scrobbling: PersonalScrobbleService;
  connectedAccounts: ConnectedAccountsService;
  liveTv: LiveTvService;
  channelRealtime: ChannelRealtimeHub;
  feyloreChannels: FeyloreChannelsService;
}

export function createContext(config: AppConfig, db: Database): AppContext {
  const authz = new AuthorizationService(db);
  const devices = new DeviceService(db);
  const auth = new AuthService(
    db,
    config.SESSION_SECRET,
    authz,
    devices,
    config.SEED_MODE,
  );
  const authPolicy = new AuthPolicyService(config.auth, config.oidc);
  const mail = new MailService(config.smtp);
  const passwordReset = new PasswordResetService(
    db,
    config.SESSION_SECRET,
    config.APP_URL,
    auth,
    authPolicy,
    mail,
  );
  const oidc = config.oidc
    ? new OidcService(db, config.oidc, auth, authz, () =>
        applicationConfig.getDefaultLocale(),
      )
    : undefined;
  const storage = new StorageService();
  const fileRegistry = new FileReferenceRegistry();
  const files = new FileService(db, storage, fileRegistry);
  const encryptionSecret = getConfigEncryptionSecret(config.SESSION_SECRET);
  const metadataRegistry = new MetadataProviderRegistry(
    new MetadataProviderInfrastructure(db, encryptionSecret),
  );
  bootstrapMetadataProviders(metadataRegistry);
  metadataRegistry.datasets = new MetadataDatasetService(
    db,
    metadataRegistry,
    path.join(config.STORAGE_ROOT, ".metadata-datasets"),
  );
  const metadata = new MetadataService(db, metadataRegistry, encryptionSecret);
  const metadataPolicy = new MetadataPolicyService(db, metadataRegistry);
  const customFields = new CustomFieldService(db);
  const editions = new SharedEditionMetadataService(db);
  const releaseTracks = new ReleaseTrackService(db);
  const metadataFormatting = new MetadataFormattingService(db);
  const metadataProvenance = new MetadataProvenanceService(db);
  const systemSettings = new SystemSettingsService(db);
  const metadataPersistence = new MetadataPersistenceService(db);
  const applicationConfig = new ApplicationConfigService(db, files);
  const jobs = new JobService(
    db,
    config.DATABASE_URL,
    undefined,
    config.JOB_ATTEMPT_RETENTION_DAYS,
  );
  const search = new PostgresSearchIndex(db);
  const downloads = new DownloadService(db);
  const profiles = new ProfileService(db, files);
  const profilePlatform = new ProfilePlatformService(db);
  const stats = new StatsService(db, profiles);
  const userAdmin = new UserAdminService(
    db,
    authz,
    profiles,
    applicationConfig,
  );
  const roleAdmin = new RoleAdminService(db);
  const audit = new AuditService(db);
  const representations = new RepresentationService(db);
  const libraryMembership = new LibraryMembershipService(db);
  const physicalHoldings = new PhysicalHoldingService(db);
  const userState = new UserStateService(db);
  const relationships = new RelationshipService(db, authz);
  const people = new PeopleService(db);
  const personCanonical = new PersonCanonicalService(
    metadata,
    metadataProvenance,
    people,
  );
  const books = new BooksService(
    db,
    representations,
    libraryMembership,
    files,
    metadata,
    metadataPolicy,
    metadataProvenance,
    customFields,
    userState,
    relationships,
    search,
    people,
    editions,
    releaseTracks,
  );
  const comics = new ComicsService(db, files, config, search);
  const metadataPersistenceSync = new MetadataPersistenceSyncService(
    db,
    files,
    storage,
    books,
    metadataPersistence,
    jobs,
  );
  const metadataCanonical = new MetadataCanonicalService(
    metadata,
    metadataProvenance,
    books,
    (bookId) => metadataPersistenceSync.enqueueBookSync(bookId),
  );
  const audiobooks = new AudiobooksService(
    db,
    representations,
    libraryMembership,
    files,
    metadata,
    userState,
    relationships,
    search,
    people,
  );
  const music = new MusicService(
    db,
    representations,
    libraryMembership,
    files,
    metadata,
    userState,
    search,
    people,
  );
  const movies = new MoviesService(
    db,
    representations,
    libraryMembership,
    files,
    metadata,
    userState,
    search,
  );
  const tv = new TvService(
    db,
    representations,
    libraryMembership,
    files,
    metadata,
    userState,
    search,
  );
  const podcasts = new PodcastsService(db, representations, files, search);
  const clubs = new ClubService(db);
  const shelves = new ShelfService(
    db,
    books,
    movies,
    libraryMembership,
    userState,
    audiobooks,
    music,
    tv,
    podcasts,
    systemSettings,
    applicationConfig,
    clubs,
    files,
    comics,
    physicalHoldings,
  );
  const goals = new GoalService(db);
  const challenges = new ChallengeService(db, systemSettings);
  const domainEvents = new DomainEventBus(jobs.execution.logs);
  const notificationSourceRegistry = new NotificationSourceRegistry();
  const notifications = new NotificationService(
    db,
    notificationSourceRegistry,
    new PgBossEmailChannel(db, jobs, () => mail.isConfigured()),
  );
  registerNotificationSource(
    domainEvents,
    notificationSourceRegistry,
    notifications,
    new SystemAnnouncementSource(),
  );
  const userBlocks = new UserBlockService(db);
  const socialRelationships = new SocialRelationshipService(db, userBlocks);
  profilePlatform.setRelationships(socialRelationships);
  const socialComments = new SocialCommentService(
    db,
    userBlocks,
    profiles,
    shelves,
  );
  const moderation = new ModerationService(db);
  const federationPolicy = new FederationPolicyService(db, systemSettings);
  const audience = new ContentAudiencePolicyService(db, federationPolicy);
  const realtime = new RealtimeHub(db, config.DATABASE_URL);
  notifications.setRealtimeHub(realtime);
  registerNotificationSource(
    domainEvents,
    notificationSourceRegistry,
    notifications,
    new MentionNotificationSource(db, userBlocks),
  );
  for (const source of createWatchPartyNotificationSources(db)) {
    registerNotificationSource(
      domainEvents,
      notificationSourceRegistry,
      notifications,
      source,
    );
  }
  registerNotificationSource(
    domainEvents,
    notificationSourceRegistry,
    notifications,
    new AchievementEarnedSource(),
  );
  registerNotificationSource(
    domainEvents,
    notificationSourceRegistry,
    notifications,
    new ChallengeInviteSource(),
  );
  registerNotificationSource(
    domainEvents,
    notificationSourceRegistry,
    notifications,
    new ChallengeStartedSource(db),
  );
  registerNotificationSource(
    domainEvents,
    notificationSourceRegistry,
    notifications,
    new ChallengeEndingSoonSource(db),
  );
  registerNotificationSource(
    domainEvents,
    notificationSourceRegistry,
    notifications,
    new ChallengeMilestoneSource(db),
  );
  registerNotificationSource(
    domainEvents,
    notificationSourceRegistry,
    notifications,
    new ChallengeCompletedSource(),
  );
  registerNotificationSource(
    domainEvents,
    notificationSourceRegistry,
    notifications,
    new GoalMilestoneSource(db),
  );
  registerNotificationSource(
    domainEvents,
    notificationSourceRegistry,
    notifications,
    new GoalCompletedSource(),
  );
  const orders = new OrderService(
    db,
    shelves,
    clubs,
    search,
    libraryMembership,
  );
  const imageDiscovery = new ImageDiscoveryService();
  const universes = new UniverseService(
    db,
    shelves,
    orders,
    files,
    systemSettings,
    imageDiscovery,
  );
  shelves.setOrderCloner(orders);
  challenges.setClubService(clubs);
  const clubDiscussion = new ClubDiscussionService(db, clubs, userState, tv);
  clubDiscussion.setDomainEvents(domainEvents);
  const mentions = new MentionService(db, clubs, shelves, userBlocks);
  const messaging = new MessagingService(
    db,
    userBlocks,
    socialRelationships,
    mentions,
  );
  messaging.setRealtimeHub(realtime);
  const conversationExpansion = new ConversationExpansionService(db, messaging);
  mentions.setDomainEvents(domainEvents);
  clubDiscussion.setMentions(mentions);
  universes.setMentions(mentions);
  const clubWorks = new ClubWorksService(
    db,
    clubs,
    books,
    movies,
    tv,
    userState,
  );
  clubs.setClubWorksService(clubWorks);
  const clubReads = new ClubReadsService(db, clubs, clubWorks);
  const clubSelection = new ClubSelectionService(db, clubs, clubWorks, shelves);
  const clubSelectionExperience = new ClubSelectionExperienceService(
    db,
    clubs,
    books,
    search,
  );
  const clubSchedules = new ClubScheduleService(
    db,
    clubs,
    clubWorks,
    clubDiscussion,
    orders,
  );
  const clubCheckIns = new ClubCheckInService(db, clubs, clubSchedules);
  const clubPollDiscovery = new ClubPollDiscoveryService(db);
  const clubPolls = new ClubPollsService(
    db,
    clubs,
    clubWorks,
    clubPollDiscovery,
  );
  const clubQuotes = new ClubQuotesService(db, clubs, clubWorks, userState);
  const clubDiscussionAnchors = new ClubDiscussionAnchorsService(
    db,
    clubs,
    clubCheckIns,
    clubDiscussion,
  );
  const clubOverview = new ClubOverviewService(
    clubs,
    clubCheckIns,
    clubWorks,
    clubDiscussionAnchors,
    clubPolls,
    clubQuotes,
    userState,
  );
  const epubPublication = new EpubPublicationService(files);
  const settings = new SettingsService(db);
  const coverPipeline = new CoverPipeline(db, files, representations);

  representations.registerDetachHandler(fileRegistry);

  books.setPhysicalHoldingService(physicalHoldings);
  books.setJobService(jobs);
  audiobooks.setJobService(jobs);
  music.setJobService(jobs);
  movies.setJobService(jobs);
  podcasts.setNotifications(notifications);
  podcasts.setJobService(jobs);
  podcasts.setCoverPipeline(coverPipeline);
  podcasts.setEncryptionSecret(encryptionSecret);

  registerMediaProcessor(createAudiobooksMediaProcessor(files));
  registerMediaProcessor(createPodcastsMediaProcessor(files));
  registerMediaProcessor(createMusicMediaProcessor(files));
  registerMediaProcessor(createMoviesMediaProcessor(files));
  registerMediaProcessor(createTvMediaProcessor(files));

  const libraries = new LibraryService(db, files);
  const activity = new ActivityService(db);
  goals.setActivityService(activity);
  goals.setAudiencePolicy(audience);
  goals.setDomainEvents(domainEvents);

  const achievements = new AchievementService(db, systemSettings);
  achievements.registerSourceGuard("system", createSystemAchievementGuard());
  achievements.registerSourceGuard(
    "goal",
    createGoalAchievementGuard(db, audience),
  );
  achievements.registerSourceGuard("club", createClubAchievementGuard(db));
  achievements.registerSourceGuard(
    "challenge",
    createChallengeAchievementGuard(db),
  );
  achievements.setActivityService(activity);
  achievements.setDomainEvents(domainEvents);
  goals.setAchievementService(achievements);
  challenges.setActivityService(activity);
  challenges.setAchievementService(achievements);
  challenges.setDomainEvents(domainEvents);

  const playback = new PlaybackService(
    db,
    libraryMembership,
    representations,
    files,
    userState,
    activity,
  );
  const playbackPartyRealtime = new PlaybackPartyRealtimeHub();
  const playbackParties = new PlaybackPartyService(
    db,
    clubs,
    playback,
    files,
    playbackPartyRealtime,
    mentions,
  );
  playbackParties.setDomainEvents(domainEvents);
  clubs.setOnMembershipRevoked((clubId, userId) => {
    playbackPartyRealtime.invalidateClubMember(clubId, userId);
  });

  const readingSessionPolicy = getReadingSessionPolicy(config);
  const readingHistory = new ReadingHistoryService(db);
  const readingJournal = new ReadingJournalService(db);
  const readingProgress = new ReadingProgressService(
    db,
    libraryMembership,
    representations,
  );
  readingProgress.setReadingHistoryService(readingHistory);
  const readingSessions = new ReadingSessionService(db, readingSessionPolicy);
  const readingActivity = new ReadingActivityService(
    db,
    readingProgress,
    readingSessions,
    readingSessionPolicy,
  );
  books.setReadingProgressService(readingProgress);
  books.setReadingHistoryService(readingHistory);
  books.setReadingJournalService(readingJournal);
  clubWorks.setReadingProgressService(readingProgress);

  const home = new HomeService(
    db,
    books,
    comics,
    audiobooks,
    music,
    movies,
    activity,
    shelves,
    libraryMembership,
    tv,
    goals,
  );

  metadata.enrichment = new MetadataEnrichmentService(
    db,
    metadata,
    metadataPolicy,
    metadataRegistry,
    {
      books,
      audiobooks,
      music,
      movies,
      tv,
      podcasts,
      canonical: metadataCanonical,
    },
  );
  const conversion = new MediaConversionService(db, config, files);
  const alignment = new MediaAlignmentService(db, config, files);
  const organization = new MediaOrganizationService(db, files);
  const intake = new IntakeService(db, config, files, libraries, jobs);
  intake.setPreConvertHook((inputPath, format, workDir, signal) =>
    conversion.convertFileToEpub(
      inputPath,
      format as "epub" | "fb2" | "mobi" | "azw" | "azw3",
      workDir,
      signal,
    ),
  );
  const intakeWatcher = new IntakeWatcher(db, files, intake);

  const ratingsConfig = new RatingConfigService(db);
  const userRatings = new UserRatingService(db);
  const clubUpcoming = new ClubUpcomingService(db, clubs);
  const personalCalendar = new PersonalCalendarService(db);
  const wishlist = new WishlistService(db, audience);
  const calendar = new CalendarService(
    db,
    clubUpcoming,
    goals,
    challenges,
    systemSettings,
    personalCalendar,
  );
  const reminders = new ReminderService(db, notifications, calendar);
  const calendarFeeds = new CalendarFeedService(db, calendar, authz);
  const clubExperience = new ClubExperienceService(
    db,
    clubs,
    books,
    readingProgress,
    userState,
    ratingsConfig,
    clubSelection,
    clubUpcoming,
  );
  const clubPresence = new ClubPresenceService(db, clubs, ratingsConfig);
  clubOverview.setExperienceService(clubExperience);
  clubDiscussion.setPrimaryProgress(readingProgress);
  clubDiscussion.setBooks(books);
  clubQuotes.setPrimaryProgress(readingProgress);
  const reviews = new ReviewService(db, ratingsConfig);
  const presence = new PresenceService(
    db,
    profiles,
    libraryMembership,
    systemSettings,
  );
  stats.setDisclosureDeps(libraryMembership, systemSettings);
  const presenceRealtime = new PresenceRealtimeHub();
  presence.setRealtimeHub(presenceRealtime);
  presence.setUnifiedRealtimeHub(realtime);
  const socialRecommendations = new RecommendationService(db, userBlocks);
  socialRecommendations.setRealtimeHub(realtime);
  const socialInvitations = new InvitationService(db, userBlocks);
  socialInvitations.setRealtimeHub(realtime);
  const socialActivity = new SocialActivityProjectionService(
    db,
    userBlocks,
    socialRelationships,
    presence,
  );
  const socialDiscovery = new SocialDiscoveryService(db, userBlocks);
  const musicPlaylistSocial = new MusicPlaylistSocialService(db, userBlocks);
  playbackParties.setUnifiedRealtimeHub(realtime);
  userBlocks.setOnBlockChanged(async (blockerId, blockedId) => {
    await presenceRealtime.publishForUser(blockerId, "privacy");
    await presenceRealtime.publishForUser(blockedId, "privacy");
    await realtime.publishSignal({
      topic: "social",
      eventType: "relationship.blocked",
      targetUserIds: [blockerId, blockedId],
      entityId: blockedId,
    });
  });
  realtime.onSignal(async (signal) => {
    if (
      signal.topic === "presence" &&
      signal.eventType === "presence.changed" &&
      signal.entityId
    ) {
      const reason =
        typeof signal.meta?.reason === "string"
          ? (signal.meta.reason as
              | "ended"
              | "expired"
              | "privacy"
              | "access_revoked"
              | "module_disabled"
              | "invisible")
          : "ended";
      await presenceRealtime.publishForUser(signal.entityId, reason);
    } else if (
      signal.topic === "party" &&
      signal.eventType === "party.ended" &&
      signal.entityId
    ) {
      const status =
        signal.meta?.status === "cancelled" ? "cancelled" : "ended";
      const reason =
        typeof signal.meta?.reason === "string"
          ? signal.meta.reason
          : undefined;
      playbackPartyRealtime.closeParty(signal.entityId, status, reason);
    }
  });
  libraryMembership.setOnRemoved(async () => {
    await presenceRealtime.publishAllWatched("access_revoked");
  });
  const externalPosting = new ExternalPostingService(
    db,
    ratingsConfig,
    encryptionSecret,
  );
  registerExternalPostingAdapter(hardcoverExternalPostingAdapter);

  // In dev (tsx): src/server/ → ../../assets
  // In prod (tsc): dist/server/server/ → ../../../assets
  // Use process.cwd() as a reliable project root.
  const assetsRoot = path.resolve(process.cwd(), "assets");
  const fonts = new FontRegistryService({
    db,
    files,
    assetsRoot,
    audit,
  });
  const readerTypography = new ReaderTypographyService(db);
  const videoTranscode = new VideoTranscodeService(db);
  const videoDomain = new VideoDomainService(db);
  const musicDomain = new MusicDomainService(db);
  const podcastDomain = new PodcastDomainService(
    db,
    podcasts,
    files,
    representations,
    search,
    encryptionSecret,
    coverPipeline,
  );
  const connectedAccounts = new ConnectedAccountsService(db, encryptionSecret);
  const clientCredentials = new ClientAppCredentialsService(
    db,
    encryptionSecret,
  );
  const scrobbling = new PersonalScrobbleService(db, connectedAccounts);
  const liveTv = new LiveTvService(db, encryptionSecret);
  const channelRealtime = new ChannelRealtimeHub();
  const feyloreChannels = new FeyloreChannelsService(
    db,
    libraryMembership,
    playback,
    liveTv,
    channelRealtime,
    userState,
    search,
  );

  return {
    updates: new ApplicationUpdates(db, jobs, notifications),
    config,
    db,
    auth,
    authPolicy,
    oidc,
    authz,
    storage,
    files,
    fileRegistry,
    metadataRegistry,
    metadata,
    metadataPolicy,
    metadataProvenance,
    metadataCanonical,
    customFields,
    editions,
    releaseTracks,
    metadataFormatting,
    systemSettings,
    metadataPersistence,
    metadataPersistenceSync,
    applicationConfig,
    jobs,
    search,
    shelves,
    orders,
    imageDiscovery,
    universes,
    goals,
    challenges,
    achievements,
    clubs,
    clubDiscussion,
    clubWorks,
    clubReads,
    clubExperience,
    clubUpcoming,
    calendar,
    personalCalendar,
    reminders,
    calendarFeeds,
    wishlist,
    clubPresence,
    clubSelection,
    clubSelectionExperience,
    clubSchedules,
    clubCheckIns,
    clubDiscussionAnchors,
    clubPolls,
    clubQuotes,
    clubOverview,
    userBlocks,
    socialRelationships,
    socialComments,
    moderation,
    socialRecommendations,
    socialInvitations,
    socialActivity,
    socialDiscovery,
    musicPlaylistSocial,
    messaging,
    conversationExpansion,
    mentions,
    playbackPartyRealtime,
    playbackParties,
    federationPolicy,
    audience,
    realtime,
    downloads,
    devices,
    audit,
    representations,
    libraryMembership,
    physicalHoldings,
    books,
    comics,
    audiobooks,
    music,
    movies,
    tv,
    podcasts,
    userState,
    relationships,
    epubPublication,
    settings,
    coverPipeline,
    libraries,
    intake,
    intakeWatcher,
    conversion,
    alignment,
    organization,
    activity,
    playback,
    readingProgress,
    readingHistory,
    readingJournal,
    readingActivity,
    readingSessions,
    home,
    profiles,
    profilePlatform,
    userAdmin,
    roleAdmin,
    mail,
    passwordReset,
    people,
    personCanonical,
    presence,
    presenceRealtime,
    ratingsConfig,
    userRatings,
    reviews,
    externalPosting,
    domainEvents,
    notifications,
    stats,
    fonts,
    readerTypography,
    videoTranscode,
    videoDomain,
    musicDomain,
    podcastDomain,
    clientCredentials,
    scrobbling,
    connectedAccounts,
    liveTv,
    channelRealtime,
    feyloreChannels,
  };
}

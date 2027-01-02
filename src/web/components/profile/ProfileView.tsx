import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { api, formatApiError } from "../../app/api";
import {
  type ProfileAchievementView,
  type ProfileMediaPreferencesView,
  type ProfileSharedInterestsView,
  type ViewerProfileView,
} from "@shared/profile-platform";
import { Button, ButtonLink } from "../primitives";
import {
  Badge,
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Menu,
  Notice,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
  type MenuItemOption,
} from "../ui";
import { EmptyState } from "../states";
import { Icon } from "../icons/Icon";
import {
  UiClubsIcon,
  UiCopyIcon,
  UiLockIcon,
  UiPenIcon,
  UiSettingsIcon,
  UiShareIcon,
} from "../icons/ui-icons";
import { UserIdentity } from "../users";
import { CommentThread } from "../social/CommentThread";
import { ARTIFACT_REGISTRY } from "./artifactRegistry";
import { AchievementIcon } from "../achievements/AchievementIcon";
import { ChallengeProfileSection } from "../../app/pages/ChallengePages";
import { PresenceLine } from "./PresenceLine";
import { ProfileCover } from "./ProfileArtwork";
import { ProfileHeader } from "./ProfileHeader";
import styles from "./profile.module.css";

/** Only known-safe accent values reach the stylesheet. */
function safeAccent(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return trimmed;
  if (/^[a-zA-Z][a-zA-Z-]{2,24}$/.test(trimmed)) return trimmed;
  return null;
}

const DOMAIN_LABELS: Record<string, string> = {
  book: "Books",
  books: "Books",
  comic: "Comics",
  comics: "Comics",
  audiobook: "Audiobooks",
  audiobooks: "Audiobooks",
  podcast: "Podcasts",
  podcasts: "Podcasts",
  album: "Music",
  music: "Music",
  movie: "Movies",
  movies: "Movies",
  show: "TV",
  tv: "TV",
};

type FollowPerson = {
  id?: string;
  userId?: string;
  displayName: string;
  discriminator?: string | null;
  profileHandle?: string | null;
  avatarUrl?: string;
};

export function ProfileView({ handle }: { handle: string }) {
  const { t } = useTranslation("profile");
  const navigate = useNavigate();
  const [profile, setProfile] = useState<ViewerProfileView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [followBusy, setFollowBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{
    text: string;
    tone: "info" | "warning" | "danger";
  } | null>(null);
  const [confirmBlockOpen, setConfirmBlockOpen] = useState(false);
  const [followDialog, setFollowDialog] = useState<
    "followers" | "following" | null
  >(null);
  const [followList, setFollowList] = useState<FollowPerson[]>([]);
  const [followLoading, setFollowLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<string>("comments");

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    setProfile(null);
    setActionFeedback(null);
    void api<{ data: ViewerProfileView }>(
      `/u/${encodeURIComponent(handle)}/full`,
    )
      .then((res) => {
        if (live) setProfile(res.data);
      })
      .catch((err) => {
        if (!live) return;
        setProfile(null);
        setError(
          err instanceof Error
            ? err.message
            : t("loadError", { defaultValue: "Profile not found." }),
        );
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [handle, t]);

  const normalizedArtifacts = profile
    ? profile.artifacts
        .map((artifact) => {
          const normalized =
            artifact.artifactType === "shelf-preview"
              ? "shelf"
              : artifact.artifactType;
          const def =
            ARTIFACT_REGISTRY[normalized as keyof typeof ARTIFACT_REGISTRY];
          if (!def) return null;
          const body = def.render({
            data: artifact.data,
            config: artifact.config,
            owner: {
              id: profile.id,
              displayName: profile.displayName,
              discriminator: profile.discriminator,
              profileHandle: profile.profileHandle,
            },
          });
          if (!body) return null;
          return {
            artifact: { ...artifact, artifactType: normalized },
            def,
            body,
          };
        })
        .filter((entry) => entry !== null)
    : [];

  const hasContent =
    normalizedArtifacts.length > 0 ||
    (profile
      ? profile.obsessions.length > 0 ||
        profile.goals.length > 0 ||
        profile.recentAchievements.length > 0
      : false);
  const showStatsTab = normalizedArtifacts.some(
    ({ artifact }) => artifact.artifactType === "stats",
  );
  const showCommentsTab = Boolean(
    profile && profile.appearance.cosmetics.commentsEnabled !== false,
  );
  const showGoalsTab = profile ? profile.goals.length > 0 : false;
  const statsArtifact = normalizedArtifacts.find(
    ({ artifact }) => artifact.artifactType === "stats",
  );
  const gridArtifacts = normalizedArtifacts.filter(
    ({ artifact }) => artifact.artifactType !== "stats",
  );

  useEffect(() => {
    if (activeTab === "stats" && showStatsTab) return;
    if (activeTab === "goals" && showGoalsTab) return;
    if (activeTab === "comments" && showCommentsTab) return;
    setActiveTab(showStatsTab ? "stats" : showGoalsTab ? "goals" : "comments");
  }, [activeTab, showGoalsTab, showCommentsTab, showStatsTab]);

  async function toggleFollow() {
    if (!profile || followBusy) return;
    setFollowBusy(true);
    setActionFeedback(null);
    try {
      const method = profile.isFollowing ? "DELETE" : "POST";
      const res = await api<{
        data: { isFollowing: boolean; followers: number; following: number };
      }>(`/users/${encodeURIComponent(profile.id)}/follow`, {
        method,
      });
      const nextFollowing = res.data.isFollowing;
      const isFollower = profile.relationship?.isFollower ?? false;
      setProfile({
        ...profile,
        isFollowing: nextFollowing,
        relationship: profile.relationship
          ? {
              ...profile.relationship,
              isFollowing: nextFollowing,
              isFriend: nextFollowing && isFollower,
            }
          : undefined,
        counts: {
          followers: res.data.followers,
          following: res.data.following,
        },
      });
    } catch (err) {
      setActionFeedback({
        text: formatApiError(
          err,
          t("followError", { defaultValue: "Could not update follow status." }),
        ),
        tone: "danger",
      });
    } finally {
      setFollowBusy(false);
    }
  }

  async function toggleMute() {
    if (!profile || actionBusy) return;
    setActionBusy(true);
    setActionFeedback(null);
    const currentlyMuted = profile.relationship?.isMuted ?? false;
    try {
      await api(`/social/mutes/${encodeURIComponent(profile.id)}`, {
        method: currentlyMuted ? "DELETE" : "POST",
      });
      setProfile({
        ...profile,
        relationship: profile.relationship
          ? { ...profile.relationship, isMuted: !currentlyMuted }
          : undefined,
      });
      setActionFeedback({
        text: currentlyMuted
          ? t("unmutedUser", { defaultValue: "User unmuted." })
          : t("mutedUser", {
              defaultValue:
                "User muted. Their activity is hidden from your feed.",
            }),
        tone: "info",
      });
    } catch (err) {
      setActionFeedback({
        text: formatApiError(
          err,
          t("muteError", { defaultValue: "Could not update mute setting." }),
        ),
        tone: "danger",
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function confirmBlock() {
    if (!profile || actionBusy) return;
    setActionBusy(true);
    try {
      await api("/users/blocks", {
        method: "POST",
        body: JSON.stringify({ userId: profile.id }),
      });
      setConfirmBlockOpen(false);
      void navigate("/social");
    } catch (err) {
      setActionFeedback({
        text: formatApiError(
          err,
          t("blockError", { defaultValue: "Could not block this user." }),
        ),
        tone: "danger",
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function copyProfileLink() {
    if (!profile) return;
    const url = `${window.location.origin}/u/${encodeURIComponent(profile.profileHandle)}`;
    try {
      await navigator.clipboard.writeText(url);
      setActionFeedback({
        text: t("linkCopied", { defaultValue: "Profile link copied." }),
        tone: "info",
      });
    } catch {
      setActionFeedback({
        text: url,
        tone: "info",
      });
    }
  }

  async function openFollowDialog(kind: "followers" | "following") {
    if (!profile) return;
    setFollowDialog(kind);
    setFollowList([]);
    setFollowLoading(true);
    try {
      const res = await api<{ data: FollowPerson[] }>(
        `/users/${encodeURIComponent(profile.id)}/${kind}?limit=50`,
      );
      setFollowList(res.data);
    } catch {
      setFollowList([]);
    } finally {
      setFollowLoading(false);
    }
  }

  if (loading) return <ProfileSkeleton handle={handle} />;

  if (error || !profile) {
    // Privacy-preserving: private and missing profiles share one message.
    return (
      <div className={styles.profile}>
        <EmptyState
          title={t("notFound", { defaultValue: "Profile not found" })}
          detail={
            error ??
            t("notFoundHint", {
              defaultValue: "This profile may be private or unavailable.",
            })
          }
          action={
            <ButtonLink to="/social" variant="tonal">
              {t("backToSocial", { defaultValue: "Back to Social" })}
            </ButtonLink>
          }
        />
      </div>
    );
  }

  const accent = safeAccent(profile.appearance.accent);
  const heroTreatment = profile.appearance.heroTreatment ?? "banner";
  const isFriend = profile.relationship?.isFriend ?? false;
  const isFollower = profile.relationship?.isFollower ?? false;
  const isMuted = profile.relationship?.isMuted ?? false;

  const visitorMenuItems: MenuItemOption[] = [
    {
      id: "copy-link",
      label: t("copyProfileLink", { defaultValue: "Copy profile link" }),
      icon: UiCopyIcon,
    },
    {
      id: "toggle-mute",
      label: isMuted
        ? t("unmuteUser", { defaultValue: "Unmute" })
        : t("muteUser", { defaultValue: "Mute" }),
      separatorBefore: true,
    },
    {
      id: "block-user",
      label: t("blockUser", { defaultValue: "Block user" }),
      tone: "danger",
      separatorBefore: true,
    },
  ];

  const visibilityLabel =
    profile.profileVisibility === "private"
      ? t("visibilityPrivate", { defaultValue: "Only me" })
      : profile.profileVisibility === "followers"
        ? t("visibilityFollowers", { defaultValue: "Followers" })
        : t("visibilityApp", { defaultValue: "Instance members" });

  return (
    <div
      className={styles.profile}
      data-surface={profile.appearance.surfaceTreatment ?? "default"}
      data-cards={profile.appearance.cardStyle ?? "flat"}
      data-hero={heroTreatment}
      data-profile-theme={
        profile.appearance.cosmetics.profileTheme ?? "default"
      }
      data-pattern={profile.appearance.cosmetics.backgroundPattern ?? "none"}
      data-bg-tone={profile.appearance.cosmetics.backgroundTone ?? "default"}
      style={
        accent
          ? ({ "--profile-accent": accent } as React.CSSProperties)
          : undefined
      }
    >
      {actionFeedback && (
        <div className={styles.feedbackWrap}>
          <Notice tone={actionFeedback.tone} role="status">
            {actionFeedback.text}
          </Notice>
        </div>
      )}

      <ProfileHeader
        displayName={profile.displayName}
        discriminator={profile.discriminator}
        pronouns={profile.pronouns}
        bio={profile.bio}
        avatarUrl={profile.avatarUrl}
        bannerUrl={profile.bannerUrl}
        heroTreatment={heroTreatment}
        cosmetics={profile.appearance.cosmetics}
        links={profile.links}
        interactiveLinks
        headingTag="h1"
        avatarSize="xl"
        badges={
          <>
            {!profile.isOwner && isFriend && (
              <Badge role="success" variant="soft">
                {t("friendBadge", { defaultValue: "Friends" })}
              </Badge>
            )}
            {!profile.isOwner && !isFriend && isFollower && (
              <Badge role="info" variant="soft">
                {t("followsYouBadge", { defaultValue: "Follows you" })}
              </Badge>
            )}
            {!profile.isOwner && isMuted && (
              <Badge role="warning" variant="soft">
                {t("mutedBadge", { defaultValue: "Muted" })}
              </Badge>
            )}
            {profile.isOwner && (
              <Badge role="neutral" variant="soft">
                <Icon icon={UiLockIcon} size="sm" /> {visibilityLabel}
              </Badge>
            )}
            {profile.federation?.instanceEnabled &&
              profile.federation?.userEnabled && (
                <Badge role="info" variant="soft">
                  <Icon icon={UiShareIcon} size="sm" />{" "}
                  {t("federatedBadge", { defaultValue: "Federation opt-in" })}
                </Badge>
              )}
          </>
        }
        actions={
          !profile.isOwner ? (
            <div className={styles.visitorActions}>
              <Button
                type="button"
                variant={profile.isFollowing ? "tonal" : "primary"}
                size="sm"
                aria-pressed={profile.isFollowing}
                onClick={() => void toggleFollow()}
                isBusy={followBusy}
              >
                {profile.isFollowing
                  ? t("followingBadge", { defaultValue: "Following" })
                  : t("follow", { defaultValue: "Follow" })}
              </Button>
              <Menu
                label={t("moreProfileActions", {
                  defaultValue: "More profile actions",
                })}
                variant="icon"
                size="sm"
                items={visitorMenuItems}
                onAction={(id) => {
                  if (id === "copy-link") void copyProfileLink();
                  else if (id === "toggle-mute") void toggleMute();
                  else if (id === "block-user") setConfirmBlockOpen(true);
                }}
              />
            </div>
          ) : (
            <div className={styles.ownerActions}>
              <ButtonLink to="/settings/profile" variant="tonal" size="sm">
                <Icon icon={UiPenIcon} size="sm" />
                <span>
                  {t("editProfile", { defaultValue: "Edit profile" })}
                </span>
              </ButtonLink>
              <ButtonLink
                to="/settings/profile?section=customize"
                variant="subtle"
                size="sm"
              >
                <Icon icon={UiSettingsIcon} size="sm" />
                <span>
                  {t("customizeProfile", { defaultValue: "Customize" })}
                </span>
              </ButtonLink>
              <ButtonLink to="/settings/privacy" variant="subtle" size="sm">
                <Icon icon={UiLockIcon} size="sm" />
                <span>{t("privacy", { defaultValue: "Privacy" })}</span>
              </ButtonLink>
            </div>
          )
        }
        presence={<PresenceLine userId={profile.id} />}
        footer={
          <div className={styles.headerFooter}>
            <p className={styles.followCounts}>
              <button
                type="button"
                className={styles.profileCountButton}
                onClick={() => void openFollowDialog("followers")}
                aria-haspopup="dialog"
              >
                <strong>{profile.counts.followers}</strong>{" "}
                {t("followersLabel", {
                  defaultValue: "followers",
                  count: profile.counts.followers,
                })}
              </button>
              <span aria-hidden> · </span>
              <button
                type="button"
                className={styles.profileCountButton}
                onClick={() => void openFollowDialog("following")}
                aria-haspopup="dialog"
              >
                <strong>{profile.counts.following}</strong>{" "}
                {t("followingLabel", { defaultValue: "following" })}
              </button>
            </p>
            {profile.mediaPreferences &&
              profile.mediaPreferences.topDomains.length > 0 && (
                <MediaPreferencesBar preferences={profile.mediaPreferences} />
              )}
          </div>
        }
      />

      {!profile.isOwner && profile.sharedInterests && (
        <SharedInterestsSection interests={profile.sharedInterests} />
      )}

      {!hasContent ? (
        <ProfileEmptyState profile={profile} />
      ) : gridArtifacts.length > 0 ? (
        <div className={`profile-artifacts ${styles.profileArtifacts}`}>
          {gridArtifacts.map(({ artifact, def, body }) => {
            const sizeClass =
              artifact.artifactType === "obsessions"
                ? styles["profileArtifact--obsessions"]
                : styles[`profileArtifact--${artifact.size}`];
            return (
              <section
                key={artifact.id}
                className={`profile-artifact profile-artifact--${artifact.artifactType} ${styles.profileArtifact} ${sizeClass ?? ""}`}
                data-size={artifact.size}
                aria-label={def.label}
              >
                <h2 className={styles.profileArtifactTitle}>{def.label}</h2>
                {body}
              </section>
            );
          })}
        </div>
      ) : null}

      {profile.recentAchievements.length > 0 && (
        <RecentAchievementsSection achievements={profile.recentAchievements} />
      )}

      <ChallengeProfileSection userId={profile.id} />

      {(showStatsTab || showCommentsTab || showGoalsTab) && (
        <div className={styles.profileTabsSection}>
          <Tabs
            variant="underline"
            selectedKey={activeTab}
            onSelectionChange={(key) => setActiveTab(String(key))}
          >
            <TabList
              aria-label={t("profileSections", {
                defaultValue: "Profile sections",
              })}
            >
              {showStatsTab && (
                <Tab id="stats">{t("tabStats", { defaultValue: "Stats" })}</Tab>
              )}
              {showGoalsTab && (
                <Tab id="goals">{t("tabGoals", { defaultValue: "Goals" })}</Tab>
              )}
              {showCommentsTab && (
                <Tab id="comments">
                  {t("tabComments", { defaultValue: "Comments" })}
                </Tab>
              )}
            </TabList>

            {showStatsTab && statsArtifact && (
              <TabPanel id="stats" className={styles.profileTabContent}>
                {statsArtifact.body}
              </TabPanel>
            )}

            {showGoalsTab && (
              <TabPanel id="goals" className={styles.profileTabContent}>
                <div className={styles.goalProfileList}>
                  {profile.goals.map((goal) => (
                    <Link
                      className={styles.goalProfileCard}
                      to={`/goals/${goal.id}`}
                      key={goal.id}
                    >
                      <div className={styles.goalProfileHeader}>
                        <strong>{goal.title}</strong>
                        <span className={styles.tabularNum}>
                          {goal.completed
                            ? t("goalCompleted", { defaultValue: "Completed" })
                            : `${goal.current} / ${goal.target}`}
                        </span>
                      </div>
                      <p>{goal.presentation}</p>
                      <div className={styles.goalProfileTrack}>
                        <span style={{ width: `${goal.percentage}%` }} />
                      </div>
                      <small className={styles.tabularNum}>
                        {goal.percentage}%
                      </small>
                    </Link>
                  ))}
                </div>
              </TabPanel>
            )}

            {showCommentsTab && (
              <TabPanel id="comments" className={styles.profileTabContent}>
                <CommentThread
                  targetType="profile"
                  targetId={profile.id}
                  ownerUserId={profile.id}
                  title={t("profileComments", { defaultValue: "Comments" })}
                />
              </TabPanel>
            )}
          </Tabs>
        </div>
      )}

      <Dialog
        open={followDialog !== null}
        onOpenChange={(open) => {
          if (!open) setFollowDialog(null);
        }}
      >
        <DialogContent size="default">
          <DialogHeader>
            <DialogTitle>
              {followDialog === "followers"
                ? t("followers", { defaultValue: "Followers" })
                : t("following", { defaultValue: "Following" })}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            {followLoading ? (
              <p className={styles.artifactMeta}>
                {t("loadingList", { defaultValue: "Loading…" })}
              </p>
            ) : followList.length === 0 ? (
              <p className={styles.artifactMeta}>
                {t("nobodyHere", { defaultValue: "Nobody to show." })}
              </p>
            ) : (
              <ul className={styles.dialogList}>
                {followList.map((person) => {
                  const personId =
                    person.userId ?? person.id ?? person.displayName;
                  return (
                    <li key={personId}>
                      <UserIdentity
                        user={{
                          id: personId,
                          displayName: person.displayName,
                          discriminator: person.discriminator ?? null,
                          profileHandle: person.profileHandle ?? null,
                          avatarUrl: person.avatarUrl,
                        }}
                        variant="full"
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmBlockOpen}
        onOpenChange={setConfirmBlockOpen}
        title={t("confirmBlockTitle", {
          defaultValue: "Block {{name}}?",
          name: profile.displayName,
        })}
        description={t("confirmBlockDescription", {
          defaultValue:
            "Blocking prevents you and this member from viewing each other's profiles, activity, comments, or direct messages.",
        })}
        confirmLabel={t("blockUser", { defaultValue: "Block user" })}
        tone="danger"
        busy={actionBusy}
        onConfirm={() => void confirmBlock()}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Media preferences & shared interests (editorial, privacy-filtered)  */
/* ------------------------------------------------------------------ */

function MediaPreferencesBar({
  preferences,
}: {
  preferences: ProfileMediaPreferencesView;
}) {
  return (
    <div className={styles.mediaPreferences} aria-label="Media interests">
      {preferences.topDomains.map(({ domain }) => (
        <Tag key={domain}>{DOMAIN_LABELS[domain] ?? domain}</Tag>
      ))}
    </div>
  );
}

function SharedInterestsSection({
  interests,
}: {
  interests: ProfileSharedInterestsView;
}) {
  const { t } = useTranslation("profile");
  const hasFavs = interests.commonFavorites.length > 0;
  const hasClubs = interests.sharedClubs.length > 0;
  if (!hasFavs && !hasClubs) return null;

  return (
    <section
      className={styles.sharedInterests}
      aria-label={t("sharedInterests", { defaultValue: "In common" })}
    >
      <h2 className={styles.profileArtifactTitle}>
        {t("sharedInterests", { defaultValue: "In common" })}
      </h2>
      {hasFavs && (
        <ol className={styles.coverRow}>
          {interests.commonFavorites.map((item) => (
            <li
              key={`${item.subjectType}-${item.subjectId}`}
              className={styles.coverCell}
            >
              {item.href ? (
                <Link
                  to={item.href}
                  aria-label={item.title}
                  className={styles.mediaLink}
                >
                  <ProfileCover
                    coverFileId={item.coverFileId}
                    title={item.title}
                  />
                </Link>
              ) : (
                <ProfileCover
                  coverFileId={item.coverFileId}
                  title={item.title}
                />
              )}
              <p className={styles.coverCaption}>
                {item.href ? (
                  <Link to={item.href}>{item.title}</Link>
                ) : (
                  <span>{item.title}</span>
                )}
              </p>
            </li>
          ))}
        </ol>
      )}
      {hasClubs && (
        <div className={styles.sharedClubsRow}>
          {interests.sharedClubs.map((club) => (
            <Link
              key={club.id}
              to={`/clubs/${club.id}`}
              className={styles.sharedClubChip}
            >
              <Icon icon={UiClubsIcon} size="sm" />
              <span>{club.name}</span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Recent achievements                                                 */
/* ------------------------------------------------------------------ */

function RecentAchievementsSection({
  achievements,
}: {
  achievements: ProfileAchievementView[];
}) {
  const { t } = useTranslation("achievements");
  return (
    <section
      className={styles.achievements}
      aria-label={t("recentAchievements", {
        defaultValue: "Recent achievements",
      })}
    >
      <h2 className={styles.profileArtifactTitle}>
        {t("recentAchievements", { defaultValue: "Recent achievements" })}
      </h2>
      <ol className={styles.achievementList}>
        {achievements.map((achievement) => {
          const earned = new Date(achievement.earnedAt);
          const validDate = Number.isNaN(earned.getTime()) ? null : earned;
          return (
            <li key={achievement.id} className={styles.achievementRow}>
              <AchievementIcon icon={achievement.icon} size="sm" />
              <div className={styles.achievementBody}>
                <p className={styles.achievementName}>{achievement.name}</p>
                <p
                  className={`${styles.artifactMeta} ${styles.achievementMeta}`}
                >
                  {achievement.sourceLabel
                    ? t("fromSource", {
                        defaultValue: "From {{source}}",
                        source: achievement.sourceLabel,
                      })
                    : null}
                  {achievement.sourceLabel && validDate ? " · " : null}
                  {validDate ? (
                    <time dateTime={achievement.earnedAt}>
                      {validDate.toLocaleDateString()}
                    </time>
                  ) : null}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/* ------------------------------------------------------------------ */

function ProfileSkeleton({ handle }: { handle: string }) {
  const { t } = useTranslation("profile");
  return (
    <div className={styles.profile} aria-busy="true" aria-live="polite">
      <p className={styles.skeletonStatus}>
        {t("loadingProfile", {
          defaultValue: "Loading {{handle}}…",
          handle,
        })}
      </p>
      <div className={styles.skeletonBanner} aria-hidden />
      <div className={styles.skeletonRow} aria-hidden>
        <span className={styles.skeletonAvatar} />
        <span className={styles.skeletonLines}>
          <span />
          <span />
        </span>
      </div>
      <div className={styles.skeletonGrid} aria-hidden>
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}

function ProfileEmptyState({ profile }: { profile: ViewerProfileView }) {
  const { t } = useTranslation("profile");
  const joined = profile.memberSince ? new Date(profile.memberSince) : null;
  const validJoined = joined && !Number.isNaN(joined.getTime()) ? joined : null;
  if (profile.isOwner) {
    return (
      <EmptyState
        title={t("ownEmpty", { defaultValue: "Your shelf is bare — for now." })}
        detail={t("ownEmptyHint", {
          defaultValue:
            "Pin an obsession, pick favorites, or preview a shelf to make this your space.",
        })}
        action={
          <ButtonLink to="/settings/profile?section=customize" variant="tonal">
            {t("customizeProfile", { defaultValue: "Customize profile" })}
          </ButtonLink>
        }
      />
    );
  }
  return (
    <EmptyState
      title={t("sparseProfile", {
        defaultValue: "{{name}} hasn't decorated much yet.",
        name: profile.displayName,
      })}
      detail={
        validJoined
          ? t("joinedFeylore", {
              defaultValue: "Joined Feylore · {{date}}",
              date: validJoined.toLocaleDateString(undefined, {
                month: "long",
                year: "numeric",
              }),
            })
          : undefined
      }
    />
  );
}

import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { BookIcon } from "@solar-icons/react/outline/book";
import { CalendarMinimalisticIcon } from "@solar-icons/react/outline/calendar-minimalistic";
import { ChatRoundDotsIcon } from "@solar-icons/react/outline/chat-round-dots";
import { HeartIcon } from "@solar-icons/react/outline/heart";
import { MusicNoteIcon } from "@solar-icons/react/outline/music-note";
import { UsersGroupRoundedIcon } from "@solar-icons/react/outline/users-group-rounded";
import { VideoFrameIcon } from "@solar-icons/react/outline/video-frame";
import type {
  RecommendationState,
  SocialActivityItemPublic,
  SocialFeedScope,
  SocialInvitationPublic,
  SocialRecommendationPublic,
  SocialUserDiscoveryItem,
} from "@shared/social";
import type { PresenceSnapshot } from "@shared/presence";
import { api } from "../../api";
import { usePresenceStream } from "../../../presence/presence-stream-context";
import { Button, ButtonLink } from "../../../components/primitives";
import { Badge } from "../../../components/ui";
import { Icon } from "../../../components/icons/Icon";
import { UserAvatar, UserIdentity } from "../../../components/users";
import { CommentThread } from "../../../components/social/CommentThread";
import { CustomStatusDialog } from "../../../components/presence/CustomStatusDialog";
import {
  QuickReplyPopover,
  type QuickReplyTarget,
} from "../../../components/messaging/QuickReplyPopover";
import styles from "./social.module.css";

type SocialTab = "feed" | "recommendations" | "invitations";

type FriendPresenceItem = {
  userId: string;
  displayName: string;
  discriminator: string;
  profileHandle: string;
  avatarUrl: string | null;
  snapshot: PresenceSnapshot | null;
};

function domainIcon(subjectType: string | null) {
  if (subjectType === "album" || subjectType === "track") return MusicNoteIcon;
  if (
    subjectType === "movie" ||
    subjectType === "show" ||
    subjectType === "episode"
  ) {
    return VideoFrameIcon;
  }
  if (subjectType === "club" || subjectType === "club_read") {
    return UsersGroupRoundedIcon;
  }
  return BookIcon;
}

function formatActivityVerb(item: SocialActivityItemPublic): string {
  const subj = item.subjectType ? item.subjectType.replace("_", " ") : "item";
  switch (item.type) {
    case "rating":
      return `rated a ${subj}`;
    case "review":
      return `reviewed a ${subj}`;
    case "quote":
      return `shared a quote`;
    case "completed":
      return `finished a ${subj}`;
    case "recommendation":
      return `recommended a ${subj}`;
    case "club":
      return `shared a club update`;
    default:
      return `shared ${item.type.replace(/[._]/g, " ")}`;
  }
}

function presenceDotClass(availability?: string): string {
  if (availability === "online")
    return `${styles.presenceDot} ${styles.presenceOnline}`;
  if (availability === "idle")
    return `${styles.presenceDot} ${styles.presenceIdle}`;
  if (availability === "dnd")
    return `${styles.presenceDot} ${styles.presenceDnd}`;
  return styles.presenceDot;
}

function presenceLine(snapshot: PresenceSnapshot | null): string {
  if (!snapshot) return "Offline";
  if (snapshot.customStatus?.text) {
    return `${snapshot.customStatus.emoji ? `${snapshot.customStatus.emoji} ` : ""}${snapshot.customStatus.text}`;
  }
  if (snapshot.primary?.title) {
    return `${snapshot.primary.kind === "reading" ? "Reading" : snapshot.primary.kind === "watching" ? "Watching" : "Listening to"} ${snapshot.primary.title}`;
  }
  return snapshot.availability === "online"
    ? "Online"
    : snapshot.availability === "idle"
      ? "Away"
      : snapshot.availability === "dnd"
        ? "Do Not Disturb"
        : "Offline";
}

function getCollidingDisplayNames(names: string[]): Set<string> {
  const counts = new Map<string, number>();
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const colliding = new Set<string>();
  for (const [key, count] of counts.entries()) {
    if (count > 1) colliding.add(key);
  }
  return colliding;
}

export function SocialPage() {
  const { t } = useTranslation("common");
  const navigate = useNavigate();
  const presenceStream = usePresenceStream();

  const [tab, setTab] = useState<SocialTab>("feed");
  const [scope, setScope] = useState<SocialFeedScope>("following");
  const [feed, setFeed] = useState<SocialActivityItemPublic[]>([]);
  const [recommendations, setRecommendations] = useState<
    SocialRecommendationPublic[]
  >([]);
  const [invitations, setInvitations] = useState<SocialInvitationPublic[]>([]);
  const [friends, setFriends] = useState<FriendPresenceItem[]>([]);
  const [suggested, setSuggested] = useState<SocialUserDiscoveryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedCommentsId, setExpandedCommentsId] = useState<string | null>(
    null,
  );
  const [statusOpen, setStatusOpen] = useState(false);
  const [quickReply, setQuickReply] = useState<QuickReplyTarget | null>(null);

  const loadSidebarAndCounts = useCallback(async () => {
    const [friendsRes, discoverRes, recsRes, invsRes] = await Promise.all([
      api<{ data: FriendPresenceItem[] }>("/presence/friends").catch(() => ({
        data: [],
      })),
      api<{ data: SocialUserDiscoveryItem[] }>(
        "/social/discover?limit=4",
      ).catch(() => ({ data: [] })),
      api<{ data: SocialRecommendationPublic[] }>(
        "/social/recommendations?direction=received&limit=50",
      ).catch(() => ({ data: [] })),
      api<{ data: SocialInvitationPublic[] }>(
        "/social/invitations?direction=received&limit=50",
      ).catch(() => ({ data: [] })),
    ]);
    setFriends(friendsRes.data);
    setSuggested(discoverRes.data.filter((d) => !d.isFollowing).slice(0, 3));
    setRecommendations(recsRes.data);
    setInvitations(invsRes.data);
  }, []);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ data: SocialActivityItemPublic[] }>(
        `/social/feed?scope=${scope}&limit=40`,
      );
      setFeed(res.data);
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    void loadSidebarAndCounts();
  }, [loadSidebarAndCounts]);

  useEffect(() => {
    if (tab === "feed") {
      void loadFeed();
    } else {
      setLoading(false);
    }
  }, [tab, loadFeed]);

  async function respondRecommendation(
    id: string,
    state: Exclude<RecommendationState, "pending">,
  ) {
    await api(`/social/recommendations/${id}/respond`, {
      method: "POST",
      body: JSON.stringify({ state }),
    });
    await loadSidebarAndCounts();
  }

  async function respondInvitation(id: string, action: "accept" | "decline") {
    await api(`/social/invitations/${id}/respond`, {
      method: "POST",
      body: JSON.stringify({ action }),
    });
    await loadSidebarAndCounts();
  }

  async function followUser(userId: string) {
    await api(`/social/follows/${userId}`, { method: "POST" });
    await Promise.all([loadSidebarAndCounts(), loadFeed()]);
  }

  const pendingRecs = recommendations.filter((r) => r.state === "pending");
  const pendingInvs = invitations.filter((i) => i.state === "pending");
  const collidingFriends = getCollidingDisplayNames(
    friends.map((f) => f.displayName),
  );
  const collidingSuggested = getCollidingDisplayNames(
    suggested.map((s) => s.user.displayName),
  );
  const onlineFriends = friends.filter(
    (f) => f.snapshot && f.snapshot.availability !== "offline",
  );
  const selfSnap = presenceStream?.selfSnapshot ?? null;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>
            {t("social.title", { defaultValue: "Social" })}
          </h1>
          <p className={styles.subtitle}>
            {t("social.subtitle", {
              defaultValue:
                "Your friends, recommendations, invitations and community activity.",
            })}
          </p>
        </div>
        <div className={styles.headerActions}>
          <ButtonLink to="/social/messages" variant="default">
            <Icon icon={ChatRoundDotsIcon} size="sm" />{" "}
            {t("social.messages", { defaultValue: "Messages" })}
          </ButtonLink>
          <ButtonLink to="/social/discover" variant="primary">
            {t("social.discover", { defaultValue: "Discover People" })}
          </ButtonLink>
        </div>
      </header>

      {/* Active Friends horizontal strip */}
      <section
        aria-label={t("social.activeFriendsStrip", {
          defaultValue: "Active friends",
        })}
        className={styles.friendsStrip}
      >
        {(onlineFriends.length > 0 ? onlineFriends : friends)
          .slice(0, 8)
          .map((f) => (
            <button
              key={f.userId}
              type="button"
              className={styles.friendBubbleBtn}
              onClick={() =>
                setQuickReply({
                  userId: f.userId,
                  displayName: f.displayName,
                  discriminator: f.discriminator,
                  profileHandle: f.profileHandle,
                })
              }
              title={`${f.displayName} — ${presenceLine(f.snapshot)}`}
            >
              <span className={styles.friendAvatarWrap}>
                <UserAvatar
                  displayName={f.displayName}
                  avatarUrl={f.avatarUrl}
                  size="md"
                />
                <span className={presenceDotClass(f.snapshot?.availability)} />
              </span>
              <span className={styles.friendBubbleName}>{f.displayName}</span>
            </button>
          ))}
        <Link to="/social/discover" className={styles.friendBubbleBtn}>
          <span
            className={styles.workThumb}
            style={{ width: 40, height: 40, borderRadius: "999px" }}
          >
            +
          </span>
          <span className={styles.friendBubbleName}>
            {t("social.discoverShort", { defaultValue: "Discover" })}
          </span>
        </Link>
      </section>

      <div className={styles.grid}>
        <div className={styles.mainColumn}>
          <nav
            aria-label={t("social.sections", {
              defaultValue: "Social sections",
            })}
            className={styles.tabBar}
          >
            <Button
              variant={tab === "feed" ? "primary" : "default"}
              onPress={() => setTab("feed")}
            >
              {t("social.tabFeed", { defaultValue: "Activity Feed" })}
            </Button>
            <Button
              variant={tab === "recommendations" ? "primary" : "default"}
              onPress={() => setTab("recommendations")}
            >
              {t("social.tabRecommendations", {
                defaultValue: "Recommendations",
              })}
              {pendingRecs.length > 0 && (
                <>
                  {" "}
                  <Badge>{pendingRecs.length}</Badge>
                </>
              )}
            </Button>
            <Button
              variant={tab === "invitations" ? "primary" : "default"}
              onPress={() => setTab("invitations")}
            >
              {t("social.tabInvitations", { defaultValue: "Invitations" })}
              {pendingInvs.length > 0 && (
                <>
                  {" "}
                  <Badge>{pendingInvs.length}</Badge>
                </>
              )}
            </Button>
          </nav>

          {tab === "feed" && (
            <>
              <div className={styles.scopeBar}>
                {(["following", "friends", "community"] as const).map((s) => (
                  <Button
                    key={s}
                    variant={scope === s ? "primary" : "subtle"}
                    onPress={() => setScope(s)}
                  >
                    {s === "following"
                      ? t("social.scopeFollowing", {
                          defaultValue: "Following",
                        })
                      : s === "friends"
                        ? t("social.scopeFriends", { defaultValue: "Friends" })
                        : t("social.scopeCommunity", {
                            defaultValue: "Community",
                          })}
                  </Button>
                ))}
              </div>

              {loading ? (
                <p>{t("loading", { defaultValue: "Loading…" })}</p>
              ) : feed.length === 0 &&
                pendingRecs.length === 0 &&
                pendingInvs.length === 0 ? (
                <div className={styles.card}>
                  <strong>
                    {t("social.feedEmptyTitle", {
                      defaultValue: "Your social feed is quiet",
                    })}
                  </strong>
                  <p className={styles.subtitle}>
                    {t("social.feedEmpty", {
                      defaultValue:
                        "Follow friends, share a rating or quote, or join a Club to see updates here.",
                    })}
                  </p>
                  <div className={styles.workActions}>
                    <ButtonLink to="/social/discover" variant="primary">
                      {t("social.discover", {
                        defaultValue: "Discover People",
                      })}
                    </ButtonLink>
                    <ButtonLink to="/clubs" variant="default">
                      {t("social.browseClubs", {
                        defaultValue: "Browse Clubs",
                      })}
                    </ButtonLink>
                  </div>
                </div>
              ) : (
                <>
                  {/* Inline actionable pending invitations & recommendations at top of Following feed */}
                  {scope === "following" &&
                    pendingRecs.slice(0, 2).map((rec) => (
                      <article key={`rec-${rec.id}`} className={styles.card}>
                        <header className={styles.cardHeader}>
                          <div className={styles.actorLine}>
                            <UserIdentity
                              user={rec.sender}
                              variant="standard"
                            />
                            <span className={styles.actionText}>
                              recommended a {rec.workType ?? rec.targetType} to
                              you
                            </span>
                          </div>
                          <time className={styles.timestamp}>
                            {new Date(rec.createdAt).toLocaleDateString()}
                          </time>
                        </header>
                        {rec.note && <p style={{ margin: 0 }}>{rec.note}</p>}
                        <div className={styles.workEmbed}>
                          <div className={styles.workThumb}>
                            {rec.target?.artworkUrl ? (
                              <img
                                src={rec.target.artworkUrl}
                                alt={rec.target.title}
                              />
                            ) : (
                              <Icon
                                icon={domainIcon(
                                  rec.workType ?? rec.targetType,
                                )}
                                size="md"
                              />
                            )}
                          </div>
                          <div className={styles.workMeta}>
                            <span className={styles.workTitle}>
                              {rec.target?.href ? (
                                <Link to={rec.target.href}>
                                  {rec.target.title}
                                </Link>
                              ) : (
                                (rec.target?.title ??
                                (rec.workType ?? rec.targetType).toUpperCase())
                              )}
                            </span>
                            <span className={styles.workSub}>
                              {rec.target?.subtitle ??
                                (rec.note
                                  ? "Shared recommendation"
                                  : "Recommended work")}
                            </span>
                          </div>
                          <div className={styles.workActions}>
                            <Button
                              variant="primary"
                              onPress={() =>
                                void respondRecommendation(
                                  rec.id,
                                  "added_to_wishlist",
                                )
                              }
                            >
                              + Wishlist
                            </Button>
                            <Button
                              variant="default"
                              onPress={() =>
                                void respondRecommendation(rec.id, "dismissed")
                              }
                            >
                              Dismiss
                            </Button>
                          </div>
                        </div>
                      </article>
                    ))}

                  {scope === "following" &&
                    pendingInvs.slice(0, 2).map((inv) => (
                      <article key={`inv-${inv.id}`} className={styles.card}>
                        <header className={styles.cardHeader}>
                          <div className={styles.actorLine}>
                            <UserIdentity
                              user={inv.inviter}
                              variant="standard"
                            />
                            <span className={styles.actionText}>
                              invited you to a {inv.kind.replace("_", " ")}
                            </span>
                          </div>
                          <time className={styles.timestamp}>
                            {new Date(inv.createdAt).toLocaleDateString()}
                          </time>
                        </header>
                        <div className={styles.workEmbed}>
                          <div className={styles.workThumb}>
                            {inv.target?.artworkUrl ? (
                              <img
                                src={inv.target.artworkUrl}
                                alt={inv.target.title}
                              />
                            ) : (
                              <Icon icon={CalendarMinimalisticIcon} size="md" />
                            )}
                          </div>
                          <div className={styles.workMeta}>
                            <span className={styles.workTitle}>
                              {inv.target?.href ? (
                                <Link to={inv.target.href}>
                                  {inv.target.title}
                                </Link>
                              ) : (
                                (inv.target?.title ??
                                `${inv.kind.replace("_", " ")} invitation`)
                              )}
                            </span>
                            {(inv.target?.subtitle || inv.message) && (
                              <span className={styles.workSub}>
                                {[inv.target?.subtitle, inv.message]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            )}
                          </div>
                          <div className={styles.workActions}>
                            <Button
                              variant="primary"
                              onPress={() =>
                                void respondInvitation(inv.id, "accept")
                              }
                            >
                              Accept
                            </Button>
                            <Button
                              variant="default"
                              onPress={() =>
                                void respondInvitation(inv.id, "decline")
                              }
                            >
                              Decline
                            </Button>
                          </div>
                        </div>
                      </article>
                    ))}

                  {feed.map((item) => {
                    const payload = (item.payload ?? {}) as Record<
                      string,
                      unknown
                    >;
                    const title =
                      item.target?.title ??
                      (typeof payload.title === "string"
                        ? payload.title
                        : typeof payload.workTitle === "string"
                          ? payload.workTitle
                          : item.subjectType
                            ? `${item.subjectType.replace("_", " ")}`
                            : item.type);
                    const subtitle =
                      item.target?.subtitle ??
                      (typeof payload.subtitle === "string"
                        ? payload.subtitle
                        : typeof payload.creator === "string"
                          ? payload.creator
                          : (item.subjectType ?? "Library update"));
                    const rating =
                      typeof payload.rating === "number"
                        ? payload.rating
                        : null;
                    const excerpt =
                      typeof payload.excerpt === "string"
                        ? payload.excerpt
                        : typeof payload.note === "string"
                          ? payload.note
                          : null;

                    return (
                      <article key={item.id} className={styles.card}>
                        <header className={styles.cardHeader}>
                          <div className={styles.actorLine}>
                            <UserIdentity
                              user={item.actor}
                              variant="standard"
                            />
                            <span className={styles.actionText}>
                              {formatActivityVerb(item)}
                              {item.groupedCount > 1
                                ? ` (×${item.groupedCount})`
                                : ""}
                            </span>
                          </div>
                          <time className={styles.timestamp}>
                            {new Date(item.createdAt).toLocaleString([], {
                              dateStyle: "short",
                              timeStyle: "short",
                            })}
                          </time>
                        </header>

                        {excerpt && <p style={{ margin: 0 }}>{excerpt}</p>}

                        <div className={styles.workEmbed}>
                          <div className={styles.workThumb}>
                            {item.target?.artworkUrl ? (
                              <img src={item.target.artworkUrl} alt={title} />
                            ) : (
                              <Icon
                                icon={domainIcon(item.subjectType)}
                                size="md"
                              />
                            )}
                          </div>
                          <div className={styles.workMeta}>
                            <span className={styles.workTitle}>
                              {item.target?.href ? (
                                <Link to={item.target.href}>{title}</Link>
                              ) : (
                                title
                              )}
                            </span>
                            <span className={styles.workSub}>{subtitle}</span>
                            {rating !== null && (
                              <span className={styles.workSub}>
                                ★ {rating.toFixed(1)}
                              </span>
                            )}
                          </div>
                        </div>

                        <footer className={styles.cardFooter}>
                          <Button
                            variant="subtle"
                            onPress={() =>
                              setExpandedCommentsId((prev) =>
                                prev === item.id ? null : item.id,
                              )
                            }
                          >
                            <Icon icon={HeartIcon} size="sm" />{" "}
                            {expandedCommentsId === item.id
                              ? t("social.hideComments", {
                                  defaultValue: "Hide comments",
                                })
                              : t("social.comments", {
                                  defaultValue: "Comment & react",
                                })}
                          </Button>
                          <Button
                            variant="subtle"
                            onPress={() =>
                              setQuickReply({
                                userId: item.actor.id,
                                displayName: item.actor.displayName,
                                discriminator: item.actor.discriminator,
                                profileHandle: item.actor.profileHandle,
                              })
                            }
                          >
                            <Icon icon={ChatRoundDotsIcon} size="sm" />{" "}
                            {t("social.reply", { defaultValue: "Reply" })}
                          </Button>
                        </footer>

                        {expandedCommentsId === item.id && (
                          <CommentThread
                            targetType="activity"
                            targetId={item.id}
                            ownerUserId={item.actor.id}
                          />
                        )}
                      </article>
                    );
                  })}
                </>
              )}
            </>
          )}

          {tab === "recommendations" && (
            <div className={styles.mainColumn}>
              {recommendations.length === 0 ? (
                <div className={styles.card}>
                  <strong>No recommendations yet</strong>
                  <p className={styles.subtitle}>
                    When friends recommend books, movies, albums, or shelves,
                    they appear here with one-click wishlist actions.
                  </p>
                </div>
              ) : (
                recommendations.map((rec) => (
                  <article key={rec.id} className={styles.card}>
                    <header className={styles.cardHeader}>
                      <div className={styles.actorLine}>
                        <UserIdentity user={rec.sender} variant="standard" />
                        <span className={styles.actionText}>
                          recommended a {rec.workType ?? rec.targetType}
                        </span>
                      </div>
                      <Badge>{rec.state.replace(/_/g, " ")}</Badge>
                    </header>
                    {rec.note && <p style={{ margin: 0 }}>{rec.note}</p>}
                    <div className={styles.workEmbed}>
                      <div className={styles.workThumb}>
                        {rec.target?.artworkUrl ? (
                          <img
                            src={rec.target.artworkUrl}
                            alt={rec.target.title}
                          />
                        ) : (
                          <Icon
                            icon={domainIcon(rec.workType ?? rec.targetType)}
                            size="md"
                          />
                        )}
                      </div>
                      <div className={styles.workMeta}>
                        <span className={styles.workTitle}>
                          {rec.target?.href ? (
                            <Link to={rec.target.href}>{rec.target.title}</Link>
                          ) : (
                            (rec.target?.title ??
                            (rec.workType ?? rec.targetType).toUpperCase())
                          )}
                        </span>
                        <span className={styles.workSub}>
                          {rec.target?.subtitle ?? "Recommended work"}
                        </span>
                      </div>
                    </div>
                    {rec.state === "pending" && (
                      <div className={styles.workActions}>
                        <Button
                          variant="primary"
                          onPress={() =>
                            void respondRecommendation(
                              rec.id,
                              "added_to_wishlist",
                            )
                          }
                        >
                          + Add to Wishlist
                        </Button>
                        <Button
                          variant="default"
                          onPress={() =>
                            void respondRecommendation(
                              rec.id,
                              "already_consumed",
                            )
                          }
                        >
                          Already Consumed
                        </Button>
                        <Button
                          variant="subtle"
                          onPress={() =>
                            void respondRecommendation(rec.id, "dismissed")
                          }
                        >
                          Dismiss
                        </Button>
                      </div>
                    )}
                  </article>
                ))
              )}
            </div>
          )}

          {tab === "invitations" && (
            <div className={styles.mainColumn}>
              {invitations.length === 0 ? (
                <div className={styles.card}>
                  <strong>No invitations yet</strong>
                  <p className={styles.subtitle}>
                    Club, buddy read, watch party, and group conversation
                    invitations appear here.
                  </p>
                </div>
              ) : (
                invitations.map((inv) => (
                  <article key={inv.id} className={styles.card}>
                    <header className={styles.cardHeader}>
                      <div className={styles.actorLine}>
                        <UserIdentity user={inv.inviter} variant="standard" />
                        <span className={styles.actionText}>
                          invited you to a {inv.kind.replace("_", " ")}
                        </span>
                      </div>
                      <Badge>{inv.state}</Badge>
                    </header>
                    {inv.message && <p style={{ margin: 0 }}>{inv.message}</p>}
                    <div className={styles.workEmbed}>
                      <div className={styles.workThumb}>
                        <Icon icon={CalendarMinimalisticIcon} size="md" />
                      </div>
                      <div className={styles.workMeta}>
                        <span className={styles.workTitle}>
                          {inv.target?.href ? (
                            <Link to={inv.target.href}>{inv.target.title}</Link>
                          ) : (
                            (inv.target?.title ??
                            `${inv.kind.replace("_", " ")} invitation`)
                          )}
                        </span>
                        {inv.target?.subtitle && (
                          <span className={styles.workSub}>
                            {inv.target.subtitle}
                          </span>
                        )}
                      </div>
                    </div>
                    {inv.state === "pending" && (
                      <div className={styles.workActions}>
                        <Button
                          variant="primary"
                          onPress={() =>
                            void respondInvitation(inv.id, "accept")
                          }
                        >
                          Accept
                        </Button>
                        <Button
                          variant="default"
                          onPress={() =>
                            void respondInvitation(inv.id, "decline")
                          }
                        >
                          Decline
                        </Button>
                      </div>
                    )}
                  </article>
                ))
              )}
            </div>
          )}
        </div>

        {/* Desktop Right Rail */}
        <aside className={styles.rail} aria-label="Social highlights">
          <section className={styles.railCard}>
            <div className={styles.railHeader}>
              <h2 className={styles.railTitle}>
                Friends Online ({onlineFriends.length})
              </h2>
              <Button
                variant="subtle"
                onPress={() => navigate("/social/messages")}
              >
                Chat
              </Button>
            </div>
            {friends.length === 0 ? (
              <p className={styles.railItemSub}>
                Follow friends back to see who is online.
              </p>
            ) : (
              <ul className={styles.railList}>
                {friends.slice(0, 5).map((f) => (
                  <li key={f.userId} className={styles.railItem}>
                    <div className={styles.railItemInfo}>
                      <UserIdentity
                        user={{
                          id: f.userId,
                          displayName: f.displayName,
                          discriminator: f.discriminator,
                          profileHandle: f.profileHandle,
                          avatarUrl: f.avatarUrl,
                        }}
                        variant="compact"
                        showDiscriminator={collidingFriends.has(
                          f.displayName.trim().toLowerCase(),
                        )}
                      />
                      <span className={styles.railItemSub}>
                        {presenceLine(f.snapshot)}
                      </span>
                    </div>
                    <Button
                      variant="subtle"
                      onPress={() =>
                        setQuickReply({
                          userId: f.userId,
                          displayName: f.displayName,
                          discriminator: f.discriminator,
                          profileHandle: f.profileHandle,
                        })
                      }
                    >
                      Reply
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={styles.railCard}>
            <div className={styles.railHeader}>
              <h2 className={styles.railTitle}>Your Status</h2>
              <Button variant="subtle" onPress={() => setStatusOpen(true)}>
                Edit
              </Button>
            </div>
            <p className={styles.railItemSub}>{presenceLine(selfSnap)}</p>
          </section>

          <section className={styles.railCard}>
            <div className={styles.railHeader}>
              <h2 className={styles.railTitle}>Suggested People</h2>
              <Link to="/social/discover">View more</Link>
            </div>
            {suggested.length === 0 ? (
              <p className={styles.railItemSub}>
                No new suggestions right now.
              </p>
            ) : (
              <ul className={styles.railList}>
                {suggested.map((item) => {
                  const reasons: string[] = [];
                  if (item.mutualFriendsCount > 0) {
                    reasons.push(
                      `${item.mutualFriendsCount} mutual friend${item.mutualFriendsCount === 1 ? "" : "s"}`,
                    );
                  }
                  if (item.sharedClubsCount > 0) {
                    reasons.push(
                      `${item.sharedClubsCount} shared club${item.sharedClubsCount === 1 ? "" : "s"}`,
                    );
                  }
                  if (item.tasteCompatibility > 0) {
                    reasons.push(`${item.tasteCompatibility}% taste match`);
                  }
                  return (
                    <li key={item.user.id} className={styles.railItem}>
                      <div className={styles.railItemInfo}>
                        <UserIdentity
                          user={item.user}
                          variant="compact"
                          showDiscriminator={collidingSuggested.has(
                            item.user.displayName.trim().toLowerCase(),
                          )}
                        />
                        {reasons.length > 0 && (
                          <span className={styles.railItemSub}>
                            {reasons.join(" · ")}
                          </span>
                        )}
                      </div>
                      <Button
                        variant="default"
                        onPress={() => void followUser(item.user.id)}
                      >
                        Follow
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </aside>
      </div>

      <CustomStatusDialog open={statusOpen} onOpenChange={setStatusOpen} />
      {quickReply && (
        <QuickReplyPopover
          target={quickReply}
          onClose={() => setQuickReply(null)}
        />
      )}
    </main>
  );
}

export default SocialPage;

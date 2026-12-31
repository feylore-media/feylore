import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  RecommendationState,
  SocialActivityItemPublic,
  SocialFeedScope,
  SocialInvitationPublic,
  SocialRecommendationPublic,
} from "@shared/social";
import { api } from "../../api";
import { Button, ButtonLink } from "../../../components/primitives";
import { UserIdentity } from "../../../components/users";
import { CommentThread } from "../../../components/social/CommentThread";

type SocialTab = "feed" | "recommendations" | "invitations";

export function SocialPage() {
  const { t } = useTranslation("common");
  const [tab, setTab] = useState<SocialTab>("feed");
  const [scope, setScope] = useState<SocialFeedScope>("following");
  const [feed, setFeed] = useState<SocialActivityItemPublic[]>([]);
  const [recommendations, setRecommendations] = useState<
    SocialRecommendationPublic[]
  >([]);
  const [invitations, setInvitations] = useState<SocialInvitationPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedCommentsId, setExpandedCommentsId] = useState<string | null>(
    null,
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (tab === "feed") {
        const res = await api<{ data: SocialActivityItemPublic[] }>(
          `/social/feed?scope=${scope}&limit=40`,
        );
        setFeed(res.data);
      } else if (tab === "recommendations") {
        const res = await api<{ data: SocialRecommendationPublic[] }>(
          `/social/recommendations?direction=received&limit=50`,
        );
        setRecommendations(res.data);
      } else {
        const res = await api<{ data: SocialInvitationPublic[] }>(
          `/social/invitations?direction=received&limit=50`,
        );
        setInvitations(res.data);
      }
    } finally {
      setLoading(false);
    }
  }, [tab, scope]);

  useEffect(() => {
    void load();
  }, [load]);

  async function respondRecommendation(
    id: string,
    state: Exclude<RecommendationState, "pending">,
  ) {
    await api(`/social/recommendations/${id}/respond`, {
      method: "POST",
      body: JSON.stringify({ state }),
    });
    await load();
  }

  async function respondInvitation(id: string, action: "accept" | "decline") {
    await api(`/social/invitations/${id}/respond`, {
      method: "POST",
      body: JSON.stringify({ action }),
    });
    await load();
  }

  return (
    <main
      style={{
        maxWidth: "960px",
        margin: "0 auto",
        padding: "var(--space-6) var(--space-4)",
        display: "grid",
        gap: "var(--space-4)",
      }}
    >
      <header
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "var(--space-3)",
        }}
      >
        <div>
          <h1 style={{ margin: 0 }}>
            {t("social.title", { defaultValue: "Social" })}
          </h1>
          <p
            style={{
              margin: "var(--space-1) 0 0",
              color: "var(--color-text-muted)",
            }}
          >
            {t("social.subtitle", {
              defaultValue:
                "Your relationships, shared recommendations, invitations, and community activity.",
            })}
          </p>
        </div>
        <div style={{ display: "flex", gap: "var(--space-2)" }}>
          <ButtonLink to="/social/messages" variant="default">
            {t("social.messages", { defaultValue: "Messages" })}
          </ButtonLink>
          <ButtonLink to="/social/discover" variant="primary">
            {t("social.discover", { defaultValue: "Discover People" })}
          </ButtonLink>
        </div>
      </header>

      <nav
        aria-label={t("social.sections", { defaultValue: "Social sections" })}
        style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}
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
          {t("social.tabRecommendations", { defaultValue: "Recommendations" })}
        </Button>
        <Button
          variant={tab === "invitations" ? "primary" : "default"}
          onPress={() => setTab("invitations")}
        >
          {t("social.tabInvitations", { defaultValue: "Invitations" })}
        </Button>
      </nav>

      {tab === "feed" && (
        <div style={{ display: "grid", gap: "var(--space-3)" }}>
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            {(["following", "friends", "community"] as const).map((s) => (
              <Button
                key={s}
                variant={scope === s ? "primary" : "subtle"}
                onPress={() => setScope(s)}
              >
                {s === "following"
                  ? t("social.scopeFollowing", { defaultValue: "Following" })
                  : s === "friends"
                    ? t("social.scopeFriends", { defaultValue: "Friends" })
                    : t("social.scopeCommunity", { defaultValue: "Community" })}
              </Button>
            ))}
          </div>

          {loading ? (
            <p>{t("loading", { defaultValue: "Loading..." })}</p>
          ) : feed.length === 0 ? (
            <p style={{ color: "var(--color-text-muted)" }}>
              {t("social.feedEmpty", {
                defaultValue:
                  "No recent activity to show yet. Follow friends or explore community activity.",
              })}
            </p>
          ) : (
            feed.map((item) => (
              <article
                key={item.id}
                style={{
                  padding: "var(--space-4)",
                  borderRadius: "var(--radius-md)",
                  background: "var(--color-surface-elevated)",
                  border: "1px solid var(--color-border-subtle)",
                  display: "grid",
                  gap: "var(--space-2)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "var(--space-2)",
                  }}
                >
                  <UserIdentity user={item.actor} variant="compact" />
                  <small style={{ color: "var(--color-text-muted)" }}>
                    {new Date(item.createdAt).toLocaleString()}
                  </small>
                </div>
                <p style={{ margin: 0 }}>
                  {item.type}
                  {item.groupedCount > 1 ? ` (×${item.groupedCount})` : ""}
                  {item.subjectType ? ` · ${item.subjectType}` : ""}
                </p>
                <div>
                  <Button
                    variant="subtle"
                    onPress={() =>
                      setExpandedCommentsId((prev) =>
                        prev === item.id ? null : item.id,
                      )
                    }
                  >
                    {expandedCommentsId === item.id
                      ? t("social.hideComments", {
                          defaultValue: "Hide comments",
                        })
                      : t("social.comments", { defaultValue: "Comments" })}
                  </Button>
                </div>
                {expandedCommentsId === item.id && (
                  <CommentThread
                    targetType="activity"
                    targetId={item.id}
                    ownerUserId={item.actor.id}
                  />
                )}
              </article>
            ))
          )}
        </div>
      )}

      {tab === "recommendations" && (
        <div style={{ display: "grid", gap: "var(--space-3)" }}>
          {loading ? (
            <p>{t("loading", { defaultValue: "Loading..." })}</p>
          ) : recommendations.length === 0 ? (
            <p style={{ color: "var(--color-text-muted)" }}>
              {t("social.recommendationsEmpty", {
                defaultValue: "No recommendations received yet.",
              })}
            </p>
          ) : (
            recommendations.map((rec) => (
              <article
                key={rec.id}
                style={{
                  padding: "var(--space-4)",
                  borderRadius: "var(--radius-md)",
                  background: "var(--color-surface-elevated)",
                  border: "1px solid var(--color-border-subtle)",
                  display: "grid",
                  gap: "var(--space-2)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <UserIdentity user={rec.sender} variant="compact" />
                  <small>{rec.state}</small>
                </div>
                <p style={{ margin: 0 }}>
                  {rec.targetType} · {rec.workType ?? rec.targetId}
                </p>
                {rec.note && <p style={{ margin: 0 }}>{rec.note}</p>}
                {rec.state === "pending" && (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "var(--space-2)",
                    }}
                  >
                    <Button
                      variant="primary"
                      onPress={() =>
                        void respondRecommendation(rec.id, "added_to_wishlist")
                      }
                    >
                      {t("social.addToWishlist", {
                        defaultValue: "Add to Wishlist",
                      })}
                    </Button>
                    <Button
                      variant="default"
                      onPress={() =>
                        void respondRecommendation(rec.id, "already_consumed")
                      }
                    >
                      {t("social.alreadyConsumed", {
                        defaultValue: "Already Consumed",
                      })}
                    </Button>
                    <Button
                      variant="subtle"
                      onPress={() =>
                        void respondRecommendation(rec.id, "dismissed")
                      }
                    >
                      {t("social.dismiss", { defaultValue: "Dismiss" })}
                    </Button>
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      )}

      {tab === "invitations" && (
        <div style={{ display: "grid", gap: "var(--space-3)" }}>
          {loading ? (
            <p>{t("loading", { defaultValue: "Loading..." })}</p>
          ) : invitations.length === 0 ? (
            <p style={{ color: "var(--color-text-muted)" }}>
              {t("social.invitationsEmpty", {
                defaultValue: "No pending invitations.",
              })}
            </p>
          ) : (
            invitations.map((inv) => (
              <article
                key={inv.id}
                style={{
                  padding: "var(--space-4)",
                  borderRadius: "var(--radius-md)",
                  background: "var(--color-surface-elevated)",
                  border: "1px solid var(--color-border-subtle)",
                  display: "grid",
                  gap: "var(--space-2)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <UserIdentity user={inv.inviter} variant="compact" />
                  <small>{inv.state}</small>
                </div>
                <p style={{ margin: 0 }}>
                  {inv.kind} ·{" "}
                  <Link
                    to={
                      inv.kind === "conversation"
                        ? `/social/messages/${inv.targetId}`
                        : inv.kind === "club"
                          ? `/clubs/${inv.targetId}`
                          : "/social"
                    }
                  >
                    {t("social.viewInvitationTarget", { defaultValue: "Open" })}
                  </Link>
                </p>
                {inv.message && <p style={{ margin: 0 }}>{inv.message}</p>}
                {inv.state === "pending" && (
                  <div style={{ display: "flex", gap: "var(--space-2)" }}>
                    <Button
                      variant="primary"
                      onPress={() => void respondInvitation(inv.id, "accept")}
                    >
                      {t("social.accept", { defaultValue: "Accept" })}
                    </Button>
                    <Button
                      variant="default"
                      onPress={() => void respondInvitation(inv.id, "decline")}
                    >
                      {t("social.decline", { defaultValue: "Decline" })}
                    </Button>
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      )}
    </main>
  );
}

export default SocialPage;

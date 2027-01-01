import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { SocialUserDiscoveryItem } from "@shared/social";
import { api } from "../../api";
import { Button, Input } from "../../../components/primitives";
import { UserIdentity } from "../../../components/users";
import styles from "./social.module.css";

function buildDiscoveryReasons(item: SocialUserDiscoveryItem): string | null {
  const parts: string[] = [];
  if (item.mutualFriendsCount > 0) {
    parts.push(
      `${item.mutualFriendsCount} mutual friend${item.mutualFriendsCount === 1 ? "" : "s"}`,
    );
  }
  if (item.sharedClubsCount > 0) {
    parts.push(
      `${item.sharedClubsCount} shared club${item.sharedClubsCount === 1 ? "" : "s"}`,
    );
  }
  if (item.tasteCompatibility > 0) {
    parts.push(`${item.tasteCompatibility}% taste match`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function SocialDiscoverPage() {
  const { t } = useTranslation("common");
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<SocialUserDiscoveryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (q: string) => {
    setLoading(true);
    try {
      const res = await api<{ data: SocialUserDiscoveryItem[] }>(
        `/social/discover?q=${encodeURIComponent(q)}&limit=30`,
      );
      setItems(res.data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load("");
  }, [load]);

  async function toggleFollow(item: SocialUserDiscoveryItem) {
    setBusyId(item.user.id);
    try {
      if (item.isFollowing) {
        await api(`/social/follows/${item.user.id}`, { method: "DELETE" });
      } else {
        await api(`/social/follows/${item.user.id}`, { method: "POST" });
      }
      await load(query);
    } finally {
      setBusyId(null);
    }
  }

  async function startMessage(userId: string) {
    setBusyId(userId);
    try {
      const res = await api<{ data: { id: string } }>("/conversations/direct", {
        method: "POST",
        body: JSON.stringify({ targetUserId: userId }),
      });
      navigate(`/social/messages/${res.data.id}`);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>
            {t("social.discoverTitle", { defaultValue: "Discover People" })}
          </h1>
          <p className={styles.subtitle}>
            {t("social.discoverSubtitle", {
              defaultValue:
                "Find readers, listeners, and watchers through mutual friends, shared Clubs, and authorized tastes.",
            })}
          </p>
        </div>
      </header>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load(query);
        }}
        className={styles.headerActions}
      >
        <Input
          aria-label={t("social.searchUsers", {
            defaultValue: "Search people",
          })}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("social.searchUsersPlaceholder", {
            defaultValue: "Search by display name or handle…",
          })}
        />
        <Button type="submit" variant="primary">
          {t("search", { defaultValue: "Search" })}
        </Button>
      </form>

      {loading ? (
        <p>{t("loading", { defaultValue: "Loading…" })}</p>
      ) : items.length === 0 ? (
        <div className={styles.card}>
          <strong>
            {t("social.discoverEmptyTitle", {
              defaultValue: "No matching people found",
            })}
          </strong>
          <p className={styles.subtitle}>
            {t("social.discoverEmpty", {
              defaultValue:
                "Try a different name or check back as more friends join this instance.",
            })}
          </p>
        </div>
      ) : (
        <div className={styles.discoverGrid}>
          {(() => {
            const nameCounts = new Map<string, number>();
            for (const entry of items) {
              const key = entry.user.displayName.trim().toLowerCase();
              nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
            }
            return items.map((item) => {
              const reasons = buildDiscoveryReasons(item);
              const showDisc =
                (nameCounts.get(item.user.displayName.trim().toLowerCase()) ??
                  0) > 1;
              return (
                <article key={item.user.id} className={styles.card}>
                  <UserIdentity
                    user={item.user}
                    variant="rich"
                    showDiscriminator={showDisc}
                  />
                  {item.bio && <p style={{ margin: 0 }}>{item.bio}</p>}
                  {reasons && <p className={styles.subtitle}>{reasons}</p>}
                  <div className={styles.workActions}>
                    <Button
                      variant={item.isFollowing ? "default" : "primary"}
                      disabled={busyId === item.user.id}
                      onPress={() => void toggleFollow(item)}
                    >
                      {item.isFollowing
                        ? item.isFriend
                          ? t("social.friends", { defaultValue: "Friends" })
                          : t("social.following", { defaultValue: "Following" })
                        : t("social.follow", { defaultValue: "Follow" })}
                    </Button>
                    <Button
                      variant="default"
                      disabled={busyId === item.user.id}
                      onPress={() => void startMessage(item.user.id)}
                    >
                      {t("social.message", { defaultValue: "Message" })}
                    </Button>
                  </div>
                </article>
              );
            });
          })()}
        </div>
      )}
    </main>
  );
}

export default SocialDiscoverPage;

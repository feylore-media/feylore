import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SocialUserDiscoveryItem } from "@shared/social";
import { api } from "../../api";
import { Button, Input } from "../../../components/primitives";
import { UserIdentity } from "../../../components/users";

export function SocialDiscoverPage() {
  const { t } = useTranslation("common");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<SocialUserDiscoveryItem[]>([]);
  const [loading, setLoading] = useState(true);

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
    if (item.isFollowing) {
      await api(`/social/follows/${item.user.id}`, { method: "DELETE" });
    } else {
      await api(`/social/follows/${item.user.id}`, { method: "POST" });
    }
    await load(query);
  }

  return (
    <main
      style={{
        maxWidth: "900px",
        margin: "0 auto",
        padding: "var(--space-6) var(--space-4)",
        display: "grid",
        gap: "var(--space-4)",
      }}
    >
      <header>
        <h1 style={{ margin: 0 }}>
          {t("social.discoverTitle", { defaultValue: "Discover People" })}
        </h1>
        <p
          style={{
            margin: "var(--space-1) 0 0",
            color: "var(--color-text-muted)",
          }}
        >
          {t("social.discoverSubtitle", {
            defaultValue:
              "Find readers, listeners, and watchers through mutual friends, shared Clubs, and authorized tastes.",
          })}
        </p>
      </header>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load(query);
        }}
        style={{ display: "flex", gap: "var(--space-2)" }}
      >
        <Input
          aria-label={t("social.searchUsers", {
            defaultValue: "Search people",
          })}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("social.searchUsersPlaceholder", {
            defaultValue: "Search by display name or handle...",
          })}
        />
        <Button type="submit" variant="primary">
          {t("search", { defaultValue: "Search" })}
        </Button>
      </form>

      {loading ? (
        <p>{t("loading", { defaultValue: "Loading..." })}</p>
      ) : items.length === 0 ? (
        <p style={{ color: "var(--color-text-muted)" }}>
          {t("social.discoverEmpty", {
            defaultValue: "No matching users found.",
          })}
        </p>
      ) : (
        <div style={{ display: "grid", gap: "var(--space-3)" }}>
          {items.map((item) => (
            <article
              key={item.user.id}
              style={{
                padding: "var(--space-4)",
                borderRadius: "var(--radius-md)",
                background: "var(--color-surface-elevated)",
                border: "1px solid var(--color-border-subtle)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "var(--space-3)",
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "grid", gap: "var(--space-1)" }}>
                <UserIdentity user={item.user} variant="full" />
                {item.bio && (
                  <p style={{ margin: 0, color: "var(--color-text-muted)" }}>
                    {item.bio}
                  </p>
                )}
                <small style={{ color: "var(--color-text-muted)" }}>
                  {item.mutualFriendsCount} mutual · {item.sharedClubsCount}{" "}
                  shared clubs · {item.tasteCompatibility}% taste match
                </small>
              </div>
              <Button
                variant={item.isFollowing ? "default" : "primary"}
                onPress={() => void toggleFollow(item)}
              >
                {item.isFollowing
                  ? item.isFriend
                    ? t("social.friends", { defaultValue: "Friends" })
                    : t("social.following", { defaultValue: "Following" })
                  : t("social.follow", { defaultValue: "Follow" })}
              </Button>
            </article>
          ))}
        </div>
      )}
    </main>
  );
}

export default SocialDiscoverPage;

import { useCallback, useEffect, useState } from "react";
import type { UserAchievementPublic } from "@shared/achievements";
import { StarIcon } from "@solar-icons/react/outline/star";
import { LockKeyholeIcon } from "@solar-icons/react/outline/lock-keyhole";
import { api } from "../api";
import { Button } from "../../components/primitives";
import { EmptyState, ErrorState, LoadingState } from "../../components/states";
import { Icon } from "../../components/icons/Icon";
import { AnimatedNumber } from "../../motion";
import { StatsNavShell } from "../../components/stats/StatsNavShell";
import styles from "./achievements.module.css";

interface CollectionGroup {
  collectionKey: string;
  total: number;
  earned: number;
  items: Array<{
    definitionId: string;
    key: string;
    name: string;
    description: string | null;
    icon: string | null;
    hidden: boolean;
    earned: boolean;
    tier: number | null;
    earnedAt: string | null;
  }>;
}

export function AchievementsPage() {
  const [grants, setGrants] = useState<UserAchievementPublic[]>([]);
  const [collections, setCollections] = useState<CollectionGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [gRes, cRes] = await Promise.all([
        api<{ data: { items: UserAchievementPublic[]; total: number } }>(
          "/achievements/me?limit=100",
        ),
        api<{ data: CollectionGroup[] }>("/achievements/me/collections"),
      ]);
      setGrants(gRes.data.items);
      setCollections(cRes.data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load achievements",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleHidden(grant: UserAchievementPublic) {
    setBusyId(grant.id);
    try {
      await api(`/achievements/me/grants/${grant.id}/visibility`, {
        method: "PATCH",
        body: JSON.stringify({ hidden: !grant.hiddenByUser }),
      });
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function toggleShowcase(grant: UserAchievementPublic) {
    setBusyId(grant.id);
    try {
      await api(`/achievements/me/grants/${grant.id}/showcase`, {
        method: "PATCH",
        body: JSON.stringify({ showcased: !grant.showcased }),
      });
      await load();
    } finally {
      setBusyId(null);
    }
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} />;

  const earnedActive = grants.filter((g) => g.status === "earned");
  const showcasedCount = earnedActive.filter((g) => g.showcased).length;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>Accomplishments</p>
          <h1>Achievements</h1>
          <p className={styles.lead}>
            Collectible milestones, tiered honors, and challenge emblems earned
            from your library activity.
          </p>
        </div>
      </header>

      <StatsNavShell active="achievements" />

      <section className={styles.summaryGrid} aria-label="Achievement summary">
        <div className={styles.statCard}>
          <span className={styles.emblemMeta}>Earned</span>
          <p className={styles.statValue}>
            <AnimatedNumber value={earnedActive.length} />
          </p>
        </div>
        <div className={styles.statCard}>
          <span className={styles.emblemMeta}>Showcased on Profile</span>
          <p className={styles.statValue}>
            <AnimatedNumber value={showcasedCount} />
          </p>
        </div>
        <div className={styles.statCard}>
          <span className={styles.emblemMeta}>Collections</span>
          <p className={styles.statValue}>
            <AnimatedNumber value={collections.length} />
          </p>
        </div>
      </section>

      {grants.length === 0 && collections.length === 0 ? (
        <EmptyState
          title="No achievements earned yet"
          detail="Complete goals, challenges, or explore new media to unlock collectible accomplishments."
        />
      ) : (
        <section className={styles.collectionSection}>
          <h2>Your Earned Emblems</h2>
          <div className={styles.emblemGrid}>
            {grants.map((grant) => (
              <article
                key={grant.id}
                className={styles.emblemCard}
                data-tier={Math.min(4, Math.max(1, grant.tier))}
                data-status={grant.status}
                data-hidden={grant.hiddenByUser ? "true" : "false"}
              >
                <div className={styles.emblemTop}>
                  <div className={styles.emblemMedallion} aria-hidden="true">
                    <Icon icon={StarIcon} size={24} />
                  </div>
                  <div>
                    <h3 className={styles.emblemTitle}>{grant.name}</h3>
                    <p className={styles.emblemMeta}>
                      {grant.sourceLabel ?? grant.sourceType}
                      {grant.tier > 1 ? ` · Tier ${grant.tier}` : ""}
                      {grant.status === "revoked_soft"
                        ? " · Evidence invalidated"
                        : ""}
                      {grant.hiddenByUser ? " · Hidden" : ""}
                    </p>
                  </div>
                </div>
                {grant.description && (
                  <p className={styles.emblemMeta}>{grant.description}</p>
                )}
                <div className={styles.emblemActions}>
                  {grant.status === "earned" && !grant.hiddenByUser && (
                    <Button
                      variant={grant.showcased ? "primary" : undefined}
                      disabled={busyId === grant.id}
                      onClick={() => void toggleShowcase(grant)}
                    >
                      {grant.showcased ? "Showcased" : "Showcase"}
                    </Button>
                  )}
                  <Button
                    disabled={busyId === grant.id}
                    onClick={() => void toggleHidden(grant)}
                  >
                    {grant.hiddenByUser ? "Unhide" : "Hide"}
                  </Button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {collections.map((col) => {
        const pct =
          col.total > 0 ? Math.round((col.earned / col.total) * 100) : 0;
        return (
          <section key={col.collectionKey} className={styles.collectionSection}>
            <div className={styles.collectionHeader}>
              <h2>Collection: {col.collectionKey}</h2>
              <div className={styles.meterTrack} aria-label={`${pct}%`}>
                <div
                  className={styles.meterFill}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
            <div className={styles.emblemGrid}>
              {col.items.map((item) => (
                <article
                  key={item.definitionId}
                  className={styles.emblemCard}
                  data-tier={item.tier ?? 1}
                  data-hidden={!item.earned ? "true" : "false"}
                >
                  <div className={styles.emblemTop}>
                    <div className={styles.emblemMedallion} aria-hidden="true">
                      <Icon
                        icon={item.earned ? StarIcon : LockKeyholeIcon}
                        size={22}
                      />
                    </div>
                    <div>
                      <h3 className={styles.emblemTitle}>{item.name}</h3>
                      <p className={styles.emblemMeta}>
                        {item.earned ? "Unlocked" : "Undiscovered"}
                      </p>
                    </div>
                  </div>
                  {item.description && (
                    <p className={styles.emblemMeta}>{item.description}</p>
                  )}
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

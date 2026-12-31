import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ProfileCosmetics } from "@shared/profile-platform";
import type { EffectiveAvailability, PresenceSnapshot } from "@shared/presence";
import { api } from "../../app/api";
import { usePresenceStream } from "../../presence/presence-stream-context";
import { Input } from "../primitives";
import { StatusIndicator } from "../ui";
import { UserAvatar, UserIdentity } from "../users";
import { CustomStatusDialog } from "./CustomStatusDialog";
import {
  QuickReplyPopover,
  type QuickReplyTarget,
} from "../messaging/QuickReplyPopover";
import styles from "./FriendsPanel.module.css";

interface FriendPresenceEntry {
  userId: string;
  displayName: string;
  discriminator: string;
  profileHandle: string;
  avatarUrl: string | null;
  cosmetics: ProfileCosmetics | null;
  snapshot: PresenceSnapshot | null;
}

const AVAILABILITY_GROUPS: ReadonlyArray<{
  key: EffectiveAvailability;
  label: string;
  role: "success" | "warning" | "danger" | "neutral";
}> = [
  { key: "online", label: "Online", role: "success" },
  { key: "idle", label: "Away", role: "warning" },
  { key: "dnd", label: "Do Not Disturb", role: "danger" },
  { key: "offline", label: "Offline", role: "neutral" },
];

function summarizeFriendStatus(
  snapshot: PresenceSnapshot | null | undefined,
): string {
  if (!snapshot) return "";
  if (snapshot.customStatus?.text) {
    return snapshot.customStatus.emoji
      ? `${snapshot.customStatus.emoji} ${snapshot.customStatus.text}`
      : snapshot.customStatus.text;
  }
  const p = snapshot.primary;
  if (!p) return "";
  const verb =
    p.kind === "reading"
      ? "Reading"
      : p.kind === "listening"
        ? "Listening"
        : "Watching";
  return p.title ? `${verb} ${p.title}` : verb;
}

export function FriendsPanel({ onClose }: { onClose?: () => void }) {
  const { t } = useTranslation("common");
  const presenceStream = usePresenceStream();
  const [friends, setFriends] = useState<FriendPresenceEntry[]>([]);
  const [filter, setFilter] = useState("");
  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [quickChatTarget, setQuickChatTarget] =
    useState<QuickReplyTarget | null>(null);

  useEffect(() => {
    let live = true;
    void api<{ data: FriendPresenceEntry[] }>("/presence/friends")
      .then((res) => {
        if (live) setFriends(res.data);
      })
      .catch(() => {
        if (live) setFriends([]);
      });
    return () => {
      live = false;
    };
  }, []);

  // Subscribe to SSE updates for all loaded friends
  const friendIdsKey = useMemo(
    () => friends.map((f) => f.userId).join(","),
    [friends],
  );
  useEffect(() => {
    if (!presenceStream || !friendIdsKey) return;
    const unsubs = friendIdsKey
      .split(",")
      .filter(Boolean)
      .map((id) => presenceStream.subscribe(id));
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [presenceStream, friendIdsKey]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return friends;
    return friends.filter((f) => f.displayName.toLowerCase().includes(q));
  }, [friends, filter]);

  const grouped = useMemo(() => {
    const buckets: Record<EffectiveAvailability, FriendPresenceEntry[]> = {
      online: [],
      idle: [],
      dnd: [],
      offline: [],
    };
    for (const f of filtered) {
      const liveSnap = presenceStream?.getSnapshot(f.userId);
      const snap = liveSnap !== undefined ? liveSnap : f.snapshot;
      const avail: EffectiveAvailability = snap?.availability ?? "offline";
      buckets[avail].push({ ...f, snapshot: snap });
    }
    return buckets;
  }, [filtered, presenceStream]);

  return (
    <aside
      className={styles.panel}
      aria-label={t("friends", { defaultValue: "Friends" })}
    >
      <div className={styles.header}>
        <h2 className={styles.title}>
          {t("friends", { defaultValue: "Friends" })} ({friends.length})
        </h2>
        <div style={{ display: "flex", gap: "var(--space-1)" }}>
          <button
            type="button"
            onClick={() => setStatusDialogOpen(true)}
            style={{
              border: "1px solid var(--color-border)",
              background: "var(--color-surface-raised)",
              color: "var(--color-text)",
              borderRadius: "var(--radius-sm)",
              padding: "2px var(--space-2)",
              fontSize: "var(--text-xs)",
              cursor: "pointer",
            }}
          >
            {t("status", { defaultValue: "Status" })}
          </button>
          {onClose && (
            <button
              type="button"
              aria-label={t("close", { defaultValue: "Close" })}
              onClick={onClose}
              style={{
                border: 0,
                background: "transparent",
                color: "var(--color-text-muted)",
                cursor: "pointer",
                padding: "2px var(--space-1)",
              }}
            >
              ×
            </button>
          )}
        </div>
      </div>

      <div className={styles.searchWrap}>
        <Input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={t("filterFriends", { defaultValue: "Filter friends…" })}
          aria-label={t("filterFriends", { defaultValue: "Filter friends" })}
        />
      </div>

      <div className={styles.list}>
        {friends.length === 0 ? (
          <p className={styles.empty}>
            {t("noFriendsYet", {
              defaultValue: "Mutual friends will appear here.",
            })}
          </p>
        ) : (
          AVAILABILITY_GROUPS.map((group) => {
            const list = grouped[group.key];
            if (list.length === 0) return null;
            return (
              <section key={group.key}>
                <h3 className={styles.groupLabel}>
                  {group.label} — {list.length}
                </h3>
                <ul className={styles.groupItems}>
                  {list.map((friend) => {
                    const summary = summarizeFriendStatus(friend.snapshot);
                    return (
                      <li key={friend.userId} className={styles.friendRow}>
                        <UserAvatar
                          displayName={friend.displayName}
                          avatarUrl={friend.avatarUrl}
                          size="sm"
                        />
                        <div className={styles.friendMeta}>
                          <UserIdentity
                            user={{
                              id: friend.userId,
                              displayName: friend.displayName,
                              discriminator: friend.discriminator,
                              profileHandle: friend.profileHandle,
                              cosmetics: friend.cosmetics,
                            }}
                            variant="compact"
                          />
                          {summary && (
                            <span
                              className={styles.friendActivity}
                              title={summary}
                            >
                              {summary}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          aria-label={`Message ${friend.displayName}`}
                          title={`Message ${friend.displayName}`}
                          onClick={() =>
                            setQuickChatTarget({
                              userId: friend.userId,
                              displayName: friend.displayName,
                              discriminator: friend.discriminator,
                              profileHandle: friend.profileHandle,
                            })
                          }
                          style={{
                            border: "1px solid var(--color-border)",
                            background: "transparent",
                            color: "var(--color-text-muted)",
                            borderRadius: "var(--radius-sm)",
                            padding: "1px var(--space-2)",
                            fontSize: "var(--text-xs)",
                            cursor: "pointer",
                          }}
                        >
                          Chat
                        </button>
                        <StatusIndicator
                          role={group.role}
                          variant="dot"
                          label={group.label}
                        />
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
        )}
      </div>

      <CustomStatusDialog
        open={statusDialogOpen}
        onOpenChange={setStatusDialogOpen}
      />
      {quickChatTarget && (
        <QuickReplyPopover
          target={quickChatTarget}
          onClose={() => setQuickChatTarget(null)}
        />
      )}
    </aside>
  );
}

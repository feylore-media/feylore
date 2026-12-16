import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { BookIcon } from "@solar-icons/react/outline/book";
import { HeadphonesRoundIcon } from "@solar-icons/react/outline/headphones-round";
import { VideoFrameIcon } from "@solar-icons/react/outline/video-frame";
import type { PresenceView } from "@shared/presence";
import { useWatchedPresence } from "../../presence/useWatchedPresence";
import { Icon } from "../icons/Icon";
import { StatusIndicator } from "../ui";
import styles from "./profile.module.css";

function kindLabel(
  kind: PresenceView["kind"],
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (kind === "reading")
    return t("presenceReading", { defaultValue: "Reading" });
  if (kind === "listening")
    return t("presenceListening", { defaultValue: "Listening" });
  return t("presenceWatching", { defaultValue: "Watching" });
}

function kindIcon(kind: PresenceView["kind"]) {
  if (kind === "reading") return <Icon icon={BookIcon} size="sm" aria-hidden />;
  if (kind === "listening")
    return <Icon icon={HeadphonesRoundIcon} size="sm" aria-hidden />;
  return <Icon icon={VideoFrameIcon} size="sm" aria-hidden />;
}

function relativeTime(
  iso: string,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then))
    return t("presenceSomeTimeAgo", { defaultValue: "recently" });
  const diffMs = Date.now() - then;
  if (diffMs < 60_000) return t("presenceNow", { defaultValue: "now" });
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) {
    return t("presenceMinutesAgo", {
      defaultValue: "{{count}}m ago",
      count: minutes,
    });
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return t("presenceHoursAgo", {
      defaultValue: "{{count}}h ago",
      count: hours,
    });
  }
  const days = Math.floor(hours / 24);
  return t("presenceDaysAgo", { defaultValue: "{{count}}d ago", count: days });
}

function availabilityLabel(
  availability: "online" | "idle" | "dnd" | "offline",
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  switch (availability) {
    case "online":
      return t("presenceOnline", { defaultValue: "Online" });
    case "idle":
      return t("presenceIdle", { defaultValue: "Idle" });
    case "dnd":
      return t("presenceDnd", { defaultValue: "Do not disturb" });
    default:
      return t("presenceOffline", { defaultValue: "Offline" });
  }
}

/**
 * Compact presence line below the profile identity/bio area.
 * Subscribes to the shared shell SSE stream when available.
 */
export function PresenceLine({ username }: { username: string }) {
  const { t } = useTranslation("profile");
  const snapshot = useWatchedPresence(username);
  if (!snapshot) return null;

  const presence = snapshot.primary;
  const secondary =
    snapshot.activities.length > 1 ? snapshot.activities[1] : null;
  const customStatus = snapshot.customStatus;
  const showAvailability = snapshot.availability !== "offline";

  if (!presence && !customStatus && !showAvailability) return null;

  const tFn = t as (key: string, opts?: Record<string, unknown>) => string;
  const progress =
    typeof presence?.metadata?.progressPercent === "number"
      ? `${presence.metadata.progressPercent}%`
      : null;
  const chapter =
    typeof presence?.metadata?.chapterTitle === "string"
      ? presence.metadata.chapterTitle
      : null;
  const detail = [presence?.subtitle ?? chapter, progress]
    .filter(Boolean)
    .join(" · ");
  const when = !presence
    ? null
    : presence.liveness === "live"
      ? presence.paused
        ? tFn("presencePaused", { defaultValue: "paused" })
        : tFn("presenceNow", { defaultValue: "now" })
      : relativeTime(presence.lastEngagedAt, tFn);

  const title = presence ? (
    presence.href ? (
      <Link to={presence.href} className={styles.presenceTitle}>
        {presence.title}
      </Link>
    ) : (
      <span className={styles.presenceTitle}>{presence.title}</span>
    )
  ) : null;

  const availabilityRole =
    snapshot.availability === "online"
      ? "success"
      : snapshot.availability === "idle"
        ? "warning"
        : snapshot.availability === "dnd"
          ? "danger"
          : "neutral";

  return (
    <div className={styles.presenceLine} aria-live="polite">
      {showAvailability && (
        <StatusIndicator
          role={availabilityRole}
          variant="dot"
          label={availabilityLabel(snapshot.availability, tFn)}
        />
      )}
      {customStatus && (
        <span className={styles.presenceDetail}>
          {customStatus.emoji ? `${customStatus.emoji} ` : ""}
          {customStatus.text}
        </span>
      )}
      {presence && (
        <>
          <span className={styles.presenceIcon}>{kindIcon(presence.kind)}</span>
          {presence.coverUrl && (
            <img
              src={presence.coverUrl}
              alt=""
              aria-hidden
              className={styles.presenceCover}
            />
          )}
          <span className={styles.presenceBody}>
            <span className={styles.presenceKind}>
              {kindLabel(presence.kind, tFn)}
            </span>{" "}
            {title}
            {detail && (
              <span className={styles.presenceDetail}> · {detail}</span>
            )}
            {when && <span className={styles.presenceWhen}> · {when}</span>}
          </span>
        </>
      )}
      {secondary && (
        <span className={styles.presenceDetail}>
          ·{" "}
          {tFn("presenceAlso", {
            defaultValue: "Also {{kind}}: {{title}}",
            kind: kindLabel(secondary.kind, tFn).toLowerCase(),
            title: secondary.title,
          })}
        </span>
      )}
    </div>
  );
}

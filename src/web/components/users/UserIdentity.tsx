import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { ProfileCardView } from "@shared/profile-platform";
import {
  formatDisplayTag,
  formatRemoteIdentity,
  identityDisplayName,
  isNavigableUserIdentity,
  userProfilePath,
  type UserIdentityLike,
} from "@shared/user-identity";
import { api } from "../../app/api";
import { ProfileName } from "../profile/ProfileName";
import { UserAvatar } from "./UserAvatar";
import styles from "./users.module.css";

export type UserIdentityVariant =
  "compact" | "standard" | "rich" | "handle" | "full";

export interface UserIdentityProps {
  user: UserIdentityLike | null | undefined;
  variant?: UserIdentityVariant;
  /** Avatar size override. Defaults: rich/full -> md, others -> sm. */
  avatarSize?: "sm" | "md" | "lg";
  /** Enable hover/focus profile preview. Defaults to true for links. */
  withHoverCard?: boolean;
  /** Disable display-name cosmetics. Escape hatch for plain surfaces. */
  plain?: boolean;
  /** Show the 4-digit discriminator inline when disambiguating. */
  showDiscriminator?: boolean;
  className?: string;
}

export function UserLink({
  profileHandle,
  userId,
  className,
  ariaLabel,
  children,
}: {
  profileHandle?: string | null;
  userId: string;
  className?: string;
  ariaLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={userProfilePath(profileHandle || userId)}
      className={className}
      aria-label={ariaLabel}
      onClick={(e: React.MouseEvent) => e.stopPropagation()}
    >
      {children}
    </Link>
  );
}

/**
 * Canonical display-name-first account identity presentation.
 *
 * - `compact`  -> Display Name (optional discriminator)
 * - `standard` -> Avatar + Display Name + optional pronouns
 * - `rich`     -> Avatar + Display Name + optional discriminator + pronouns
 *
 * Remote identities render `Display Name @ domain`.
 * Missing or empty identities render a non-navigable "Deleted user" placeholder.
 */
export function UserIdentity({
  user,
  variant = "compact",
  avatarSize,
  withHoverCard = true,
  plain = false,
  showDiscriminator = false,
  className,
}: UserIdentityProps) {
  const { t } = useTranslation("profile");

  if (!isNavigableUserIdentity(user)) {
    return (
      <span className={[styles.identity, className].filter(Boolean).join(" ")}>
        <span className={styles.deleted}>
          {t("deletedUser", { defaultValue: "Deleted user" })}
        </span>
      </span>
    );
  }

  const displayName = identityDisplayName(user);
  const isRich = variant === "rich" || variant === "full";
  const isStandard = variant === "standard";
  const showAvatar = isRich || isStandard;
  const size = avatarSize ?? (isRich ? "md" : "sm");
  const isRemote = Boolean(user.remoteInstance);
  const label = isRemote
    ? formatRemoteIdentity(displayName, user.remoteInstance!)
    : showDiscriminator
      ? formatDisplayTag(displayName, user.discriminator)
      : displayName;

  const content = (
    <>
      {showAvatar && (
        <UserAvatar
          displayName={displayName}
          avatarUrl={user.avatarUrl}
          size={size}
        />
      )}
      <span className={styles.identityText}>
        <ProfileName
          user={{ displayName, cosmetics: user.cosmetics ?? null }}
          size="sm"
          plain={plain}
          className={styles.displayName}
        />
        {isRemote && (
          <span className={styles.handle}> @ {user.remoteInstance}</span>
        )}
        {!isRemote && showDiscriminator && user.discriminator && (
          <span className={styles.handle}>#{user.discriminator}</span>
        )}
        {(isRich || isStandard) && user.pronouns && (
          <span className={styles.hoverCardPronouns}> · {user.pronouns}</span>
        )}
      </span>
    </>
  );

  if (isRemote) {
    return (
      <span
        className={[styles.identity, className].filter(Boolean).join(" ")}
        aria-label={label}
      >
        {content}
      </span>
    );
  }

  const identity = (
    <UserLink
      profileHandle={user.profileHandle}
      userId={user.id}
      className={[styles.link, styles.identity, className]
        .filter(Boolean)
        .join(" ")}
      ariaLabel={label}
    >
      {content}
    </UserLink>
  );

  if (!withHoverCard) return identity;

  return (
    <UserHoverCardAnchor
      userId={user.id}
      displayName={displayName}
      discriminator={user.discriminator}
      profileHandle={user.profileHandle}
    >
      {identity}
    </UserHoverCardAnchor>
  );
}

/**
 * Progressive-enhancement hover/focus card. Clicking the wrapped identity
 * navigates to `/u/:handle`; touch devices open the profile directly.
 */
export function UserHoverCardAnchor({
  userId,
  displayName,
  discriminator,
  profileHandle,
  children,
}: {
  userId: string;
  displayName: string;
  discriminator?: string | null;
  profileHandle?: string | null;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [card, setCard] = useState<ProfileCardView | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const openTimer = useRef<number | null>(null);
  const loadedFor = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
      if (openTimer.current) window.clearTimeout(openTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  function scheduleOpen() {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    openTimer.current = window.setTimeout(() => setOpen(true), 250);
  }

  function scheduleClose() {
    if (openTimer.current) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
    closeTimer.current = window.setTimeout(() => setOpen(false), 150);
  }

  useEffect(() => {
    if (!open) return;
    if (loadedFor.current === userId && (card || error)) return;
    let live = true;
    setLoading(true);
    setError(false);
    void api<{ data: ProfileCardView }>(
      `/users/${encodeURIComponent(userId)}/card`,
    )
      .then((res) => {
        if (!live) return;
        loadedFor.current = userId;
        setCard(res.data);
      })
      .catch(() => {
        if (!live) return;
        loadedFor.current = userId;
        setError(true);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, userId]);

  return (
    <span
      className={styles.hoverAnchor}
      onMouseEnter={scheduleOpen}
      onMouseLeave={scheduleClose}
      onFocus={scheduleOpen}
      onBlur={scheduleClose}
    >
      {children}
      {open && (
        <span
          className={styles.hoverCard}
          role="dialog"
          aria-label={formatDisplayTag(displayName, discriminator)}
          onMouseEnter={() => {
            if (closeTimer.current) {
              window.clearTimeout(closeTimer.current);
              closeTimer.current = null;
            }
          }}
          onMouseLeave={scheduleClose}
        >
          <UserHoverCardBody
            userId={userId}
            displayName={displayName}
            discriminator={discriminator}
            profileHandle={profileHandle}
            card={card}
            loading={loading}
            error={error}
          />
        </span>
      )}
    </span>
  );
}

export function UserHoverCardBody({
  userId,
  displayName,
  discriminator,
  profileHandle,
  card,
  loading,
  error,
}: {
  userId: string;
  displayName: string;
  discriminator?: string | null;
  profileHandle?: string | null;
  card: ProfileCardView | null;
  loading: boolean;
  error: boolean;
}) {
  const { t } = useTranslation("profile");
  if (loading && !card) {
    return (
      <p className={styles.hoverCardLoading}>
        {t("loading", { defaultValue: "Loading…" })}
      </p>
    );
  }
  if (error || !card) {
    return (
      <span className={styles.hoverCardHeader}>
        <span>
          <span className={styles.hoverCardName}>
            {formatDisplayTag(displayName, discriminator)}
          </span>
          <span className={styles.hoverCardMeta}>
            {" "}
            <a
              href={userProfilePath(profileHandle || userId)}
              onClick={(e: React.MouseEvent) => e.stopPropagation()}
            >
              {t("cardUnavailable", { defaultValue: "View profile" })}
            </a>
          </span>
        </span>
      </span>
    );
  }
  return (
    <span>
      <span className={styles.hoverCardHeader}>
        <UserAvatar
          displayName={card.displayName}
          avatarUrl={card.avatarUrl}
          size="md"
        />
        <span>
          <span className={styles.hoverCardName}>
            <ProfileName
              user={{
                displayName: card.displayName,
                cosmetics: card.cosmetics ?? null,
              }}
              size="sm"
            />
          </span>
          <span className={styles.hoverCardHandle}> #{card.discriminator}</span>
          {card.pronouns && (
            <span className={styles.hoverCardPronouns}> · {card.pronouns}</span>
          )}
        </span>
      </span>
      {card.bio && <span className={styles.hoverCardBio}>{card.bio}</span>}
      <span className={styles.hoverCardMeta}>
        {t("followerCount", {
          defaultValue: "{{count}} followers",
          count: card.followerCount,
        })}
        {card.viewerIsFollowing &&
          ` · ${t("followingBadge", { defaultValue: "Following" })}`}
        {" · "}
        <a
          href={userProfilePath(card.profileHandle || card.userId)}
          onClick={(e: React.MouseEvent) => e.stopPropagation()}
        >
          {t("viewProfile", { defaultValue: "View profile" })}
        </a>
      </span>
    </span>
  );
}

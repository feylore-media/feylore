import type { ReactNode } from "react";
import {
  formatProfileDisplayIdentity,
  type ProfileCosmetics,
} from "@shared/profile-platform";
import { UserAvatar } from "../users";
import { ProfileName } from "./ProfileName";
import styles from "./profile.module.css";

const MARKS: Record<string, string> = {
  hardcover: "H",
  goodreads: "G",
  storygraph: "S",
  letterboxd: "L",
  bluesky: "B",
  instagram: "I",
  spotify: "Sp",
};

function ProviderIcon({ provider }: { provider: string }) {
  return <span aria-hidden>{MARKS[provider] ?? "↗"}</span>;
}

export interface ProfileHeaderLink {
  id: string;
  label: string;
  url: string;
  provider?: string;
  providerLabel?: string;
}

export interface ProfileHeaderProps {
  username: string;
  displayName?: string | null;
  pronouns?: string | null;
  bio?: string | null;
  avatarUrl?: string;
  bannerUrl?: string | null;
  heroTreatment?: string | null;
  cosmetics?: ProfileCosmetics;
  links?: readonly ProfileHeaderLink[];
  /** Render interactive `<a>` links on live profiles, or non-navigating chips in preview mode. */
  interactiveLinks?: boolean;
  /** Heading level: `h1` on actual profile page, `h2` inside preview. */
  headingTag?: "h1" | "h2";
  avatarSize?: "lg" | "xl";
  actions?: ReactNode;
  presence?: ReactNode;
  footer?: ReactNode;
}

/**
 * Shared profile hero renderer used by both the visitor-facing `ProfileView`
 * and the Settings → Profile `ProfilePreview`.
 */
export function ProfileHeader({
  username,
  displayName,
  pronouns,
  bio,
  avatarUrl,
  bannerUrl,
  heroTreatment = "banner",
  cosmetics,
  links = [],
  interactiveLinks = true,
  headingTag = "h1",
  avatarSize = "xl",
  actions,
  presence,
  footer,
}: ProfileHeaderProps) {
  const showBanner = heroTreatment !== "minimal" && Boolean(bannerUrl);
  const identity = formatProfileDisplayIdentity(
    displayName ?? "",
    username,
    pronouns ?? null,
  );
  const profileDisplayName = (displayName ?? "").trim();
  const profileHandle = `@${username}`;
  const Heading = headingTag;

  return (
    <header className="profile-hero">
      {showBanner && bannerUrl ? (
        <div
          className={
            heroTreatment === "compact" ? styles.bannerCompact : styles.banner
          }
        >
          <img src={bannerUrl} alt="" />
        </div>
      ) : null}
      <div className="profile-identity">
        <span className={showBanner ? styles.avatarOverlap : styles.avatarFlat}>
          <UserAvatar
            displayName={displayName ?? username}
            username={username}
            avatarUrl={avatarUrl}
            size={avatarSize}
          />
        </span>
        <div className={styles.identityBody}>
          <div className={styles.identityTopRow}>
            <div className={styles.identityText}>
              <Heading className={styles.profileName}>
                {profileDisplayName ? (
                  <ProfileName
                    user={{
                      username,
                      displayName: profileDisplayName,
                      cosmetics,
                    }}
                    size={headingTag === "h1" ? "lg" : "md"}
                  />
                ) : (
                  profileHandle
                )}
                {identity.secondary && (
                  <span className={styles.pronouns}> {identity.secondary}</span>
                )}
              </Heading>
              <p className={styles.profileHandle}>{profileHandle}</p>
            </div>
            {actions}
          </div>
          {bio?.trim() ? (
            <p className={styles.profileBio}>{bio.trim()}</p>
          ) : null}
          {(presence || links.length > 0) && (
            <div className={styles.identityMetaRow}>
              {presence}
              {links.length > 0 && (
                <ul className={`profile-links ${styles.linkChips}`}>
                  {links.map((link) => {
                    const provider = link.provider ?? "generic";
                    const known = provider !== "generic" && link.providerLabel;
                    const visibleLabel = known
                      ? link.providerLabel
                      : link.label;
                    return (
                      <li key={link.id}>
                        {interactiveLinks ? (
                          <a
                            href={link.url}
                            target="_blank"
                            rel="noreferrer"
                            className={styles.linkChip}
                            title={
                              known
                                ? `${link.providerLabel} — ${link.url}`
                                : link.url
                            }
                            aria-label={
                              known
                                ? `${link.providerLabel} (${link.label})`
                                : link.label
                            }
                          >
                            <ProviderIcon provider={provider} />
                            <span>{visibleLabel}</span>
                          </a>
                        ) : (
                          <span className={styles.linkChip}>
                            <ProviderIcon provider={provider} />
                            <span>{visibleLabel}</span>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
          {footer}
        </div>
      </div>
    </header>
  );
}

import type { ReactNode } from "react";
import type { ProfileCosmetics } from "@shared/profile-platform";
import { UserAvatar } from "../users";
import { Icon } from "../icons/Icon";
import {
  UiBookIcon,
  UiMusicPlaceholderIcon,
  UiShareIcon,
} from "../icons/ui-icons";
import { ProfileName } from "./ProfileName";
import styles from "./profile.module.css";

function ProviderIcon({ provider }: { provider: string }) {
  if (
    provider === "hardcover" ||
    provider === "goodreads" ||
    provider === "storygraph"
  ) {
    return <Icon icon={UiBookIcon} size="sm" />;
  }
  if (provider === "spotify") {
    return <Icon icon={UiMusicPlaceholderIcon} size="sm" />;
  }
  return <Icon icon={UiShareIcon} size="sm" />;
}

export interface ProfileHeaderLink {
  id: string;
  label: string;
  url: string;
  provider?: string;
  providerLabel?: string;
}

export interface ProfileHeaderProps {
  displayName?: string | null;
  discriminator?: string | null;
  showDiscriminator?: boolean;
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
  badges?: ReactNode;
  actions?: ReactNode;
  presence?: ReactNode;
  footer?: ReactNode;
}

/**
 * Shared profile hero renderer used by both the visitor-facing `ProfileView`
 * and the Settings → Profile `ProfilePreview`.
 */
export function ProfileHeader({
  displayName,
  discriminator,
  showDiscriminator = false,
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
  badges,
  actions,
  presence,
  footer,
}: ProfileHeaderProps) {
  const showBanner = heroTreatment !== "minimal" && Boolean(bannerUrl);
  const profileDisplayName = (displayName ?? "").trim() || "Member";
  const identity = {
    primary: profileDisplayName,
    secondary: pronouns?.trim() || undefined,
    discriminator:
      showDiscriminator && discriminator ? `#${discriminator}` : undefined,
  };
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
        <span
          className={showBanner ? styles.avatarOverlap : styles.avatarFlat}
          data-avatar-frame={cosmetics?.avatarFrame ?? "none"}
        >
          <UserAvatar
            displayName={profileDisplayName}
            avatarUrl={avatarUrl}
            size={avatarSize}
          />
        </span>
        <div className={styles.identityBody}>
          <div className={styles.identityTopRow}>
            <div className={styles.identityText}>
              <Heading className={styles.profileName}>
                <ProfileName
                  user={{
                    displayName: profileDisplayName,
                    cosmetics,
                  }}
                  size={headingTag === "h1" ? "lg" : "md"}
                />
                {identity.secondary && (
                  <span className={styles.pronouns}> {identity.secondary}</span>
                )}
              </Heading>
              {identity.discriminator && (
                <p className={styles.profileHandle}>{identity.discriminator}</p>
              )}
              {badges ? (
                <div className={styles.identityBadges}>{badges}</div>
              ) : null}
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

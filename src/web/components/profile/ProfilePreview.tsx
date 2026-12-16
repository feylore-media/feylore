import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ProfileCosmetics } from "@shared/profile-platform";
import { StatusIndicator } from "../ui";
import { Icon } from "../icons/Icon";
import { UiDesktopIcon, UiMobileIcon } from "../icons/ui-icons";
import { ProfileHeader } from "./ProfileHeader";
import styles from "./profile.module.css";

export interface ProfilePreviewProps {
  displayName: string;
  username: string;
  pronouns?: string | null;
  bio?: string | null;
  avatarUrl?: string;
  bannerUrl?: string | null;
  accent?: string | null;
  heroTreatment?: string | null;
  surfaceTreatment?: string | null;
  cardStyle?: string | null;
  cosmetics?: ProfileCosmetics;
  links?: ReadonlyArray<{ id: string; label: string; url: string }>;
  visibleArtifactLabels?: readonly string[];
}

/**
 * Persistent live profile preview with Desktop / Mobile viewport toggle.
 * Reuses `ProfileHeader` and `profile.module.css` so preview presentation
 * stays aligned with the visitor-facing `ProfileView`.
 */
export function ProfilePreview({
  displayName,
  username,
  pronouns,
  bio,
  avatarUrl,
  bannerUrl,
  accent,
  heroTreatment = "banner",
  surfaceTreatment = "default",
  cardStyle = "flat",
  cosmetics,
  links = [],
  visibleArtifactLabels = [],
}: ProfilePreviewProps) {
  const { t } = useTranslation("settings");
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");

  return (
    <div style={{ display: "grid", gap: "var(--space-3)" }}>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "var(--space-2)",
        }}
      >
        <span
          style={{
            fontSize: "var(--text-xs, 0.75rem)",
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: "0.06em",
            color: "var(--color-text-muted)",
          }}
        >
          {t("profilePreviewHeading", { defaultValue: "Profile preview" })}
        </span>
        <div
          role="group"
          aria-label={t("previewViewport", {
            defaultValue: "Preview viewport",
          })}
          style={{
            display: "inline-flex",
            alignItems: "center",
            border: "1px solid var(--color-border)",
            borderRadius: "var(--radius-sm)",
            overflow: "hidden",
            background: "var(--color-surface)",
          }}
        >
          {(
            [
              {
                value: "desktop",
                label: t("previewDesktop", { defaultValue: "Desktop preview" }),
                icon: UiDesktopIcon,
              },
              {
                value: "mobile",
                label: t("previewMobile", { defaultValue: "Mobile preview" }),
                icon: UiMobileIcon,
              },
            ] as const
          ).map((opt) => {
            const active = viewport === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-label={opt.label}
                title={opt.label}
                aria-pressed={active}
                onClick={() => setViewport(opt.value)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "var(--space-1) var(--space-2)",
                  border: 0,
                  cursor: "pointer",
                  background: active
                    ? "var(--color-accent-subtle)"
                    : "transparent",
                  color: active
                    ? "var(--color-accent)"
                    : "var(--color-text-muted)",
                }}
              >
                <Icon icon={opt.icon} size="sm" />
              </button>
            );
          })}
        </div>
      </div>

      <div
        className={styles.profile}
        data-surface={surfaceTreatment ?? "default"}
        data-cards={cardStyle ?? "flat"}
        data-hero={heroTreatment ?? "banner"}
        style={{
          width: viewport === "mobile" ? "20rem" : "100%",
          maxWidth: "100%",
          marginInline: viewport === "mobile" ? "auto" : undefined,
          padding: "var(--space-4)",
          border: "1px solid var(--color-border)",
          borderRadius: "var(--radius-md)",
          ...(accent
            ? ({ "--profile-accent": accent } as React.CSSProperties)
            : {}),
        }}
      >
        <ProfileHeader
          username={username}
          displayName={displayName}
          pronouns={pronouns}
          bio={bio}
          avatarUrl={avatarUrl}
          bannerUrl={bannerUrl}
          heroTreatment={heroTreatment}
          cosmetics={cosmetics}
          links={links.slice(0, 4)}
          interactiveLinks={false}
          headingTag="h2"
          avatarSize="lg"
          presence={
            <StatusIndicator role="success" variant="dot" label="Online" />
          }
        />

        {visibleArtifactLabels.length > 0 ? (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--space-1)",
              paddingTop: "var(--space-3)",
              marginTop: "var(--space-3)",
              borderTop: "1px solid var(--color-border-subtle)",
            }}
          >
            {visibleArtifactLabels.map((label, idx) => (
              <span
                key={`${label}-${idx}`}
                style={{
                  fontSize: "var(--text-xs, 0.75rem)",
                  color: "var(--color-text-muted)",
                  background: "var(--color-surface-muted)",
                  padding: "2px var(--space-2)",
                  borderRadius: "var(--radius-sm)",
                }}
              >
                {label}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

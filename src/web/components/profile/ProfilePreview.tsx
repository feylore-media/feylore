import { useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  ProfileArtifactView,
  ProfileCosmetics,
} from "@shared/profile-platform";
import { SegmentedControl, StatusIndicator } from "../ui";
import { ProfileHeader } from "./ProfileHeader";
import { ARTIFACT_REGISTRY } from "./artifactRegistry";
import styles from "./profile.module.css";

export interface ProfilePreviewProps {
  userId?: string;
  displayName: string;
  discriminator?: string | null;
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
  /** Server-resolved, viewer-safe artifacts reused directly via ARTIFACT_REGISTRY. */
  renderedArtifacts?: readonly ProfileArtifactView[];
}

/**
 * Persistent live profile preview with compact Desktop / Mobile icon toggle.
 * Reuses `ProfileHeader`, `ARTIFACT_REGISTRY`, and `profile.module.css` so
 * header, banner, accent, surface, card styling, and featured artifacts match
 * the visitor-facing `ProfileView` without a parallel widget architecture.
 */
export function ProfilePreview({
  userId,
  displayName,
  discriminator,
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
  renderedArtifacts = [],
}: ProfilePreviewProps) {
  const { t } = useTranslation("settings");
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");

  // Reuse ARTIFACT_REGISTRY renderers while never exposing private/restricted items.
  const previewArtifacts = renderedArtifacts
    .filter((a) => a.artifactType !== "stats")
    .filter((a) => !(a.data as { restricted?: boolean } | null)?.restricted)
    .map((artifact) => {
      const normalized =
        artifact.artifactType === "shelf-preview"
          ? "shelf"
          : artifact.artifactType;
      const def =
        ARTIFACT_REGISTRY[normalized as keyof typeof ARTIFACT_REGISTRY];
      if (!def) return null;
      const body = def.render({
        data: artifact.data,
        config: artifact.config,
        owner: { id: userId ?? "preview", displayName, discriminator },
      });
      if (!body) return null;
      return { artifact: { ...artifact, artifactType: normalized }, def, body };
    })
    .filter((entry) => entry !== null)
    .slice(0, 3);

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
        <SegmentedControl
          name="preview-viewport"
          aria-label={t("previewViewport", {
            defaultValue: "Preview viewport",
          })}
          value={viewport}
          onChange={(v) => setViewport(v as "desktop" | "mobile")}
          options={[
            {
              value: "desktop",
              label: t("previewDesktopShort", { defaultValue: "Desktop" }),
            },
            {
              value: "mobile",
              label: t("previewMobileShort", { defaultValue: "Mobile" }),
            },
          ]}
        />
      </div>

      <div
        className={styles.profile}
        data-surface={surfaceTreatment ?? "default"}
        data-cards={cardStyle ?? "flat"}
        data-hero={heroTreatment ?? "banner"}
        data-profile-theme={cosmetics?.profileTheme ?? "default"}
        data-pattern={cosmetics?.backgroundPattern ?? "none"}
        data-bg-tone={cosmetics?.backgroundTone ?? "default"}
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
          displayName={displayName}
          discriminator={discriminator}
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

        {previewArtifacts.length > 0 ? (
          <div
            className={`profile-artifacts ${styles.profileArtifacts}`}
            style={{
              marginTop: "var(--space-4)",
              paddingTop: "var(--space-3)",
              borderTop: "1px solid var(--color-divider)",
              gridTemplateColumns: viewport === "mobile" ? "1fr" : undefined,
            }}
          >
            {previewArtifacts.map(({ artifact, def, body }) => {
              const sizeClass =
                artifact.artifactType === "obsessions"
                  ? styles["profileArtifact--obsessions"]
                  : styles[
                      `profileArtifact--${viewport === "mobile" ? "wide" : artifact.size}`
                    ];
              return (
                <section
                  key={artifact.id}
                  className={`profile-artifact profile-artifact--${artifact.artifactType} ${styles.profileArtifact} ${sizeClass ?? ""}`}
                  data-size={viewport === "mobile" ? "small" : artifact.size}
                >
                  <h3 className={styles.profileArtifactTitle}>{def.label}</h3>
                  {body}
                </section>
              );
            })}
          </div>
        ) : visibleArtifactLabels.length > 0 ? (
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

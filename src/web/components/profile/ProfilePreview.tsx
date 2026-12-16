import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatUserHandle } from "@shared/user-identity";
import type { ProfileCosmetics } from "@shared/profile-platform";
import { SegmentedControl, StatusIndicator } from "../ui";
import { UserAvatar } from "../users";
import { ProfileName } from "./ProfileName";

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
 * Reflects unsaved draft edits cleanly without affecting global application appearance.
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
  cosmetics,
  links = [],
  visibleArtifactLabels = [],
}: ProfilePreviewProps) {
  const { t } = useTranslation("settings");
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const showBanner = Boolean(bannerUrl) && heroTreatment !== "minimal";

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
          name="profile-preview-viewport"
          aria-label={t("previewViewport", {
            defaultValue: "Preview viewport",
          })}
          value={viewport}
          onChange={(v) => setViewport(v as "desktop" | "mobile")}
          options={[
            {
              value: "desktop",
              label: t("previewDesktop", { defaultValue: "Desktop" }),
            },
            {
              value: "mobile",
              label: t("previewMobile", { defaultValue: "Mobile" }),
            },
          ]}
        />
      </div>

      <div
        style={{
          width: viewport === "mobile" ? "20rem" : "100%",
          maxWidth: "100%",
          marginInline: viewport === "mobile" ? "auto" : undefined,
          border: "1px solid var(--color-border)",
          borderRadius: "var(--radius-md)",
          overflow: "hidden",
          background:
            surfaceTreatment === "paper"
              ? "var(--color-paper)"
              : surfaceTreatment === "contrast"
                ? "var(--color-surface-raised)"
                : "var(--color-surface)",
          ...(accent
            ? ({ "--profile-accent": accent } as React.CSSProperties)
            : {}),
        }}
      >
        {showBanner && bannerUrl ? (
          <img
            src={bannerUrl}
            alt=""
            style={{
              width: "100%",
              height: heroTreatment === "compact" ? "4rem" : "7rem",
              objectFit: "cover",
              display: "block",
            }}
          />
        ) : null}
        <div
          style={{
            padding: "var(--space-4)",
            display: "grid",
            gap: "var(--space-3)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "var(--space-3)",
              marginTop: showBanner ? "-2.25rem" : 0,
            }}
          >
            <UserAvatar
              displayName={displayName}
              username={username}
              avatarUrl={avatarUrl}
              size="lg"
            />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: "1.125rem", fontWeight: 600 }}>
                <ProfileName user={{ username, displayName, cosmetics }} />
              </div>
              <div
                style={{
                  fontSize: "var(--text-sm)",
                  color: "var(--color-text-muted)",
                }}
              >
                {formatUserHandle(username)}
                {pronouns?.trim() ? ` · ${pronouns.trim()}` : ""}
              </div>
              <StatusIndicator role="success" variant="dot" label="Online" />
            </div>
          </div>

          {bio?.trim() ? (
            <p
              style={{
                margin: 0,
                fontSize: "var(--text-sm)",
                color: "var(--color-text)",
                lineHeight: 1.5,
              }}
            >
              {bio.trim()}
            </p>
          ) : null}

          {links.length > 0 ? (
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "var(--space-2)",
              }}
            >
              {links.slice(0, 4).map((l) => (
                <span
                  key={l.id}
                  style={{
                    fontSize: "var(--text-xs, 0.75rem)",
                    padding: "2px var(--space-2)",
                    borderRadius: "var(--radius-pill)",
                    border: "1px solid var(--color-border)",
                    color: accent || "var(--color-accent)",
                  }}
                >
                  {l.label}
                </span>
              ))}
            </div>
          ) : null}

          {visibleArtifactLabels.length > 0 ? (
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "var(--space-1)",
                paddingTop: "var(--space-2)",
                borderTop: "1px solid var(--color-divider)",
              }}
            >
              {visibleArtifactLabels.map((lbl, idx) => (
                <span
                  key={`${lbl}-${idx}`}
                  style={{
                    fontSize: "var(--text-xs, 0.75rem)",
                    padding: "2px var(--space-2)",
                    borderRadius: "var(--radius-sm)",
                    background: "var(--color-surface-muted)",
                    color: "var(--color-text-muted)",
                  }}
                >
                  {lbl}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

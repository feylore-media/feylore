import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { BookDetail } from "@shared/books";
import { BookCover } from "../BookCover";
import { WorkDetailSection } from "../../work-detail/WorkDetailSection";
import { Badge, Tag } from "../../ui";
import { Icon } from "../../icons/Icon";
import { UiBookIcon, UiHeadphonesIcon } from "../../icons/ui-icons";
import styles from "../../work-detail/work-detail.module.css";

interface BookDetailRelatedWorksProps {
  book: BookDetail;
}

function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.round((seconds % 3600) / 60);
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

export function BookDetailRelatedWorks({ book }: BookDetailRelatedWorksProps) {
  const { t } = useTranslation("books");
  const enriched = book.relationships.filter(
    (r) => r.targetHref || r.targetTitle,
  );
  if (enriched.length === 0) return null;

  return (
    <WorkDetailSection title={t("relationships")} rule>
      <div className={styles.relatedCardGrid}>
        {enriched.map((rel) => {
          const isAudiobook = rel.targetType === "audiobook";
          const title = rel.targetTitle ?? rel.targetId;
          const creators = rel.targetCreators?.join(", ");
          const narrators = rel.targetNarrators?.join(", ");
          const content = (
            <>
              <div className={styles.relatedCardCover}>
                <BookCover
                  coverFileId={rel.targetCoverFileId ?? null}
                  title={title}
                  size="small"
                />
              </div>
              <div className={styles.relatedCardBody}>
                <div className={styles.heroBadgesRow}>
                  <Badge
                    role={isAudiobook ? "accent" : "neutral"}
                    variant="soft"
                  >
                    <Icon
                      icon={isAudiobook ? UiHeadphonesIcon : UiBookIcon}
                      size="sm"
                    />{" "}
                    {isAudiobook
                      ? t("audiobookLabel", { defaultValue: "Audiobook" })
                      : rel.relationshipType.replace(/_/g, " ")}
                  </Badge>
                  {rel.targetDurationSeconds != null && (
                    <Tag role="neutral" variant="outline">
                      {formatDuration(rel.targetDurationSeconds)}
                    </Tag>
                  )}
                </div>
                <span className={styles.relatedCardTitle}>{title}</span>
                {creators && (
                  <span className={styles.relatedCardMeta}>{creators}</span>
                )}
                {narrators && (
                  <span className={styles.relatedCardMeta}>
                    {t("narratedBy", {
                      defaultValue: "Narrated by {{narrators}}",
                      narrators,
                    })}
                  </span>
                )}
              </div>
            </>
          );

          return rel.targetHref ? (
            <Link
              key={rel.id}
              to={rel.targetHref}
              className={styles.relatedCard}
            >
              {content}
            </Link>
          ) : (
            <div key={rel.id} className={styles.relatedCard}>
              {content}
            </div>
          );
        })}
      </div>
    </WorkDetailSection>
  );
}

import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { ShelfPublic } from "@shared/shelves";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../../../app/auth-context";
import { Button } from "../../../primitives";
import { AddToShelfMenu } from "../../AddToShelfMenu";
import { WorkDetailSection } from "../../../work-detail/WorkDetailSection";
import { WorkShelfDiscovery } from "../../../work-detail/WorkShelfDiscovery";
import styles from "../../../work-detail/work-detail.module.css";

interface OverviewShelvesSectionProps {
  bookId: string;
  shelves: ShelfPublic[];
  onShelfChange?: () => void;
}

export function OverviewShelvesSection({
  bookId,
  shelves,
  onShelfChange,
}: OverviewShelvesSectionProps) {
  const { t } = useTranslation("books");
  const canManageShelves = usePermission(PERMISSIONS.SHELVES_WRITE);

  return (
    <WorkDetailSection label={t("yourLibrary")} rule>
      <WorkShelfDiscovery subjectType="book" subjectId={bookId} embedded />
      {canManageShelves && (
        <AddToShelfMenu
          bookId={bookId}
          memberShelfIds={shelves.map((s) => s.id)}
          onAdded={onShelfChange}
        />
      )}
    </WorkDetailSection>
  );
}

interface OverviewAboutSectionProps {
  description: string | null;
}

export function OverviewAboutSection({
  description,
}: OverviewAboutSectionProps) {
  const { t } = useTranslation("books");
  const [expanded, setExpanded] = useState(false);

  if (!description) return null;

  const long = description.length > 400;

  return (
    <WorkDetailSection label={t("about")} rule>
      <p
        className={`${styles.identityDescription} ${!expanded && long ? styles.identityDescriptionCollapsed : ""}`}
      >
        {description}
      </p>
      {long && (
        <div>
          <Button type="button" onClick={() => setExpanded((e) => !e)}>
            {expanded ? t("showLess") : t("showMore")}
          </Button>
        </div>
      )}
    </WorkDetailSection>
  );
}

interface OverviewGenresSectionProps {
  genres: string[];
}

export function OverviewGenresSection({ genres }: OverviewGenresSectionProps) {
  const { t } = useTranslation("books");
  if (genres.length === 0) return null;

  return (
    <WorkDetailSection label={t("genresLabel")} rule>
      <div className={styles.chipList}>
        {genres.map((genre) => (
          <Link
            key={genre}
            to={`/books/library?genre=${encodeURIComponent(genre)}`}
            className={styles.chip}
          >
            {genre}
          </Link>
        ))}
      </div>
    </WorkDetailSection>
  );
}

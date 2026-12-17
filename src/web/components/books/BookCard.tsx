import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { BookListItem } from "@shared/books";
import { BookCover } from "./BookCover";
import { bookPath, bookReaderPath } from "../../routes/paths";
import { Icon } from "../icons/Icon";
import { UiSelectedIcon, UiStarFilledIcon } from "../icons/ui-icons";
import { Badge, type IndicatorRole } from "../ui";
import { MediaProgress } from "../ui/MediaProgress";
import styles from "./books.module.css";

function progressPct(book: BookListItem): number | null {
  const p = book.progress?.totalProgression ?? book.progress?.progression;
  if (p == null || p <= 0) return null;
  return p;
}

function seriesLabel(book: BookListItem): string | null {
  if (!book.series) return null;
  const pos = book.series.position != null ? ` #${book.series.position}` : "";
  return `${book.series.name}${pos}`;
}

function primaryFormatBadge(book: BookListItem): {
  label: string;
  role: IndicatorRole;
} | null {
  if (book.representationFormats.length > 0) {
    const primary = book.representationFormats.includes("epub")
      ? "epub"
      : book.representationFormats[0]!;
    return {
      label: primary.toUpperCase(),
      role: primary === "epub" ? "accent" : "info",
    };
  }
  if (book.hasPhysicalCopy) {
    return { label: "PRINT", role: "warning" };
  }
  return null;
}

function statusPill(
  book: BookListItem,
  t: (k: string, opts?: Record<string, unknown>) => string,
): { label: string; role: IndicatorRole } | null {
  if (book.hasUnavailableRepresentation && !book.hasAccessibleDigital) {
    return {
      label: t("unavailable", { defaultValue: "Unavailable" }),
      role: "danger",
    };
  }
  switch (book.readingStatus) {
    case "finished":
      return {
        label: t("statusFinished", { defaultValue: "Finished" }),
        role: "success",
      };
    case "reading":
      return {
        label: t("statusReading", { defaultValue: "Reading" }),
        role: "info",
      };
    case "paused":
      return {
        label: t("statusPaused", { defaultValue: "Paused" }),
        role: "warning",
      };
    case "abandoned":
      return {
        label: t("statusAbandoned", { defaultValue: "Abandoned" }),
        role: "neutral",
      };
    default:
      return null;
  }
}

export interface BookCardProps {
  book: BookListItem;
  selected?: boolean;
  selectionMode?: boolean;
  onToggleSelect?: (id: string) => void;
  showSeriesBadge?: boolean;
}

export function BookCard({
  book,
  selected,
  selectionMode,
  onToggleSelect,
  showSeriesBadge = true,
}: BookCardProps) {
  const { t } = useTranslation("books");
  const pct = progressPct(book);
  const series = seriesLabel(book);
  const hasProgress = pct != null && pct > 0;
  const canRead =
    book.hasAccessibleDigital !== false &&
    book.representationFormats.includes("epub");
  const readLabel = hasProgress ? t("continueReading") : t("read");
  const readTo = hasProgress ? bookReaderPath(book.slug) : bookPath(book.slug);
  const formatBadge = primaryFormatBadge(book);
  const status = statusPill(book, t);

  const coverVisuals = (
    <>
      <BookCover coverFileId={book.coverFileId} title={book.title} />
      {formatBadge && (
        <span className={styles.cardFormatBadge} aria-hidden="true">
          {formatBadge.label}
        </span>
      )}
      {showSeriesBadge && book.series?.position != null && (
        <span className={styles.cardSeriesPosBadge} aria-hidden="true">
          #{book.series.position}
        </span>
      )}
      {selectionMode && selected && (
        <span className={styles.cardSelection} aria-hidden>
          <Icon icon={UiSelectedIcon} size="lg" />
        </span>
      )}
      {book.favorite && (
        <span
          className={styles.cardFavorite}
          aria-label={t("favorite", { defaultValue: "Favorite" })}
          title={t("favorite", { defaultValue: "Favorite" })}
        >
          <Icon icon={UiStarFilledIcon} size="sm" />
        </span>
      )}
      {pct != null && (
        <MediaProgress
          fraction={pct}
          label={t("progress")}
          className={styles.progressBar}
          fillClassName={
            book.readingStatus === "finished"
              ? styles.progressFillComplete
              : styles.progressFill
          }
        />
      )}
    </>
  );

  const coverBlock = selectionMode ? (
    <div className={styles.cardCoverBlock}>{coverVisuals}</div>
  ) : (
    <div className={styles.cardCoverBlock}>
      <Link
        to={bookPath(book.slug)}
        className={styles.cardCoverLink}
        aria-label={book.title}
      >
        {coverVisuals}
      </Link>
      {canRead && (
        <div className={styles.cardQuickAction}>
          <Link to={readTo} className={styles.cardQuickActionBtn}>
            {readLabel}
          </Link>
        </div>
      )}
    </div>
  );

  const textBlock = (
    <div className={styles.cardBody}>
      <div className={styles.cardTitle}>{book.title}</div>
      {book.authors.length > 0 && (
        <div className={styles.cardMeta}>{book.authors.join(", ")}</div>
      )}
      {series && <div className={styles.cardSeries}>{series}</div>}
      {(status || book.rating != null || book.hasPhysicalCopy) && (
        <div className={styles.cardIndicators}>
          {status && <Badge role={status.role}>{status.label}</Badge>}
          {book.hasPhysicalCopy && book.representationFormats.length > 0 && (
            <Badge role="neutral">
              {t("ownedPhysicalShort", { defaultValue: "Print" })}
            </Badge>
          )}
          {book.rating != null && (
            <span
              className={styles.cardRatingChip}
              aria-label={t("ratingValue", {
                defaultValue: "Rated {{rating}} out of 5",
                rating: book.rating,
              })}
            >
              <Icon icon={UiStarFilledIcon} size={12} />
              {book.rating}
            </span>
          )}
        </div>
      )}
    </div>
  );

  if (selectionMode) {
    return (
      <button
        type="button"
        className={`${styles.card} ${selected ? styles.cardSelected : ""}`}
        onClick={() => onToggleSelect?.(book.id)}
        aria-pressed={selected}
        aria-label={book.title}
      >
        {coverBlock}
        {textBlock}
      </button>
    );
  }

  return (
    <div className={styles.card}>
      {coverBlock}
      <Link to={bookPath(book.slug)} className={styles.cardBodyLink}>
        {textBlock}
      </Link>
    </div>
  );
}

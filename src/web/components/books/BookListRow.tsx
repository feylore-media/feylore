import { Link } from "react-router";
import type { BookListItem } from "@shared/books";
import { useTranslation } from "react-i18next";
import { BookCover } from "./BookCover";
import { bookPath } from "../../routes/paths";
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

function statusRole(status: BookListItem["readingStatus"]): IndicatorRole {
  switch (status) {
    case "finished":
      return "success";
    case "reading":
      return "info";
    case "paused":
      return "warning";
    default:
      return "neutral";
  }
}

export interface BookListRowProps {
  book: BookListItem;
  selected?: boolean;
  selectionMode?: boolean;
  onToggleSelect?: (id: string) => void;
}

export function BookListRow({
  book,
  selected,
  selectionMode,
  onToggleSelect,
}: BookListRowProps) {
  const { t } = useTranslation("books");
  const pct = progressPct(book);
  const series = seriesLabel(book);

  const body = (
    <>
      {selectionMode && selected && (
        <Icon
          icon={UiSelectedIcon}
          size="lg"
          className={styles.listSelectionIcon}
        />
      )}
      <BookCover
        coverFileId={book.coverFileId}
        title={book.title}
        size="small"
      />
      <div className={styles.listRowBody}>
        <div className={styles.listRowTop}>
          <span className={styles.cardTitle}>{book.title}</span>
          {book.favorite && (
            <span
              className={styles.listRowFav}
              aria-label={t("favorite", { defaultValue: "Favorite" })}
            >
              <Icon icon={UiStarFilledIcon} size="sm" />
            </span>
          )}
        </div>
        <div className={styles.listRowSub}>
          {book.authors.length > 0 && (
            <span className={styles.cardMeta}>{book.authors.join(", ")}</span>
          )}
          {series && <span className={styles.cardSeries}>{series}</span>}
        </div>
        <div className={styles.listRowBadges}>
          {book.representationFormats.map((fmt) => (
            <Badge key={fmt} role={fmt === "epub" ? "accent" : "info"}>
              {fmt.toUpperCase()}
            </Badge>
          ))}
          {book.hasPhysicalCopy && (
            <Badge role="warning">
              {t("ownedPhysicalShort", { defaultValue: "Print" })}
            </Badge>
          )}
          {book.hasUnavailableRepresentation && !book.hasAccessibleDigital && (
            <Badge role="danger">
              {t("unavailable", { defaultValue: "Unavailable" })}
            </Badge>
          )}
          {book.readingStatus && book.readingStatus !== "to_read" && (
            <Badge role={statusRole(book.readingStatus)}>
              {t(
                `status${book.readingStatus[0]!.toUpperCase()}${book.readingStatus.slice(1)}`,
                { defaultValue: book.readingStatus },
              )}
            </Badge>
          )}
          {book.genres.slice(0, 2).map((g) => (
            <Badge key={g} role="neutral">
              {g}
            </Badge>
          ))}
        </div>
      </div>

      <div className={styles.listRowTrailing}>
        {book.rating != null && (
          <span
            className={styles.cardRatingChip}
            aria-label={t("ratingValue", {
              defaultValue: "Rated {{rating}} out of 5",
              rating: book.rating,
            })}
          >
            <Icon icon={UiStarFilledIcon} size={13} />
            {book.rating}
          </span>
        )}
        {pct != null && (
          <div className={styles.listRowProgressWrap}>
            <MediaProgress
              fraction={pct}
              label={t("progress")}
              className={`${styles.progressBar} ${styles.listRowProgress}`}
              fillClassName={
                book.readingStatus === "finished"
                  ? styles.progressFillComplete
                  : styles.progressFill
              }
            />
            <span className={styles.listRowPct}>{Math.round(pct * 100)}%</span>
          </div>
        )}
      </div>
    </>
  );

  if (selectionMode) {
    return (
      <button
        type="button"
        className={`${styles.listRow} ${selected ? styles.listRowSelected : ""}`}
        onClick={() => onToggleSelect?.(book.id)}
        aria-pressed={selected}
      >
        {body}
      </button>
    );
  }

  return (
    <Link to={bookPath(book.slug)} className={styles.listRow}>
      {body}
    </Link>
  );
}

import { useArtworkFailure } from "../ui/useArtworkFailure";
import styles from "./books.module.css";

export interface BookCoverProps {
  coverFileId: string | null;
  title: string;
  size?: "default" | "small";
  loading?: boolean;
  className?: string;
}

function coverInitial(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) return "?";
  return trimmed.charAt(0).toUpperCase();
}

export function BookCover({
  coverFileId,
  title,
  size = "default",
  loading = false,
  className,
}: BookCoverProps) {
  const { failed: imgError, onError } = useArtworkFailure(coverFileId);
  const wrapClass = [
    styles.coverWrap,
    size === "small" ? styles.coverWrapSmall : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  if (loading) {
    return (
      <div className={wrapClass} aria-hidden>
        <div className={styles.coverSkeleton} />
      </div>
    );
  }

  if (coverFileId && !imgError) {
    return (
      <div className={wrapClass}>
        <img
          src={`/api/v1/files/${coverFileId}/content`}
          alt={title}
          className={styles.coverImg}
          loading="lazy"
          onError={onError}
        />
      </div>
    );
  }

  return (
    <div className={wrapClass} aria-hidden>
      <div className={styles.coverPlaceholder}>{coverInitial(title)}</div>
    </div>
  );
}

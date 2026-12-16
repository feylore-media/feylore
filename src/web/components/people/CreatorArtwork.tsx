import { useArtworkFailure } from "../ui/useArtworkFailure";
import styles from "./people.module.css";

export function CreatorArtwork({
  name,
  photoFileId,
  compact = false,
}: {
  name: string;
  photoFileId: string | null;
  compact?: boolean;
}) {
  const { failed, onError } = useArtworkFailure(photoFileId);
  const initial = name.trim().charAt(0).toLocaleUpperCase() || "?";
  const className = compact ? styles.creatorArtworkCompact : styles.cardPhoto;

  return photoFileId && !failed ? (
    <img
      src={`/api/v1/files/${photoFileId}/content`}
      alt=""
      className={className}
      loading="lazy"
      onError={onError}
    />
  ) : (
    <div
      className={`${styles.cardPhotoPlaceholder} ${compact ? styles.creatorArtworkCompact : ""}`}
      aria-hidden="true"
    >
      {initial}
    </div>
  );
}

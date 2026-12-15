import { useArtworkFailure } from "./useArtworkFailure";
import { Icon } from "../icons/Icon";
import { UiMusicPlaceholderIcon } from "../icons/ui-icons";
import styles from "./audio-item-row.module.css";

export function AudioArtwork({ src }: { src: string | null | undefined }) {
  const { failed, onError } = useArtworkFailure(src ?? null);
  return src && !failed ? (
    <img src={src} alt="" loading="lazy" onError={onError} />
  ) : (
    <span className={styles.artworkFallback} aria-hidden="true">
      <Icon icon={UiMusicPlaceholderIcon} size="md" />
    </span>
  );
}

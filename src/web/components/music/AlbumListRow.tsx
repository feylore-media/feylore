import type { CSSProperties } from "react";
import { Link } from "react-router";
import type { AlbumListItem } from "@shared/music";
import { useTranslation } from "react-i18next";
import { albumPath } from "../../routes/paths";
import { AlbumCover } from "./AlbumCover";
import styles from "./music.module.css";

export function AlbumListRow({
  album,
  layout,
}: {
  album: AlbumListItem;
  layout?: {
    index: number;
    style?: CSSProperties;
    measureRef?: (element: HTMLElement | null) => void;
  };
}) {
  const { t } = useTranslation("music");
  return (
    <li
      ref={layout?.measureRef}
      data-index={layout?.index}
      data-virtual-index={layout?.index}
      style={layout?.style}
      className={styles.albumListItem}
    >
      <Link to={albumPath(album.slug)} className={styles.albumListRow}>
        <AlbumCover
          coverFileId={album.coverFileId}
          title={album.title}
          size="small"
          className={styles.albumListArtwork}
        />
        <span className={styles.albumListIdentity}>
          <span className={styles.albumListTitle}>{album.title}</span>
          <span className={styles.albumListMeta}>
            {album.artists.join(", ")}
          </span>
        </span>
        <span className={styles.albumListMeta}>
          {t("trackCount", { count: album.trackCount })}
        </span>
        {album.releaseDate && (
          <span className={styles.albumListMeta}>{album.releaseDate}</span>
        )}
      </Link>
    </li>
  );
}

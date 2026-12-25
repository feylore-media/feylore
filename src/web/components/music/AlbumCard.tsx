import { Link } from "react-router";
import type { AlbumListItem } from "@shared/music";
import { AlbumCover } from "./AlbumCover";
import { albumPath } from "../../routes/paths";
import styles from "./music.module.css";

export interface AlbumCardProps {
  album: AlbumListItem;
  showEditionLabel?: boolean;
}

export function AlbumCard({ album, showEditionLabel = false }: AlbumCardProps) {
  const year = album.releaseDate?.slice(0, 4);
  const metaParts = [
    year && /^\d{4}$/.test(year) ? year : null,
    album.releaseType && album.releaseType !== "album"
      ? album.releaseType.toUpperCase()
      : null,
    album.editionCount && album.editionCount > 1
      ? `${album.editionCount} editions`
      : showEditionLabel && album.editionLabel
        ? album.editionLabel
        : null,
    album.trackCount > 0
      ? `${album.trackCount} track${album.trackCount === 1 ? "" : "s"}`
      : null,
  ].filter(Boolean);

  return (
    <Link to={albumPath(album.slug)} className={styles.card}>
      <AlbumCover coverFileId={album.coverFileId} title={album.title} />
      <div className={styles.cardTitle}>{album.title}</div>
      {album.artists.length > 0 && (
        <div className={styles.cardMeta}>{album.artists.join(", ")}</div>
      )}
      {metaParts.length > 0 && (
        <div className={styles.cardMeta}>{metaParts.join(" · ")}</div>
      )}
    </Link>
  );
}

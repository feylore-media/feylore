import { useState } from "react";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../auth-context";
import { useAccountApi } from "../../useAccountApi";
import { Button, TextField } from "../../../components/primitives";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { usePlaylists } from "../../../hooks/music/usePlaylists";
import { playlistPath } from "../../../routes/paths";
import styles from "../../../components/music/music.module.css";

export function PlaylistsPage() {
  const api = useAccountApi();
  const { t } = useTranslation("music");
  const { playlists, loading, error, reload } = usePlaylists();
  const canEdit = usePermission(PERMISSIONS.MUSIC_WRITE);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function create() {
    if (!name.trim() || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await api("/music/playlists", {
        method: "POST",
        body: JSON.stringify({ name: name.trim() }),
      });
      setName("");
      reload();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <h1 className={styles.pageTitle}>{t("playlists")}</h1>
      {canEdit && (
        <form
          className={styles.detailActions}
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <TextField
            id="new-playlist"
            label={t("playlistName")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={200}
          />
          <Button type="submit" disabled={saving || !name.trim()}>
            {t("createPlaylist")}
          </Button>
        </form>
      )}
      {failed && <p role="alert">{t("playlistError")}</p>}
      {loading ? (
        <p className={styles.cardMeta}>{t("loading")}</p>
      ) : error ? (
        <p className={styles.cardMeta}>{t("loadError")}</p>
      ) : playlists.length === 0 ? (
        <p className={styles.cardMeta}>{t("noPlaylists")}</p>
      ) : (
        <ul className={styles.playlistList}>
          {playlists.map((playlist) => (
            <li key={playlist.id}>
              <Link
                to={playlistPath(playlist.slug)}
                className={styles.playlistLink}
              >
                <p className={styles.playlistName}>{playlist.name}</p>
                <p className={styles.playlistMeta}>
                  {t("trackCount", { count: playlist.trackCount })}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

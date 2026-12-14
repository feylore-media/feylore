import { useRef, useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { LiveTvChannelPublic, LiveTvPlaylistPublic } from "@shared/tv";
import { api } from "../../api";
import { SearchField, Button } from "../../../components/primitives";
import { LoadingState } from "../../../components/states";
import { tvLiveChannelPath } from "../../../routes/paths";
import styles from "../../../components/tv/tv.module.css";

async function fetchAllChannels(): Promise<LiveTvChannelPublic[]> {
  const playlistsRes = await api<{ data: LiveTvPlaylistPublic[] }>(
    "/tv/live/playlists",
  );
  const channels = await Promise.all(
    playlistsRes.data.map((playlist) =>
      api<{ data: LiveTvChannelPublic[] }>(
        `/tv/live/playlists/${playlist.id}/channels`,
      ).then((r) => r.data),
    ),
  );
  return channels.flat().filter((channel) => channel.enabled);
}

export function TvLivePage() {
  const { t } = useTranslation("tv");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [channels, setChannels] = useState<LiveTvChannelPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const version = useRef(0);
  const invalidate = useCallback(() => {
    version.current++;
  }, []);
  const load = useCallback(() => {
    const token = ++version.current;
    setLoading(true);
    setError(null);
    void fetchAllChannels()
      .then((data) => {
        if (token === version.current) setChannels(data);
      })
      .catch((e: Error) => {
        if (token !== version.current) return;
        setError(e.message);
        setChannels([]);
      })
      .finally(() => {
        if (token === version.current) setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
    return () => {
      invalidate();
    };
  }, [load, invalidate]);
  useEffect(() => {
    if (loading || pending) return;
    let refreshVersion = 0;
    const refresh = () => {
      if (document.hidden || !navigator.onLine) return;
      const token = ++refreshVersion;
      const loadVersion = version.current;
      void fetchAllChannels()
        .then((data) => {
          if (token === refreshVersion && loadVersion === version.current) {
            setChannels(data);
            setError(null);
          }
        })
        .catch(() => {
          /* Keep the previous guide available */
        });
    };
    const timer = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      refreshVersion++;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [loading, pending]);

  async function toggle(channel: LiveTvChannelPublic) {
    setPending(channel.id);
    setError(null);
    try {
      const { data } = await api<{ data: { favorite: boolean } }>(
        `/tv/live/channels/${channel.id}/favorite`,
        {
          method: "PUT",
          body: JSON.stringify({ favorite: !channel.favorite }),
        },
      );
      setChannels((rows) =>
        rows.map((row) =>
          row.id === channel.id ? { ...row, favorite: data.favorite } : row,
        ),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(null);
    }
  }

  if (loading) return <LoadingState />;
  const term = query.trim().toLocaleLowerCase();
  const visible = channels.filter(
    (c) =>
      (!favoritesOnly || c.favorite) &&
      [c.name, c.groupTitle, c.currentProgram?.title].some((value) =>
        value?.toLocaleLowerCase().includes(term),
      ),
  );

  return (
    <div>
      <h1 className={styles.pageTitle}>{t("live")}</h1>

      {error && (
        <div className={styles.errorBanner} role="alert">
          <span>{t("loadError")}</span>
          <Button type="button" onClick={load}>
            {t("retry")}
          </Button>
        </div>
      )}

      {channels.length > 0 && (
        <>
          <label>
            <input
              type="checkbox"
              checked={favoritesOnly}
              onChange={(e) => setFavoritesOnly(e.target.checked)}
            />{" "}
            {t("favoritesOnly")}
          </label>
          <SearchField
            value={query}
            onChange={setQuery}
            label={t("searchChannels")}
            clearLabel={t("clearSearch")}
          />
        </>
      )}
      {error ? null : channels.length === 0 ? (
        <div className={styles.emptyInline}>
          <h2 className={styles.emptyInlineTitle}>{t("noChannels")}</h2>
          <p className={styles.emptyInlineDetail}>{t("noChannelsDetail")}</p>
        </div>
      ) : !visible.length ? (
        <p role="status">{t("noChannelMatches")}</p>
      ) : (
        <div className={styles.channelGrid}>
          {visible.map((channel) => (
            <div key={channel.id}>
              <Link
                to={tvLiveChannelPath(channel.id)}
                className={styles.channelCard}
              >
                {channel.logoUrl ? (
                  <img
                    src={channel.logoUrl}
                    alt=""
                    className={styles.channelLogo}
                    loading="lazy"
                  />
                ) : (
                  <div className={styles.channelLogoPlaceholder}>
                    {channel.name.charAt(0)}
                  </div>
                )}
                <p className={styles.channelName}>{channel.name}</p>
                {channel.groupTitle && (
                  <p className={styles.channelGroup}>{channel.groupTitle}</p>
                )}
                {channel.currentProgram && (
                  <p className={styles.channelGroup}>
                    {channel.currentProgram.title}
                  </p>
                )}
              </Link>
              <Button
                type="button"
                disabled={pending !== null}
                aria-pressed={!!channel.favorite}
                aria-label={
                  t(channel.favorite ? "unfavorite" : "favorite") +
                  " " +
                  channel.name
                }
                onPress={() => void toggle(channel)}
              >
                {t(channel.favorite ? "unfavorite" : "favorite")}
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

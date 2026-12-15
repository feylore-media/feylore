import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import {
  podcastOptions,
  podcastLimits,
  readPodcastOptions,
  type PodcastOptions,
} from "../../../downloads/podcastPolicy";
import { requestPodcastSync } from "../../../downloads/podcastPolicy";

export function PodcastDownloads({
  userId,
  showId,
  slug,
}: {
  userId: string;
  showId: string;
  slug: string;
}) {
  const { t } = useTranslation("podcasts");
  const key = podcastOptions(userId, showId);
  const [options, setOptions] = useState(() => readPodcastOptions(key));
  const [message, setMessage] = useState("");
  const save = useCallback(
    (next: PodcastOptions) => {
      try {
        localStorage.setItem(key, JSON.stringify(next));
        setOptions(next);
      } catch {
        setMessage(t("downloadProblem"));
      }
    },
    [key, t],
  );
  useEffect(() => {
    const onStatus = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.key === key) setMessage(t(detail.status));
    };
    window.addEventListener("feylore-podcast-status", onStatus);
    if (options.limit && options.slug !== slug) save({ ...options, slug });
    else if (options.limit) requestPodcastSync(key);
    else setMessage("");
    return () => window.removeEventListener("feylore-podcast-status", onStatus);
  }, [options, key, t, slug, save]);
  return (
    <section>
      <label>
        {t("autoDownload")}{" "}
        <select
          value={options.limit}
          onChange={(e) =>
            save({ ...options, slug, limit: Number(e.target.value) })
          }
        >
          {podcastLimits.map((n) => (
            <option key={n} value={n}>
              {n ? t("latestEpisodes", { total: n }) : t("downloadOff")}
            </option>
          ))}
        </select>
      </label>
      {options.limit > 0 && (
        <>
          <p>
            <label>
              <input
                type="checkbox"
                checked={options.background}
                onChange={(e) =>
                  save({ ...options, slug, background: e.target.checked })
                }
              />
              {t("background")}
            </label>
          </p>
          <p>
            <label>
              <input
                type="checkbox"
                checked={options.removePlayed}
                onChange={(e) =>
                  save({ ...options, slug, removePlayed: e.target.checked })
                }
              />
              {t("removePlayed")}
            </label>
          </p>
          <p>
            <label>
              <input
                type="checkbox"
                checked={options.trim}
                onChange={(e) =>
                  save({ ...options, slug, trim: e.target.checked })
                }
              />
              {t("trim")}
            </label>
          </p>
        </>
      )}
      <p>
        {t("downloadScope")} <Link to="/downloads">{t("reviewDownloads")}</Link>
      </p>
      {message && <p role="status">{message}</p>}
    </section>
  );
}

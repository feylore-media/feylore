import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PERMISSIONS } from "@shared/permissions";
import type {
  FeedRelease,
  SeriesFeed,
} from "@shared/publication-subscriptions";
import { usePermission } from "../../auth-context";
import { api } from "../../api";
import { Button, Input, Select } from "../../../components/primitives";
import { Switch } from "../../../components/primitives";

export function SeriesFeeds({ seriesId }: { seriesId: string }) {
  const { t } = useTranslation("comics");
  const client = useQueryClient();
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState("chapter");
  const [personal, setPersonal] = useState(false);
  const [selected, select] = useState("");
  const [page, setPage] = useState(1);
  const write = usePermission(PERMISSIONS.COMICS_WRITE);
  const add = usePermission(PERMISSIONS.INGEST_WRITE) && write;
  const root = "/comics/series/" + seriesId + "/feeds";
  const key = ["account", "comics", "feeds", seriesId];
  const sources = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<{ data: SeriesFeed[] }>(root, { signal }),
  });
  const current =
    sources.data?.data.find((s) => s.id === selected) ?? sources.data?.data[0];
  const history = useQuery({
    queryKey: [...key, current?.id, page],
    enabled: !!current,
    queryFn: ({ signal }) =>
      api<{ data: FeedRelease[] }>(
        root + "/" + current!.id + "/releases?page=" + page,
        { signal },
      ),
  });
  const change = useMutation({
    mutationFn: async ({ path, body }: { path: string; body?: object }) =>
      api<{ data: { id: string } }>(root + path, {
        method: path.endsWith("/follow") ? "PUT" : "POST",
        body: body ? JSON.stringify(body) : undefined,
      }),
    onSuccess: (response, { path }) => {
      if (!path) {
        setUrl("");
        select(response.data.id);
        setPage(1);
      }
      void client.invalidateQueries({ queryKey: ["account", "comics"] });
    },
  });
  if (!add && !sources.data?.data.length && !sources.error) return null;
  return (
    <section>
      <h2>{t("releaseFeeds")}</h2>
      {add && (
        <details>
          <summary>{t("addFeed")}</summary>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              change.mutate({
                path: "",
                body: { url, kind, private: personal },
              });
            }}
          >
            <label htmlFor="creator-url">{t("feedAddress")}</label>
            <Input
              id="creator-url"
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            <label htmlFor="feed-kind">{t("feedType")}</label>
            <Select
              id="feed-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="issue">{t("feedIssue")}</option>
              <option value="chapter">{t("feedChapter")}</option>
            </Select>
            <Switch isSelected={personal} onChange={setPersonal}>
              {t("privateFeed")}
            </Switch>
            <Button type="submit" isDisabled={change.isPending}>
              {t("addFeed")}
            </Button>
          </form>
        </details>
      )}
      {(sources.error || history.error || change.error) && (
        <p role="alert">{t("feedError")}</p>
      )}
      {change.isSuccess && change.variables.path.includes("/releases/") && (
        <p role="status">{t("feedAdded")}</p>
      )}
      {current && (
        <>
          <label htmlFor="series-feed">{t("releaseFeeds")}</label>
          <Select
            id="series-feed"
            value={current.id}
            onChange={(e) => {
              select(e.target.value);
              setPage(1);
            }}
          >
            {sources.data?.data.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} ·{" "}
                {t(s.kind === "issue" ? "feedIssue" : "feedChapter")}{" "}
                {s.private ? t("privateFeed") : ""}
              </option>
            ))}
          </Select>
          {write && (
            <>
              <Button
                isDisabled={change.isPending}
                onPress={() =>
                  change.mutate({
                    path: "/" + current.id + "/follow",
                    body: { following: !current.following },
                  })
                }
              >
                {t(current.following ? "unfollowFeed" : "followFeed")}
              </Button>
              {current.following && (
                <Switch
                  isDisabled={change.isPending}
                  isSelected={current.notify}
                  onChange={(notify) =>
                    change.mutate({
                      path: "/" + current.id + "/follow",
                      body: { following: true, notify },
                    })
                  }
                >
                  {t("releaseAlerts")}
                </Switch>
              )}
            </>
          )}
          {current.failed && (
            <p role="status">
              {t("feedRetry", {
                date: current.nextFetchAt
                  ? new Date(current.nextFetchAt).toLocaleString()
                  : "",
              })}
            </p>
          )}
          <ul>
            {history.data?.data.map((item) => (
              <li key={item.id}>
                {item.publishedAt && (
                  <time dateTime={item.publishedAt}>
                    {Date.parse(item.publishedAt) > Date.now()
                      ? t("upcomingRelease") + " "
                      : ""}
                    {new Date(item.publishedAt).toLocaleDateString()} ·{" "}
                  </time>
                )}
                <a
                  href={item.destination}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {item.title}{" "}
                  {[
                    item.chapterDetails?.language,
                    item.chapterDetails?.translationGroup,
                  ]
                    .filter(Boolean)
                    .join(" / ")}
                </a>{" "}
                {add && !current.private && (
                  <Button
                    isDisabled={change.isPending}
                    onPress={() =>
                      change.mutate({
                        path: "/" + current.id + "/releases/" + item.id,
                      })
                    }
                  >
                    {t("addRelease")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {page > 1 && (
            <Button onPress={() => setPage(page - 1)}>
              {t("newerReleases")}
            </Button>
          )}
          {history.data?.data.length === 30 && (
            <Button onPress={() => setPage(page + 1)}>
              {t("olderReleases")}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

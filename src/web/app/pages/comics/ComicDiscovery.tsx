import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Candidate, Catalogue, Chapter } from "@shared/comic-discovery";
import type { ComicDetail, ComicSeriesListResponse } from "@shared/comics";
import { PERMISSIONS } from "@shared/permissions";
import { Button, Input, Select } from "../../../components/primitives";
import { EmptyState } from "../../../components/states";
import { Badge } from "../../../components/ui";
import { WorkDetailSection } from "../../../components/work-detail/WorkDetailSection";
import { usePermission } from "../../auth-context";
import { api } from "../../api";
import styles from "./comics.module.css";

const root = "/comics/discovery";
function Credit({ item }: { item: Candidate }) {
  return (
    <>
      <a href={item.url} target="_blank" rel="noopener noreferrer">
        {
          { anilist: "AniList", mangadex: "MangaDex", metron: "Metron" }[
            item.provider
          ]
        }
      </a>
      {item.provider === "metron" && (
        <>
          {" "}
          &middot;{" "}
          <a href="https://creativecommons.org/licenses/by-sa/4.0/">
            CC BY-SA 4.0
          </a>
        </>
      )}
    </>
  );
}
function Facts({ item }: { item: Candidate }) {
  const { t } = useTranslation("comics");
  return (
    <div className={styles.facts}>
      <Credit item={item} /> {item.provider === "metron" && t("metronCredit")}
      <p>
        {[
          item.series,
          item.volume,
          item.year,
          item.date,
          item.date && Date.parse(item.date) > Date.now()
            ? t("upcomingRelease")
            : undefined,
          item.language,
          item.publisher,
          item.imprint,
        ]
          .filter(Boolean)
          .join(" / ")}
      </p>
      {item.aliases.length > 0 && <p>{item.aliases.join(" / ")}</p>}
      {item.description && <p>{item.description}</p>}
      <p>
        {Object.entries({ ...item.identifiers, ...item.publicationIds })
          .map(([source, id]) => source + " " + id)
          .join(" / ")}
      </p>
      <p>{item.credits.map((c) => c.name + " (" + c.role + ")").join(", ")}</p>
      <p>
        {[...item.genres, ...item.tags, ...item.arcs, ...item.relations].join(
          ", ",
        )}
      </p>
    </div>
  );
}
export function ComicDiscovery({ comic }: { comic?: ComicDetail }) {
  const { t } = useTranslation("comics");
  const client = useQueryClient();
  const [provider, setProvider] = useState<Catalogue | "feed">("mangadex");
  const [q, setQ] = useState(comic?.series?.title ?? comic?.title ?? "");
  const [token, setToken] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Candidate[]>();
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState("");
  const [number, setNumber] = useState("");
  const [kind, setKind] = useState("volume");
  const [status, setStatus] = useState("");
  const write = usePermission(PERMISSIONS.COMICS_WRITE);
  const add = usePermission(PERMISSIONS.INGEST_WRITE) && write;
  const saved = useQuery({
    queryKey: ["account", "comics", "wishes"],
    queryFn: () => api<{ data: Candidate[] }>(root),
    enabled: !comic,
  });
  const librarySeries = useQuery({
    queryKey: ["account", "comics", "discover-series"],
    queryFn: ({ signal }) =>
      api<ComicSeriesListResponse>("/comics/series?limit=6", { signal }),
    enabled: !comic,
  });
  const change = useMutation({
    mutationFn: async ({
      action,
      item,
      chapter,
      next,
    }: {
      action: string;
      item?: Candidate;
      chapter?: string;
      next?: number;
    }) => {
      setStatus("");
      if (action === "follow" && item?.feed && item.match?.seriesId) {
        const { id, following } = item.feed;
        await api(
          "/comics/series/" + item.match.seriesId + "/feeds/" + id + "/follow",
          {
            method: "PUT",
            body: JSON.stringify({ following: !following, notify: false }),
          },
        );
        setResults((old) =>
          old?.map((v) =>
            v.feed?.id === id
              ? { ...v, feed: { id, following: !following, notify: false } }
              : v,
          ),
        );
        await client.invalidateQueries({
          queryKey: ["account", "comics", "feeds", item.match.seriesId],
        });
        setStatus("ok");
        return;
      }
      if (action === "preview") {
        const data = await api<{ data: Chapter[] }>(root + "/preview", {
          method: "POST",
          body: JSON.stringify({ url: q }),
        });
        setChapters(data.data);
        setSelected("feed");
        return;
      }
      const response = await api<{
        data: Candidate[] | Chapter[] | { id: string };
      }>(root, {
        method: "POST",
        body: JSON.stringify({
          provider: item?.provider ?? provider,
          query: action === "search" ? q : query || "saved",
          id: item?.id,
          token: provider === "metron" ? token : undefined,
          action,
          target: comic?.id,
          number: number.trim() || undefined,
          chapter,
          kind,
          page: next ?? (chapter ? page : 1),
        }),
      });
      if (action === "search" || action === "detail") {
        if (action === "search") setQuery(q);
        setResults(response.data as Candidate[]);
        setSelected("");
        setChapters([]);
        return;
      }
      if (action === "subscribe" && !Array.isArray(response.data)) {
        const id = response.data.id;
        setResults((old) =>
          old?.map((v) =>
            v.id === item?.id
              ? { ...v, feed: { id, following: true, notify: false } }
              : v,
          ),
        );
      }
      if (action === "chapters") {
        setPage(next ?? 1);
        setSelected(item!.id);
        setChapters(response.data as Chapter[]);
        return;
      }
      if (action === "wish" || action === "remove") {
        setResults((old) =>
          old?.map((v) =>
            v.id === item?.id ? { ...v, wish: action === "wish" } : v,
          ),
        );
        void saved.refetch();
      }
      if (action === "acquire" && !Array.isArray(response.data)) {
        setStatus(response.data.id);
        const refreshed = await api<{ data: Candidate[] }>(root, {
          method: "POST",
          body: JSON.stringify({
            provider,
            query,
            action: "search",
            token: provider === "metron" ? token : undefined,
          }),
        }).catch(() => null);
        if (refreshed) setResults(refreshed.data);
      } else setStatus("ok");
      await client.invalidateQueries({ queryKey: ["account", "comics"] });
    },
  });
  const pending = change.isPending;
  const chapterList = (
    <ul className={styles.releases}>
      {chapters.map((c) => (
        <li key={c.releaseKey}>
          <a href={c.destination} target="_blank" rel="noopener noreferrer">
            {c.title}
          </a>{" "}
          {[c.language, c.translationGroup, c.publishedAt?.slice(0, 10)]
            .filter(Boolean)
            .join(" / ")}{" "}
          {add && selected !== "feed" && (
            <Button
              isDisabled={pending}
              onPress={() =>
                change.mutate({
                  action: "acquire",
                  item: results?.find((v) => v.id === selected),
                  chapter: c.releaseKey,
                })
              }
            >
              {t("addRelease")}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <section className={styles.page}>
      {!comic && (
        <header className={styles.header}>
          <div>
            <h1>{t("discover")}</h1>
            <p>
              {t("discoverSubtitle", {
                defaultValue:
                  "Search MangaDex, AniList, Metron, or preview creator RSS/Atom feeds to track external series and releases.",
              })}
            </p>
          </div>
          <div className={styles.discovery}>
            <Link
              className={styles.actionLink}
              to="/comics/series?following=true"
            >
              {t("following")}
            </Link>
            <Link className={styles.actionLink} to="/comics/series">
              {t("series")}
            </Link>
          </div>
        </header>
      )}
      <form
        className={styles.discovery}
        onSubmit={(e) => {
          e.preventDefault();
          setResults(undefined);
          setSelected("");
          change.mutate({ action: provider === "feed" ? "preview" : "search" });
        }}
      >
        <label>
          {t("catalogue")}
          <Select
            value={provider}
            disabled={pending}
            onChange={(e) => {
              setProvider(e.target.value as typeof provider);
              setToken("");
              setResults(undefined);
              setSelected("");
              setStatus("");
              setQ(comic?.series?.title ?? comic?.title ?? "");
            }}
          >
            <option value="mangadex">MangaDex</option>
            <option value="anilist">AniList</option>
            <option value="metron">Metron</option>
            {!comic && <option value="feed">{t("creatorFeed")}</option>}
          </Select>
        </label>
        {provider === "metron" && (
          <label>
            {t("metronToken")}
            <Input
              type="password"
              autoComplete="off"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
        )}
        <label>
          {t(provider === "feed" ? "feedAddress" : "searchLabel")}
          <Input
            type={provider === "feed" ? "url" : "search"}
            required
            minLength={2}
            maxLength={provider === "feed" ? 2048 : 128}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <Button type="submit" isDisabled={pending}>
          {t("searchSources")}
        </Button>
      </form>
      {change.isError && <p role="alert">{t("discoveryError")}</p>}
      {pending && <p role="status">{t("contacting")}</p>}
      {status && (
        <p role="status">
          {status === "ok" ? (
            t("savedDiscovery")
          ) : (
            <Link to={"/comics/" + status}>{t("openPublication")}</Link>
          )}
        </p>
      )}
      {selected === "feed" && (
        <>
          {chapterList}
          <p>{t("feedPreview")}</p>
        </>
      )}
      {results?.length === 0 && <p>{t("noDiscoveries")}</p>}
      {results?.map((item) => (
        <article key={item.id} className={styles.discoveryResult}>
          <h2>{item.title}</h2>
          <Facts item={item} />
          <div className={styles.discovery}>
            {item.match && item.number && (
              <Link to={"/comics/" + item.match.slug}>
                {t("openPublication")}
              </Link>
            )}
            {item.match?.seriesId && (
              <Link to={"/comics/series/" + item.match.seriesId}>
                {t("viewSeries")}
              </Link>
            )}
            {provider === "metron" && (
              <Button
                isDisabled={pending}
                onPress={() => change.mutate({ action: "detail", item })}
              >
                {t("inspectIssue")}
              </Button>
            )}
            {!comic && (
              <Button
                isDisabled={pending}
                onPress={() =>
                  change.mutate({ action: item.wish ? "remove" : "wish", item })
                }
              >
                {t(item.wish ? "removeFromWishlist" : "addToWishlist")}
              </Button>
            )}
            {comic && write && (
              <Button
                isDisabled={pending}
                onPress={() => change.mutate({ action: "identify", item })}
              >
                {t("applySource")}
              </Button>
            )}
            {provider === "mangadex" && (
              <Button
                isDisabled={pending}
                onPress={() => change.mutate({ action: "chapters", item })}
              >
                {t("viewChapters")}
              </Button>
            )}
            {item.feed && write && (
              <Button
                isDisabled={pending}
                onPress={() => change.mutate({ action: "follow", item })}
              >
                {t(item.feed.following ? "unfollowFeed" : "followFeed")}
              </Button>
            )}
            {provider === "mangadex" &&
              item.match?.seriesId &&
              !item.feed &&
              add && (
                <Button
                  isDisabled={pending}
                  onPress={() => change.mutate({ action: "subscribe", item })}
                >
                  {t("subscribeChapters")}
                </Button>
              )}
          </div>
          {!comic && add && (provider !== "metron" || item.number) && (
            <details>
              <summary>{t("addRelease")}</summary>
              <div className={styles.discovery}>
                {!item.number && (
                  <>
                    <label>
                      {t("feedType")}
                      <Select
                        value={kind}
                        onChange={(e) => setKind(e.target.value)}
                      >
                        {[
                          "volume",
                          "chapter",
                          "tankobon",
                          "omnibus",
                          "hardcover",
                          "trade_paperback",
                        ].map((k) => (
                          <option value={k} key={k}>
                            {k.replaceAll("_", " ")}
                          </option>
                        ))}
                      </Select>
                    </label>
                    <label>
                      {t("publicationNumber")}
                      <Input
                        value={number}
                        maxLength={100}
                        onChange={(e) => setNumber(e.target.value)}
                      />
                    </label>
                  </>
                )}
                <Button
                  isDisabled={pending || (!item.number && !number.trim())}
                  onPress={() => change.mutate({ action: "acquire", item })}
                >
                  {t("addRelease")}
                </Button>
              </div>
            </details>
          )}
          {selected === item.id && (
            <>
              {chapterList}
              {page > 1 && (
                <Button
                  isDisabled={pending}
                  onPress={() =>
                    change.mutate({ action: "chapters", item, next: page - 1 })
                  }
                >
                  {t("newerReleases")}
                </Button>
              )}
              {chapters.length === 100 && page < 100 && (
                <Button
                  isDisabled={pending}
                  onPress={() =>
                    change.mutate({ action: "chapters", item, next: page + 1 })
                  }
                >
                  {t("olderReleases")}
                </Button>
              )}
            </>
          )}
        </article>
      ))}
      {!comic && !results && selected !== "feed" && (
        <WorkDetailSection label={t("externalWishlist")}>
          {saved.data?.data.length ? (
            <div className={styles.discoveryGrid}>
              {saved.data.data.map((item) => (
                <article
                  key={item.provider + item.id}
                  className={styles.discoveryResult}
                >
                  <div className={styles.discoveryCardHeader}>
                    <h2>{item.title}</h2>
                    <Badge>{item.provider}</Badge>
                  </div>
                  <p className={styles.meta}>
                    <Credit item={item} />
                    {item.series ? ` · ${item.series}` : ""}
                    {item.year ? ` · ${item.year}` : ""}
                  </p>
                  <div className={styles.discovery}>
                    <Button
                      size="sm"
                      variant="subtle"
                      isDisabled={pending}
                      onPress={() => change.mutate({ action: "remove", item })}
                    >
                      {t("removeFromWishlist")}
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState
              ns="comics"
              titleKey="noWishlistTitle"
              detailKey="noWishlistDetail"
            />
          )}
        </WorkDetailSection>
      )}
      {!comic &&
        !results &&
        selected !== "feed" &&
        (librarySeries.data?.data.length ?? 0) > 0 && (
          <WorkDetailSection
            label={t("librarySeriesHeading", {
              defaultValue: "Series in your library",
            })}
          >
            <div className={styles.seriesList}>
              {librarySeries.data?.data.map((series) => (
                <article className={styles.seriesRow} key={series.id}>
                  <div className={styles.seriesInfo}>
                    <h2>
                      <Link to={`/comics/series/${series.slug}`}>
                        {series.title}
                      </Link>
                    </h2>
                    <p>
                      {[
                        series.publisher,
                        series.startYear,
                        series.status,
                        t("comicCount", { count: series.visibleComicCount }),
                      ]
                        .filter((value) => value != null && value !== "")
                        .join(" · ")}
                    </p>
                  </div>
                  {series.isFollowing ? <Badge>{t("following")}</Badge> : null}
                </article>
              ))}
            </div>
          </WorkDetailSection>
        )}
      {!!saved.data?.data.length && (results || selected === "feed") && (
        <WorkDetailSection label={t("externalWishlist")}>
          {saved.data.data.map((item) => (
            <p key={item.provider + item.id}>
              {item.title} <Credit item={item} />{" "}
              <Button
                isDisabled={pending}
                onPress={() => change.mutate({ action: "remove", item })}
              >
                {t("removeFromWishlist")}
              </Button>
            </p>
          ))}
        </WorkDetailSection>
      )}
    </section>
  );
}
export function ComicEvidence({ comic }: { comic: ComicDetail }) {
  const { t } = useTranslation("comics");
  const write = usePermission(PERMISSIONS.COMICS_WRITE);
  const client = useQueryClient();
  const url = "/comics/" + comic.id + "/evidence";
  const state = useQuery({
    queryKey: ["account", "comics", "evidence", comic.id],
    queryFn: () =>
      api<{
        data: {
          sources: Record<string, Candidate>;
          manual: string[];
          selected: Record<string, string>;
        } | null;
      }>(url),
  });
  const save = useMutation({
    mutationFn: (patch: object) =>
      api(url, { method: "PATCH", body: JSON.stringify(patch) }),
    onSuccess: () => client.invalidateQueries(),
  });
  return (
    <>
      {state.data?.data && (
        <details>
          <summary>{t("fieldSources")}</summary>
          <dl>
            {Object.entries(state.data.data.selected).map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {Object.values(state.data?.data?.sources ?? {}).map((item) => (
        <details key={item.provider}>
          <summary>
            {t("metadataFrom")} {item.provider}
          </summary>
          <Facts item={item} />
        </details>
      ))}
      {write && (
        <>
          <details>
            <summary>{t("identify")}</summary>
            <ComicDiscovery comic={comic} />
          </details>
          <details>
            <summary>{t("editMetadata")}</summary>
            <form
              className={styles.page}
              onSubmit={(event) => {
                event.preventDefault();
                const data = Object.fromEntries(
                  new FormData(event.currentTarget),
                );
                save.mutate(
                  Object.fromEntries(
                    Object.entries(data).filter(
                      ([key, value]) =>
                        value !== (comic[key as keyof ComicDetail] ?? ""),
                    ),
                  ),
                );
              }}
            >
              {(
                [
                  "title",
                  "description",
                  "publisher",
                  "imprint",
                  "language",
                ] as const
              ).map((key) => (
                <label key={key}>
                  {t(`edit_${key}` as const)}
                  <Input
                    name={key}
                    defaultValue={comic[key] ?? ""}
                    required={key === "title"}
                  />
                </label>
              ))}
              <Button type="submit" isDisabled={save.isPending}>
                {t("saveChanges")}
              </Button>
              {save.isError && <p role="alert">{t("discoveryError")}</p>}
              {save.isSuccess && <p role="status">{t("savedDiscovery")}</p>}
            </form>
          </details>
        </>
      )}
    </>
  );
}

import { createHash } from "node:crypto";
import { z } from "zod";
import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataProvider,
} from "../../../shared/metadata-contract/index.js";
import type {
  Catalogue,
  Candidate,
  Chapter,
  DiscoveryInput,
} from "../../../shared/comic-discovery.js";
import { plainTextFromHtml } from "../../../shared/plain-text.js";
import { ValidationError } from "../../../shared/errors.js";
import { outboundFetch } from "../metadata/outbound-fetch.js";
import type { MetadataProviderInfrastructure } from "../metadata/provider-infrastructure.js";

type Row = Record<string, unknown>;
const obj = (v: unknown): Row =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {};
const rows = (v: unknown) => (Array.isArray(v) ? v.slice(0, 100).map(obj) : []);
const str = (v: unknown, max = 300) =>
  typeof v === "string" || typeof v === "number"
    ? String(v).trim().slice(0, max)
    : "";
const values = (v: unknown) =>
  Object.values(obj(v))
    .map((x) => str(x))
    .filter(Boolean);
const names = (v: unknown) =>
  rows(v)
    .map((x) => str(x.name))
    .filter(Boolean);
const localized = (v: unknown) => str(obj(v).en) || values(v)[0] || "";
const description = (v: unknown) =>
  plainTextFromHtml(str(v, 12000)) || undefined;
const year = (v: unknown) => (/^\d{4}$/.test(str(v)) ? Number(v) : undefined);
const date = (v: unknown) => z.string().date().safeParse(v).data;
const numeric = (v: unknown) => (/^\d{1,15}$/.test(str(v)) ? str(v) : "");
const uuid = (v: unknown) => z.string().uuid().safeParse(v).data;
const mangaQuery = `query($q:String!){Page(perPage:12){media(search:$q,type:MANGA,isAdult:false){id idMal title{english romaji native} synonyms description(asHtml:false) genres tags{name isAdult} startDate{year month day} staff(perPage:12){edges{role node{id name{full}}}} relations{edges{relationType node{title{romaji}}}}}}}`;
function normalize(provider: Catalogue, r: Row): Candidate | null {
  const id = provider === "mangadex" ? uuid(r.id) : numeric(r.id);
  if (!id) return null;
  const identifiers: Record<string, string> = { [provider]: id };
  const base = {
    provider,
    id,
    identifiers,
    arcs: [],
    tags: [],
    genres: [],
    relations: [],
    aliases: [],
  };
  if (provider === "anilist") {
    const titles = values(r.title);
    const title = titles[0];
    if (!title) return null;
    if (numeric(r.idMal)) identifiers.mal = numeric(r.idMal);
    const d = obj(r.startDate);
    const partialDate =
      d.year && d.month && d.day
        ? date(
            [
              str(d.year),
              str(d.month).padStart(2, "0"),
              str(d.day).padStart(2, "0"),
            ].join("-"),
          )
        : d.year && d.month
          ? `${str(d.year)}-${str(d.month).padStart(2, "0")}`
          : d.year
            ? str(d.year)
            : undefined;
    return {
      ...base,
      title,
      series: title,
      url: "https://anilist.co/manga/" + id,
      year: year(d.year),
      date: partialDate,
      description: description(r.description),
      aliases: [
        ...titles.slice(1),
        ...(Array.isArray(r.synonyms)
          ? r.synonyms.slice(0, 30).map((x) => str(x))
          : []),
      ],
      genres: Array.isArray(r.genres)
        ? r.genres.map((x) => str(x)).slice(0, 50)
        : [],
      tags: names(rows(r.tags).filter((t) => !t.isAdult)),
      credits: rows(obj(r.staff).edges).map((e) => ({
        name: str(obj(obj(e.node).name).full),
        role: str(e.role),
        id: numeric(obj(e.node).id),
      })),
      relations: rows(obj(r.relations).edges).map(
        (e) => str(e.relationType) + " " + str(obj(obj(e.node).title).romaji),
      ),
    };
  }
  if (provider === "mangadex") {
    const a = obj(r.attributes),
      title = localized(a.title),
      links = obj(a.links);
    if (!title || a.contentRating !== "safe") return null;
    if (numeric(links.al)) identifiers.anilist = numeric(links.al);
    if (numeric(links.mal)) identifiers.mal = numeric(links.mal);
    const tags = rows(a.tags).map((t) => obj(t.attributes));
    return {
      ...base,
      title,
      series: title,
      url: "https://mangadex.org/title/" + id,
      aliases: rows(a.altTitles).flatMap(values).slice(0, 60),
      year: year(a.year),
      description: description(obj(a.description).en),
      language: str(a.originalLanguage, 35) || undefined,
      genres: tags
        .filter((t) => t.group === "genre")
        .map((t) => localized(t.name)),
      tags: tags
        .filter((t) => t.group !== "genre")
        .map((t) => localized(t.name)),
      credits: rows(r.relationships)
        .filter((e) => ["author", "artist"].includes(str(e.type)))
        .map((e) => ({
          name: str(obj(e.attributes).name),
          role: str(e.type),
          id: uuid(e.id),
        })),
      relations: rows(r.relationships)
        .filter((e) => e.type === "manga" && uuid(e.id))
        .map(
          (e) => str(e.related) + " https://mangadex.org/title/" + str(e.id),
        ),
    };
  }
  const s = obj(r.series),
    series = str(s.name) || str(r.series_name) || str(r.issue),
    number = str(r.number, 100);
  if (!series || !numeric(s.id)) return null;
  delete identifiers.metron;
  if (numeric(s.id)) identifiers.metron = numeric(s.id);
  const kind = str(obj(s.series_type).name) || str(s.series_type);
  return {
    ...base,
    title: str(r.issue) || series + " #" + number,
    series,
    number: number || undefined,
    volume: str(s.volume, 100) || undefined,
    year: year(s.year_began),
    url: "https://metron.cloud/issue/" + id + "/",
    coverDate: date(r.cover_date),
    publicationIds: {
      metron: id,
      ...(numeric(r.cv_id) ? { comicvine: numeric(r.cv_id) } : {}),
      ...(numeric(r.gcd_id) ? { gcd: numeric(r.gcd_id) } : {}),
      ...(str(r.isbn) ? { isbn: str(r.isbn) } : {}),
    },
    description: description(r.desc),
    publisher: str(obj(r.publisher).name) || undefined,
    imprint: str(obj(r.imprint).name) || undefined,
    language: str(s.language, 35) || undefined,
    aliases: Array.isArray(s.alt_names)
      ? s.alt_names
          .map((v) => str(obj(v).name) || str(v))
          .filter(Boolean)
          .slice(0, 30)
      : [],
    date: date(r.store_date),
    arcs: names(r.arcs),
    genres: names(s.genres ?? r.genres),
    tags: [...names(r.characters), ...names(r.teams)],
    collected: /trade paperback|hardcover|omnibus|collection/i.test(kind),
    relations: rows(r.reprints).map((e) => str(e.issue)),
    credits: rows(r.credits).flatMap((c) =>
      names(c.role).map((role) => ({
        name: str(c.creator),
        role,
        id: numeric(c.id),
      })),
    ),
  };
}
export function chapterUrl(id: string) {
  return (
    "https://api.mangadex.org/manga/" +
    z.string().uuid().parse(id) +
    "/feed?limit=100&order[publishAt]=desc&includes[]=scanlation_group&contentRating[]=safe"
  );
}
export function mangaFeedId(url: string) {
  const id = uuid(url.split("/")[4]);
  return id && chapterUrl(id) === url ? id : undefined;
}
export function chapters(body: string): Chapter[] {
  const data = obj(JSON.parse(body)).data;
  if (!Array.isArray(data)) throw new Error("Invalid chapter list");
  const result = new Map<string, Chapter>();
  for (const r of rows(data)) {
    const id = uuid(r.id),
      a = obj(r.attributes);
    if (!id || r.type !== "chapter") continue;
    const issueNumber = str(a.chapter, 100) || null;
    const group = rows(r.relationships).find(
      (x) => x.type === "scanlation_group",
    );
    const stamp = Date.parse(str(a.publishAt));
    result.set(id, {
      releaseKey: id,
      title:
        [issueNumber ? "Chapter " + issueNumber : "", str(a.title)]
          .filter(Boolean)
          .join(" - ") || "Chapter",
      destination: "https://mangadex.org/chapter/" + id,
      issueNumber,
      language: str(a.translatedLanguage, 35) || null,
      translationGroup: str(obj(group?.attributes).name, 250) || null,
      publishedAt: Number.isFinite(stamp)
        ? new Date(stamp).toISOString()
        : null,
    });
  }
  return [...result.values()];
}
// Short, bounded validator cache for Metron detail revalidation. Never retain the token.
const validators = new Map<
  string,
  { modified: string; items: Candidate[]; expires: number }
>();
export function comicProvider(key: Catalogue): MetadataProvider {
  const interval = { anilist: 2200, mangadex: 500, metron: 3100 }[key];
  return {
    key,
    contractVersion: METADATA_PROVIDER_CONTRACT,
    plugin: {
      version: "1.0.0",
      upstreamId: key,
      lookupMethods: key === "anilist" ? ["search"] : ["search", "identifier"],
    },
    descriptor: {
      id: key,
      name: { anilist: "AniList", metron: "Metron", mangadex: "MangaDex" }[key],
      mediaModules: ["comics"],
      sourceType: "api",
      fields: [
        "title",
        "description",
        "publisher",
        "language",
        "genres",
        "tags",
        "publicationDate",
      ],
    },
    cacheScope: key === "metron" ? "user" : "configuration",
    cacheKey: (ctx) => ctx.hints ?? {},
    requirements: { minIntervalMs: interval, maxConcurrency: 2 },
    infrastructure: {
      dailyBudget: key === "metron" ? 4900 : 10000,
      requestsPerWindow: Math.floor(60000 / interval),
      maxWaitMs: 5000,
      positiveTtlMs: 900000,
    },
    async fetch(ctx, config) {
      if (!ctx.hints?.query && !ctx.hints?.id && !ctx.hints?.chapters)
        return null;
      const q = str(ctx.hints?.query, 128),
        id = numeric(ctx.hints?.id);
      const headers: Record<string, string> = {
        Accept: "application/json",
        "User-Agent": "Feylore/1.0",
      };
      let url: string, body: string | undefined;
      if (key === "anilist") {
        url = "https://graphql.anilist.co";
        headers["Content-Type"] = "application/json";
        body = JSON.stringify({ query: mangaQuery, variables: { q } });
      } else if (key === "mangadex")
        url = ctx.hints?.chapters
          ? chapterUrl(str(ctx.hints.chapters)) +
            "&offset=" +
            100 *
              (z
                .number()
                .int()
                .min(1)
                .max(100)
                .parse(ctx.hints.page ?? 1) -
                1)
          : "https://api.mangadex.org/manga?limit=12&includes[]=author&includes[]=artist&contentRating[]=safe&title=" +
            encodeURIComponent(q);
      else {
        if (!config?.token) throw new Error("Token required");
        headers.Authorization = "Bearer " + config.token;
        url =
          "https://metron.cloud/api/issue/" +
          (id ? id + "/" : "?series_name=" + encodeURIComponent(q));
      }
      const scope =
        key === "metron" && id
          ? createHash("sha256")
              .update(JSON.stringify([ctx.userId, config?.token, id]))
              .digest("hex")
          : undefined;
      const previous = scope ? validators.get(scope) : undefined;
      if (previous && previous.expires > Date.now())
        headers["If-Modified-Since"] = previous.modified;
      const response = await outboundFetch(url, {
        headers,
        method: body ? "POST" : "GET",
        body,
        timeoutMs: 9000,
        maxBytes: 2097152,
        signal: ctx.signal,
      });
      if (response.status === 304 && previous && headers["If-Modified-Since"])
        return { payload: { items: previous.items } };
      if (response.status !== 200)
        throw new Error("Provider HTTP " + response.status);
      if (ctx.hints?.chapters)
        return { payload: { chapters: chapters(response.body) } };
      const root = obj(JSON.parse(response.body));
      const list =
        key === "anilist"
          ? obj(obj(root.data).Page).media
          : key === "mangadex"
            ? root.data
            : id
              ? [root]
              : root.results;
      if (!Array.isArray(list) || root.errors)
        throw new Error("Invalid provider response");
      const items = rows(list)
        .slice(0, 15)
        .map((r) => normalize(key, r))
        .filter((x): x is Candidate => !!x);
      const modified = response.headers.get("last-modified");
      if (scope && modified && items.length) {
        if (validators.size >= 128)
          validators.delete(validators.keys().next().value!);
        validators.set(scope, {
          modified,
          items,
          expires: Date.now() + 86400000,
        });
      }
      return { payload: { items } };
    },
  };
}
export async function lookup(
  infra: MetadataProviderInfrastructure,
  userId: string,
  input: DiscoveryInput,
  chapterId?: string,
  retrievalPolicy?: "local-cache" | "local-cache-remote",
) {
  const p = comicProvider(input.provider);
  if (input.provider === "metron" && !input.token)
    throw new ValidationError("Provide your own Metron token");
  const hints = chapterId
    ? {
        chapters: chapterId,
        ...(input.page && input.page > 1 ? { page: input.page } : {}),
      }
    : input.provider === "metron" && input.id
      ? { id: input.id }
      : { query: input.query };
  const config = input.provider === "metron" ? { token: input.token } : {};
  const context = {
    userId,
    hints,
    retrievalPolicy,
    mediaModule: "comics" as const,
    signal: AbortSignal.timeout(16000),
  };
  try {
    const result = await infra.lookup(p, context, config, (signal) =>
      p.fetch({ ...context, signal }, config),
    );
    return {
      items: (result?.payload.items ?? []) as Candidate[],
      chapters: (result?.payload.chapters ?? []) as Chapter[],
    };
  } catch {
    throw new ValidationError(
      "Provider unavailable or rate limited. Check credentials and retry later.",
    );
  }
}

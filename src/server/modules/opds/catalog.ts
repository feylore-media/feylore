import { z } from "zod";
import type { Permission } from "../../../shared/permissions.js";

export const root = "/api/opds";
export const acquisition = "http://opds-spec.org/acquisition";
export const pse = "http://vaemendis.net/opds-pse/stream";
export const progression = "http://www.cantook.com/api/progression";
export const progressionType = "application/vnd.readium.progression+json";
export const catalogQuery = z.object({
  page: z.coerce.number().int().positive().max(50000).default(1),
  q: z.string().trim().max(150).default(""),
  view: z
    .string()
    .regex(/^[a-z-]{1,30}$/)
    .default("all"),
  id: z.string().uuid().optional(),
});
export type Query = z.infer<typeof catalogQuery>;
export type Principal = {
  userId: string;
  permissions: Set<Permission>;
  credentialId: string;
  sync: boolean;
};
export interface Link {
  href: string;
  type: string;
  rel: string;
  title?: string;
  templated?: boolean;
  count?: number;
  lastRead?: number;
  lastReadDate?: string;
}
export interface Publication {
  identifier: string;
  title: string;
  modified: string;
  description: string;
  links: Link[];
  images?: Link[];
}
export interface Section {
  title: string;
  view: string;
  id?: string;
  navigation?: boolean;
}
export interface Page {
  title: string;
  sections?: Section[];
  items?: Publication[];
  next?: boolean;
}
type ImagePage = { pageIndex: number; contentType: string };
export interface Contributor {
  original(
    user: Principal,
    work: string,
    rep: string,
  ): Promise<{ file: string; format: string; size: number; type: string }>;
  images?(
    user: Principal,
    work: string,
    rep: string,
  ): Promise<{
    pages: ImagePage[];
    cover?: ImagePage;
    title: () => Promise<string>;
    read: (pageIndex: number) => Promise<{ body: Buffer; contentType: string }>;
    progressWrite: Permission;
  }>;
  key: string;
  title: string;
  permission: Permission;
  browse(user: Principal, query: Query): Promise<Page>;
}
function xml(value: string) {
  return value
    .replace(/[^\t\r\n\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
const nav = "application/atom+xml;profile=opds-catalog;kind=navigation";
const books = "application/atom+xml;profile=opds-catalog;kind=acquisition";
const json = "application/opds+json";
function atomLink(link: Link) {
  return (
    '<link rel="' +
    xml(link.rel) +
    '" href="' +
    xml(link.href) +
    '" type="' +
    xml(link.type) +
    '"' +
    (link.title ? ' title="' + xml(link.title) + '"' : "") +
    (link.count
      ? ' pse:count="' +
        link.count +
        '"' +
        (link.lastRead === undefined
          ? ""
          : ' pse:lastRead="' + link.lastRead + '"') +
        (link.lastReadDate
          ? ' pse:lastReadDate="' + xml(link.lastReadDate) + '"'
          : "")
      : "") +
    "/>"
  );
}
function jsonLink(link: Link) {
  return {
    href: link.href,
    type: link.type,
    rel: link.rel,
    title: link.title,
    templated: link.templated,
  };
}
export function serialize(
  version: "v1" | "v2",
  base: string,
  domain: string | undefined,
  q: Query,
  page: Page,
) {
  const atom = version === "v1";
  const start = base + root + "/" + version;
  const url = (n: number) =>
    domain
      ? start +
        "/" +
        domain +
        "?" +
        new URLSearchParams({
          view: q.view,
          page: String(n),
          ...(q.id ? { id: q.id } : {}),
          ...(q.q ? { q: q.q } : {}),
        })
      : start;
  const type = atom ? (page.sections ? nav : books) : json;
  const links: Link[] = [
    { rel: "self", href: url(q.page), type },
    { rel: "start", href: start, type: atom ? nav : json },
  ];
  if (domain) {
    links.push(
      atom
        ? {
            rel: "search",
            type: "application/opensearchdescription+xml",
            href: start + "/" + domain + "/search.xml",
          }
        : {
            rel: "search",
            type: json,
            href: start + "/" + domain + "{?q}",
            templated: true,
          },
    );
    if (q.page > 1)
      links.push(
        { rel: "previous", href: url(q.page - 1), type },
        { rel: "first", href: url(1), type },
      );
    if (page.next) links.push({ rel: "next", href: url(q.page + 1), type });
  }
  const navigation = page.sections?.map((s) => ({
    title: s.title,
    rel: "subsection",
    href: domain
      ? start + "/" + domain + "?view=" + s.view + (s.id ? "&id=" + s.id : "")
      : start + "/" + s.view + "?view=home",
    type: atom ? (s.navigation ? nav : books) : json,
  }));
  const modified =
    page.items
      ?.map((p) => p.modified)
      .sort()
      .at(-1) ?? new Date().toISOString();
  // Acquisition entries need an acquisition link in both formats.
  const references: Link[] = [];
  const acquisitions = page.items?.filter((item) => {
    if (item.links.some((l) => l.rel === acquisition)) return true;
    const alternate = item.links.find((l) => l.rel === "alternate");
    if (alternate)
      references.push({
        ...alternate,
        rel: "related",
        title: item.title + " (" + item.description + ")",
      });
    return false;
  });
  if (atom) links.push(...references);
  if (!atom)
    return {
      type,
      body: {
        metadata: { title: page.title, modified },
        links: links.map(jsonLink),
        navigation:
          navigation ??
          (references.length ? references.map(jsonLink) : undefined),
        publications: acquisitions?.map(({ links, images, ...metadata }) => ({
          metadata,
          links: links.filter((l) => l.rel !== pse).map(jsonLink),
          images: images?.map(jsonLink),
        })),
      },
    };
  const header = (id: string, title: string, updated: string) =>
    "<id>" +
    xml(
      id.startsWith("/") ? "urn:feylore:catalog:" + encodeURIComponent(id) : id,
    ) +
    "</id><title>" +
    xml(title) +
    "</title><updated>" +
    xml(updated) +
    "</updated>";
  const entries =
    navigation?.map(
      (l) =>
        "<entry>" +
        header(l.href, l.title, modified) +
        atomLink(l) +
        "</entry>",
    ) ??
    acquisitions?.map(
      (p) =>
        "<entry>" +
        header(p.identifier, p.title, p.modified) +
        '<summary type="text">' +
        xml(p.description) +
        "</summary>" +
        [...p.links.filter((l) => l.rel !== progression), ...(p.images ?? [])]
          .map(atomLink)
          .join("") +
        "</entry>",
    );
  return {
    type,
    body:
      '<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog" xmlns:pse="http://vaemendis.net/opds-pse/ns">' +
      header(url(q.page), page.title, modified) +
      "<author><name>Feylore</name></author>" +
      links.map(atomLink).join("") +
      (entries ?? []).join("") +
      "</feed>",
  };
}
export function openSearch(base: string, key: string) {
  return (
    '<?xml version="1.0" encoding="utf-8"?><OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/"><ShortName>Feylore</ShortName><Description>Search accessible publications</Description><Url type="' +
    books +
    '" template="' +
    xml(base + root + "/v1/" + key + "?q={searchTerms}") +
    '"/></OpenSearchDescription>'
  );
}

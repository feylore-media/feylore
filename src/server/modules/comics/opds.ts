import { PERMISSIONS as P } from "../../../shared/permissions.js";
import { ForbiddenError, NotFoundError } from "../../../shared/errors.js";
import type { AppContext } from "../../context.js";
import {
  acquisition,
  pse,
  progression,
  progressionType,
  root,
  type Contributor,
  type Principal,
  type Section,
  type Publication,
  type Link,
} from "../opds/catalog.js";

const limit = 16;
export const formats: Record<string, string> = {
  cbz: "application/vnd.comicbook+zip",
  cbr: "application/vnd.comicbook-rar",
  cb7: "application/x-7z-compressed",
  pdf: "application/pdf",
};
const sections: Section[] = [
  { view: "all", title: "All publications" },
  { view: "series", title: "Series and runs", navigation: true },
  { view: "issues", title: "Issues and chapters" },
  { view: "collections", title: "Collected editions" },
  { view: "standalone", title: "Standalone graphic novels" },
  { view: "recent", title: "Recently added" },
  { view: "continue", title: "Continue reading" },
  { view: "unread", title: "Unread" },
  { view: "shelves", title: "My shelves", navigation: true },
  { view: "orders", title: "Reading orders", navigation: true },
];
export type ComicResource = {
  work: string;
  rep: string;
  format: string;
  file: string;
  size: string;
  location: string;
  path: string;
  updated: Date;
  page: number | null;
  read_at: Date | null;
};
async function resources(
  ctx: AppContext,
  user: Principal,
  ids: string[],
  representation?: string,
) {
  if (!ids.length) return [];
  const { rows } = await ctx.db.$client.query<ComicResource>(
    `select e.work_id as work,r.id as rep,lower(r.format) as format,f.id as file,f.size,f.storage_location_id as location,f.relative_path as path,r.updated_at as updated,
 (p.locator_json->>'pageIndex')::integer as page,p.updated_at as read_at
 from library_memberships lm join creative_work_expressions e on e.work_type='comic' and e.work_id=lm.target_id
 join creative_work_manifestations m on m.expression_id=e.id
 join representations r on r.manifestation_id=m.id and r.domain_module='comics'
 join representation_files rf on rf.representation_id=r.id and (rf.role is null or rf.role='primary')
 join files f on f.id=rf.file_id and f.missing_at is null and f.size>0
 left join comic_representation_details d on d.representation_id=r.id
 left join representation_progress p on p.user_id=lm.user_id and p.representation_id=coalesce((d.archive_state->>'source')::uuid,r.id)
 where lm.user_id=$1 and lm.target_type='comic' and e.work_id=any($2::text[])
 and r.status='active' and r.removed_at is null and r.unavailable_at is null and lower(r.format) in ('cbz','cbr','cb7','pdf')
 and ($3::uuid is null or r.id=$3) order by e.work_id,r.id,rf.sort_order limit 128`,
    [user.userId, ids, representation ?? null],
  );
  const seen = new Set<string>();
  const available: ComicResource[] = [];
  for (const row of rows) {
    if (seen.has(row.rep)) continue;
    seen.add(row.rep);
    try {
      const stat = await ctx.files
        .getStorageService()
        .getAdapter(row.location)
        .stat(row.path);
      if (stat.isFile() && stat.size === Number(row.size)) available.push(row);
    } catch {
      /* Offline storage has no delivery link. */
    }
  }
  return available;
}
async function comicPages(
  ctx: AppContext,
  user: Principal,
  file: ComicResource,
) {
  const manifest = await ctx.comics.getPageManifest(
    user.userId,
    file.work,
    file.rep,
  );
  const pages = manifest.pages.filter((p) => !p.excluded);
  return {
    pages,
    cover:
      pages.find((p) => p.pageIndex === manifest.manualCoverPageIndex) ??
      pages[0],
  };
}
export function comicCatalog(ctx: AppContext, base: string): Contributor {
  return {
    key: "comics",
    title: "Comics",
    permission: P.COMICS_READ,
    async original(user, work, rep) {
      const [source] = await resources(ctx, user, [work], rep);
      if (!source) throw new NotFoundError();
      const allowed = await ctx.comics.listDownloadFilesForUser(
        user.userId,
        work,
        rep,
      );
      if (!allowed.includes(source.file)) throw new NotFoundError();
      return {
        file: source.file,
        format: source.format,
        type: formats[source.format]!,
        size: Number(source.size),
      };
    },
    async images(user, work, rep) {
      const [source] = await resources(ctx, user, [work], rep);
      if (!source || source.format === "pdf") throw new NotFoundError();
      const listing = await comicPages(ctx, user, source);
      if (!listing.pages.length) throw new NotFoundError();
      return {
        ...listing,
        title: async () =>
          (await ctx.comics.getForUser(user.userId, work)).title,
        read: (index) => ctx.comics.getPage(user.userId, work, rep, index),
        progressWrite: P.COMICS_WRITE,
      };
    },
    async browse(user, query) {
      const { view, id, page, q } = query;
      const shelves = user.permissions.has(P.SHELVES_READ);
      if (["shelf", "order", "orders", "shelves"].includes(view) && !shelves)
        throw new ForbiddenError();
      if (view === "home")
        return {
          title: "Comics",
          sections: sections.filter(
            (s) => !s.navigation || s.view === "series" || shelves,
          ),
        };
      if (view === "series") {
        const result = await ctx.comics.listSeriesForUser(user.userId, {
          q,
          page,
          limit,
        });
        return {
          title: "Series and runs",
          next: page < result.totalPages,
          sections: result.items.map((s) => ({
            view: "run",
            id: s.id,
            title: [s.title, s.startYear, s.publisher]
              .filter(Boolean)
              .join(" / "),
          })),
        };
      }
      if (view === "shelves" || view === "orders") {
        const sql =
          view === "shelves"
            ? `select sh.id,sh.name from shelves sh where sh.owner_user_id=$1 and exists(
 select 1 from shelf_items si join library_memberships lm on lm.target_type='comic' and lm.target_id=si.subject_id and lm.user_id=$1
 where si.shelf_id=sh.id and si.subject_type='comic') order by sh.name,sh.id limit $2 offset $3`
            : `select o.id,r.name from media_orders o join media_order_revisions r on r.order_id=o.id and r.revision_number=o.current_revision_number
 where o.owner_user_id=$1 and o.archived_at is null and exists(select 1 from media_order_revision_entries e
 join library_memberships lm on lm.user_id=$1 and lm.target_type='comic' and lm.target_id=e.resolved_subject_id
 where e.revision_id=r.id and e.resolution='resolved' and e.resolved_subject_type='comic') order by r.name,o.id limit $2 offset $3`;
        const { rows } = await ctx.db.$client.query<{
          id: string;
          name: string;
        }>(sql, [user.userId, limit + 1, (page - 1) * limit]);
        return {
          title: view === "orders" ? "Reading orders" : "My shelves",
          next: rows.length > limit,
          sections: rows.slice(0, limit).map((row) => ({
            title: row.name,
            id: row.id,
            view: view === "orders" ? "order" : "shelf",
          })),
        };
      }
      const label = sections.find((s) => s.view === view)?.title;
      if (!label && (!id || !["run", "shelf", "order"].includes(view)))
        throw new NotFoundError();
      const listing = await ctx.comics.listForUser(
        user.userId,
        {
          page,
          limit,
          q,
          seriesId: view === "run" ? id : undefined,
          readingStatus: view === "unread" ? "unread" : "all",
        },
        { view, id },
      );
      const ids = listing.items.map((c) => c.id);
      const stream = user.permissions.has(P.FILES_STREAM),
        download = user.permissions.has(P.DOWNLOADS_MANAGE);
      const files = await resources(ctx, user, ids);
      const refs = await ctx.db.$client.query<{
        id: string;
        physical: boolean;
        external: boolean;
        updated_at: Date;
      }>(
        `select c.id,c.updated_at,exists(select 1 from physical_holdings h where h.user_id=$1 and h.work_type='comic' and h.work_id=c.id) physical,
 exists(select 1 from comic_external_sources ex where ex.comic_id=c.id) external from comics c where c.id=any($2::text[])`,
        [user.userId, ids],
      );
      const items: Publication[] = [];
      for (const comic of listing.items) {
        const ref = refs.rows.find((r) => r.id === comic.id);
        if (!ref) continue;
        const links: Link[] = [
          {
            href: base + "/comics/" + encodeURIComponent(comic.slug),
            rel: "alternate",
            type: "text/html",
          },
        ];
        const images: Link[] = [];
        const available = files.filter((f) => f.work === comic.id);
        for (const file of available) {
          const path = base + root + "/comics/" + file.work + "/" + file.rep;
          const title = file.format.toUpperCase();
          if (download)
            links.push({
              rel: acquisition,
              href: path + "/original." + file.format,
              type: formats[file.format]!,
              title,
            });
          if (!stream || file.format === "pdf") continue;
          try {
            const { pages, cover } = await comicPages(ctx, user, file);
            if (!pages.length) continue;
            const type = pages[0]!.contentType;
            if (cover && !images.length)
              images.push({
                rel: "http://opds-spec.org/image",
                href: path + "/cover",
                type: cover.contentType,
              });
            if (
              ["image/png", "image/jpeg", "image/gif"].includes(type) &&
              pages.every((p) => p.contentType === type)
            ) {
              const index = pages.findIndex((p) => p.pageIndex === file.page);
              links.push({
                rel: pse,
                href: path + "/pages/{pageNumber}",
                type,
                count: pages.length,
                lastRead: user.sync ? index + 1 : undefined,
                lastReadDate:
                  user.sync && index >= 0
                    ? file.read_at?.toISOString()
                    : undefined,
              });
            }
            links.push({
              rel: acquisition,
              href: path + "/manifest",
              type: "application/divina+json",
              title: "Stream " + title,
            });
            if (user.sync)
              links.push({
                rel: progression,
                href: path + "/progression",
                type: progressionType,
                title,
              });
          } catch {
            /* Unsupported archive members must not affect other publications. */
          }
        }
        const description =
          [
            available.length ? "Digital" : null,
            ref.physical ? "Physical" : null,
            ref.external ? "External" : null,
          ]
            .filter(Boolean)
            .join(" / ") || "Catalog record";
        items.push({
          identifier: "urn:feylore:comic:" + comic.id,
          title: comic.title,
          modified: ref.updated_at.toISOString(),
          description,
          links,
          images: images.length ? images : undefined,
        });
      }
      return {
        title: label ?? listing.items[0]?.series?.title ?? "Comics",
        items,
        next: page < listing.totalPages,
      };
    },
  };
}

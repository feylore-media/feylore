import { PERMISSIONS as P } from "../../../shared/permissions.js";
import { ForbiddenError, NotFoundError } from "../../../shared/errors.js";
import type { AppContext } from "../../context.js";
import {
  acquisition,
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
export const bookFormats: Record<string, string> = {
  epub: "application/epub+zip",
  pdf: "application/pdf",
  cbz: "application/vnd.comicbook+zip",
  cbr: "application/vnd.comicbook-rar",
  cb7: "application/x-7z-compressed",
};

const sections: Section[] = [
  { view: "all", title: "All books" },
  { view: "recent", title: "Recently added" },
  { view: "continue", title: "Continue reading" },
  { view: "unread", title: "Unread" },
];

type BookResourceRow = {
  work: string;
  rep: string;
  format: string;
  file: string;
  size: string;
  updated: Date;
  read_at: Date | null;
};

async function resources(
  ctx: AppContext,
  user: Principal,
  ids: string[],
  representation?: string,
) {
  if (!ids.length) return [];
  const { rows } = await ctx.db.$client.query<BookResourceRow>(
    `SELECT e.work_id AS work, r.id AS rep, lower(r.format) AS format,
            f.id AS file, f.size, r.updated_at AS updated, p.updated_at AS read_at
     FROM library_memberships lm
     JOIN creative_work_expressions e ON e.work_type = 'book' AND e.work_id = lm.target_id
     JOIN creative_work_manifestations m ON m.expression_id = e.id
     JOIN representations r ON r.manifestation_id = m.id AND r.domain_module = 'books'
     JOIN representation_files rf ON rf.representation_id = r.id
     JOIN files f ON f.id = rf.file_id
     LEFT JOIN representation_progress p ON p.user_id = lm.user_id AND p.representation_id = r.id
     WHERE lm.user_id = $1 AND lm.target_type = 'book'
       AND lm.target_id = ANY($2::text[])
       AND r.status = 'active' AND r.unavailable_at IS NULL
       AND ($3::uuid IS NULL OR r.id = $3)
     ORDER BY r.created_at, rf.sort_order`,
    [user.userId, ids, representation ?? null],
  );
  return rows;
}

export function bookCatalog(ctx: AppContext, base: string): Contributor {
  return {
    key: "books",
    title: "Books",
    permission: P.BOOKS_READ,
    async original(user, work, rep) {
      if (!user.permissions.has(P.FILES_READ)) throw new ForbiddenError();
      const [row] = await resources(ctx, user, [work], rep);
      if (!row) throw new NotFoundError("Book representation not found");
      return {
        file: row.file,
        format: row.format,
        size: Number(row.size),
        type: bookFormats[row.format] ?? "application/octet-stream",
      };
    },
    async browse(user, query) {
      if (query.view === "all" && !query.q && query.page === 1) {
        return {
          title: "Books",
          sections,
        };
      }
      const offset = (query.page - 1) * limit;
      const whereParts: string[] = [
        `lm.user_id = $1`,
        `lm.target_type = 'book'`,
      ];
      const params: unknown[] = [user.userId];
      if (query.q) {
        params.push(`%${query.q.toLowerCase()}%`);
        whereParts.push(`lower(b.title) LIKE $${params.length}`);
      }
      if (query.view === "continue") {
        whereParts.push(
          `EXISTS (SELECT 1 FROM representation_progress rp WHERE rp.user_id = $1 AND rp.work_type = 'book' AND rp.work_id = b.id AND rp.completed_at IS NULL)`,
        );
      } else if (query.view === "unread") {
        whereParts.push(
          `NOT EXISTS (SELECT 1 FROM representation_progress rp WHERE rp.user_id = $1 AND rp.work_type = 'book' AND rp.work_id = b.id)`,
        );
      }
      const orderClause =
        query.view === "recent"
          ? `lm.added_at DESC, b.id ASC`
          : `lower(b.title) ASC, b.id ASC`;
      params.push(limit + 1, offset);
      const { rows } = await ctx.db.$client.query<{
        id: string;
        title: string;
        description: string | null;
        updated_at: Date;
      }>(
        `SELECT b.id, b.title, b.description, b.updated_at
         FROM library_memberships lm
         JOIN books b ON b.id = lm.target_id
         WHERE ${whereParts.join(" AND ")}
         ORDER BY ${orderClause}
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      const next = rows.length > limit;
      const pageRows = rows.slice(0, limit);
      const repRows = await resources(
        ctx,
        user,
        pageRows.map((r) => r.id),
      );
      const byWork = new Map<string, BookResourceRow[]>();
      for (const r of repRows) {
        const list = byWork.get(r.work) ?? [];
        list.push(r);
        byWork.set(r.work, list);
      }
      const items: Publication[] = pageRows.map((b) => {
        const reps = byWork.get(b.id) ?? [];
        const links: Link[] = [];
        for (const r of reps) {
          const repBase = `${base}${root}/v2/books/works/${b.id}/representations/${r.rep}`;
          if (user.permissions.has(P.FILES_READ)) {
            links.push({
              href: `${repBase}/download`,
              type: bookFormats[r.format] ?? "application/octet-stream",
              rel: acquisition,
            });
          }
          if (user.sync) {
            links.push({
              href: `${repBase}/progression`,
              type: progressionType,
              rel: progression,
              ...(r.read_at ? { lastReadDate: r.read_at.toISOString() } : {}),
            });
          }
        }
        return {
          identifier: `urn:feylore:book:${b.id}`,
          title: b.title,
          modified: b.updated_at.toISOString(),
          description: b.description ?? "",
          links,
        };
      });
      return {
        title: sections.find((s) => s.view === query.view)?.title ?? "Books",
        items,
        next,
      };
    },
  };
}

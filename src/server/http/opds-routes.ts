import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { PERMISSIONS as P } from "../../shared/permissions.js";
import { ForbiddenError, NotFoundError } from "../../shared/errors.js";
import { comicCatalog } from "../modules/comics/opds.js";
import { bookCatalog } from "../modules/books/opds.js";
import {
  root,
  catalogQuery,
  serialize,
  openSearch,
  progressionType,
  type Principal,
} from "../modules/opds/catalog.js";
import { authenticate, byteRange } from "../modules/opds/access.js";
import {
  genericProgressionDocument,
  progressionDocument,
  writeGenericProgress,
  writeProgress,
} from "../modules/opds/progression.js";
import { ensureProgressSyncEnabled } from "../modules/reading-progress/sync-preference.js";

export async function registerOpdsRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  const base = ctx.config.APP_URL ? new URL(ctx.config.APP_URL).origin : "";
  const contributors = [comicCatalog(ctx, base), bookCatalog(ctx, base)];
  await app.register(
    async (api) => {
      api.addContentTypeParser(
        progressionType,
        { parseAs: "string", bodyLimit: 16384 },
        api.getDefaultJsonParser("error", "error"),
      );
      const clients = new WeakMap<FastifyRequest, Principal>();
      api.addHook("onRequest", async (request, reply) => {
        reply
          .header("Cache-Control", "private, no-store")
          .header("Vary", "Authorization")
          .header("X-Content-Type-Options", "nosniff");
        const client = await authenticate(ctx, request);
        if (!client)
          return reply
            .header(
              "WWW-Authenticate",
              'Basic realm="Feylore OPDS", charset="UTF-8"',
            )
            .code(401)
            .send();
        if (
          request.method === "PUT" &&
          request.headers.origin &&
          request.headers.origin !== base
        )
          throw new ForbiddenError();
        const enabled = await ctx.systemSettings.getEnabledModules();
        const allowed = contributors.filter(
          (c) =>
            client.permissions.has(c.permission) &&
            enabled.some((key) => key === c.key),
        );
        if (!allowed.length) throw new ForbiddenError();
        const { domain } = request.params as { domain?: string };
        if (domain && !allowed.some((c) => c.key === domain))
          throw new NotFoundError();
        clients.set(request, client);
      });
      for (const v of ["v1", "v2"] as const) {
        for (const suffix of ["", "/"])
          api.get("/" + v + suffix, async (request, reply) => {
            const user = clients.get(request)!;
            const modules = await ctx.systemSettings.getEnabledModules();
            const feed = serialize(v, base, undefined, catalogQuery.parse({}), {
              title: "Feylore libraries",
              sections: contributors
                .filter(
                  (c) =>
                    user.permissions.has(c.permission) &&
                    modules.some((k) => k === c.key),
                )
                .map((c) => ({
                  view: c.key,
                  title: c.title,
                  navigation: true,
                })),
            });
            return reply.type(feed.type).send(feed.body);
          });
        api.get("/" + v + "/:domain", async (request, reply) => {
          const { domain } = request.params as { domain: string };
          const q = catalogQuery.parse(request.query);
          const page = await contributors
            .find((c) => c.key === domain)!
            .browse(clients.get(request)!, q);
          const feed = serialize(v, base, domain, q, page);
          return reply.type(feed.type).send(feed.body);
        });
      }
      api.get("/v1/:domain/search.xml", async (request, reply) =>
        reply
          .type("application/opensearchdescription+xml")
          .send(
            openSearch(base, (request.params as { domain: string }).domain),
          ),
      );

      const path = "/:domain/:work/:rep";
      function resource(request: FastifyRequest, download = false) {
        const user = clients.get(request)!;
        const { domain, work, rep } = z
          .object({
            domain: z.string(),
            work: z.string().regex(/^[a-z0-9]{6}$/),
            rep: z.string().uuid(),
          })
          .parse(request.params);
        if (
          !user.permissions.has(download ? P.DOWNLOADS_MANAGE : P.FILES_STREAM)
        )
          throw new ForbiddenError();
        const contributor = contributors.find((c) => c.key === domain);
        if (!contributor) throw new NotFoundError();
        return {
          user,
          contributor,
          work,
          rep,
          path: base + root + "/" + domain + "/" + work + "/" + rep,
        };
      }
      api.get(path + "/original.:format", async (request, reply) => {
        const { user, contributor, work, rep } = resource(request, true);
        const file = await contributor.original(user, work, rep);
        if (file.format !== (request.params as { format: string }).format)
          throw new NotFoundError();
        const size = file.size;
        const range = byteRange(request.headers.range, size);
        reply.header("Accept-Ranges", "bytes");
        if (range === "invalid")
          return reply
            .code(416)
            .header("Content-Range", "bytes */" + size)
            .send();
        reply
          .type(file.type)
          .header(
            "Content-Disposition",
            'attachment; filename="' +
              work +
              "-" +
              rep +
              "." +
              file.format +
              '"',
          );
        if (range)
          reply
            .code(206)
            .header(
              "Content-Range",
              "bytes " + range.start + "-" + range.end + "/" + size,
            );
        reply.header(
          "Content-Length",
          range ? range.end - range.start + 1 : size,
        );
        if (request.method === "HEAD") return reply.send();
        const { stream } = await ctx.files.getStream(file.file, range);
        return reply.send(stream);
      });
      async function pagesFor(request: FastifyRequest) {
        const { user, contributor, work, rep, path } = resource(request);
        if (!contributor.images) throw new NotFoundError();
        return {
          user,
          rep,
          path,
          ...(await contributor.images(user, work, rep)),
        };
      }
      api.get(path + "/manifest", async (request, reply) => {
        const { rep, path, pages, title } = await pagesFor(request);
        return reply.type("application/divina+json").send({
          "@context": "https://readium.org/webpub-manifest/context.jsonld",
          metadata: {
            title: await title(),
            identifier: "urn:uuid:" + rep,
            conformsTo: "https://readium.org/webpub-manifest/profiles/divina",
            numberOfPages: pages.length,
          },
          links: [
            {
              rel: "self",
              href: path + "/manifest",
              type: "application/divina+json",
            },
          ],
          readingOrder: pages.map((p, i) => ({
            href: path + "/pages/" + i,
            type: p.contentType,
          })),
        });
      });
      for (const route of ["/cover", "/pages/:page"]) {
        api.get(path + route, async (request, reply) => {
          const { read, pages, cover } = await pagesFor(request);
          const index =
            route === "/cover"
              ? 0
              : z.coerce
                  .number()
                  .int()
                  .nonnegative()
                  .parse((request.params as { page: string }).page);
          const entry = route === "/cover" ? cover : pages[index];
          if (!entry) throw new NotFoundError();
          const image = await read(entry.pageIndex);
          return reply.type(image.contentType).send(image.body);
        });
      }
      api.route({
        method: ["GET", "PUT"],
        url: path + "/progression",
        bodyLimit: 16384,
        async handler(request, reply) {
          const {
            user,
            contributor,
            work,
            rep,
            path: reqPath,
          } = resource(request);
          if (!user.sync) throw new ForbiddenError();
          await ensureProgressSyncEnabled(ctx.db, user.userId);
          if (contributor.images) {
            const { pages, progressWrite } = await pagesFor(request);
            let progress;
            if (request.method === "PUT") {
              if (!user.permissions.has(progressWrite))
                throw new ForbiddenError();
              const result = await writeProgress(
                ctx.readingProgress,
                user,
                rep,
                pages,
                reqPath,
                request.body,
              );
              if (!result.accepted)
                return reply
                  .code(409)
                  .type("application/problem+json")
                  .send({
                    type: "about:blank",
                    title: "Stale progression",
                    status: 409,
                    current: progressionDocument(
                      result.current,
                      pages,
                      reqPath,
                    ),
                  });
              progress = result.progress;
            } else
              progress = await ctx.readingProgress.getProgress(
                user.userId,
                rep,
              );
            const body =
              progress && progressionDocument(progress, pages, reqPath);
            if (!body) return reply.code(204).send();
            return reply.type(progressionType).send(body);
          }

          // Non-image representations (e.g. Books EPUB/PDF)
          const check = await ctx.db.$client.query<{ id: string }>(
            `SELECT r.id
             FROM library_memberships lm
             JOIN creative_work_expressions e ON e.work_type = 'book' AND e.work_id = lm.target_id
             JOIN creative_work_manifestations m ON m.expression_id = e.id
             JOIN representations r ON r.manifestation_id = m.id
             WHERE lm.user_id = $1 AND lm.target_type = 'book' AND lm.target_id = $2
               AND r.id = $3 AND r.status = 'active' AND r.unavailable_at IS NULL
             LIMIT 1`,
            [user.userId, work, rep],
          );
          if (!check.rows.length) throw new NotFoundError();
          let progress;
          if (request.method === "PUT") {
            const result = await writeGenericProgress(
              ctx.readingProgress,
              user,
              rep,
              request.body,
            );
            if (!result.accepted)
              return reply
                .code(409)
                .type("application/problem+json")
                .send({
                  type: "about:blank",
                  title: "Stale progression",
                  status: 409,
                  current: genericProgressionDocument(result.current, reqPath),
                });
            progress = result.progress;
          } else {
            progress = await ctx.readingProgress.getProgress(user.userId, rep);
          }
          const body =
            progress && genericProgressionDocument(progress, reqPath);
          if (!body) return reply.code(204).send();
          return reply.type(progressionType).send(body);
        },
      });
    },
    { prefix: root },
  );
}

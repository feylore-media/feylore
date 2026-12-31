import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AppContext } from "../context.js";
import type { AuthUser } from "../modules/authorization/service.js";
import { PERMISSIONS, type Permission } from "../../shared/permissions.js";
import {
  relatedGroupsQuerySchema,
  relationshipCreateSchema,
  relationshipEntityTypeSchema,
  relationshipSearchQuerySchema,
  relationshipUpdateSchema,
  type RelationshipEntityType,
} from "../../shared/relationships.js";
import { requireAuth, requireExpectedAccountMatch } from "./auth-hooks.js";

const READ_PERMISSION_BY_TYPE: Record<RelationshipEntityType, Permission> = {
  book: PERMISSIONS.BOOKS_READ,
  audiobook: PERMISSIONS.AUDIOBOOKS_READ,
  comic: PERMISSIONS.COMICS_READ,
  movie: PERMISSIONS.MOVIES_READ,
  tv: PERMISSIONS.TV_READ,
};

export async function ensureRelationshipTargetAccess(
  ctx: AppContext,
  user: AuthUser,
  targetType: string,
  targetId: string,
) {
  const type = relationshipEntityTypeSchema.parse(targetType);
  ctx.authz.require(user, READ_PERMISSION_BY_TYPE[type]);
  if (type === "book") {
    await ctx.books.ensureUserAccess(user.id, targetId);
    return;
  }
  if (type === "audiobook") {
    await ctx.audiobooks.ensureUserAccess(user.id, targetId);
    return;
  }
  if (type === "comic") {
    await ctx.comics.getForUser(user.id, targetId);
    return;
  }
  if (type === "movie") {
    await ctx.movies.ensureUserAccess(user.id, targetId);
    return;
  }
  await ctx.tv.ensureUserAccess(user.id, targetId);
}

export function registerRelationshipSearchRoute(
  app: FastifyInstance,
  ctx: AppContext,
) {
  app.get("/api/v1/relationships/search", async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    const query = relationshipSearchQuerySchema.parse(request.query);
    const data = await ctx.relationships.searchAccessibleTargets(
      user.id,
      query.q,
      query.types,
      query.limit,
    );
    return { data };
  });
}

export function registerEntityRelationshipRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  options: {
    prefix: string;
    entityType: RelationshipEntityType;
    readPermission: Permission;
    writePermission: Permission;
    resolveEntityId: (
      userId: string,
      request: FastifyRequest,
    ) => Promise<string>;
  },
) {
  const {
    prefix,
    entityType,
    readPermission,
    writePermission,
    resolveEntityId,
  } = options;

  app.get(`${prefix}/related`, async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, readPermission);
    const entityId = await resolveEntityId(user.id, request);
    const query = relatedGroupsQuerySchema.parse(request.query);
    const data = await ctx.relationships.getRelated(
      user.id,
      { type: entityType, id: entityId },
      query.groups,
      { limit: query.limit, cursor: query.cursor },
    );
    return { data };
  });

  app.get(`${prefix}/relationships`, async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, readPermission);
    const entityId = await resolveEntityId(user.id, request);
    const related = await ctx.relationships.getRelated(
      user.id,
      { type: entityType, id: entityId },
      ["semantic"],
      { limit: 50, cursor: 0 },
    );
    const semantic = related.semantic as {
      items: Array<{
        relationshipId: string;
        relationshipType: string;
        type: string;
        id: string;
        title: string;
        slug: string;
        href: string;
        coverFileId: string | null;
        connectionKind: "direct" | "derived_via_source";
      }>;
    };
    const data = semantic.items
      .filter((item) => item.connectionKind === "direct")
      .map((item) => ({
        id: item.relationshipId,
        sourceType: entityType,
        sourceId: entityId,
        targetType: item.type,
        targetId: item.id,
        relationshipType: item.relationshipType,
        targetTitle: item.title,
        targetSlug: item.slug,
        targetHref: item.href,
        targetCoverFileId: item.coverFileId,
      }));
    return { data };
  });

  app.post(`${prefix}/relationships`, async (request, reply) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, writePermission);
    const entityId = await resolveEntityId(user.id, request);
    const body = relationshipCreateSchema.parse(request.body);
    await ensureRelationshipTargetAccess(
      ctx,
      user,
      body.targetType,
      body.targetId,
    );
    const relId = await ctx.relationships.create({
      sourceType: entityType,
      sourceId: entityId,
      ...body,
    });
    reply.status(201);
    return { data: { id: relId } };
  });

  app.patch(`${prefix}/relationships/:relId`, async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, writePermission);
    const entityId = await resolveEntityId(user.id, request);
    const { relId } = request.params as { relId: string };
    const body = relationshipUpdateSchema.parse(request.body);
    await ctx.relationships.update(relId, body.relationshipType, {
      type: entityType,
      id: entityId,
    });
    return { data: { ok: true } };
  });

  app.delete(`${prefix}/relationships/:relId`, async (request) => {
    const user = requireAuth(request);
    requireExpectedAccountMatch(request, user.id);
    ctx.authz.require(user, writePermission);
    const entityId = await resolveEntityId(user.id, request);
    const { relId } = request.params as { relId: string };
    await ctx.relationships.remove(relId, {
      type: entityType,
      id: entityId,
    });
    return { data: { ok: true } };
  });
}

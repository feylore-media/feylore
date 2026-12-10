import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import {
  physicalRegistrationSchema,
  physicalSearchSchema,
} from "../../shared/physical-registration.js";
import { PhysicalRegistrationService } from "../modules/books/physical-registration.js";

export function registerPhysicalRegistrationRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  const service = new PhysicalRegistrationService(
    ctx.db,
    ctx.books,
    ctx.physicalHoldings,
    ctx.metadata,
  );
  const authorize = (request: Parameters<typeof requireAuth>[0]) => {
    const user = requireAuth(request);
    ctx.authz.require(user, PERMISSIONS.BOOKS_READ);
    ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
    return user;
  };
  app.post(
    "/api/v1/books/physical-registration/search",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request) => {
      const user = authorize(request);
      return {
        data: await service.search(
          user.id,
          physicalSearchSchema.parse(request.body),
        ),
      };
    },
  );
  app.get("/api/v1/books/physical-registration/locations", async (request) => {
    const user = authorize(request);
    return { data: await service.locations(user.id) };
  });
  app.post("/api/v1/books/physical-registration", async (request, reply) => {
    const user = authorize(request);
    const input = physicalRegistrationSchema.parse(request.body);
    // require() uses the same request's freshly loaded role grants as every other mutation.
    if (input.reference)
      ctx.authz.require(user, PERMISSIONS.MEDIA_REFERENCE_CREATE);
    if (input.newEdition) ctx.authz.require(user, PERMISSIONS.BOOKS_WRITE);
    const result = await service.register(user.id, input, {
      reference: Boolean(input.reference),
      edition: Boolean(input.newEdition),
    });
    reply.status(result.created ? 201 : 200);
    return {
      data: {
        copy: result.copy,
        workId: result.book.id,
        slug: result.book.slug,
        created: result.created,
      },
    };
  });
}

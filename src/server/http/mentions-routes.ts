import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";

const candidatesQuerySchema = z.object({
  contextType: z.enum(["club", "universe", "playback_party"]),
  contextId: z.string().uuid(),
  q: z.string().max(64).default(""),
  limit: z.coerce.number().int().min(1).max(10).default(8),
});

export function registerMentionsRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  app.get("/api/v1/mentions/candidates", async (request) => {
    const user = requireAuth(request);
    const query = candidatesQuerySchema.parse(request.query);
    return {
      data: await ctx.mentions.searchCandidates(user, query),
    };
  });
}

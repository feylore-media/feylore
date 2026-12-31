import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";

const blockUserSchema = z
  .object({
    userId: z.string().uuid().optional(),
    profileHandle: z.string().min(1).max(80).optional(),
  })
  .refine((value) => Boolean(value.userId || value.profileHandle), {
    message: "userId or profileHandle is required",
  });

export function registerUserBlocksRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  app.get("/api/v1/users/blocks", async (request) => {
    const user = requireAuth(request);
    return { data: await ctx.userBlocks.listBlocked(user.id) };
  });

  app.post("/api/v1/users/blocks", async (request, reply) => {
    const user = requireAuth(request);
    const body = blockUserSchema.parse(request.body);
    const blocked = await ctx.userBlocks.blockUser(user.id, body);
    reply.status(201);
    return { data: blocked };
  });

  app.delete("/api/v1/users/blocks/:userId", async (request) => {
    const user = requireAuth(request);
    const { userId } = z
      .object({ userId: z.string().uuid() })
      .parse(request.params);
    await ctx.userBlocks.unblockUser(user.id, userId);
    return { data: { ok: true } };
  });
}

import { eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { AppContext } from "../../context.js";
import { users, userPreferences } from "../../db/schema.js";
import type { Principal } from "./catalog.js";

export async function authenticate(
  ctx: AppContext,
  request: FastifyRequest,
): Promise<Principal | null> {
  const value = request.headers.authorization;
  if (!value || value.length > 1024 || !/^Basic [a-z0-9+/]+=*$/i.test(value))
    return null;
  const raw = Buffer.from(value.slice(6), "base64").toString("utf8");
  const i = raw.indexOf(":");
  if (i < 1) return null;
  const verified = await ctx.clientCredentials.verifyClientPassword(
    "opds",
    raw.slice(0, i),
    raw.slice(i + 1),
  );
  if (!verified) return null;
  const account = await ctx.db.query.users.findFirst({
    where: eq(users.id, verified.userId),
    columns: { disabledAt: true },
  });
  if (!account || account.disabledAt) return null;
  const preferences = await ctx.db.query.userPreferences.findFirst({
    where: eq(userPreferences.userId, verified.userId),
    columns: { progressSyncEnabled: true },
  });
  return {
    ...verified,
    permissions: await ctx.authz.loadUserPermissions(verified.userId),
    sync: preferences?.progressSyncEnabled ?? true,
  };
}

export function byteRange(header: string | undefined, size: number) {
  if (header === undefined) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return "invalid";
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    start >= size
  )
    return "invalid";
  return { start, end };
}

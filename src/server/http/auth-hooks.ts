import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AuthService } from "../modules/auth/service.js";
import type { AuthUser } from "../modules/authorization/service.js";
import { ConflictError, UnauthorizedError } from "../../shared/errors.js";
import { validateCsrfOrigin } from "../security/csrf.js";
import type { AppConfig } from "../config.js";

/** Client may send this to ensure the cookie session matches the tab account. */
export const EXPECTED_USER_ID_HEADER = "x-feylore-expected-user-id";

declare module "fastify" {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

export function registerAuthHooks(
  app: FastifyInstance,
  authService: AuthService,
  config: AppConfig,
) {
  app.addHook("preHandler", async (request) => {
    const token = request.cookies[authService.cookieName];
    const session = await authService.resolveSession(token);
    request.user = session
      ? {
          id: session.id,
          email: session.email,
          displayName: session.displayName,
          discriminator: session.discriminator,
          profileHandle: session.profileHandle,
          locale: session.locale,
          permissions: session.permissions,
          roleNames: session.roleNames,
          sessionId: session.sessionId,
        }
      : null;
  });

  app.addHook("preHandler", async (request) => {
    if (
      request.url.startsWith("/api/v1/") &&
      !request.url.startsWith("/api/v1/sync/kosync/")
    ) {
      validateCsrfOrigin(request, config.APP_URL);
    }
  });
}

export function requireAuth(request: FastifyRequest): AuthUser {
  if (!request.user) throw new UnauthorizedError();
  return request.user;
}

/**
 * When the client supplies an expected account id, require it to match the
 * authenticated session user. The session user id remains the only row key.
 */
export function requireExpectedAccountMatch(
  request: FastifyRequest,
  sessionUserId: string,
): void {
  const raw = request.headers[EXPECTED_USER_ID_HEADER];
  const expected = Array.isArray(raw) ? raw[0] : raw;
  if (
    typeof expected === "string" &&
    expected.length > 0 &&
    expected !== sessionUserId
  ) {
    throw new ConflictError(
      "Signed-in account no longer matches this tab; reload and try again.",
    );
  }
}

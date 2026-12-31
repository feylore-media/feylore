import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { UnauthorizedError } from "../../shared/errors.js";
import type { ClientAppCredentialsService } from "../modules/music/client-credentials.js";
import {
  buildXPointerFragment,
  epubLocator,
  parseXPointerFragment,
  type CanonicalLocator,
} from "../../shared/locator/index.js";
import { ConsumptionProgressService } from "../modules/consumption-progress/service.js";
import { ProgressSyncEngine } from "../modules/progress-sync/engine.js";

const kosyncProgressPutSchema = z.object({
  document: z.string().min(1).max(256),
  progress: z.string().min(1).max(4096),
  percentage: z.number().min(0).max(1),
  device: z.string().max(128).optional(),
  device_id: z.string().max(128).optional(),
  timestamp: z.number().int().positive().optional(),
});

async function authenticateKosync(
  db: Database,
  clientCredentials: ClientAppCredentialsService,
  request: FastifyRequest,
): Promise<{ userId: string; appCredentialId: string }> {
  const userHeader = String(request.headers["x-auth-user"] ?? "").trim();
  const keyHeader = String(request.headers["x-auth-key"] ?? "").trim();
  if (!userHeader || !keyHeader) {
    throw new UnauthorizedError("Missing KOSync authentication headers");
  }

  const verified = await clientCredentials.verifyClientPassword(
    "kosync",
    userHeader,
    keyHeader,
  );
  if (!verified) {
    throw new UnauthorizedError("Invalid or revoked KOSync credential");
  }

  const account = await db.query.users.findFirst({
    where: eq(schema.users.id, verified.userId),
    columns: { disabledAt: true },
  });
  if (!account || account.disabledAt) {
    throw new UnauthorizedError("Account disabled");
  }

  return {
    userId: verified.userId,
    appCredentialId: verified.credentialId,
  };
}

/**
 * Operational KOReader KOSync protocol endpoints backed by Feylore's
 * authoritative `ProgressSyncEngine` & revocable `client_app_credentials`.
 * Primary account passwords are never accepted here.
 */
export function registerKosyncRoutes(
  app: FastifyInstance,
  db: Database,
  clientCredentials: ClientAppCredentialsService,
) {
  const progressService = new ConsumptionProgressService(db);
  const syncEngine = new ProgressSyncEngine(db, progressService);

  app.get("/api/v1/sync/kosync/users/auth", async (request) => {
    await authenticateKosync(db, clientCredentials, request);
    return { username: String(request.headers["x-auth-user"] ?? "") };
  });

  app.put("/api/v1/sync/kosync/syncs/progress", async (request, reply) => {
    const auth = await authenticateKosync(db, clientCredentials, request);
    const body = kosyncProgressPutSchema.parse(request.body ?? {});

    // Match representation by upstream KOReader util.partialMD5 identifier
    const syncId = await db.query.representationSyncIdentifiers.findFirst({
      where: and(
        eq(schema.representationSyncIdentifiers.scheme, "kosync_md5"),
        eq(schema.representationSyncIdentifiers.identifier, body.document),
      ),
    });
    if (!syncId) {
      return reply.code(404).send({ message: "Document not found" });
    }

    const rep = await db.query.representations.findFirst({
      where: eq(schema.representations.id, syncId.representationId),
    });
    if (!rep?.manifestationId) {
      return reply.code(404).send({ message: "Representation not linked" });
    }
    const manif = await db.query.creativeWorkManifestations.findFirst({
      where: eq(schema.creativeWorkManifestations.id, rep.manifestationId),
    });
    const expr = manif
      ? await db.query.creativeWorkExpressions.findFirst({
          where: eq(schema.creativeWorkExpressions.id, manif.expressionId),
        })
      : undefined;
    if (!expr) {
      return reply.code(404).send({ message: "Work expression not found" });
    }

    const xptrFrag = buildXPointerFragment(body.progress);
    const locator = epubLocator({
      href: `urn:feylore:kosync:${body.document}`,
      fragments: xptrFrag ? [xptrFrag] : undefined,
      totalProgression: body.percentage,
    });
    const observedAt = body.timestamp
      ? new Date(body.timestamp * 1000).toISOString()
      : new Date().toISOString();

    await syncEngine.ingestExternalProgress({
      userId: auth.userId,
      adapterKey: "kosync",
      connectionId: null,
      appCredentialId: auth.appCredentialId,
      workType: expr.workType,
      workId: expr.workId,
      representationId: rep.id,
      externalEventId: `${body.document}:${body.timestamp ?? Math.floor(Date.now() / 1000)}:${Math.round(body.percentage * 10000)}`,
      locator,
      nativeProvenance: {
        scheme: "koreader_xpointer",
        rawValue: body.progress,
        sourceApp: body.device ?? "KOReader",
        receivedAt: new Date().toISOString(),
      },
      mappingQuality: "exact",
      clientObservedAt: observedAt,
      sourceApp: body.device ?? "KOReader",
    });

    return {
      document: body.document,
      timestamp: Math.floor(Date.now() / 1000),
    };
  });

  app.get<{ Params: { document: string } }>(
    "/api/v1/sync/kosync/syncs/progress/:document",
    async (request, reply) => {
      const auth = await authenticateKosync(db, clientCredentials, request);
      const syncId = await db.query.representationSyncIdentifiers.findFirst({
        where: and(
          eq(schema.representationSyncIdentifiers.scheme, "kosync_md5"),
          eq(
            schema.representationSyncIdentifiers.identifier,
            request.params.document,
          ),
        ),
      });
      if (!syncId) {
        return reply.code(404).send({ message: "Document not found" });
      }
      const row = await db.query.representationProgress.findFirst({
        where: and(
          eq(schema.representationProgress.userId, auth.userId),
          eq(
            schema.representationProgress.representationId,
            syncId.representationId,
          ),
        ),
      });
      if (!row) {
        return reply.code(404).send({ message: "No progress recorded" });
      }
      const loc = row.locatorJson as unknown as CanonicalLocator;
      const preservedXptr = loc.locations.fragments
        ?.map((f) => parseXPointerFragment(f))
        .find((v) => v != null);
      const percentage =
        loc.locations.totalProgression ?? loc.locations.progression ?? 0;

      return {
        document: request.params.document,
        progress: preservedXptr ?? "",
        percentage,
        device: row.sourceApp ?? "Feylore",
        timestamp: Math.floor(row.updatedAt.getTime() / 1000),
      };
    },
  );
}

import type { FastifyInstance } from "fastify";
import { and, eq, lt } from "drizzle-orm";
import type { AppContext } from "../context.js";
import * as schema from "../db/schema.js";
import { generateId } from "../security/crypto.js";
import { ValidationError } from "../../shared/errors.js";
import {
  GOODREADS_CSV_MAX_BYTES,
  parseGoodreadsCsv,
} from "../modules/imports/goodreads-csv.js";
import { JOB_TYPES } from "../modules/jobs/types.js";
import { PERMISSIONS } from "../../shared/permissions.js";
import { goodreadsImportOptionsSchema } from "../../shared/goodreads-import.js";
import { requireAuth } from "./auth-hooks.js";

export async function registerGoodreadsImportRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  app.post(
    "/api/v1/imports/goodreads",
    { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } },
    async (request, reply) => {
      const user = requireAuth(request);
      ctx.authz.require(user, PERMISSIONS.MEDIA_IMPORT_COLLECTION);

      let csvBuffer: Buffer | null = null;
      let optionsValue = "{}";
      for await (const part of request.parts({
        limits: {
          files: 1,
          fields: 1,
          fileSize: GOODREADS_CSV_MAX_BYTES,
          fieldSize: 64 * 1024,
        },
      })) {
        if (part.type === "file") {
          if (part.fieldname !== "file" || csvBuffer)
            throw new ValidationError("Upload one Goodreads CSV file");
          if (!part.filename.toLowerCase().endsWith(".csv"))
            throw new ValidationError("Choose a .csv file");
          csvBuffer = await part.toBuffer();
        } else if (part.fieldname === "options") {
          if (typeof part.value !== "string")
            throw new ValidationError("Import options are invalid");
          optionsValue = part.value;
        } else {
          throw new ValidationError("Unexpected import form field");
        }
      }

      if (!csvBuffer?.length) throw new ValidationError("CSV file is required");
      let csvText: string;
      try {
        csvText = new TextDecoder("utf-8", { fatal: true }).decode(csvBuffer);
      } catch (error) {
        if (error instanceof TypeError)
          throw new ValidationError("Goodreads CSV must be UTF-8");
        throw error;
      }
      const records = parseGoodreadsCsv(csvText);
      if (!records.length)
        throw new ValidationError("Goodreads CSV contains no book records");

      let rawOptions: unknown;
      try {
        rawOptions = JSON.parse(optionsValue);
      } catch (error) {
        if (error instanceof SyntaxError)
          throw new ValidationError("Import options are invalid JSON");
        throw error;
      }
      const options = goodreadsImportOptionsSchema.parse(rawOptions);
      if (
        options.unmatchedHandling !== "skip"
      )
        ctx.authz.require(user, PERMISSIONS.MEDIA_REFERENCE_CREATE);
      if (
        (options.physicalOwnership ||
          options.unmatchedHandling === "physical")
      )
        ctx.authz.require(user, PERMISSIONS.MEDIA_PHYSICAL_MANAGE);

      await ctx.db
        .delete(schema.goodreadsImportStaging)
        .where(
          lt(
            schema.goodreadsImportStaging.createdAt,
            new Date(Date.now() - 24 * 60 * 60 * 1000),
          ),
        );
      const importId = generateId();
      await ctx.db.insert(schema.goodreadsImportStaging).values({
        id: importId,
        userId: user.id,
        options,
        records,
      });

      try {
        const jobId = await ctx.jobs.enqueue(
          JOB_TYPES.GOODREADS_IMPORT,
          { importId, userId: user.id },
          {
            trigger: "manual",
            actorUserId: user.id,
          },
        );
        reply.status(202);
        return { data: { jobId, recordCount: records.length } };
      } catch (error) {
        await ctx.db
          .delete(schema.goodreadsImportStaging)
          .where(
            and(
              eq(schema.goodreadsImportStaging.id, importId),
              eq(schema.goodreadsImportStaging.userId, user.id),
            ),
          );
        throw error;
      }
    },
  );
}

import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { PostgresSearchIndex } from "../search/index.js";
import { generateUniqueMovieId, pendingMovieIdentity } from "./identity.js";
import { IdentityReviewError } from "../media-extraction/errors.js";
import {
  normIdentity,
  upsertFileRow,
  type FileRecordInput,
} from "../intake/identity-utils.js";
import type { IntakeDuplicateHandling } from "../../../shared/intake.js";

export interface MovieRegistrationInput {
  userId: string;
  libraryId: string;
  format: string;
  file: FileRecordInput;
  title: string;
  releaseDate?: string;
  durationSeconds?: number;
  duplicateHandling: IntakeDuplicateHandling;
}

export interface MovieRegistrationResult {
  decision: "registered" | "edition" | "duplicate";
  workType: "movie";
  workId: string;
  expressionId: string;
  manifestationId: string;
  representationId: string;
  fileId: string;
  title: string;
}

/** Domain-owned Movie registration (zero ingestion-table dependencies). */
export async function registerMovieFile(
  db: Database,
  input: MovieRegistrationInput,
): Promise<MovieRegistrationResult> {
  const client = await db.$client.connect();
  try {
    await client.query("BEGIN");
    const normTitle = normIdentity(input.title);
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 3))",
      [`video:${input.userId}:movies:${normTitle}`],
    );

    const txDb = drizzle(client, { schema }) as unknown as Database;
    const rows = (
      await client.query<{
        work_id: string;
        expression_id: string;
        manifestation_id: string;
        representation_id: string;
        file_id: string;
        checksum: string | null;
        title: string;
        release_date: string | null;
      }>(
        `SELECT e.work_id, e.id expression_id, m.id manifestation_id, r.id representation_id,
                f.id file_id, f.checksum, v.title, v.release_date
         FROM creative_work_expressions e
         JOIN creative_work_manifestations m ON m.expression_id = e.id
         JOIN representations r ON r.manifestation_id = m.id
         JOIN representation_files rf ON rf.representation_id = r.id AND rf.role = 'content'
         JOIN files f ON f.id = rf.file_id
         JOIN movies v ON v.id = e.work_id
         JOIN library_memberships lm ON lm.target_type = 'movie' AND lm.target_id = v.id AND lm.user_id = $1
         WHERE e.work_type = 'movie'
           AND (($2::text IS NOT NULL AND f.checksum = $2) OR lower(trim(v.title)) = $3)
         ORDER BY e.work_id, r.id
         LIMIT 257`,
        [input.userId, input.file.checksum || null, normTitle],
      )
    ).rows;

    if (rows.length > 256) {
      throw new IdentityReviewError("Movie identity candidate limit");
    }

    const exact = input.file.checksum
      ? rows.filter((r) => r.checksum === input.file.checksum)
      : [];
    if (new Set(exact.map((r) => r.work_id)).size > 1) {
      throw new IdentityReviewError("Conflicting movie identities");
    }
    if (exact.length && input.duplicateHandling === "review") {
      throw new IdentityReviewError("Duplicate movie requires review");
    }
    if (exact.length && input.duplicateHandling !== "keep") {
      const hit = exact[0]!;
      await client.query("COMMIT");
      return {
        decision: "duplicate",
        workType: "movie",
        workId: hit.work_id,
        expressionId: hit.expression_id,
        manifestationId: hit.manifestation_id,
        representationId: hit.representation_id,
        fileId: hit.file_id,
        title: hit.title,
      };
    }

    let matched = exact[0];
    if (!matched) {
      const sameTitle = rows.filter((r) => normIdentity(r.title) === normTitle);
      const dated = sameTitle.filter(
        (r) => input.releaseDate && r.release_date === input.releaseDate,
      );
      if (
        new Set(dated.map((r) => r.work_id)).size > 1 ||
        (sameTitle.length > 0 && !input.releaseDate)
      ) {
        throw new IdentityReviewError("Movie title alone is ambiguous");
      }
      matched = dated[0];
    }

    const fileId = await upsertFileRow(client, input.file);
    const isNewWork = !matched;
    const movieId = matched?.work_id ?? (await generateUniqueMovieId(txDb));

    if (isNewWork) {
      await txDb.insert(schema.movies).values({
        ...pendingMovieIdentity(movieId),
        title: input.title,
        releaseDate: input.releaseDate ?? null,
        runtimeSeconds:
          typeof input.durationSeconds === "number"
            ? Math.ceil(input.durationSeconds)
            : null,
      });
    }

    await txDb
      .insert(schema.libraryMemberships)
      .values({ userId: input.userId, targetType: "movie", targetId: movieId })
      .onConflictDoNothing();

    const expressionId = matched?.expression_id ?? randomUUID();
    const manifestationId = matched?.manifestation_id ?? randomUUID();
    if (!matched) {
      await txDb
        .insert(schema.creativeWorkExpressions)
        .values({ id: expressionId, workType: "movie", workId: movieId });
      await txDb
        .insert(schema.creativeWorkManifestations)
        .values({ id: manifestationId, expressionId });
    }

    const representationId = randomUUID();
    await txDb.insert(schema.representations).values({
      id: representationId,
      manifestationId,
      format: input.format,
      domainModule: "movies",
    });
    await txDb.insert(schema.representationFiles).values({
      representationId,
      fileId,
      role: "content",
      sortOrder: 0,
    });

    if (isNewWork) {
      await new PostgresSearchIndex(txDb).upsert({
        entityType: "movie",
        entityId: movieId,
        title: input.title,
        body: input.releaseDate ?? "",
      });
    }

    await client.query("COMMIT");
    return {
      decision: isNewWork ? "registered" : "edition",
      workType: "movie",
      workId: movieId,
      expressionId,
      manifestationId,
      representationId,
      fileId,
      title: matched?.title ?? input.title,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

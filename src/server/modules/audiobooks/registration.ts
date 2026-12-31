import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { FileService } from "../files/service.js";
import { PostgresSearchIndex } from "../search/index.js";
import {
  allocateAudiobookCanonicalSlug,
  generateUniqueAudiobookId,
  pendingAudiobookIdentity,
} from "./identity.js";
import { IdentityReviewError } from "../media-extraction/errors.js";
import {
  attachCoverIfUnprotected,
  identityLockKey,
  normIdentity,
  upsertFileRow,
  type FileRecordInput,
} from "../intake/identity-utils.js";
import type { IntakeDuplicateHandling } from "../../../shared/intake.js";

export interface AudiobookTrackRegistrationFile {
  file: FileRecordInput;
  sortOrder: number;
  durationSeconds?: number;
  chapters?: Array<{
    title?: string;
    startSeconds: number;
    endSeconds?: number;
  }>;
}

export interface AudiobookRegistrationInput {
  userId: string;
  libraryId: string;
  title: string;
  subtitle?: string;
  description?: string;
  authors: string[];
  narrators?: string[];
  subjects?: string[];
  asin?: string;
  tracks: AudiobookTrackRegistrationFile[];
  coverBytes?: { buffer: Buffer; mediaType: string };
  duplicateHandling: IntakeDuplicateHandling;
}

export interface AudiobookRegistrationResult {
  decision: "registered" | "edition" | "duplicate";
  workType: "audiobook";
  workId: string;
  expressionId: string;
  manifestationId: string;
  representationId: string;
  fileIds: string[];
  title: string;
}

/** Domain-owned Audiobook registration (single-file or multi-file without ingestion_groups). */
export async function registerAudiobookFiles(
  db: Database,
  files: FileService,
  input: AudiobookRegistrationInput,
): Promise<AudiobookRegistrationResult> {
  if (!input.tracks.length) {
    throw new IdentityReviewError(
      "Audiobook registration requires at least one audio file",
    );
  }
  const client = await db.$client.connect();
  try {
    await client.query("BEGIN");
    const lockKey = identityLockKey(input.userId, {
      title: input.title,
      authors: input.authors,
    });
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 1))",
      [lockKey],
    );

    const txDb = drizzle(client, { schema }) as unknown as Database;
    const normTitle = normIdentity(input.title);
    const checksums = input.tracks
      .map((t) => t.file.checksum)
      .filter((c): c is string => Boolean(c));

    const candidates = (
      await client.query<{
        work_id: string;
        title: string;
        expression_id: string;
        manifestation_id: string;
        representation_id: string;
        file_id: string;
        checksum: string | null;
        authors: string[];
      }>(
        `SELECT a.id work_id, a.title, e.id expression_id, m.id manifestation_id,
                r.id representation_id, f.id file_id, f.checksum,
                coalesce((SELECT jsonb_agg(au.name ORDER BY au.sort_order) FROM audiobook_authors au WHERE au.audiobook_id = a.id), '[]') authors
         FROM library_memberships lm
         JOIN audiobooks a ON lm.target_type = 'audiobook' AND lm.target_id = a.id
         JOIN creative_work_expressions e ON e.work_type = 'audiobook' AND e.work_id = a.id
         JOIN creative_work_manifestations m ON m.expression_id = e.id
         JOIN representations r ON r.manifestation_id = m.id AND r.domain_module = 'audiobooks'
         JOIN representation_files rf ON rf.representation_id = r.id
         JOIN files f ON f.id = rf.file_id
         WHERE lm.user_id = $1
           AND ((array_length($2::text[], 1) IS NOT NULL AND f.checksum = ANY($2::text[]))
                OR lower(trim(a.title)) = $3)
         ORDER BY a.id, m.id, f.id
         LIMIT 101`,
        [input.userId, checksums, normTitle],
      )
    ).rows;

    const exact = checksums.length
      ? candidates.filter((r) => r.checksum && checksums.includes(r.checksum))
      : [];
    if (new Set(exact.map((r) => r.work_id)).size > 1) {
      throw new IdentityReviewError("Conflicting audiobook identities");
    }

    const sameMeta = candidates.filter(
      (r) =>
        normIdentity(r.title) === normTitle &&
        JSON.stringify((r.authors ?? []).map(normIdentity).sort()) ===
          JSON.stringify(input.authors.map(normIdentity).sort()),
    );

    if (exact.length > 0) {
      if (input.duplicateHandling === "review") {
        throw new IdentityReviewError(
          "Exact duplicate audiobook requires review",
        );
      }
      if (input.duplicateHandling !== "keep") {
        const existing = exact[0]!;
        await client.query("COMMIT");
        return {
          decision: "duplicate",
          workType: "audiobook",
          workId: existing.work_id,
          expressionId: existing.expression_id,
          manifestationId: existing.manifestation_id,
          representationId: existing.representation_id,
          fileIds: [existing.file_id],
          title: existing.title,
        };
      }
    }

    const existingWork = exact[0] ?? sameMeta[0];
    const isNewWork = !existingWork;
    let audiobookId = existingWork?.work_id;

    if (!audiobookId) {
      audiobookId = await generateUniqueAudiobookId(txDb);
      const pending = pendingAudiobookIdentity(audiobookId);
      const slug =
        (await allocateAudiobookCanonicalSlug(txDb, input.title).catch(
          () => null,
        )) ?? pending.slug;
      await txDb.insert(schema.audiobooks).values({
        id: audiobookId,
        slug,
        slugStatus: slug === pending.slug ? "pending" : "canonical",
        title: input.title,
        subtitle: input.subtitle ?? null,
        description: input.description ?? null,
      });

      for (const [sortOrder, name] of input.authors.entries()) {
        const trimmed = name.trim();
        if (!trimmed) continue;
        await txDb.insert(schema.audiobookAuthors).values({
          id: randomUUID(),
          audiobookId,
          name: trimmed,
          sortOrder,
        });
      }

      for (const [sortOrder, name] of (input.narrators ?? []).entries()) {
        const trimmed = name.trim();
        if (!trimmed) continue;
        await txDb.insert(schema.audiobookNarrators).values({
          id: randomUUID(),
          audiobookId,
          name: trimmed,
          sortOrder,
        });
      }

      for (const subject of input.subjects ?? []) {
        const trimmed = subject.trim();
        if (!trimmed) continue;
        await txDb
          .insert(schema.audiobookGenres)
          .values({ id: randomUUID(), audiobookId, name: trimmed })
          .onConflictDoNothing();
      }
    }

    const expressionId = existingWork?.expression_id ?? randomUUID();
    if (!existingWork?.expression_id) {
      await txDb.insert(schema.creativeWorkExpressions).values({
        id: expressionId,
        workType: "audiobook",
        workId: audiobookId,
      });
    }

    const manifestationId = existingWork?.manifestation_id ?? randomUUID();
    if (!existingWork?.manifestation_id) {
      await txDb.insert(schema.creativeWorkManifestations).values({
        id: manifestationId,
        expressionId,
        externalIdType: input.asin ? "asin" : null,
        externalId: input.asin ?? null,
      });
    }

    // Attach to existing representation if adding more files to the same multi-file audiobook,
    // or create a fresh representation for a new edition/work.
    const representationId =
      sameMeta[0] && !exact.length
        ? sameMeta[0].representation_id
        : randomUUID();
    const isNewRep = !sameMeta[0] || exact.length > 0;
    if (isNewRep) {
      await txDb.insert(schema.representations).values({
        id: representationId,
        manifestationId,
        format: "audio",
        domainModule: "audiobooks",
      });
    }

    const fileIds: string[] = [];
    for (const track of input.tracks) {
      const fileId = await upsertFileRow(client, track.file);
      fileIds.push(fileId);
      await txDb
        .insert(schema.representationFiles)
        .values({
          representationId,
          fileId,
          role: "content",
          sortOrder: track.sortOrder,
        })
        .onConflictDoNothing();
    }

    await txDb
      .insert(schema.libraryMemberships)
      .values({
        userId: input.userId,
        targetType: "audiobook",
        targetId: audiobookId,
      })
      .onConflictDoNothing();

    if (isNewWork) {
      await new PostgresSearchIndex(txDb).upsert({
        entityType: "audiobook",
        entityId: audiobookId,
        title: input.title,
        body: [
          input.subtitle,
          input.description,
          ...input.authors,
          ...(input.narrators ?? []),
          ...(input.subjects ?? []),
        ]
          .filter(Boolean)
          .join(" "),
      });
    }

    await client.query("COMMIT");

    if (input.coverBytes) {
      const coverClient = await db.$client.connect();
      try {
        await attachCoverIfUnprotected(coverClient, files, {
          table: "audiobooks",
          subjectType: "audiobook",
          workId: audiobookId,
          representationId,
          coverBytes: input.coverBytes,
        });
      } catch {
        // Non-fatal
      } finally {
        coverClient.release();
      }
    }

    return {
      decision: isNewWork ? "registered" : "edition",
      workType: "audiobook",
      workId: audiobookId,
      expressionId,
      manifestationId,
      representationId,
      fileIds,
      title: input.title,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

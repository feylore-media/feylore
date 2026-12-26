import { randomUUID } from "node:crypto";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateUniqueEntityId } from "../../platform/media-identity/index.js";
import { upsertFileRow, type FileRecordInput } from "../intake/identity-utils.js";
import type { IntakeDuplicateHandling } from "../../../shared/intake.js";
import { PostgresSearchIndex } from "../search/index.js";
import { parseComicNumber } from "../../../shared/comic-number.js";
import type { FileService } from "../files/service.js";
import { attachCoverIfUnprotected } from "../intake/identity-utils.js";
import { IdentityReviewError } from "../media-extraction/errors.js";

export interface ComicRegistrationInput {
  userId: string;
  format: string;
  file: FileRecordInput;
  metadata: {
    title: string;
    authors: string[];
    subjects?: string[];
    language?: string;
    publisher?: string;
    imprint?: string;
    series?: string;
    seriesNumber?: string;
    issueSortKey?: string;
    volume?: string;
    description?: string;
    identifiers?: Array<{ scheme?: string; value: string }>;
    ageRating?: string;
    pageHints?: Array<{ image?: number; type?: string; bookmark?: string }>;
  };
  pageCount?: number;
  coverBytes?: { buffer: Buffer; mediaType: string };
  duplicateHandling: IntakeDuplicateHandling;
}

export interface ComicRegistrationResult {
  decision: "registered" | "duplicate";
  workType: "comic";
  workId: string;
  expressionId: string;
  manifestationId: string;
  representationId: string;
  fileId: string;
  title: string;
}

/** Register one archive as a Comic Work without routing it through Books. */
export async function registerComicFile(
  db: Database,
  files: FileService,
  input: ComicRegistrationInput,
): Promise<ComicRegistrationResult> {
  const client = await db.$client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `comic:${input.userId}:${input.file.checksum}`,
    ]);

    const duplicate = input.file.checksum
      ? (
          await client.query<{
            work_id: string;
            title: string;
            expression_id: string;
            manifestation_id: string;
            representation_id: string;
            file_id: string;
          }>(
            `SELECT c.id work_id, c.title, e.id expression_id, m.id manifestation_id,
                    r.id representation_id, f.id file_id
             FROM library_memberships lm
             JOIN comics c ON lm.target_type = 'comic' AND lm.target_id = c.id
             JOIN creative_work_expressions e ON e.work_type = 'comic' AND e.work_id = c.id
             JOIN creative_work_manifestations m ON m.expression_id = e.id
             JOIN representations r ON r.manifestation_id = m.id
             JOIN representation_files rf ON rf.representation_id = r.id
             JOIN files f ON f.id = rf.file_id
             WHERE lm.user_id = $1 AND f.checksum = $2
             ORDER BY c.id, m.id, r.id LIMIT 1`,
            [input.userId, input.file.checksum],
          )
        ).rows[0]
      : undefined;

    if (duplicate && input.duplicateHandling === "review") {
      throw new IdentityReviewError("Exact comic duplicate requires review");
    }
    if (duplicate && input.duplicateHandling === "skip") {
      await client.query("COMMIT");
      return {
        decision: "duplicate",
        workType: "comic",
        workId: duplicate.work_id,
        title: duplicate.title,
        expressionId: duplicate.expression_id,
        manifestationId: duplicate.manifestation_id,
        representationId: duplicate.representation_id,
        fileId: duplicate.file_id,
      };
    }

    const fileId = await upsertFileRow(client, input.file);
    const id = await generateUniqueEntityId(async (candidate) =>
      ((await client.query("SELECT 1 FROM comics WHERE id = $1", [candidate])).rowCount ?? 0) > 0,
    );
    const title = input.metadata.title.trim() || "Untitled comic";
    const slugBase = title
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "comic";
    const slug = `${slugBase}-${id}`;
    const txDb = (await import("drizzle-orm/node-postgres")).drizzle(client, {
      schema,
    }) as unknown as Database;

    let seriesId: string | null = null;
    if (input.metadata.series?.trim()) {
      const seriesTitle = input.metadata.series.trim();
      const normSeries = seriesTitle.normalize("NFKC").trim().toLocaleLowerCase("en");
      const existing = await client.query<{ id: string }>(
        "SELECT id FROM comic_series WHERE lower(trim(title)) = $1 ORDER BY id LIMIT 1",
        [normSeries],
      );
      seriesId = existing.rows[0]?.id ?? randomUUID();
      if (!existing.rows[0]) {
        const seriesSlug = `${seriesTitle.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "series"}-${seriesId.slice(0, 8)}`;
        await txDb.insert(schema.comicSeries).values({
          id: seriesId,
          slug: seriesSlug,
          title: seriesTitle,
          sortTitle: seriesTitle,
          publisher: input.metadata.publisher ?? null,
          imprint: input.metadata.imprint ?? null,
          language: input.metadata.language ?? null,
        });
      }
    }

    const number = input.metadata.seriesNumber?.trim();
    const parsedNumber = number ? parseComicNumber(number) : undefined;
    const manifestationId = randomUUID();
    const expressionId = randomUUID();
    const representationId = randomUUID();

    await txDb.insert(schema.comics).values({
      id,
      slug,
      title,
      sortTitle: title,
      description: input.metadata.description ?? null,
      seriesId,
      publicationKind: parsedNumber?.kind === "annual" ? "annual" : "issue",
      issueNumberText: number ?? null,
      issueSortKey: input.metadata.issueSortKey ?? parsedNumber?.sortKey ?? null,
      volumeNumber: input.metadata.volume ?? null,
      publisher: input.metadata.publisher ?? null,
      imprint: input.metadata.imprint ?? null,
      ageRating: input.metadata.ageRating ?? null,
      language: input.metadata.language ?? null,
    });
    const genres = [...new Set((input.metadata.subjects ?? []).map((value) => value.trim()).filter(Boolean))];
    if (genres.length > 0) {
      await txDb.insert(schema.comicGenres).values(
        genres.map((name) => ({ comicId: id, name })),
      ).onConflictDoNothing();
    }
    await attachCoverIfUnprotected(client, files, {
      table: "comics",
      subjectType: "comic",
      workId: id,
      coverBytes: input.coverBytes,
    });

    await txDb.insert(schema.creativeWorkExpressions).values({
      id: expressionId,
      workType: "comic",
      workId: id,
      label: input.metadata.language ?? null,
    });
    const identifier = input.metadata.identifiers?.find((item) => item.value.trim());
    await txDb.insert(schema.creativeWorkManifestations).values({
      id: manifestationId,
      expressionId,
      externalIdType: identifier?.scheme ?? null,
      externalId: identifier?.value ?? null,
    });
    await txDb.insert(schema.representations).values({
      id: representationId,
      manifestationId,
      format: input.format,
      domainModule: "comics",
    });
    await txDb.insert(schema.representationFiles).values({
      representationId,
      fileId,
      role: "primary",
      sortOrder: 0,
    });
    await txDb.insert(schema.comicRepresentationDetails).values({
      representationId,
      pageCount: input.pageCount ?? null,
      pageHintsJson: input.metadata.pageHints ?? [],
    });
    await txDb.insert(schema.libraryMemberships).values({
      userId: input.userId,
      targetType: "comic",
      targetId: id,
    }).onConflictDoNothing();

    const search = new PostgresSearchIndex(txDb);
    await search.upsert({
      entityType: "comic",
      entityId: id,
      title,
      body: [input.metadata.description, input.metadata.series, input.metadata.publisher, ...input.metadata.authors, ...(input.metadata.subjects ?? [])].filter(Boolean).join(" "),
    });

    await client.query("COMMIT");
    return {
      decision: "registered",
      workType: "comic",
      workId: id,
      title,
      expressionId,
      manifestationId,
      representationId,
      fileId,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

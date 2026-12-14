import type pg from "pg";
import type { Database } from "../../db/client.js";
import { resolveLanguage } from "../../../shared/metadata-formatting.js";

export interface IdentityEvidence {
  title: string;
  authors: string[];
  language?: string;
  identifiers?: { value: string; scheme?: string }[];
  album?: string;
  musicbrainzReleaseId?: string;
}
export class IdentityReviewError extends Error {
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "IdentityReviewError";
  }
}
export function isbnKey(evidence: IdentityEvidence): string | undefined {
  for (const id of evidence.identifiers ?? []) {
    const declared =
      /^isbn(?:-?(?:10|13))?$/i.test(id.scheme ?? "") ||
      /^urn:isbn:/i.test(id.value);
    if (id.scheme && !declared) continue;
    const value = id.value
      .replace(/^urn:isbn:/i, "")
      .replace(/[\s-]/g, "")
      .toUpperCase();
    if (!/^(\d{13}|\d{9}[\dX])$/.test(value)) continue;
    if (
      value.length === 13 &&
      /^97[89]/.test(value) &&
      [...value].reduce((sum, c, i) => sum + Number(c) * (i % 2 ? 3 : 1), 0) %
        10 ===
        0
    )
      return value;
    if (
      value.length === 10 &&
      declared &&
      [...value].reduce(
        (sum, c, i) => sum + (c === "X" ? 10 : Number(c)) * (10 - i),
        0,
      ) %
        11 ===
        0
    ) {
      const base = "978" + value.slice(0, 9);
      const n = [...base].reduce(
        (s, c, i) => s + Number(c) * (i % 2 ? 3 : 1),
        0,
      );
      return base + ((10 - (n % 10)) % 10);
    }
  }
}
const normal = (value: string) =>
  value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
export function identityLock(owner: string | null, evidence: IdentityEvidence) {
  return `${owner}:${evidence.musicbrainzReleaseId && /^[0-9a-f-]{36}$/i.test(evidence.musicbrainzReleaseId) ? "music-release:" + evidence.musicbrainzReleaseId.toLowerCase() : (isbnKey(evidence) ?? `${normal(evidence.album ?? evidence.title)}:${evidence.authors.map(normal).sort().join("|")}`)}`;
}
export interface IdentityMatch {
  reference?: boolean;
  workType?:
    "book" | "audiobook" | "album" | "movie" | "tv_episode" | "podcast_episode";
  representationId?: string;
  releaseId?: string;
  decision: "new" | "edition" | "exact";
  workId?: string;
  expressionId?: string;
  manifestationId?: string;
  fileId?: string;
  storageId?: string;
  relativePath?: string;
  checksum?: string;
  size?: number;
  isbn?: string;
}

// Only this owner's holdings are candidates. Shared global metadata is never
// evidence that the owner is authorized to reuse another user's private media.
export async function matchIdentity(
  db: Pick<Database, "$client"> | { $client: pg.PoolClient },
  owner: string | null,
  evidence: IdentityEvidence,
  checksum: string,
  policy: { identityHashing?: string; duplicateHandling?: string },
  workType: "book" | "audiobook" = "book",
): Promise<IdentityMatch> {
  const isbn = isbnKey(evidence);
  if (!owner) return { decision: "new", isbn };
  const table = workType === "audiobook" ? "audiobooks" : "books";
  const authorsTable =
    workType === "audiobook" ? "audiobook_authors" : "book_authors";
  const authorKey = workType === "audiobook" ? "audiobook_id" : "book_id";
  const module = workType === "audiobook" ? "audiobooks" : "books";
  const candidates = await db.$client.query(
    `SELECT b.id work_id,b.title,e.id expression_id,m.id manifestation_id,m.external_id,m.external_id_type,
 r.id representation_id,f.id file_id,f.storage_location_id,f.relative_path,f.checksum,f.size,
 coalesce((SELECT jsonb_agg(a.name ORDER BY a.sort_order) FROM ${authorsTable} a WHERE a.${authorKey}=b.id),'[]') authors,
 (SELECT a.checkpoint->'result'->>'language' FROM ingest_items i JOIN ingestion_stage_attempts a ON a.item_id=i.id
  WHERE i.work_id=b.id AND i.file_id=f.id AND a.stage='extraction' AND a.outcome='completed' ORDER BY a.started_at LIMIT 1) language
 FROM library_memberships lm JOIN ${table} b ON lm.target_type=$5 AND lm.target_id=b.id
 JOIN creative_work_expressions e ON e.work_type=$5 AND e.work_id=b.id
 JOIN creative_work_manifestations m ON m.expression_id=e.id
 JOIN representations r ON r.manifestation_id=m.id AND r.domain_module=$6
 JOIN representation_files rf ON rf.representation_id=r.id JOIN files f ON f.id=rf.file_id WHERE lm.user_id=$1
 AND (f.checksum=$2 OR (m.external_id_type='isbn' AND m.external_id=$3) OR lower(trim(b.title))=$4)
 ORDER BY b.id,m.id,f.id LIMIT 101`,
    [
      owner,
      policy.identityHashing === "disabled" ? null : checksum,
      isbn ?? null,
      normal(evidence.title),
      workType,
      module,
    ],
  );
  if (candidates.rows.length > 100)
    throw new IdentityReviewError("Identity candidate limit requires review");
  const sameMetadata = (r: { title: string; authors: string[] }) =>
    normal(r.title) === normal(evidence.title) &&
    JSON.stringify((r.authors as string[]).map(normal).sort()) ===
      JSON.stringify(evidence.authors.map(normal).sort());
  const strong = candidates.rows.filter(
    (r) => isbn && r.external_id_type === "isbn" && r.external_id === isbn,
  );
  const comparable =
    policy.identityHashing === "on-demand"
      ? candidates.rows.filter((r) => sameMetadata(r) || strong.includes(r))
      : candidates.rows;
  const exact =
    policy.identityHashing === "disabled"
      ? []
      : comparable.filter((r) => r.checksum === checksum);
  if (
    new Set(exact.map((r) => r.work_id)).size > 1 ||
    new Set(strong.map((r) => r.work_id)).size > 1
  )
    throw new IdentityReviewError("Conflicting canonical identities");
  const row = exact[0] ?? strong[0];
  if (row) {
    if (
      row.language &&
      evidence.language &&
      normal(resolveLanguage(row.language, "simple") ?? row.language) !==
        normal(
          resolveLanguage(evidence.language, "simple") ?? evidence.language,
        )
    )
      throw new IdentityReviewError("Incompatible expression language");
    if (exact.length && policy.duplicateHandling === "review")
      throw new IdentityReviewError("Exact duplicate requires review");
    if (strong.length && !exact.length && !sameMetadata(row))
      throw new IdentityReviewError(
        "Identifier conflicts with embedded metadata",
      );
    return {
      workType,
      decision:
        exact.length && policy.duplicateHandling !== "keep"
          ? "exact"
          : "edition",
      workId: row.work_id,
      expressionId: row.expression_id,
      manifestationId: row.manifestation_id,
      representationId: row.representation_id,
      fileId: row.file_id,
      storageId: row.storage_location_id,
      relativePath: row.relative_path,
      checksum: row.checksum,
      size: Number(row.size),
      isbn,
    };
  }
  // Different validated ISBNs are separate editions; never merge them by title.
  if (
    candidates.rows.some(
      (r) =>
        sameMetadata(r) &&
        (!isbn || !r.external_id || r.external_id_type !== "isbn"),
    )
  )
    throw new IdentityReviewError("Probable identity requires review");
  if (workType === "book" && evidence.authors.length) {
    // Reuse an owned bibliographic identity, never another user's bytes or an
    // edition inferred solely from an ISBN. Publication creates a digital edition.
    const physical = await db.$client.query<{
      work_id: string;
      title: string;
      authors: string[];
    }>(
      `SELECT b.id work_id,b.title,
       coalesce((SELECT jsonb_agg(a.name ORDER BY a.sort_order) FROM book_authors a WHERE a.book_id=b.id),'[]') authors
       FROM books b JOIN physical_holdings h ON h.work_id=b.id AND h.work_type='book'
       WHERE h.user_id=$1 AND lower(trim(b.title))=$2 ORDER BY b.id LIMIT 31`,
      [owner, normal(evidence.title)],
    );
    if (physical.rows.length > 30)
      throw new IdentityReviewError(
        "Physical identity candidate limit requires review",
      );
    const matches = physical.rows.filter(sameMetadata);
    if (matches.length > 1)
      throw new IdentityReviewError(
        "Ambiguous physical Work identity requires review",
      );
    if (matches[0])
      return {
        decision: "edition",
        workType: "book",
        workId: matches[0].work_id,
        isbn,
      };
  }
  return { decision: "new", isbn };
}

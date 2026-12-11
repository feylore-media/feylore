import type { Database } from "../../src/server/db/client.js";
import * as schema from "../../src/server/db/schema.js";
import { generateId } from "../../src/server/security/crypto.js";

/**
 * Empty Representation only — membership-visible with `availability=all`,
 * but not accessible-digital (no representation_files).
 */
export async function createBookRepresentation(db: Database, bookId: string) {
  const expressionId = generateId();
  const manifestationId = generateId();
  const representationId = generateId();
  await db.insert(schema.creativeWorkExpressions).values({
    id: expressionId,
    workType: "book",
    workId: bookId,
    label: "test",
  });
  await db.insert(schema.creativeWorkManifestations).values({
    id: manifestationId,
    expressionId,
    label: "test",
  });
  await db.insert(schema.representations).values({
    id: representationId,
    manifestationId,
    format: "epub",
    domainModule: "books",
  });
  return representationId;
}

/**
 * File-backed Representation that satisfies accessible-digital defaults
 * (usable Representation + representation_files link).
 */
export async function createAccessibleBookRepresentation(
  db: Database,
  bookId: string,
  storageLocationId: string,
  relativePath = `${bookId}.epub`,
) {
  const representationId = await createBookRepresentation(db, bookId);
  const fileId = generateId();
  await db.insert(schema.files).values({
    id: fileId,
    storageLocationId,
    relativePath,
    size: 10,
    mediaType: "application/epub+zip",
  });
  await db.insert(schema.representationFiles).values({
    representationId,
    fileId,
    role: "content",
    sortOrder: 0,
  });
  return representationId;
}

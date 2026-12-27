import { randomUUID } from "node:crypto";
import { eq, sql, and, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as s from "../../db/schema.js";
import { ConflictError } from "../../../shared/errors.js";
import type { Candidate } from "../../../shared/comic-discovery.js";
import {
  allocatePeopleCanonicalSlug,
  generateUniquePeopleId,
} from "../people/identity.js";
import { mergeMetadataFields } from "../metadata/merge.js";
import type { MetadataPolicyService } from "../metadata/policy.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
const ids = s.comicSeriesIdentifiers;
export function identityPredicate(item: Candidate) {
  return or(
    ...Object.entries(item.identifiers).map(([key, value]) =>
      and(eq(ids.provider, key), eq(ids.identifier, value)),
    ),
  );
}
export async function resolveSeries(tx: Tx, item: Candidate) {
  for (const key of Object.entries(item.identifiers)
    .map((pair) => pair.join(":"))
    .sort())
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${key},0))`,
    );
  const matches = await tx
    .selectDistinct({ id: ids.seriesId })
    .from(ids)
    .where(identityPredicate(item));
  if (matches.length > 1)
    throw new ConflictError("Conflicting series identifiers");
  return matches[0]?.id;
}
export async function attachEvidence(
  tx: Tx,
  id: string,
  seriesId: string | null,
  item: Candidate,
) {
  if (seriesId) {
    const existing = await resolveSeries(tx, item);
    if (existing && existing !== seriesId)
      throw new ConflictError("Series already identified");
    for (const [provider, identifier] of Object.entries(item.identifiers)) {
      const other = await tx.query.comicSeriesIdentifiers.findFirst({
        where: and(eq(ids.seriesId, seriesId), eq(ids.provider, provider)),
      });
      if (other && other.identifier !== identifier)
        throw new ConflictError("Conflicting publication run");
      await tx
        .insert(ids)
        .values({ provider, identifier, seriesId })
        .onConflictDoNothing();
    }
  }
  const provenance = { source: item.provider, url: item.url };
  for (const credit of [...item.credits].sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (!credit.name || !credit.role) continue;
    const name = credit.name.trim(),
      normalized = name.toLowerCase();
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"creator:" + normalized},0))`,
    );
    const known = credit.id
      ? await tx.query.personProviderIdentifiers.findFirst({
          where: and(
            eq(s.personProviderIdentifiers.provider, item.provider),
            eq(s.personProviderIdentifiers.identifier, credit.id),
          ),
        })
      : null;
    let peopleId = known?.peopleId;
    if (!peopleId) {
      const matches = await tx
        .select({ id: s.people.id })
        .from(s.people)
        .where(
          and(
            eq(s.people.entityType, "person"),
            sql`lower(trim(${s.people.name}))=${normalized}`,
          ),
        )
        .limit(2);
      if (matches.length > 1) continue;
      peopleId = matches[0]?.id;
      if (
        peopleId &&
        credit.id &&
        (await tx.query.personProviderIdentifiers.findFirst({
          where: and(
            eq(s.personProviderIdentifiers.peopleId, peopleId),
            eq(s.personProviderIdentifiers.provider, item.provider),
          ),
        }))
      )
        continue;
      if (!peopleId) {
        peopleId = await generateUniquePeopleId(tx);
        const slug = await allocatePeopleCanonicalSlug(tx, name);
        await tx
          .insert(s.people)
          .values({
            id: peopleId,
            name,
            sortName: name,
            slug: slug ?? "creator-" + peopleId,
          });
      }
      if (credit.id)
        await tx
          .insert(s.personProviderIdentifiers)
          .values({
            id: randomUUID(),
            peopleId,
            provider: item.provider,
            identifier: credit.id,
            provenance,
          });
    }
    await tx
      .insert(s.personCredits)
      .values({
        id: randomUUID(),
        peopleId,
        targetType: "comic",
        targetId: id,
        role: credit.role.toLowerCase(),
        creditProvenance: provenance,
      })
      .onConflictDoNothing();
  }
  for (const name of new Set(item.genres.filter(Boolean)))
    await tx
      .insert(s.comicGenres)
      .values({ comicId: id, name })
      .onConflictDoNothing();
  for (const name of new Set(item.tags.filter(Boolean)))
    await tx
      .insert(s.comicMetadataTags)
      .values({ comicId: id, name, tagType: "tag", provenance: item.provider })
      .onConflictDoNothing();
}
export async function enrich(
  db: Database,
  policy: MetadataPolicyService,
  id: string,
  item: Candidate,
) {
  const priorities = await policy.getFieldPriorities("comics"),
    matchingRules = await policy.getMatchingRules("comics");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(s.comics)
      .where(eq(s.comics.id, id))
      .for("update");
    if (!row) throw new ConflictError("Publication missing");
    if (
      item.number &&
      row.issueNumberText &&
      item.number !== row.issueNumberText
    )
      throw new ConflictError("Issue numbers differ");
    await attachEvidence(tx, id, row.seriesId, item);
    const evidence = row.providerEvidence ?? {
      manual: [],
      selected: {},
      sources: {},
    };
    const sources = { ...evidence.sources, [item.provider]: item };
    const payloads = new Map<string, Record<string, unknown>>();
    for (const [key, value] of Object.entries(sources))
      payloads.set(key, {
        ...value,
        title: value.number ? value.title : undefined,
        publicationDate: value.number ? value.date : undefined,
      });
    if (row.comicInfoJson)
      payloads.set("embedded.comicinfo", row.comicInfoJson);
    const fields = [
      "title",
      "description",
      "publisher",
      "language",
      "publicationDate",
    ] as const;
    const current = {
      title: row.title,
      description: row.description,
      publisher: row.publisher,
      language: row.language,
      publicationDate: row.releaseDate,
    };
    const protectedFields = await tx
      .select({ field: s.fieldOverrides.field })
      .from(s.fieldOverrides)
      .where(
        and(
          eq(s.fieldOverrides.subjectType, "comic"),
          eq(s.fieldOverrides.subjectId, id),
        ),
      );
    const result = mergeMetadataFields({
      matchingRules,
      existingValues: current,
      overriddenFields: new Set([
        ...protectedFields.map((row) => row.field),
        ...evidence.manual,
        ...fields.filter((f) => current[f] && !evidence.selected[f]),
      ]),
      sourcePayloads: payloads,
      fieldPolicies: new Map(
        fields.map((f) => [
          f,
          [...new Set([...(priorities.get(f) ?? []), ...payloads.keys()])],
        ]),
      ),
    });
    const updates: Partial<typeof s.comics.$inferInsert> = {};
    for (const field of fields) {
      const value = result.values[field];
      if (typeof value !== "string" || !value) continue;
      if (field === "publicationDate") updates.releaseDate = value;
      else updates[field] = value;
      if (field === "title") updates.sortTitle = value;
      evidence.selected[field] = result.provenance[field]!;
    }
    await tx
      .update(s.comics)
      .set({
        ...updates,
        updatedAt: new Date(),
        providerEvidence: { ...evidence, sources },
      })
      .where(eq(s.comics.id, id));
  });
}

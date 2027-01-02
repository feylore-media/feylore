import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";

export type TaxonomyKind = "genre" | "tag" | "mood" | "theme";
export type TaxonomyProvenance = "provider" | "user" | "embedded" | "imported";

export interface SubjectCountryInput {
  countryCode: string;
  countryName: string;
  provenance?: TaxonomyProvenance;
  sourceProvider?: string | null;
}

export interface SubjectTermInput {
  kind: TaxonomyKind;
  name: string;
  provenance?: TaxonomyProvenance;
  sourceProvider?: string | null;
}

/**
 * Shared subject taxonomy & geographic origin service.
 * Reuses `metadata_vocabulary_terms` and preserves user overrides (`provenance = 'user'`)
 * so provider/embedded metadata updates never overwrite user corrections.
 */
export class SubjectTaxonomyService {
  constructor(private readonly db: Database) {}

  async setSubjectCountries(
    subjectType: string,
    subjectId: string,
    countries: SubjectCountryInput[],
    options: { replaceNonUser?: boolean } = {},
  ): Promise<void> {
    const existing = await this.db
      .select()
      .from(schema.subjectCountries)
      .where(
        and(
          eq(schema.subjectCountries.subjectType, subjectType),
          eq(schema.subjectCountries.subjectId, subjectId),
        ),
      );
    const userCodes = new Set(
      existing
        .filter((r) => r.provenance === "user")
        .map((r) => r.countryCode.toUpperCase()),
    );

    if (options.replaceNonUser) {
      const incomingNonUser = countries.some(
        (c) => (c.provenance ?? "provider") !== "user",
      );
      if (incomingNonUser || countries.length === 0) {
        for (const row of existing) {
          if (row.provenance !== "user") {
            await this.db
              .delete(schema.subjectCountries)
              .where(eq(schema.subjectCountries.id, row.id));
          }
        }
      }
    }

    for (const entry of countries) {
      const code = entry.countryCode.trim().toUpperCase();
      const name = entry.countryName.trim();
      if (!code || !name) continue;
      const prov = entry.provenance ?? "provider";
      if (prov !== "user" && userCodes.has(code)) continue;

      await this.db
        .insert(schema.subjectCountries)
        .values({
          id: generateId(),
          subjectType,
          subjectId,
          countryCode: code,
          countryName: name,
          provenance: prov,
          sourceProvider: entry.sourceProvider ?? null,
        })
        .onConflictDoUpdate({
          target: [
            schema.subjectCountries.subjectType,
            schema.subjectCountries.subjectId,
            schema.subjectCountries.countryCode,
          ],
          set: {
            countryName: name,
            provenance: prov,
            sourceProvider: entry.sourceProvider ?? null,
          },
        });
    }
  }

  async addSubjectTerms(
    subjectType: string,
    subjectId: string,
    terms: SubjectTermInput[],
    options: { replaceKindForNonUser?: TaxonomyKind } = {},
  ): Promise<void> {
    const existing = await this.db
      .select({
        id: schema.subjectTaxonomyTerms.id,
        termId: schema.subjectTaxonomyTerms.termId,
        kind: schema.subjectTaxonomyTerms.kind,
        provenance: schema.subjectTaxonomyTerms.provenance,
      })
      .from(schema.subjectTaxonomyTerms)
      .where(
        and(
          eq(schema.subjectTaxonomyTerms.subjectType, subjectType),
          eq(schema.subjectTaxonomyTerms.subjectId, subjectId),
        ),
      );
    const userTermIds = new Set(
      existing.filter((r) => r.provenance === "user").map((r) => r.termId),
    );

    if (options.replaceKindForNonUser) {
      for (const row of existing) {
        if (
          row.kind === options.replaceKindForNonUser &&
          row.provenance !== "user"
        ) {
          await this.db
            .delete(schema.subjectTaxonomyTerms)
            .where(eq(schema.subjectTaxonomyTerms.id, row.id));
        }
      }
    }

    for (const item of terms) {
      const name = item.name.trim();
      if (!name) continue;
      const normalized = name.toLowerCase();
      const slug = normalized
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      if (!slug) continue;

      let vocab = await this.db.query.metadataVocabularyTerms.findFirst({
        where: and(
          eq(schema.metadataVocabularyTerms.kind, item.kind),
          eq(schema.metadataVocabularyTerms.normalizedName, normalized),
        ),
      });
      if (!vocab) {
        const termId = generateId();
        await this.db
          .insert(schema.metadataVocabularyTerms)
          .values({
            id: termId,
            kind: item.kind,
            name,
            normalizedName: normalized,
            slug,
            mediaTypes: [],
            enabled: true,
          })
          .onConflictDoNothing();
        vocab = await this.db.query.metadataVocabularyTerms.findFirst({
          where: and(
            eq(schema.metadataVocabularyTerms.kind, item.kind),
            eq(schema.metadataVocabularyTerms.normalizedName, normalized),
          ),
        });
      }
      if (!vocab) continue;

      const prov = item.provenance ?? "provider";
      if (prov !== "user" && userTermIds.has(vocab.id)) continue;

      await this.db
        .insert(schema.subjectTaxonomyTerms)
        .values({
          id: generateId(),
          subjectType,
          subjectId,
          termId: vocab.id,
          kind: item.kind,
          provenance: prov,
          sourceProvider: item.sourceProvider ?? null,
        })
        .onConflictDoUpdate({
          target: [
            schema.subjectTaxonomyTerms.subjectType,
            schema.subjectTaxonomyTerms.subjectId,
            schema.subjectTaxonomyTerms.termId,
          ],
          set: {
            provenance: prov,
            sourceProvider: item.sourceProvider ?? null,
          },
        });
    }
  }

  async getSubjectTaxonomyBatch(subjectIds: string[]): Promise<{
    countries: Map<string, string[]>;
    countryCodes: Map<string, string[]>;
    moods: Map<string, string[]>;
    themes: Map<string, string[]>;
    genres: Map<string, string[]>;
  }> {
    const countries = new Map<string, string[]>();
    const countryCodes = new Map<string, string[]>();
    const moods = new Map<string, string[]>();
    const themes = new Map<string, string[]>();
    const genres = new Map<string, string[]>();
    if (subjectIds.length === 0) {
      return { countries, countryCodes, moods, themes, genres };
    }

    const pushUnique = (map: Map<string, string[]>, k: string, v: string) => {
      const list = map.get(k) ?? [];
      if (!list.includes(v)) list.push(v);
      map.set(k, list);
    };

    const [countryRows, termRows] = await Promise.all([
      this.db
        .select()
        .from(schema.subjectCountries)
        .where(inArray(schema.subjectCountries.subjectId, subjectIds)),
      this.db
        .select({
          subjectType: schema.subjectTaxonomyTerms.subjectType,
          subjectId: schema.subjectTaxonomyTerms.subjectId,
          kind: schema.subjectTaxonomyTerms.kind,
          name: schema.metadataVocabularyTerms.name,
        })
        .from(schema.subjectTaxonomyTerms)
        .innerJoin(
          schema.metadataVocabularyTerms,
          eq(
            schema.subjectTaxonomyTerms.termId,
            schema.metadataVocabularyTerms.id,
          ),
        )
        .where(inArray(schema.subjectTaxonomyTerms.subjectId, subjectIds)),
    ]);

    for (const row of countryRows) {
      const key = `${row.subjectType}:${row.subjectId}`;
      pushUnique(countries, key, row.countryName);
      pushUnique(countryCodes, key, row.countryCode);
    }

    for (const row of termRows) {
      const key = `${row.subjectType}:${row.subjectId}`;
      if (row.kind === "mood") pushUnique(moods, key, row.name);
      else if (row.kind === "theme") pushUnique(themes, key, row.name);
      else if (row.kind === "genre") pushUnique(genres, key, row.name);
    }

    return { countries, countryCodes, moods, themes, genres };
  }
}

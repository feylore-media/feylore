import { describe, it, expect } from "vitest";
import {
  PathTraversalError,
  StorageReadOnlyError,
} from "../src/shared/errors.js";
import {
  resolveSafePath,
  normalizeRelativePath,
} from "../src/server/security/paths.js";
import { StorageAdapter } from "../src/server/modules/storage/adapter.js";
import { MetadataProviderRegistry } from "../src/server/modules/metadata/registry.js";
import { METADATA_PROVIDER_CONTRACT } from "../src/shared/metadata-contract/index.js";
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  ROLE_NAMES,
} from "../src/shared/permissions.js";
import {
  inferFormatFromPath,
  titleFromPath,
  SUBJECT_TYPES,
} from "../src/shared/subject.js";
import {
  createShelfSchema,
  shelfItemRefSchema,
  shelfItemsPageQuerySchema,
  updateShelfSchema,
} from "../src/shared/shelves.js";
import { shelfMembershipExpressionSchema } from "../src/shared/shelf-expression.js";
import { profileDisplayNameSchema } from "../src/shared/profile.js";
import { validateShelfExpressionForScope } from "../src/shared/shelf-rule-fields.js";
import {
  buildCandidateValuesCtes,
  compileLibraryFilter,
} from "../src/server/modules/shelves/filter-compiler.js";

describe("Unified Shelf filter contract", () => {
  it("compiles nested expressions and parameterized relative dates", () => {
    const values: unknown[] = [];
    const parameter = (value: unknown, cast?: string) => {
      values.push(value);
      return `$${values.length}${cast ? `::${cast}` : ""}`;
    };
    const expression = {
      type: "group" as const,
      operator: "and" as const,
      children: [
        {
          type: "rule" as const,
          field: "title",
          operator: "contains" as const,
          value: "harbor",
        },
        {
          type: "rule" as const,
          field: "addedAt",
          operator: "gte" as const,
          value: {
            type: "relative" as const,
            amount: 3,
            unit: "month" as const,
          },
        },
      ],
    };
    const sql = compileLibraryFilter(expression, "books", parameter);
    expect(sql).toContain(" AND ");
    expect(sql).toContain("interval '1 month'");
    expect(values).toContain("harbor");
    expect(values).toContain(3);
  });

  it("rejects unsupported domain filters and malformed relative dates", () => {
    expect(
      validateShelfExpressionForScope(
        {
          type: "rule",
          field: "creator",
          operator: "contains",
          value: "A",
        },
        "movies",
      ),
    ).toEqual([]);
    expect(
      validateShelfExpressionForScope(
        {
          type: "rule",
          field: "availability",
          operator: "eq",
          value: "accessible-digital",
        },
        "movies",
      ).join(" "),
    ).toContain("not supported for movies");
    expect(
      shelfMembershipExpressionSchema.safeParse({
        type: "rule",
        field: "addedAt",
        operator: "gte",
        value: { type: "relative", amount: -1, unit: "day" },
      }).success,
    ).toBe(false);
  });

  it("compiles stable Book Series and Movie Collection identity predicates", () => {
    const values: unknown[] = [];
    const parameter = (value: unknown, cast?: string) => {
      values.push(value);
      return `$${values.length}${cast ? `::${cast}` : ""}`;
    };
    const seriesSql = compileLibraryFilter(
      {
        type: "rule",
        field: "bookSeriesId",
        operator: "eq",
        value: "123e4567-e89b-42d3-a456-426614174000",
      },
      "books",
      parameter,
    );
    const collectionSql = compileLibraryFilter(
      {
        type: "rule",
        field: "movieCollectionId",
        operator: "eq",
        value: "abc123",
      },
      "movies",
      parameter,
    );
    expect(seriesSql).toContain("candidate.book_series_ids @> ARRAY[");
    expect(collectionSql).toContain("candidate.movie_collection_ids @> ARRAY[");
    expect(values).toEqual([
      ["book"],
      ["book"],
      "123e4567-e89b-42d3-a456-426614174000",
      ["movie"],
      ["movie"],
      "abc123",
    ]);
    expect(
      validateShelfExpressionForScope(
        {
          type: "rule",
          field: "movieCollectionId",
          operator: "eq",
          value: "abc123",
        },
        "books",
      ),
    ).not.toEqual([]);
  });

  it("keeps Shelf predicates scoped and physical-rule parameters contiguous", () => {
    const values: unknown[] = [];
    const parameter = (value: unknown, cast?: string) => {
      values.push(value);
      return `$${values.length}${cast ? `::${cast}` : ""}`;
    };
    const sql = compileLibraryFilter(
      {
        type: "rule",
        field: "signed",
        operator: "eq",
        value: true,
      },
      "books",
      parameter,
    );
    expect(sql).toContain("candidate.subject_type = ANY($1::text[])");
    expect(sql).toContain("candidate.subject_type = ANY($2::text[])");
    expect(sql).toContain("= $3::boolean");
    expect(values).toEqual([
      ["book"],
      ["book", "comic", "audiobook", "album", "movie", "show"],
      true,
    ]);
  });

  it("projects physical ownership and reader progress for saved availability and Continue rules", () => {
    const ctes = buildCandidateValuesCtes("$1", new Set(["availability"]));
    expect(ctes).toContain("AS physical_owned");
    expect(ctes).toContain("library_memberships digital_membership");
    const progressCtes = buildCandidateValuesCtes("$1", new Set(["status"]));
    expect(progressCtes).toContain("FROM representation_progress reading");
    expect(progressCtes).toContain("reading.work_type='book'");
  });

  it("compiles Comics shelf candidates and completion from direct or full collected coverage", () => {
    const ctes = buildCandidateValuesCtes(
      "$1",
      new Set(["status", "title", "creator", "genre", "collection"]),
    );
    expect(ctes).toContain("LEFT JOIN comics comic");
    expect(ctes).toContain("comic_people.names");
    expect(ctes).toContain("comic_genres.names");
    expect(ctes).toContain("entry.coverage_type='full'");
    expect(ctes).toContain("consumption_occurrences occurrence");
    expect(ctes).toContain("comic_collection_entries entry");
  });
});

describe("Profile display name validation", () => {
  it("trims valid names and rejects blank or oversized values", () => {
    expect(profileDisplayNameSchema.parse("  Allie  ")).toBe("Allie");
    expect(profileDisplayNameSchema.safeParse("   ").success).toBe(false);
    expect(profileDisplayNameSchema.safeParse("a".repeat(101)).success).toBe(
      false,
    );
  });
});

describe("Shelf presentation kind", () => {
  it("defaults new shelves to the standard presentation", () => {
    expect(createShelfSchema.parse({ name: "Reading list" }).kind).toBe(
      "basic",
    );
  });

  it("accepts Universe conversion and rejects unknown kinds", () => {
    expect(updateShelfSchema.parse({ kind: "universe" }).kind).toBe("universe");
    expect(updateShelfSchema.safeParse({ kind: "franchise" }).success).toBe(
      false,
    );
  });
});

describe("Shelf public contract", () => {
  it("accepts optional descriptions and validates subject identities", () => {
    expect(
      createShelfSchema.parse({
        name: "Reading list",
        description: "A short shelf description",
      }).description,
    ).toBe("A short shelf description");
    expect(
      updateShelfSchema.parse({ description: null }).description,
    ).toBeNull();
    expect(
      shelfItemRefSchema.safeParse({
        subjectType: "arbitrary-table",
        subjectId: "secret-id",
      }).success,
    ).toBe(false);
  });

  it("bounds the Shelf item page contract", () => {
    expect(
      shelfItemsPageQuerySchema.parse({ limit: "50", cursor: "100" }),
    ).toEqual({
      limit: 50,
      cursor: "100",
    });
    expect(shelfItemsPageQuerySchema.safeParse({ limit: "1000" }).success).toBe(
      false,
    );
    expect(shelfItemsPageQuerySchema.safeParse({ cursor: "-1" }).success).toBe(
      false,
    );
  });
});

describe("Path security", () => {
  it("rejects path traversal in normalizeRelativePath", () => {
    expect(() => normalizeRelativePath("../etc/passwd")).toThrow(
      PathTraversalError,
    );
    expect(() => normalizeRelativePath("foo/../../bar")).toThrow(
      PathTraversalError,
    );
  });

  it("resolves paths within root", async () => {
    const root = process.cwd();
    const resolved = await resolveSafePath(root, "subdir/file.txt");
    expect(resolved.startsWith(root)).toBe(true);
  });
});

describe("Storage read-only", () => {
  it("read-only adapter rejects writes", () => {
    const adapter = new StorageAdapter({
      id: "1",
      name: "RO",
      kind: "read_only",
      rootPath: process.cwd(),
    });
    expect(() => adapter.assertWritable()).toThrow(StorageReadOnlyError);
  });
});

describe("Metadata provider registry", () => {
  it("does not invoke unregistered providers", async () => {
    const registry = new MetadataProviderRegistry();
    const results = await registry.fetchFromEnabled(["missing"], {});
    expect(results).toHaveLength(0);
  });

  it("invokes registered enabled providers only", async () => {
    const registry = new MetadataProviderRegistry();
    registry.register({
      key: "test",
      contractVersion: METADATA_PROVIDER_CONTRACT,
      provider: {
        key: "test",
        plugin: {
          version: "1.0.0",
          upstreamId: "test",
          lookupMethods: ["search"],
        },
        contractVersion: METADATA_PROVIDER_CONTRACT,
        descriptor: {
          id: "test",
          name: "Test",
          mediaModules: ["books"],
          sourceType: "local",
          fields: ["title"],
          implemented: true,
        },
        async fetch() {
          return { payload: { ok: true } };
        },
      },
    });
    const results = await registry.fetchFromEnabled(["test"], {});
    expect(results).toHaveLength(1);
  });
});

describe("Permission model", () => {
  it("defines four default roles with permission unions", () => {
    expect(Object.keys(ROLE_PERMISSIONS)).toEqual(
      expect.arrayContaining([
        ROLE_NAMES.ADMIN,
        ROLE_NAMES.CURATOR,
        ROLE_NAMES.MEMBER,
        ROLE_NAMES.KID,
      ]),
    );
    expect(ROLE_PERMISSIONS[ROLE_NAMES.ADMIN]).toContain(
      PERMISSIONS.USERS_READ,
    );
    expect(ROLE_PERMISSIONS[ROLE_NAMES.MEMBER]).not.toContain(
      PERMISSIONS.USERS_READ,
    );
    expect(ROLE_PERMISSIONS[ROLE_NAMES.KID]).not.toContain(
      PERMISSIONS.SHELF_PUBLISH,
    );
    expect(ROLE_PERMISSIONS[ROLE_NAMES.MEMBER]).toContain(
      PERMISSIONS.BOOKS_READ,
    );
  });
});

describe("Subject and representation helpers", () => {
  it("infers format from file path", () => {
    expect(inferFormatFromPath("books/novel.epub")).toBe("epub");
    expect(inferFormatFromPath("docs/guide.PDF")).toBe("pdf");
    expect(inferFormatFromPath("unknown.xyz")).toBe("other");
  });

  it("derives title from path", () => {
    expect(titleFromPath("books/my-great-novel.epub")).toBe("my great novel");
  });

  it("includes WEM and application subject types", () => {
    expect(SUBJECT_TYPES).toContain("book");
    expect(SUBJECT_TYPES).toContain("expression");
    expect(SUBJECT_TYPES).toContain("manifestation");
    expect(SUBJECT_TYPES).toContain("representation");
  });
});

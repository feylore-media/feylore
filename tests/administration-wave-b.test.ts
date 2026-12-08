import { beforeAll, afterAll, afterEach, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { redactMetadataDiagnostic } from "../src/server/modules/metadata/diagnostics.js";
import { metadataProviderFixture } from "./helpers/metadata-provider-fixture.js";
import {
  MEDIA_MODULE_IDS,
  type MediaModuleId,
} from "../src/shared/media-modules.js";
import type { CanonicalFieldId } from "../src/shared/metadata-fields.js";
import { mergeMetadataFields } from "../src/server/modules/metadata/merge.js";
import type { MetadataMatchingRules } from "../src/shared/metadata-settings.js";
let test: IngestTestContext;
let previousMatching: unknown;
let previousPriorities: Awaited<
  ReturnType<IngestTestContext["ctx"]["metadataPolicy"]["getFieldPolicyTiers"]>
>;
beforeAll(async () => {
  test = await createIngestTestContext(`wave-b-${randomUUID()}@test.local`);
  previousMatching = (
    await test.pool.query(
      "SELECT rules FROM metadata_matching_rules WHERE media_module='books'",
    )
  ).rows[0]?.rules;
  previousPriorities =
    await test.ctx.metadataPolicy.getFieldPolicyTiers("books");
  await test.ctx.metadataPolicy.setFieldPriorities(
    "books",
    ["title", "subtitle", "description", "genres", "pageCount"].map(
      (fieldId) => ({
        fieldId: fieldId as
          "title" | "subtitle" | "description" | "genres" | "pageCount",
        providerSourceOrder: ["open-library"],
      }),
    ),
  );
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  if (test) {
    if (previousMatching)
      await test.pool.query(
        "UPDATE metadata_matching_rules SET rules=$1 WHERE media_module='books'",
        [previousMatching],
      );
    else
      await test.pool.query(
        "DELETE FROM metadata_matching_rules WHERE media_module='books'",
      );
    if (previousPriorities)
      await test.ctx.metadataPolicy.setFieldPriorities(
        "books",
        [...previousPriorities].map(([fieldId, policy]) => ({
          fieldId,
          providerSourceOrder: policy.providerSourceOrder,
        })),
      );
    await destroyIngestTestContext(test);
  }
});
function request(
  url: string,
  method: "GET" | "POST" | "PATCH" | "PUT" = "GET",
  payload?: unknown,
) {
  return test.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: {
      cookie: test.cookie,
      ...(payload === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
}
it("keeps all metadata modules independently editable and restores field inheritance on reload", async () => {
  type Settings = {
    moduleId: MediaModuleId;
    matchingRules: MetadataMatchingRules;
    fieldPriorities: {
      fieldId: CanonicalFieldId;
      providerSourceOrder: string[];
    }[];
  };
  const initial: Settings[] = (await request("/metadata/settings")).json().data
    .modules;
  expect(initial.map((module) => module.moduleId).sort()).toEqual(
    [...MEDIA_MODULE_IDS].sort(),
  );
  for (const module of initial) {
    const original = (
      await test.pool.query(
        "SELECT rules FROM metadata_matching_rules WHERE media_module=$1",
        [module.moduleId],
      )
    ).rows[0]?.rules;
    const field = module.fieldPriorities[0]!;
    const sourceField =
      module.fieldPriorities.find(
        (row) => row.providerSourceOrder.length > 1,
      ) ?? field;
    const order = [...sourceField.providerSourceOrder].reverse();
    try {
      expect(
        (
          await request(
            `/metadata/settings/${module.moduleId}/priorities`,
            "PATCH",
            {
              priorities: [
                { fieldId: sourceField.fieldId, providerSourceOrder: order },
              ],
            },
          )
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await request(
            `/metadata/settings/${module.moduleId}/matching`,
            "PATCH",
            {
              strategy: "consensus",
              fieldStrategies: { [field.fieldId]: "priority" },
            },
          )
        ).statusCode,
      ).toBe(200);
      let settings: Settings[] = (await request("/metadata/settings")).json()
        .data.modules;
      let saved = settings.find((row) => row.moduleId === module.moduleId)!;
      expect(
        saved.fieldPriorities.find((row) => row.fieldId === sourceField.fieldId)
          ?.providerSourceOrder,
      ).toEqual(order);
      expect(saved.matchingRules.fieldStrategies?.[field.fieldId]).toBe(
        "priority",
      );
      const resolve = (rules: MetadataMatchingRules) =>
        mergeMetadataFields({
          fieldPolicies: new Map([[field.fieldId, ["a", "b"]]]),
          sourcePayloads: new Map([
            ["a", { [field.fieldId]: "First" }],
            ["b", { [field.fieldId]: "Existing" }],
          ]),
          existingValues: { [field.fieldId]: "Existing" },
          overriddenFields: new Set(),
          matchingRules: rules,
        }).selectedValues[field.fieldId];
      expect(resolve(saved.matchingRules)).toBe("First");
      expect(
        (
          await request(
            `/metadata/settings/${module.moduleId}/matching`,
            "PATCH",
            { fieldStrategies: {} },
          )
        ).statusCode,
      ).toBe(200);
      settings = (await request("/metadata/settings")).json().data.modules;
      saved = settings.find((row) => row.moduleId === module.moduleId)!;
      expect(saved.matchingRules.fieldStrategies).toEqual({});
      expect(resolve(saved.matchingRules)).toBe("Existing");
      for (const other of settings.filter(
        (row) => row.moduleId !== module.moduleId,
      ))
        expect(other.matchingRules).toEqual(
          initial.find((row) => row.moduleId === other.moduleId)!.matchingRules,
        );
    } finally {
      await test.ctx.metadataPolicy.setFieldPriorities(module.moduleId, [
        {
          fieldId: sourceField.fieldId,
          providerSourceOrder: sourceField.providerSourceOrder,
        },
      ]);
      if (original)
        await test.pool.query(
          "UPDATE metadata_matching_rules SET rules=$2 WHERE media_module=$1",
          [module.moduleId, original],
        );
      else
        await test.pool.query(
          "DELETE FROM metadata_matching_rules WHERE media_module=$1",
          [module.moduleId],
        );
    }
  }
});
it("saves field-specific strategies, weights and independent update policies and rejects incompatible rules", async () => {
  const rules = {
    strategy: "weighted",
    providerWeights: { "open-library": 2 },
    fieldProviderWeights: { title: { "open-library": 3 } },
    fieldStrategies: { genres: "union" },
    updatePolicy: "fill-missing",
    fieldUpdatePolicies: { description: "preserve" },
    preserveArtwork: true,
  };
  const saved = await request(
    "/metadata/settings/books/matching",
    "PATCH",
    rules,
  );
  expect(saved.statusCode, saved.body).toBe(200);
  const settings = (await request("/metadata/settings"))
    .json()
    .data.modules.find((m: { moduleId: string }) => m.moduleId === "books");
  expect(settings.matchingRules).toMatchObject(rules);
  for (const invalid of [
    { fieldStrategies: { title: "union" } },
    { providerWeights: { musicbrainz: 2 } },
    { fieldProviderWeights: { title: { "embedded.filename": 4 } } },
  ])
    expect(
      (await request("/metadata/settings/books/matching", "PATCH", invalid))
        .statusCode,
    ).toBe(422);
  expect(
    (
      await request("/metadata/settings/books/matching", "PATCH", {
        providerWeights: { "open-library": -1 },
      })
    ).statusCode,
  ).toBe(400);
});
it("previews stored evidence without remote requests, canonical writes or vocabulary suggestion writes", async () => {
  const id = await test.ctx.books.createBook({ title: "Existing title" });
  const book = await test.ctx.books.getBook(id);
  await test.ctx.libraryMembership.add(test.userId, "book", id);
  await test.ctx.metadata.setOverride({
    subjectType: "book",
    subjectId: id,
    field: "subtitle",
    value: null,
    userId: test.userId,
  });
  await test.ctx.metadata.storeRecord({
    providerKey: "open-library",
    subjectType: "book",
    subjectId: id,
    payload: {
      title: "Provider title",
      subtitle: "Must not replace clear",
      genres: [`Unknown-${randomUUID()}`],
      apiToken: "private-token",
      $provider: { upstreamId: "openlibrary.org" },
    },
  });
  const canonicalGenre = `Canonical ${randomUUID()}`;
  const genreAlias = `Alias ${randomUUID()}`;
  const genreId = await test.ctx.metadataFormatting.createTerm({
    kind: "genre",
    name: canonicalGenre,
  });
  await test.ctx.metadataFormatting.setAliases(genreId, [genreAlias]);
  await test.ctx.metadata.storeRecord({
    providerKey: "embedded.epub.opf",
    subjectType: "book",
    subjectId: id,
    payload: { subjects: [genreAlias], language: "eng" },
  });
  const remote = vi.spyOn(test.ctx.metadata, "collectCandidates");
  const before = await test.pool.query(
    "SELECT (SELECT count(*) FROM metadata_records)::int records,(SELECT count(*) FROM metadata_formatting_suggestions)::int suggestions",
  );
  const preview = await request("/metadata/reconciliation/preview", "POST", {
    subjectRef: book.slug,
  });
  expect(preview.statusCode, preview.body).toBe(200);
  expect(preview.body).not.toContain("private-token");
  const data = preview.json().data;
  expect(data.preview.normalized["embedded.epub.opf"].genres).toEqual([
    canonicalGenre,
  ]);
  expect(data.raw["embedded.epub.opf"].subjects).toEqual([genreAlias]);
  expect(data.preview.protectedFields).toContain("subtitle");
  expect(data.preview.existing.subtitle).toBeNull();
  expect(data.values.subtitle).toBeUndefined();
  expect(data.selectedValues.title).toBe("Provider title");
  expect(data.values.title).toBeUndefined();
  expect(data.remoteRequests).toBe(false);
  expect(data.writes).toBe(false);
  expect(remote).not.toHaveBeenCalled();
  expect((await test.ctx.books.getBook(id)).title).toBe("Existing title");
  const after = await test.pool.query(
    "SELECT (SELECT count(*) FROM metadata_records)::int records,(SELECT count(*) FROM metadata_formatting_suggestions)::int suggestions",
  );
  expect(after.rows).toEqual(before.rows);
  const privateId = await test.ctx.books.createBook({
    title: `Private ${randomUUID()}`,
  });
  const privateBook = await test.ctx.books.getBook(privateId);
  expect(
    (
      await request("/metadata/reconciliation/preview", "POST", {
        subjectRef: privateBook.slug,
      })
    ).statusCode,
  ).toBe(403);
});
it("keeps explicit provider comparisons budgeted and local-only, and enforces the selected edition", async () => {
  const id = await test.ctx.books.createBook({
    title: `Edition ${randomUUID()}`,
  });
  const book = await test.ctx.books.getBook(id);
  await test.ctx.libraryMembership.add(test.userId, "book", id);
  await test.pool.query(
    "UPDATE creative_work_manifestations SET external_id='9780140328721',external_id_type='isbn13' WHERE expression_id IN (SELECT id FROM creative_work_expressions WHERE work_id=$1 AND work_type='book')",
    [id],
  );
  await test.ctx.metadata.storeRecord({
    providerKey: "open-library",
    subjectType: "book",
    subjectId: id,
    payload: {
      title: "Related work",
      isbn13: "9780451524935",
      pageCount: 999,
      $provider: { upstreamId: "openlibrary.org" },
    },
  });
  const enrichment = test.ctx.metadata.enrichment!;
  const before = await enrichment.settings();
  try {
    await enrichment.configure({
      ...before,
      modules: {
        ...before.modules,
        books: { ...before.modules.books, mode: "local-only" },
      },
    });
    const candidates = vi
      .spyOn(test.ctx.metadata, "collectCandidates")
      .mockResolvedValue([
        { providerKey: "open-library", outcome: "no-match" },
      ]);
    const response = await request("/metadata/reconciliation/preview", "POST", {
      subjectRef: book.slug,
      remoteComparison: true,
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(candidates).toHaveBeenCalledWith(
      "books",
      expect.objectContaining({
        retrievalPolicy: "local-only",
        priority: "interactive",
        userId: test.userId,
        hints: expect.objectContaining({ isbn13: "9780140328721" }),
      }),
    );
    expect(response.json().data.values.pageCount).toBeUndefined();
    expect(response.json().data.candidates.pageCount).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "open-library",
          status: "incompatible-edition",
        }),
      ]),
    );
    expect((await test.ctx.books.getBook(id)).title).toBe(book.title);
  } finally {
    await enrichment.configure(before);
  }
});
it("preserves aliases after rejected conflicting replacement and supports safe leaf merging", async () => {
  const formatting = test.ctx.metadataFormatting;
  const suffix = randomUUID();
  const source = await formatting.createTerm({
    kind: "genre",
    name: `Source ${suffix}`,
  });
  const target = await formatting.createTerm({
    kind: "genre",
    name: `Target ${suffix}`,
  });
  await formatting.setAliases(source, [`Original ${suffix}`]);
  await formatting.setAliases(target, [`Reserved ${suffix}`]);
  await expect(
    formatting.setAliases(source, [`Reserved ${suffix}`]),
  ).rejects.toThrow();
  expect((await formatting.termImpact(source)).term?.aliases).toEqual([
    `Original ${suffix}`,
  ]);
  expect(
    (await request(`/metadata/formatting/terms/${source}/impact`)).statusCode,
  ).toBe(200);
  expect(
    (
      await request(`/metadata/formatting/terms/${source}/merge`, "POST", {
        targetId: target,
      })
    ).statusCode,
  ).toBe(200);
  expect(
    await formatting.resolveGenres(
      [`Source ${suffix}`, `Original ${suffix}`],
      undefined,
      true,
    ),
  ).toEqual([`Target ${suffix}`]);
  const child = await formatting.createTerm({
    kind: "genre",
    name: `Child ${suffix}`,
    parentId: target,
  });
  await expect(formatting.mergeTerm(target, child)).rejects.toThrow();
});
it("uses each existing media service and library access boundary for non-book previews", async () => {
  const title = `Preview ${randomUUID()}`;
  const audiobook = await test.ctx.audiobooks.createAudiobook({ title });
  const album = await test.ctx.music.createAlbum({ title });
  const movie = await test.ctx.movies.createMovie({ title });
  const subjects = [
    {
      subjectType: "audiobook",
      id: audiobook,
      slug: (await test.ctx.audiobooks.getAudiobook(audiobook)).slug,
    },
    {
      subjectType: "album",
      id: album,
      slug: (await test.ctx.music.getAlbum(album)).slug,
    },
    {
      subjectType: "movie",
      id: movie,
      slug: (await test.ctx.movies.getMovie(movie)).slug,
    },
  ];
  for (const subject of subjects) {
    expect(
      (
        await request("/metadata/reconciliation/preview", "POST", {
          subjectType: subject.subjectType,
          subjectRef: subject.slug,
        })
      ).statusCode,
    ).toBe(403);
    await test.ctx.libraryMembership.add(
      test.userId,
      subject.subjectType,
      subject.id,
    );
    const response = await request("/metadata/reconciliation/preview", "POST", {
      subjectType: subject.subjectType,
      subjectRef: subject.slug,
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().data.preview.existing.title).toBe(title);
    expect(response.json().data.remoteRequests).toBe(false);
  }
});
it("exposes measured cache usage without credentials and rejects ineligible dataset retries", async () => {
  const provider = metadataProviderFixture(`wave-b-${randomUUID()}`);
  test.ctx.metadataRegistry.register({
    key: provider.key,
    contractVersion: provider.contractVersion,
    provider,
  });
  const response = await request(
    `/metadata/providers/${provider.key}/infrastructure`,
  );
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json().data.usage).toMatchObject({
    cache: [],
    requests: [],
    hitRate: null,
  });
  const missing = await request(
    `/metadata/datasets/${randomUUID()}/retry`,
    "POST",
  );
  expect(missing.statusCode).toBe(404);
  const unauthenticated = await test.app.inject({
    method: "POST",
    url: "/api/v1/metadata/reconciliation/preview",
    payload: { subjectRef: "missing" },
  });
  expect(unauthenticated.statusCode).toBe(401);
  expect(
    redactMetadataDiagnostic(
      {
        password: "hidden",
        url: "https://user:pass@example.org/image?token=hidden",
        nested: ["credential-value"],
      },
      ["credential-value"],
    ),
  ).toEqual({
    password: "[redacted]",
    url: "https://example.org/image",
    nested: ["[redacted]"],
  });
});

it("reports required credential presence and provider-specific rating capabilities without returning secrets", async () => {
  const provider = metadataProviderFixture(`credentials-${randomUUID()}`);
  provider.descriptor.configSchema = [
    { key: "apiKey", label: "API key", type: "secret", required: true },
  ];
  provider.descriptor.providerFields = [
    { key: "fixture.rating", label: "External rating", kind: "rating" },
  ];
  test.ctx.metadataRegistry.register({
    key: provider.key,
    contractVersion: provider.contractVersion,
    provider,
  });
  await test.ctx.metadata.upsertProvider({
    key: provider.key,
    contractVersion: provider.contractVersion,
    configEncrypted: test.ctx.metadata.encryptProviderConfig({
      region: "test",
    }),
  });
  let response = await request("/metadata/providers");
  expect(
    response.json().data.find((p: { key: string }) => p.key === provider.key),
  ).toMatchObject({
    configured: false,
    availabilityStatus: "configuration_required",
    ratings: true,
  });
  const secret = `private-${randomUUID()}`;
  expect(
    (
      await request(`/metadata/providers/${provider.key}`, "PATCH", {
        config: { apiKey: secret },
        enabled: true,
      })
    ).statusCode,
  ).toBe(200);
  response = await request("/metadata/providers");
  expect(
    response.json().data.find((p: { key: string }) => p.key === provider.key),
  ).toMatchObject({
    configured: true,
    enabled: true,
    ratings: true,
    upstreamId: provider.plugin.upstreamId,
  });
  expect(response.body).not.toContain(secret);
});

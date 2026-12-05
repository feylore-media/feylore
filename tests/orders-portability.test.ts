import { describe, expect, it } from "vitest";
import { createOrderSchema, type OrderDetail } from "../src/shared/orders.js";
import {
  formatPlainTextOrder,
  parsePlainTextOrder,
} from "../src/shared/orders-text.js";
import {
  parsePortableOrderYaml,
  portableDocumentToCreateInput,
  serializePortableOrder,
} from "../src/server/modules/orders/portability.js";

const portableYaml = `schema_version: 1
kind: media_order
id: percy-jackson-reading-order
name: Percy Jackson Reading Order
type: publication
source:
  name: Feylore community
  url: https://example.test/orders/percy
continuity: Riordanverse
entries:
  - id: lightning-thief
    title: The Lightning Thief
    domain: book
    creator: Rick Riordan
    release_year: 2005
    identifiers:
      - provider: isbn
        value: "9780786856299"
    note: Start here
    optional: false
    alternatives:
      - title: The Lightning Thief audiobook
        domain: audiobook
        creator: Rick Riordan
        release_year: 2005
        identifiers: []
    group:
      id: olympians
      name: The Olympians
      mode: sequential
`;

describe("portable Orders", () => {
  it("round-trips the versioned YAML shape without local resolution data", () => {
    const document = parsePortableOrderYaml(portableYaml);
    const detail: OrderDetail = {
      order: {
        id: "local-order-id",
        portableId: document.id,
        ownerUserId: "local-owner-id",
        name: document.name,
        description: null,
        type: document.type,
        source: document.source ?? null,
        continuity: document.continuity ?? null,
        currentRevision: 1,
        archivedAt: null,
        canEdit: true,
        createdAt: "2025-01-01T00:00:00.000Z",
        updatedAt: "2025-01-01T00:00:00.000Z",
      },
      revision: {
        id: "local-revision-id",
        orderId: "local-order-id",
        number: 1,
        name: document.name,
        description: null,
        type: document.type,
        source: document.source ?? null,
        continuity: document.continuity ?? null,
        createdByUserId: "local-owner-id",
        createdAt: "2025-01-01T00:00:00.000Z",
      },
      entries: [
        {
          id: document.entries[0]!.id,
          title: document.entries[0]!.title,
          domain: document.entries[0]!.domain,
          creator: document.entries[0]!.creator,
          releaseYear: document.entries[0]!.release_year,
          identifiers: document.entries[0]!.identifiers,
          note: document.entries[0]!.note,
          optional: document.entries[0]!.optional,
          alternatives: document.entries[0]!.alternatives.map(
            ({ release_year: releaseYear, ...alternative }) => ({
              ...alternative,
              releaseYear,
            }),
          ),
          group: document.entries[0]!.group,
          position: 0,
          resolution: {
            state: "resolved",
            subjectType: "book",
            subjectId: "local-book-id",
          },
        },
      ],
      associations: [],
      editors: [],
    };

    const exported = serializePortableOrder(detail);
    expect(exported).toContain("release_year: 2005");
    expect(exported).not.toContain("local-order-id");
    expect(exported).not.toContain("local-book-id");
    expect(exported).not.toContain("subjectId");
    expect(parsePortableOrderYaml(exported)).toEqual(document);
  });

  it("maps portable fields to the application create contract", () => {
    const document = parsePortableOrderYaml(portableYaml);
    const input = createOrderSchema.parse(
      portableDocumentToCreateInput(document, {
        shelfId: "7d35bb19-e684-40d0-986d-0ab47db81e1a",
      }),
    );
    expect(input.portableId).toBe(document.id);
    expect(input.entries[0]).toMatchObject({
      id: "lightning-thief",
      releaseYear: 2005,
      alternatives: [
        { title: "The Lightning Thief audiobook", releaseYear: 2005 },
      ],
    });
  });

  it("rejects malformed, duplicate-entry, aliased, and multi-document YAML", () => {
    expect(() => parsePortableOrderYaml("entries: [")).toThrow();
    expect(() =>
      parsePortableOrderYaml(
        portableYaml.replace(
          "      mode: sequential",
          `      mode: sequential
  - id: lightning-thief
    title: Another work`,
        ),
      ),
    ).toThrow(/unique/i);
    expect(() =>
      parsePortableOrderYaml(
        portableYaml
          .replace("entries:\n", "entries: &items\n")
          .replace("  - id: lightning-thief", "  - id: lightning-thief") +
          "\n---\n" +
          portableYaml,
      ),
    ).toThrow(/exactly one document/i);
    expect(() =>
      parsePortableOrderYaml(
        portableYaml
          .replace("entries:\n  - id:", "entries: &entries\n  - id:")
          .replace("  - id: lightning-thief", "  - id: lightning-thief") +
          "\nalias: *entries",
      ),
    ).toThrow();
  });
});

describe("plain-text Order editing", () => {
  it("accepts numbered and bulleted references with optional disambiguation", () => {
    const text = `1. The Lightning Thief | Book | 2005
- The Sea of Monsters
* The Titan's Curse`;
    const parsed = parsePlainTextOrder(text);
    expect(parsed.issues).toEqual([]);
    expect(
      parsed.entries.map(({ title, domain, releaseYear }) => ({
        title,
        domain,
        releaseYear,
      })),
    ).toEqual([
      { title: "The Lightning Thief", domain: "book", releaseYear: 2005 },
      {
        title: "The Sea of Monsters",
        domain: undefined,
        releaseYear: undefined,
      },
      { title: "The Titan's Curse", domain: undefined, releaseYear: undefined },
    ]);
    expect(formatPlainTextOrder(parsed.entries)).toBe(
      "The Lightning Thief | Book | 2005\nThe Sea of Monsters\nThe Titan's Curse",
    );
  });

  it("reports invalid domains and malformed disambiguation by line", () => {
    const parsed = parsePlainTextOrder(
      "The Lightning Thief | Imaginary | 2005\nThe Sea of Monsters | Book | 20",
    );
    expect(parsed.entries).toEqual([]);
    expect(parsed.issues).toEqual([
      { line: 1, message: "Unknown media domain: Imaginary" },
      { line: 2, message: "Release year must be a four-digit year" },
    ]);
  });

  it("preserves TV season and episode disambiguation", () => {
    const text = "Percy Jackson and the Olympians | TV | S01E01";
    const parsed = parsePlainTextOrder(text);
    expect(parsed.issues).toEqual([]);
    expect(parsed.entries[0]).toMatchObject({
      domain: "tv_episode",
      seasonNumber: 1,
      episodeNumber: 1,
    });
    expect(formatPlainTextOrder(parsed.entries)).toBe(text);
  });
});

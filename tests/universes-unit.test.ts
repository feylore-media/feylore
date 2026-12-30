import { describe, expect, it } from "vitest";
import {
  makePortableSlug,
  parsePortableUniverseYaml,
  serializePortableUniverse,
} from "../src/server/modules/universes/portability.js";
import { buildImageQuerySuggestions } from "../src/server/modules/images/discovery.js";
import { portableOrderEntrySchema } from "../src/shared/orders.js";

describe("Universes portability and image discovery unit checks", () => {
  it("round-trips a valid Universe YAML v1 document deterministically", () => {
    const yaml = serializePortableUniverse({
      schema_version: 1,
      kind: "universe",
      id: "riordanverse",
      name: "The Riordanverse",
      tagline: "Greek, Roman, Egyptian, and Norse mythology",
      appearance: {
        accent_color: "#73988D",
        hero_style: "cinematic",
        default_tab: "overview",
      },
      maps: [
        {
          name: "Camp Half-Blood",
          type: "regional",
          region: "Long Island",
        },
      ],
      resources: [
        {
          name: "Official Website",
          type: "official",
          url: "https://rickriordan.com/",
        },
      ],
      orders: [
        {
          schema_version: 1,
          kind: "media_order",
          id: "pjo-original",
          name: "Original Series",
          type: "recommended",
          entries: [
            {
              id: "pjo-1",
              title: "The Lightning Thief",
              domain: "book",
              optional: false,
              identifiers: [],
              alternatives: [],
              segment: {
                kind: "chapters",
                label: "Chapters 1–5",
                start: "1",
                end: "5",
              },
            },
          ],
        },
      ],
    });

    const parsed = parsePortableUniverseYaml(yaml);
    expect(parsed.id).toBe("riordanverse");
    expect(parsed.orders?.[0]?.entries[0]?.segment?.label).toBe("Chapters 1–5");
    expect(serializePortableUniverse(parsed)).toBe(yaml);
  });

  it("rejects unsafe or malformed Universe YAML (aliases, multi-doc, unknown keys, oversized)", () => {
    expect(() =>
      parsePortableUniverseYaml("schema_version: 1\n---\nschema_version: 1"),
    ).toThrow(/exactly one document/i);

    expect(() =>
      parsePortableUniverseYaml(
        "schema_version: 1\nkind: universe\nid: test\nname: &a Test\ntagline: *a\n",
      ),
    ).toThrow();

    expect(() =>
      parsePortableUniverseYaml(
        "schema_version: 1\nkind: universe\nid: test\nname: Test\nsecret_token: leak\n",
      ),
    ).toThrow();

    expect(() => parsePortableUniverseYaml("a".repeat(1_000_005))).toThrow(
      /1 MB/i,
    );
  });

  it("builds purpose-specific image discovery query suggestions and valid portable slugs", () => {
    expect(
      buildImageQuerySuggestions("Throne of Glass", "universe_map"),
    ).toContain("Throne of Glass world map");
    expect(
      buildImageQuerySuggestions("Star Wars", "universe_emblem"),
    ).toContain("Star Wars emblem");
    expect(makePortableSlug("Throne of Glass — Erilea!")).toBe(
      "throne-of-glass-erilea",
    );
  });

  it("validates tandem/segment Order entries cleanly", () => {
    const entry = portableOrderEntrySchema.parse({
      id: "eos-1",
      title: "Empire of Storms",
      domain: "book",
      group: { id: "tandem", name: "Tandem Read", mode: "parallel" },
      segment: {
        kind: "chapters",
        label: "Chapters 1–5",
        start: "1",
        end: "5",
      },
    });
    expect(entry.group?.mode).toBe("parallel");
    expect(entry.segment?.kind).toBe("chapters");
  });
});

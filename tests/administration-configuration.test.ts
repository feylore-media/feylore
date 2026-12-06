import { describe, expect, it } from "vitest";
import {
  ingestionProfilesDocumentSchema,
  selectIngestionProfile,
} from "../src/shared/ingestion-profiles";
import {
  DEFAULT_INSTANCE_PRESETS,
  instancePresetsDocumentSchema,
} from "../src/shared/instance-presets";
import {
  DEFAULT_RESOURCE_POLICY,
  resourcePolicySchema,
} from "../src/shared/resource-policy";
import { ADMIN_NAV_GROUPS } from "../src/shared/admin-sections";

const profile = (id: string, priority: number, formats = ["epub"]) => ({
  id,
  version: 1,
  name: id,
  enabled: true,
  priority,
  formats,
  modules: ["books"] as const,
  mountIds: [],
  overrides: { metadataProcessingEnabled: false },
});

describe("administration configuration contracts", () => {
  it("keeps all 35 administration destinations in the approved eight groups", () => {
    expect(ADMIN_NAV_GROUPS.map((group) => group.id)).toEqual([
      "overview",
      "library",
      "ingestion",
      "metadata",
      "operations",
      "extensions",
      "access",
      "system",
    ]);
    expect(ADMIN_NAV_GROUPS.flatMap((group) => group.items)).toHaveLength(35);
  });

  it("selects a matching profile by priority and stable ID, then respects mount eligibility", () => {
    const profiles = ingestionProfilesDocumentSchema.parse({
      schemaVersion: 1,
      revision: 0,
      profiles: [
        profile("z-last", 10),
        profile("a-first", 10),
        profile("highest", 20, ["pdf"]),
      ],
    }).profiles;
    expect(selectIngestionProfile(profiles, "books", "epub")?.id).toBe(
      "a-first",
    );
    expect(selectIngestionProfile(profiles, "books", "pdf")?.id).toBe(
      "highest",
    );
    expect(selectIngestionProfile(profiles, "music", "epub")).toBeNull();
    const assigned = [
      { ...profiles[0]!, mountIds: ["00000000-0000-4000-8000-000000000001"] },
    ];
    expect(selectIngestionProfile(assigned, "books", "epub")).toBeNull();
    expect(
      selectIngestionProfile(
        assigned,
        "books",
        "epub",
        assigned[0]!.mountIds[0],
      )?.id,
    ).toBe("z-last");
  });

  it("rejects invalid resource limits and provides six editable versioned presets", () => {
    expect(
      resourcePolicySchema.parse(DEFAULT_RESOURCE_POLICY).classes[
        "publication-conversion"
      ],
    ).toBe(1);
    expect(
      resourcePolicySchema.safeParse({
        ...DEFAULT_RESOURCE_POLICY,
        globalConcurrency: 0,
      }).success,
    ).toBe(false);
    expect(
      instancePresetsDocumentSchema
        .parse(DEFAULT_INSTANCE_PRESETS)
        .presets.map((preset) => preset.id),
    ).toEqual([
      "low-resource",
      "balanced",
      "high-performance",
      "large-library-migration",
      "external-library",
      "offline-operation",
    ]);
  });
});

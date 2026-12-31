import { describe, expect, it } from "vitest";
import {
  DEFAULT_INSTANCE_PRESETS,
  instancePresetsDocumentSchema,
} from "../src/shared/instance-presets";
import {
  DEFAULT_RESOURCE_POLICY,
  resourcePolicySchema,
} from "../src/shared/resource-policy";
import { ADMIN_NAV_GROUPS } from "../src/shared/admin-sections";
import {
  DEFAULT_INTAKE_PRESETS,
  intakePresetSchema,
} from "../src/shared/intake";

describe("administration configuration contracts", () => {
  it("keeps streamlined administration destinations in seven focused groups without legacy pipeline stages", () => {
    expect(ADMIN_NAV_GROUPS.map((group) => group.id)).toEqual([
      "overview",
      "library",
      "metadata",
      "operations",
      "extensions",
      "access",
      "system",
    ]);
    const ids = ADMIN_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id));
    expect(ids).toContain("processing");
    expect(ids).not.toContain("pipeline");
    expect(ids).not.toContain("importPolicies");
    expect(ids).not.toContain("stage01");
  });

  it("validates built-in lightweight intake presets", () => {
    for (const preset of DEFAULT_INTAKE_PRESETS) {
      expect(intakePresetSchema.parse(preset).builtIn).toBe(true);
    }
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

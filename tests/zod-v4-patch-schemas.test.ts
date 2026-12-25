import { describe, expect, it } from "vitest";
import { applicationGeneralUpdateSchema } from "../src/shared/application-config.js";
import { goalUpdateSchema } from "../src/shared/goals.js";
import { updateWatchRootSchema } from "../src/shared/intake.js";
import {
  updateMatchingRulesSchema,
  providerConfigPatchSchema,
} from "../src/shared/metadata-settings.js";
import { updateMetadataFormattingSettingsSchema } from "../src/shared/metadata-formatting.js";

describe("Zod v4 patch schemas", () => {
  it("does not apply creation defaults to omitted patch fields", () => {
    expect(
      applicationGeneralUpdateSchema.parse({ displayName: "My Library" }),
    ).toEqual({ displayName: "My Library" });
    expect(goalUpdateSchema.parse({ title: "My goal" })).toEqual({
      title: "My goal",
    });
    expect(
      updateWatchRootSchema.parse({ mode: "scan" }),
    ).toEqual({
      mode: "scan",
    });
    expect(updateMatchingRulesSchema.parse({})).toEqual({});
    expect(updateMetadataFormattingSettingsSchema.parse({})).toEqual({});
  });

  it("keeps optional provider configs open and omits absent config", () => {
    expect(providerConfigPatchSchema.parse({})).toEqual({});
    expect(
      providerConfigPatchSchema.parse({
        config: {
          endpoint: "https://provider.test",
          options: { enabled: true },
        },
      }),
    ).toEqual({
      config: { endpoint: "https://provider.test", options: { enabled: true } },
    });
  });
});

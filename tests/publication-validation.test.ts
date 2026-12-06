import { expect, it, vi } from "vitest";
import { z } from "zod";
import { CapabilityRegistry } from "../src/server/modules/ingest/capability-registry.js";
import { validatePublication } from "../src/server/modules/ingest/publication-validation.js";
import { PUBLICATION_VALIDATION_CONTRACT } from "../src/shared/publication-validation.js";

function setup() {
  const registry = new CapabilityRegistry();
  const runs = ["test.first", "test.second"].map((id) => {
    const execute = vi.fn(async () => ({
      contract: PUBLICATION_VALIDATION_CONTRACT,
      outcome: "valid",
      valid: true,
      validator: { id, version: "1" },
      summary: { errors: 0, fatals: 0, warnings: 0, infos: 0 },
      messages: [],
      truncated: false,
      durationMs: 1,
      peakRssBytes: 1,
    }));
    registry.register({
      descriptor: {
        pluginId: id,
        id,
        implementationVersion: "1",
        contractVersion: 1,
        stage: "conversion",
        operation: "publication-conformance",
        modules: ["books"],
        formats: ["epub"],
        targets: ["epub-3.3"],
        positions: ["primary"],
        dependencies: [],
        incompatibilities: [],
        permissions: [],
        resource: "publication-conversion",
        cancellation: "cooperative",
        available: true,
        configuration: {},
      },
      input: z.unknown(),
      output: z.unknown(),
      configuration: z.object({}),
      execute,
    });
    return execute;
  });
  return { registry, runs };
}
const input = {
  file: "/owned/input.epub",
  workspace: "/owned",
  purpose: "manual" as const,
};
it("selects one registered primary validator without invoking another implementation", async () => {
  const { registry, runs } = setup();
  expect(
    await validatePublication(registry, input, new AbortController().signal, {
      implementation: "test.second",
    }),
  ).toMatchObject({ valid: true, validator: { id: "test.second" } });
  expect(runs[0]).not.toHaveBeenCalled();
  expect(runs[1]).toHaveBeenCalledOnce();
});
it("reports unavailable and failed validators without accepting an unvalidated publication", async () => {
  const { registry, runs } = setup();
  expect(
    await validatePublication(registry, input, new AbortController().signal),
  ).toMatchObject({ outcome: "unavailable", valid: false });
  runs[0]!.mockRejectedValueOnce(new Error("Internal tool failure"));
  expect(
    await validatePublication(registry, input, new AbortController().signal, {
      implementation: "test.first",
    }),
  ).toMatchObject({
    outcome: "failed",
    valid: false,
    reason: "validator_execution_failed",
  });
  expect(runs[1]).not.toHaveBeenCalled();
});

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { INGESTION_STAGES } from "../src/shared/ingestion-capabilities.js";
import { createBundledCapabilities } from "../src/server/modules/ingest/bundled-capabilities.js";
import {
  CapabilityRegistry,
  type Capability,
} from "../src/server/modules/ingest/capability-registry.js";

const descriptor = {
  pluginId: "test.plugin",
  id: "test.primary",
  implementationVersion: "1",
  contractVersion: 1 as const,
  stage: "extraction" as const,
  operation: "test",
  modules: ["books"],
  formats: ["epub"],
  positions: ["primary" as const],
  dependencies: [],
  incompatibilities: [],
  permissions: [],
  resource: "library",
  cancellation: "cooperative" as const,
  available: true,
  configuration: {},
};
const capability: Capability = {
  descriptor,
  input: z.number(),
  output: z.number(),
  configuration: z.object({}),
  async execute(input) {
    return (input as number) + 1;
  },
};

describe("ingestion capabilities", () => {
  it("executes a replacement and ordered hooks with validated outputs", async () => {
    const registry = new CapabilityRegistry();
    registry.register(capability);
    registry.register({
      ...capability,
      descriptor: { ...descriptor, id: "test.before", positions: ["before"] },
    });
    registry.register({
      ...capability,
      descriptor: {
        ...descriptor,
        id: "test.after",
        positions: ["after"],
        dependencies: ["test.primary"],
      },
    });
    const selection = {
      module: "books",
      format: "epub",
      operation: "test",
      before: ["test.before"],
      primary: "test.primary",
      after: ["test.after"],
    };
    expect(
      (await registry.execute(selection, 1, new AbortController().signal)).map(
        (result) => result.value,
      ),
    ).toEqual([2, 3, 4]);
    expect(() => registry.register(capability)).toThrow();
    expect(() => registry.resolve({ ...selection, format: "pdf" })).toThrow();
    expect(INGESTION_STAGES).toHaveLength(10);
  });

  it("rejects incompatible input/output hook contracts before execution", () => {
    const registry = new CapabilityRegistry();
    registry.register(capability);
    registry.register({
      ...capability,
      descriptor: {
        ...descriptor,
        id: "test.incompatible",
        positions: ["after"],
      },
      input: z.object({ required: z.string() }),
    });
    expect(() =>
      registry.resolve({
        module: "books",
        format: "epub",
        operation: "test",
        before: [],
        primary: "test.primary",
        after: ["test.incompatible"],
      }),
    ).toThrow("input/output contract");
  });
  it("executes bundled OPF parsing and naming", async () => {
    const registry = createBundledCapabilities();
    const signal = new AbortController().signal;
    const opf = await registry.execute(
      {
        module: "books",
        format: "epub",
        operation: "opf-metadata",
        before: [],
        primary: "feylore.epub.opf",
        after: [],
      },
      {
        xml: '<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Test</dc:title></metadata></package>',
        directory: "",
      },
      signal,
    );
    expect(opf[0]?.value).toMatchObject({ title: "Test" });
    const naming = await registry.execute(
      {
        module: "books",
        format: "epub",
        operation: "destination-name",
        before: [],
        primary: "feylore.naming.templates",
        after: [],
      },
      {
        pathTemplate: "",
        titleTemplate: "{Title}",
        metadata: { title: "Test" },
        moduleId: "books",
        extension: "epub",
        renameFiles: true,
        originalFilename: "source.epub",
      },
      signal,
    );
    expect(naming[0]?.value).toEqual({ relativePath: "Test.epub" });
  });

  it("rejects output after cancellation during a capability", async () => {
    const registry = new CapabilityRegistry();
    const controller = new AbortController();
    registry.register({
      ...capability,
      async execute() {
        controller.abort();
        return 2;
      },
    });
    await expect(
      registry.execute(
        {
          module: "books",
          format: "epub",
          operation: "test",
          before: [],
          primary: "test.primary",
          after: [],
        },
        1,
        controller.signal,
      ),
    ).rejects.toThrow("cancelled");
  });
});

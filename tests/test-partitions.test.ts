import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import {
  apiIntegrationTestFiles,
  backendIntegrationTestFiles,
  discoverTestFiles,
  integrationTestFiles,
  optInTestDirectories,
  optInTestFiles,
  serverUnitTestFiles,
  unitTestFiles,
  webUnitTestFiles,
} from "./partitions.js";

describe("test partitions", () => {
  const discovered = discoverTestFiles();
  const web = webUnitTestFiles();
  const server = [...serverUnitTestFiles];
  const unit = unitTestFiles();
  const backend = [...backendIntegrationTestFiles];
  const api = apiIntegrationTestFiles();
  const integration = integrationTestFiles();
  const optInPrefixes = optInTestDirectories.map((d) => `${d.directory}/`);
  const optInFiles = new Set<string>(optInTestFiles);

  function isOptIn(file: string): boolean {
    return (
      optInFiles.has(file) ||
      optInPrefixes.some((prefix) => file.startsWith(prefix))
    );
  }

  it("lists only existing files in explicit partitions", () => {
    for (const file of [...server, ...backend]) {
      expect(existsSync(file), `missing listed file: ${file}`).toBe(true);
    }
  });

  it("derives the web partition from tests/web/", () => {
    expect(web.length).toBeGreaterThan(0);
    for (const file of web) {
      expect(file.startsWith("tests/web/")).toBe(true);
      expect(existsSync(file), `missing web unit file: ${file}`).toBe(true);
    }
  });

  it("assigns every discovered test to exactly one partition or opt-in directory", () => {
    const owners = new Map<string, string[]>();

    const claim = (partition: string, files: string[]) => {
      for (const file of files) {
        const list = owners.get(file) ?? [];
        list.push(partition);
        owners.set(file, list);
      }
    };

    claim("web-unit", web);
    claim("server-unit", server);
    claim("backend-integration", backend);
    claim("api-integration", api);

    for (const file of discovered) {
      if (isOptIn(file)) {
        expect(
          owners.has(file),
          `opt-in file must not appear in a CI partition: ${file}`,
        ).toBe(false);
        continue;
      }

      const claimed = owners.get(file) ?? [];
      expect(
        claimed,
        `unassigned or multi-assigned test file: ${file}`,
      ).toHaveLength(1);
    }
  });

  it("does not overlap unit and integration partitions", () => {
    const unitSet = new Set(unit);
    for (const file of integration) {
      expect(
        unitSet.has(file),
        `integration file also listed as unit: ${file}`,
      ).toBe(false);
    }
  });

  it("keeps combined unit selection as the web ∪ server union", () => {
    expect(unit).toEqual([...web, ...server].sort());
  });

  it("keeps combined integration selection as the backend ∪ api union", () => {
    expect(integration).toEqual([...backend, ...api].sort());
  });

  it("documents acceptance as an opt-in directory", () => {
    expect(optInTestDirectories.map((d) => d.directory)).toContain(
      "tests/acceptance",
    );
    const acceptance = discovered.filter((file) =>
      file.startsWith("tests/acceptance/"),
    );
    expect(acceptance.length).toBeGreaterThan(0);
    for (const file of acceptance) {
      expect(unit.includes(file)).toBe(false);
      expect(integration.includes(file)).toBe(false);
    }
  });

  it("keeps ingestion-workload opt-in and out of Backend CI", () => {
    expect(optInTestFiles).toContain("tests/ingestion-workload.test.ts");
    expect(backend).not.toContain("tests/ingestion-workload.test.ts");
    expect(api).not.toContain("tests/ingestion-workload.test.ts");
    expect(integration).not.toContain("tests/ingestion-workload.test.ts");
  });
});

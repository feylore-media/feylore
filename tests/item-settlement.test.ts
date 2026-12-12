import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Documents and guards the settlement contract:
 * status=completed means execution finished, not successful publication.
 * Terminal states must settle status so replenish cannot recreate work.
 */
describe("ingest item settlement contract", () => {
  it("item-service settles status when terminalState is set", () => {
    const path = fileURLToPath(
      new URL("../src/server/modules/ingest/item-service.ts", import.meta.url),
    );
    const source = readFileSync(path, "utf8");
    expect(source).toMatch(/status=completed means execution finished/);
    expect(source).toMatch(/settlesExecution/);
    expect(source).toMatch(/patch\.status \?\? "completed"/);
  });

  it("pipeline authorization settlement sets status completed", () => {
    const path = fileURLToPath(
      new URL("../src/server/modules/ingest/pipeline.ts", import.meta.url),
    );
    const source = readFileSync(path, "utf8");
    expect(source).toMatch(/Archive destination authorization revoked/);
    expect(source).toMatch(/throw new ForbiddenError\(\s*"Archive destination/);
    expect(source).toMatch(/status:\s*"completed"/);
  });
});

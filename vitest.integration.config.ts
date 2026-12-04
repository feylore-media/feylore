import base from "./vitest.config.js";
import { readdirSync } from "node:fs";
import { unitTestFiles } from "./tests/unit-files.js";

const unitFiles = new Set<string>(unitTestFiles);
const integrationTestFiles = readdirSync("tests")
  .filter((file) => file.endsWith(".test.ts"))
  .map((file) => `tests/${file}`)
  .filter((file) => !unitFiles.has(file));

export default {
  ...base,
  test: {
    ...base.test,
    name: "integration",
    include: integrationTestFiles,
    globalSetup: ["./tests/helpers/require-test-database.ts"],
  },
};

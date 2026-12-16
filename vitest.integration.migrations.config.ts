import base from "./vitest.config.js";
import { migrationIntegrationTestFiles } from "./tests/partitions.js";

export default {
  ...base,
  test: {
    ...base.test,
    name: "integration-migrations",
    include: [...migrationIntegrationTestFiles],
    globalSetup: ["./tests/helpers/require-test-database.ts"],
  },
};

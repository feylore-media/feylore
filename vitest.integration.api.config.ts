import base from "./vitest.config.js";
import { apiIntegrationTestFiles } from "./tests/partitions.js";

export default {
  ...base,
  test: {
    ...base.test,
    name: "integration-api",
    include: apiIntegrationTestFiles(),
    globalSetup: ["./tests/helpers/require-test-database.ts"],
  },
};

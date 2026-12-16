import base from "./vitest.config.js";
import { coreIntegrationTestFiles } from "./tests/partitions.js";

export default {
  ...base,
  test: {
    ...base.test,
    name: "integration-core",
    include: coreIntegrationTestFiles(),
    globalSetup: ["./tests/helpers/require-test-database.ts"],
  },
};

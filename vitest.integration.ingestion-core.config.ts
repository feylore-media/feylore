import base from "./vitest.config.js";
import { ingestionCoreIntegrationTestFiles } from "./tests/partitions.js";

export default {
  ...base,
  test: {
    ...base.test,
    name: "integration-ingestion-core",
    include: [...ingestionCoreIntegrationTestFiles],
    globalSetup: ["./tests/helpers/require-test-database.ts"],
  },
};

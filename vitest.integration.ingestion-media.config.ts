import base from "./vitest.config.js";
import { ingestionMediaIntegrationTestFiles } from "./tests/partitions.js";

export default {
  ...base,
  test: {
    ...base.test,
    name: "integration-ingestion-media",
    include: [...ingestionMediaIntegrationTestFiles],
    globalSetup: ["./tests/helpers/require-test-database.ts"],
  },
};

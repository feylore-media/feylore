import base from "./vitest.config.js";
import { mediaIntegrationTestFiles } from "./tests/partitions.js";

export default {
  ...base,
  test: {
    ...base.test,
    name: "integration-media",
    include: [...mediaIntegrationTestFiles],
    globalSetup: ["./tests/helpers/require-test-database.ts"],
  },
};

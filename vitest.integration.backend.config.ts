import base from "./vitest.config.js";
import { backendIntegrationTestFiles } from "./tests/partitions.js";

export default {
  ...base,
  test: {
    ...base.test,
    name: "integration-backend",
    include: [...backendIntegrationTestFiles],
    globalSetup: ["./tests/helpers/require-test-database.ts"],
  },
};

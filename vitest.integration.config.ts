import base from "./vitest.config.js";
import { integrationTestFiles } from "./tests/partitions.js";

export default {
  ...base,
  test: {
    ...base.test,
    name: "integration",
    include: integrationTestFiles(),
    globalSetup: ["./tests/helpers/require-test-database.ts"],
  },
};

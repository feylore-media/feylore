import base from "./vitest.config.js";
import { productionTimingRecoveryTestFiles } from "./tests/partitions.js";

export default {
  ...base,
  test: {
    ...base.test,
    name: "integration-recovery",
    include: [...productionTimingRecoveryTestFiles],
    globalSetup: ["./tests/helpers/require-test-database.ts"],
  },
};

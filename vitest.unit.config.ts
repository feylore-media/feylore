import base from "./vitest.config.js";
import { unitTestFiles } from "./tests/partitions.js";

export default {
  ...base,
  test: {
    ...base.test,
    name: "unit",
    globalSetup: [],
    setupFiles: [],
    include: unitTestFiles(),
  },
};

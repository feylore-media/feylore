import base from "./vitest.config.js";
import { webUnitTestFiles } from "./tests/partitions.js";

export default {
  ...base,
  test: {
    ...base.test,
    name: "unit-web",
    globalSetup: [],
    setupFiles: [],
    include: webUnitTestFiles(),
  },
};

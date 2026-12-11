import base from "./vitest.config.js";
import { serverUnitTestFiles } from "./tests/partitions.js";

export default {
  ...base,
  test: {
    ...base.test,
    name: "unit-server",
    globalSetup: [],
    setupFiles: [],
    include: [...serverUnitTestFiles],
  },
};

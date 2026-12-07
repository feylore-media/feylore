import fs from "node:fs/promises";
import { it } from "vitest";
import { setTimeout as delay } from "node:timers/promises";
import { createIngestTestContext } from "../helpers/ingest-setup.js";
import { preview } from "vite";
it.runIf(process.env.FEYLORE_CTC_BROWSER === "true")(
  "serves isolated administration for browser acceptance",
  async () => {
    const test = await createIngestTestContext("ctc-browser@test.local", false);
    await test.app.listen({ host: "0.0.0.0", port: 3000 });
    const vite = await preview({
      configFile: false,
      root: "/app",
      build: { outDir: "/app/dist/web" },
      preview: {
        host: "0.0.0.0",
        port: 5173,
        proxy: { "/api": "http://localhost:3000" },
      },
    });
    console.log("CTC browser acceptance ready");
    while (
      !(await fs.stat("/tmp/ctc-browser-done").then(
        () => true,
        () => false,
      ))
    )
      await delay(1000);
    vite.httpServer.close();
    await test.app.close();
  },
  3600000,
);

import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { it } from "vitest";
import { preview } from "vite";
import { createIngestTestContext } from "../helpers/ingest-setup.js";

it.runIf(process.env.FEYLORE_REPORT_BROWSER === "true")(
  "serves isolated ingestion report browser acceptance",
  async () => {
    const test = await createIngestTestContext(
        "report-browser@test.local",
        false,
      ),
      batch = randomUUID();
    await test.pool.query(
      "INSERT INTO ingestion_batches(id,owner_id,discovery_closed) VALUES($1,$2,true)",
      [batch, test.userId],
    );
    for (let n = 0; n < 53; n++) {
      const id = randomUUID();
      await test.pool.query(
        `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename,submitted_by_user_id,batch_id,status,execution_state,publication_state,enrichment_state,completed_at,policy_snapshot)
      VALUES($1::uuid,'upload',$1::text,'fixture.epub',$2,$3,$4,$5,'completed','settled','published',$6,now(),'{}')`,
        [
          id,
          test.ingestStorageId,
          `Report fixture ${n} - a representative publication title.epub`,
          test.userId,
          batch,
          n === 2 ? "pending" : "none",
        ],
      );
      await test.pool.query(
        `INSERT INTO ingestion_stage_attempts(id,item_id,operation_key,stage,implementation,implementation_version,contract_version,configuration_version,outcome,reason,checkpoint,finished_at)
      VALUES(gen_random_uuid(),$1,'conversion','conversion','test','1','1','1','skipped',$2,$3,now())`,
        [
          id,
          n === 0 ? "converter_unavailable" : "policy_disabled",
          n === 0 ? { result: { outcome: "fallback" } } : {},
        ],
      );
    }
    await test.app.listen({ host: "0.0.0.0", port: 3000 });
    const vite = await preview({
      configFile: false,
      root: process.cwd(),
      build: { outDir: "dist/web" },
      preview: {
        host: "0.0.0.0",
        port: 5173,
        proxy: { "/api": "http://localhost:3000" },
      },
    });
    console.log("Ingestion report browser fixture ready");
    try {
      while (
        !(await fs.stat("/tmp/ing18-browser-done").then(
          () => true,
          () => false,
        ))
      )
        await delay(1000);
    } finally {
      await new Promise<void>((resolve) =>
        vite.httpServer.close(() => resolve()),
      );
      await test.app.close();
      await fs.rm(test.ingestRoot, { recursive: true, force: true });
      await fs.rm(test.libraryRoot, { recursive: true, force: true });
    }
  },
  3600000,
);

import { build7z, buildRar } from "./fixtures/archives/build-archive.js";
import JSZip from "jszip";
import { IngestWatcher } from "../src/server/modules/ingest/watcher.js";
import { mediaCases, writeMediaSample } from "./helpers/media-samples.js";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";

let ctx: IngestTestContext;
let watcher: IngestWatcher;
beforeAll(async () => {
  ctx = await createIngestTestContext(
    "watched-" + randomUUID() + "@test.local",
    true,
  );
  watcher = new IngestWatcher(ctx.ctx.ingest, ctx.ctx.db, ctx.ctx.files);
});
afterAll(async () => {
  await watcher?.stop();
  if (ctx) await destroyIngestTestContext(ctx);
});

async function settled(id: string) {
  return vi.waitFor(
    async () => {
      const item = await ctx.ctx.ingest.items.getById(id);
      if (!item || (item.status !== "completed" && !item.terminalState))
        throw Error(item?.error ?? "Waiting for ingestion");
      return item;
    },
    { interval: 150, timeout: 25000 },
  );
}

it.each(
  mediaCases.flatMap((sample) =>
    ["watch", "zip", "rar", "7z"].map((mode, index) => ({
      ...sample,
      mode,
      variant: index + 1,
    })),
  ),
)(
  "publishes $mode $domain ($ext)",
  async ({ content, domain, workType, ext, mode, variant }) => {
    await ctx.pool.query(
      "UPDATE libraries SET content_type=$2,intended_domain=$3 WHERE id=$1",
      [ctx.libraryId, content, domain],
    );
    const title = "Watched " + randomUUID();
    let { full: file, bytes } = await writeMediaSample(
      ctx.ingestRoot,
      title,
      domain,
      ext,
      variant,
    );
    if (mode !== "watch") {
      const name = path.basename(file);
      const files = { [name]: bytes };
      await fs.unlink(file);
      file = path.join(path.dirname(file), title + "." + mode);
      if (mode === "zip") {
        const zip = new JSZip();
        zip.file(name, bytes);
        bytes = await zip.generateAsync({ type: "nodebuffer" });
      } else {
        bytes = mode === "rar" ? buildRar(files) : await build7z(files);
      }
      await fs.writeFile(file, bytes);
    }
    const arrival = await watcher.discover(file);
    expect(arrival).toBeTruthy();
    let item = await settled(arrival!.item.id);
    if (mode !== "watch") {
      expect(item.status, item.error ?? "").toBe("completed");
      const children = await ctx.pool.query(
        "SELECT id FROM ingest_items WHERE parent_item_id=$1",
        [item.id],
      );
      expect(children.rows).toHaveLength(1);
      item = await settled(children.rows[0].id);
    }
    expect(item, item.error ?? "").toMatchObject({
      publicationState: "published",
      workType,
    });
    expect(item.fileId).toBeTruthy();
    expect(
      await ctx.ctx.representations.findByFileId(item.fileId!),
    ).toHaveLength(1);
    expect(await fs.readFile(file)).toEqual(bytes);
  },
  60000,
);

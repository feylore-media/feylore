import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";

describe("independent media processing operations", () => {
  let ctx: IngestTestContext;
  let tempDir: string;

  beforeAll(async () => {
    ctx = await createIngestTestContext("media-proc@test.local", true);
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-proc-test-"));
  });

  afterAll(async () => {
    await destroyIngestTestContext(ctx);
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  it("supports dry-run preview and independent managed organization on already-registered media", async () => {
    const epub = await buildMinimalEpub({
      title: "Dune",
      authors: ["Frank Herbert"],
    });
    const file = path.join(tempDir, "dune-raw.epub");
    await fs.writeFile(file, epub);

    const reg = await ctx.ctx.intake.registerFile({
      userId: ctx.userId,
      libraryId: ctx.libraryId,
      sourceKind: "upload",
      localFullPath: file,
      originalFilename: "dune-raw.epub",
    });
    expect(reg.outcome).toBe("registered");

    const preview = await ctx.ctx.organization.organizeRepresentation({
      representationId: reg.representationId!,
      template: "{author}/{title}/{title}.{ext}",
      dryRun: true,
    });
    expect(preview.dryRun).toBe(true);
    expect(preview.moved).toBe(false);
    expect(preview.destinationPath).toBe("Frank Herbert/Dune/Dune.epub");

    const organized = await ctx.ctx.organization.organizeRepresentation({
      representationId: reg.representationId!,
      template: "{author}/{title}/{title}.{ext}",
      dryRun: false,
    });
    expect(organized.moved).toBe(true);
    expect(organized.destinationPath).toBe("Frank Herbert/Dune/Dune.epub");

    const fileRow = await ctx.ctx.files.getFile(reg.fileId!);
    expect(fileRow.relativePath).toBe("Frank Herbert/Dune/Dune.epub");
  });

  it("supports explicit pre-registration conversion hook when requested without forcing it by default", async () => {
    const epub = await buildMinimalEpub({
      title: "Converted From FB2",
      authors: ["Test Author"],
    });
    const fb2Path = path.join(tempDir, "book.fb2");
    await fs.writeFile(
      fb2Path,
      `<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><book-title>Converted From FB2</book-title><author><first-name>Test</first-name><last-name>Author</last-name></author></title-info></description><body><section><p>Hello</p></section></body></FictionBook>`,
    );

    let preConvertCalled = false;
    const reg = await ctx.ctx.intake.registerFile({
      userId: ctx.userId,
      libraryId: ctx.libraryId,
      sourceKind: "upload",
      localFullPath: fb2Path,
      originalFilename: "book.fb2",
      options: { preConvertTo: "epub" },
      preConvert: async (_inputPath, _format, workDir) => {
        preConvertCalled = true;
        const out = path.join(workDir, "book.epub");
        await fs.writeFile(out, epub);
        return { outputPath: out, outputFilename: "book.epub" };
      },
    });
    expect(preConvertCalled).toBe(true);
    expect(reg.outcome).toBe("registered");
    const rep = await ctx.pool.query(
      "SELECT format FROM representations WHERE id = $1",
      [reg.representationId],
    );
    expect(rep.rows[0].format).toBe("epub");
  });

  it("updates and reads simplified processing settings through /api/v1/processing/settings", async () => {
    const getRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/processing/settings",
      headers: { cookie: ctx.cookie },
    });
    expect(getRes.statusCode).toBe(200);
    expect(
      getRes.json().data.settings.defaultDestinationTemplates.books,
    ).toBeTruthy();

    const putRes = await ctx.app.inject({
      method: "PUT",
      url: "/api/v1/processing/settings",
      headers: {
        cookie: ctx.cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        defaultDestinationTemplates: {
          books: "{author}/{title}.{ext}",
        },
      },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json().data.defaultDestinationTemplates.books).toBe(
      "{author}/{title}.{ext}",
    );
  });
});

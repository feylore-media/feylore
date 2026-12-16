import assert from "node:assert/strict";
import { chromium } from "playwright";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
const base = process.env.FEYLORE_UI10_BROWSER_URL ?? "http://localhost:3000";
const email = process.env.FEYLORE_UI10_EMAIL,
  password = process.env.FEYLORE_UI10_PASSWORD;
assert.ok(email && password, "Set isolated review-member credentials");
const root = path.resolve(".acceptance/books-audiobooks/curated-audio");
const manifest = JSON.parse(
  await readFile(path.join(root, "manifest.json"), "utf8"),
);
assert.equal(manifest.length, 10);
const browser = await chromium.launch({
  executablePath:
    process.env.EDGE_PATH ??
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
});
const page = await browser.newPage();
page.setDefaultTimeout(15000);
const batches = [];
try {
  await page.goto(`${base}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(`${base}/`);
  const libraries = (
    await (await page.request.get(`${base}/api/v1/libraries`)).json()
  ).data;
  const library = libraries.find((item) => item.contentType === "audiobook");
  assert.ok(library, "Authorized audiobook library is required");
  for (const item of manifest) {
    const response = await page.request.post(
      `${base}/api/v1/ingest/upload?targetLibraryId=${library.id}`,
      {
        headers: { origin: base },
        multipart: {
          files: {
            name: item.filename,
            mimeType: "audio/mp4",
            buffer: await readFile(path.join(root, item.filename)),
          },
        },
      },
    );
    assert.ok(response.ok(), `Upload failed: ${response.status()}`);
    batches.push({
      id: item.id,
      status: response.status(),
      response: await response.json(),
    });
  }
  await writeFile(
    path.join(root, "upload-report.json"),
    JSON.stringify(
      {
        at: new Date().toISOString(),
        method:
          "authenticated upload API with explicit authorized audiobook destination; books stress data stays separate",
        batches,
      },
      null,
      2,
    ),
  );
  console.log(
    `Submitted ${manifest.length} distinct chaptered M4B excerpts in ${batches.length} bounded upload batches`,
  );
} finally {
  await browser.close();
}

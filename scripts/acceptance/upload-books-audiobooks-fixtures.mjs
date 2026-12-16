import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const base = "http://localhost:3000";
const email = process.env.FEYLORE_UI10_EMAIL;
const password = process.env.FEYLORE_UI10_PASSWORD;
if (!email || !password)
  throw new Error("Set local acceptance credentials in environment variables");
const fixtureDir = path.resolve(".acceptance/books-audiobooks/fixtures");
const evidenceDir = path.resolve("tests/visual-baseline/ui10-books-audiobooks");
await mkdir(evidenceDir, { recursive: true });
const names = (await readdir(fixtureDir))
  .filter((name) => name.endsWith(".epub"))
  .sort();
if (names.length !== 105)
  throw new Error(`Expected 105 reproducible EPUBs, found ${names.length}`);
const existing = await readFile(
  path.join(fixtureDir, "fixture-manifest.json"),
  "utf8",
);
const manifest = JSON.parse(existing);
const edgePath =
  process.env.EDGE_PATH ??
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const browser = await chromium.launch({
  executablePath: edgePath,
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
const page = await context.newPage();
page.setDefaultTimeout(15000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
const outcomes = [];
try {
  await page.goto(`${base}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(`${base}/`, { timeout: 20000 });
  await page.goto(`${base}/add`);
  await page.getByRole("heading", { name: /add media/i }).waitFor();
  const input = page.locator('input[type="file"]');
  const firstBatch = [
    path.join(fixtureDir, "alice-reader-001.epub"),
    path.resolve("tests/fixtures/conversion/alice-gutenberg.mobi"),
    path.resolve("tests/fixtures/conversion/alice-gutenberg.azw3"),
    path.join(fixtureDir, "alice-audiobook.wav"),
    ...names.slice(1, 7).map((name) => path.join(fixtureDir, name)),
  ];
  const batches = [firstBatch];
  for (let i = 7; i < names.length; i += 10) {
    batches.push(
      names.slice(i, i + 10).map((name) => path.join(fixtureDir, name)),
    );
  }
  for (const [index, batch] of batches.entries()) {
    assert.ok(
      batch.length <= 10,
      `Upload batch ${index + 1} exceeded the configured 10-file transport limit`,
    );
    await input.setInputFiles(batch);
    await page
      .getByRole("status")
      .filter({ hasText: /Files handed to the server/i })
      .waitFor({ timeout: 30000 });
    outcomes.push({
      batch: index + 1,
      files: batch.length,
      names: batch.map((file) => path.basename(file)),
    });
  }
  await page.goto(`${base}/activity/ingest`);
  await page
    .getByRole("heading", { name: /ingest activity/i })
    .waitFor({ timeout: 15000 });
  await page.screenshot({
    path: path.join(evidenceDir, "ingest-activity-desktop-dark.png"),
    fullPage: true,
  });
  const report = {
    at: new Date().toISOString(),
    base,
    account: email,
    source: manifest,
    method:
      "authenticated Add Content upload control; no API interception or database inserts",
    outcomes,
    browserErrors: errors,
  };
  await writeFile(
    path.join(evidenceDir, "fixture-import.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(
    JSON.stringify(
      {
        batches: outcomes.length,
        uploaded: outcomes.reduce((sum, item) => sum + item.files, 0),
        browserErrors: errors,
      },
      null,
      2,
    ),
  );
} finally {
  await context.close();
  await browser.close();
}

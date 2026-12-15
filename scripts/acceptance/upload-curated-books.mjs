import assert from "node:assert/strict";
import { chromium } from "playwright";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
const base = process.env.FEYLORE_UI10_BROWSER_URL ?? "http://localhost:3000";
const email = process.env.FEYLORE_UI10_MEMBER_EMAIL,
  password = process.env.FEYLORE_UI10_MEMBER_PASSWORD;
assert.ok(email && password, "Set isolated review-member credentials");
const root = path.resolve(".acceptance/books-audiobooks/curated-books");
const manifest = JSON.parse(
  await readFile(path.join(root, "manifest.json"), "utf8"),
);
assert.equal(manifest.length, 24);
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
  for (let start = 0; start < manifest.length; start += 8) {
    await page.goto(`${base}/add`);
    const items = manifest.slice(start, start + 8);
    await page
      .locator("input[type=file]")
      .setInputFiles(items.map((item) => path.join(root, item.file)));
    await page
      .getByRole("status")
      .filter({ hasText: /Files handed to the server/i })
      .waitFor({ timeout: 30000 });
    batches.push(items.map((item) => item.id));
  }
  await writeFile(
    path.join(root, "upload-report.json"),
    JSON.stringify(
      {
        at: new Date().toISOString(),
        method:
          "authenticated Add Media; review member owns curated content independently from administrator stress fixtures",
        batches,
      },
      null,
      2,
    ),
  );
  console.log(
    `Submitted ${manifest.length} distinct EPUBs in ${batches.length} bounded upload batches`,
  );
} finally {
  await browser.close();
}

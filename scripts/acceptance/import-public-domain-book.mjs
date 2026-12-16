import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const base = process.env.FEYLORE_UI10_BROWSER_URL ?? "http://localhost:3000";
const email = process.env.FEYLORE_UI10_EMAIL;
const password = process.env.FEYLORE_UI10_PASSWORD;
if (!email || !password)
  throw new Error(
    "Set isolated administrator credentials in environment variables",
  );
const source = path.resolve(
  ".acceptance/books-audiobooks/public-domain/gutenberg-alice.epub",
);
const evidenceDir = path.resolve("tests/visual-baseline/ui10-books-audiobooks");
await mkdir(evidenceDir, { recursive: true });
const browser = await chromium.launch({
  executablePath:
    process.env.EDGE_PATH ??
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(15000);
const result = {
  at: new Date().toISOString(),
  route: null,
  importStatus: null,
  readerText: null,
  errors: [],
};
page.on("pageerror", (error) => result.errors.push(error.message));
try {
  await page.goto(`${base}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(`${base}/`, { timeout: 20000 });
  assert.equal(
    await page.locator("#email").count(),
    0,
    "Administrator sign-in did not complete",
  );
  await page.goto(`${base}/add`);
  await page.getByRole("heading", { name: /add media/i }).waitFor();
  await page.locator('input[type="file"]').setInputFiles(source);
  await page
    .getByRole("status")
    .filter({ hasText: /files handed to the server/i })
    .waitFor({ timeout: 30000 });
  result.importStatus = "Uploaded using authenticated Add Media page";
  await page.goto(`${base}/activity/ingest`);
  await page.getByRole("heading", { name: /ingest activity/i }).waitFor();
  await page.getByText(/gutenberg-alice\.epub/i).waitFor({ timeout: 30000 });
  await page.waitForTimeout(6000);
  result.ingestSummary = (await page.locator("main").innerText()).slice(
    0,
    1200,
  );
  await page.screenshot({
    path: path.join(evidenceDir, "gutenberg-ingest-desktop-dark.png"),
    fullPage: true,
  });
  await page.goto(`${base}/books/library`);
  const search = page.getByRole("searchbox").first();
  await search.fill("Alice's Adventures in Wonderland");
  await page.waitForTimeout(750);
  const hrefs = await page
    .locator("main a[href^='/books/']")
    .evaluateAll((links) =>
      links.map((link) => ({
        href: link.getAttribute("href"),
        text: link.textContent?.trim() ?? "",
      })),
    );
  const book = hrefs.find(
    (item) =>
      item.href &&
      /^\/books\/[a-z0-9-]+$/i.test(item.href) &&
      item.text.includes("Alice's Adventures in Wonderland") &&
      !/\/(library|continue|recent|favorites|authors|series)$/.test(item.href),
  );
  if (book?.href) {
    result.route = book.href;
    await page.goto(`${base}${book.href}`);
    await page
      .getByRole("heading", { name: /Alice's Adventures in Wonderland/i })
      .first()
      .waitFor();
    await page.screenshot({
      path: path.join(evidenceDir, "gutenberg-book-detail-desktop-dark.png"),
      fullPage: true,
    });
    await page.goto(`${base}/read/book/${book.href.split("/").at(-1)}`);
    await page.waitForTimeout(10000);
    result.readerText = (
      await page
        .locator("main")
        .innerText()
        .catch(() => "")
    ).slice(0, 800);
    await page.screenshot({
      path: path.join(evidenceDir, "gutenberg-book-reader-desktop-dark.png"),
      fullPage: true,
    });
  }
  await writeFile(
    path.join(evidenceDir, "public-domain-reader-retry.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  result.fatalError = error instanceof Error ? error.message : String(error);
  await writeFile(
    path.join(evidenceDir, "public-domain-reader-retry.json"),
    JSON.stringify(result, null, 2),
  );
  console.error(JSON.stringify(result, null, 2));
  throw error;
} finally {
  await browser.close();
}

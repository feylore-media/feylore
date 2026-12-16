import assert from "node:assert/strict";
import { chromium } from "playwright";
import { readFile, writeFile } from "node:fs/promises";
const base = process.env.FEYLORE_UI10_BROWSER_URL ?? "http://localhost:3000";
const email = process.env.FEYLORE_UI10_MEMBER_EMAIL,
  password = process.env.FEYLORE_UI10_MEMBER_PASSWORD;
assert.ok(email && password, "Set isolated review-member credentials");
const manifest = JSON.parse(
  await readFile(
    ".acceptance/books-audiobooks/curated-books/manifest.json",
    "utf8",
  ),
);
const browser = await chromium.launch({
  executablePath:
    process.env.EDGE_PATH ??
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(15000);
const results = [];
try {
  await page.goto(`${base}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(`${base}/`);
  let items = [];
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    const response = await page.request.get(
      `${base}/api/v1/ingest/items?status=completed`,
    );
    assert.equal(response.status(), 200);
    items = (await response.json()).data;
    if (
      manifest.every((source) =>
        items.some(
          (item) => item.originalFilename === source.file && item.workId,
        ),
      )
    )
      break;
    await page.waitForTimeout(4000);
  }
  const books = (
    await (await page.request.get(`${base}/api/v1/books?limit=50`)).json()
  ).data;
  for (const source of manifest) {
    const item = items.find(
      (item) => item.originalFilename === source.file && item.workId,
    );
    const book = books.find((book) => book.id === item?.workId);
    if (!book) {
      results.push({ id: source.id, status: "ingestion not completed" });
      continue;
    }
    const response = await page.request.patch(
      `${base}/api/v1/books/${book.slug}/metadata`,
      {
        headers: { origin: base },
        data: {
          field: "cover",
          value: `https://www.gutenberg.org/cache/epub/${source.id}/pg${source.id}.cover.medium.jpg`,
          sourceKey: "gutenberg",
        },
      },
    );
    results.push({
      id: source.id,
      workId: book.id,
      slug: book.slug,
      status: response.status(),
    });
  }
  await page.goto(`${base}/books/library`);
  await page.waitForTimeout(2000);
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/curated-books-artwork-desktop.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/curated-books-artwork-mobile.png",
  });
  await writeFile(
    ".acceptance/books-audiobooks/curated-books/artwork-report.json",
    JSON.stringify(results, null, 2),
  );
  console.log(JSON.stringify(results));
} finally {
  await browser.close();
}

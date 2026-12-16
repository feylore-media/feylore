import assert from "node:assert/strict";
import { chromium } from "playwright";
import { writeFile, mkdir } from "node:fs/promises";
const base = process.env.FEYLORE_UI10_BROWSER_URL ?? "http://localhost:3000";
const email = process.env.FEYLORE_UI10_EMAIL,
  password = process.env.FEYLORE_UI10_PASSWORD;
assert.ok(email && password);
const output = "tests/visual-baseline/ui10-books-audiobooks";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath:
    process.env.EDGE_PATH ??
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(12000);
const report = { checks: [] };
const request = async (method, path, data) => {
  const r = await page.request.fetch(`${base}/api/v1${path}`, {
    method,
    headers: { origin: base },
    data,
  });
  assert.ok(r.ok(), `${method} ${path}: ${r.status()} ${await r.text()}`);
  return (await r.json()).data;
};
try {
  await page.goto(`${base}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(`${base}/`);
  const book = await request("GET", "/books/alices-adventures-in-wonderland");
  assert.ok(book.representations.some((rep) => rep.format === "epub"));
  assert.ok(book.representations.some((rep) => rep.format === "mobi"));
  report.checks.push(
    "Existing Work retains independent MOBI and EPUB representations",
  );
  const shelves = await request("GET", "/shelves");
  let shelf = shelves.find((s) => s.name === "Books acceptance");
  if (!shelf)
    shelf = await request("POST", "/shelves", {
      name: "Books acceptance",
      scope: "global",
      visibility: "private",
    });
  const item = { subjectType: "book", subjectId: book.id };
  await request("POST", `/shelves/${shelf.id}/items`, item);
  let members = await request("GET", `/shelves/${shelf.id}/items`);
  assert.ok(members.some((i) => i.subjectId === book.id));
  await request("DELETE", `/shelves/${shelf.id}/items`, item);
  members = await request("GET", `/shelves/${shelf.id}/items`);
  assert.ok(!members.some((i) => i.subjectId === book.id));
  await request("POST", `/shelves/${shelf.id}/items`, item);
  report.checks.push(
    "Shelf assignment, removal and re-assignment persisted through authorized APIs",
  );
  await request("PATCH", "/settings/library", {
    physicalMediaManagementEnabled: true,
  });
  let holding = await request("GET", `/books/${book.slug}/physical-holding`);
  if (!holding)
    holding = await request("POST", `/books/${book.slug}/physical-holding`, {});
  let copies = await request("GET", `/books/${book.slug}/physical-copies`);
  if (!copies.some((c) => c.notes === "UI acceptance fixture"))
    await request("POST", `/books/${book.slug}/physical-copies`, {
      format: "Paperback",
      location: "Acceptance library",
      condition: "Good",
      notes: "UI acceptance fixture",
    });
  copies = await request("GET", `/books/${book.slug}/physical-copies`);
  assert.ok(copies.some((c) => c.format === "Paperback"));
  report.checks.push(
    "Independent physical holding/copy persists alongside digital representations",
  );
  await page.goto(`${base}/books/${book.slug}`);
  await page.waitForTimeout(1000);
  await page.getByText(/My physical copies/).click();
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/final-book-ownership-desktop.png",
  });
  await page.goto(`${base}/books/library`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("button", { name: "Browse options", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  assert.equal(await dialog.getByRole("combobox").count(), 3);
  await dialog.getByRole("combobox").nth(1).selectOption("addedAt");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  assert.match(page.url(), /sort=addedAt/);
  report.checks.push(
    "Mobile shared browse dialog exposes full ownership and sorting controls",
  );
  await page.getByRole("searchbox").fill("Acceptance Copy 003");
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page
    .getByRole("button", { name: /Acceptance Copy 003/ })
    .first()
    .click();
  report.checks.push("Mobile search and card selection exercised");
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/final-books-mobile-selection.png",
  });
  report.mobile = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  assert.equal(report.mobile.client, report.mobile.scroll);
} catch (e) {
  report.failure = e.stack;
  report.text = await page.locator("body").innerText();
  process.exitCode = 1;
} finally {
  try {
    await writeFile(
      `${output}/final-library-report.json`,
      JSON.stringify(report, null, 2),
    );
  } finally {
    await browser.close();
    console.log(JSON.stringify(report));
  }
}

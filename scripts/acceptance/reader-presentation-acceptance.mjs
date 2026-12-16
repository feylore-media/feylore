import assert from "node:assert/strict";
import { chromium } from "playwright";
import { writeFile, mkdir } from "node:fs/promises";
const email = process.env.FEYLORE_UI10_EMAIL,
  password = process.env.FEYLORE_UI10_PASSWORD;
assert.ok(email && password);
const base = process.env.FEYLORE_UI10_BROWSER_URL ?? "http://localhost:3000";
const output = "tests/visual-baseline/ui10-books-audiobooks";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath:
    process.env.EDGE_PATH ??
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.setDefaultTimeout(12000);
const report = {};
const textStyle = () =>
  page
    .locator("iframe.readium-navigator-iframe:visible")
    .contentFrame()
    .locator("p")
    .first()
    .evaluate((element) => {
      const range = element.ownerDocument.createRange();
      range.setStart(element.firstChild, 0);
      range.setEnd(element.firstChild, 1);
      return {
        fontSize: parseFloat(getComputedStyle(element).fontSize),
        bodyZoom: getComputedStyle(element.ownerDocument.body).zoom,
        glyphHeight: range.getBoundingClientRect().height,
        textX: range.getBoundingClientRect().x,
        textY: range.getBoundingClientRect().y,
        scrollX: element.ownerDocument.defaultView.scrollX,
        scrollY: element.ownerDocument.defaultView.scrollY,
        color: getComputedStyle(element).color,
      };
    });
try {
  await page.goto(base + "/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(base + "/");
  await page.goto(
    base + "/read/book/alices-adventures-in-wonderland-acceptance-copy-003",
  );
  await page.getByRole("button", { name: "Display", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.locator("#readerTheme").selectOption("sepia");
  await page.locator("#readerFontSize").focus();
  await page.keyboard.press("Home");
  await page.waitForTimeout(1200);
  report.base = await textStyle();
  await page.keyboard.press("End");
  await page.waitForTimeout(1200);
  report.enlarged = await textStyle();
  // Readium scales through CSS zoom, so computed font-size alone is unchanged.
  assert.ok(report.enlarged.glyphHeight >= report.base.glyphHeight * 2);
  assert.equal(report.enlarged.color, "rgb(48, 43, 36)");
  await page.keyboard.press("Escape");
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/final-reader-mobile-sepia-200.png",
  });
  const progress = page.getByRole("toolbar").getByRole("status");
  report.beforePage = await progress.innerText();
  report.beforeView = await textStyle();
  await page.getByRole("button", { name: "Next page", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
  report.afterPage = await progress.innerText();
  report.afterView = await textStyle();
  assert.notEqual(
    report.afterView.textX,
    report.beforeView.textX,
    "Keyboard next page must advance the enlarged publication viewport",
  );
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await page.waitForTimeout(1200);
  report.afterPointerView = await textStyle();
  assert.notEqual(
    report.afterPointerView.textX,
    report.afterView.textX,
    "Pointer next page must also advance the publication viewport",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Display", exact: true }).click();
  await page.locator("#readerTheme").selectOption("dark");
  await page.waitForTimeout(1200);
  report.dark = await textStyle();
  assert.equal(report.dark.color, "rgb(232, 232, 232)");
  await page.keyboard.press("Escape");
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/final-reader-desktop-dark.png",
  });
  await page.getByRole("button", { name: "Display", exact: true }).click();
  await page.locator("#readerTheme").selectOption("light");
  await page.waitForTimeout(1200);
  report.light = await textStyle();
  assert.equal(report.light.color, "rgb(32, 32, 32)");
  await page.keyboard.press("Escape");
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/final-reader-desktop-light.png",
  });
} catch (e) {
  report.failure = e.stack;
  process.exitCode = 1;
} finally {
  try {
    await writeFile(
      `${output}/reader-presentation-report.json`,
      JSON.stringify(report, null, 2),
    );
  } finally {
    await browser.close();
    console.log(JSON.stringify(report));
  }
}

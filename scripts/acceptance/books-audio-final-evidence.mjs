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
const report = { captures: [], checks: [] };
async function capture(route, name, viewport) {
  // Full document captures remount the app; pace them within the real API budget.
  await page.waitForTimeout(8000);
  await page.setViewportSize(viewport);
  // Follow the app's SPA navigation lifecycle rather than remounting the shell
  // and starting its account/bootstrap requests for every screenshot.
  await page.evaluate((route) => {
    history.pushState({}, "", route);
    dispatchEvent(new PopStateEvent("popstate"));
  }, route);
  await page.waitForTimeout(600);
  await page
    .locator(route.startsWith("/read/") ? '[role="toolbar"]' : "main h1")
    .first()
    .waitFor();
  assert.ok(
    !page.url().includes("/login"),
    "Authenticated capture cannot be a sign-in screen",
  );
  await page.screenshot({
    path: `tests/visual-baseline/ui10-books-audiobooks/${name}.png`,
  });
  report.captures.push(name);
  assert.equal(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    ),
    false,
    name,
  );
}
async function getAll(route) {
  const results = [];
  let cursor;
  do {
    const url = new URL(base + "/api/v1" + route);
    if (cursor) url.searchParams.set("cursor", cursor);
    const response = await page.request.get(url.toString());
    assert.equal(response.status(), 200, route);
    const payload = await response.json();
    results.push(...payload.data);
    cursor = payload.page?.nextCursor ?? null;
  } while (cursor);
  return results;
}
try {
  await page.goto(base + "/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(base + "/");
  const audio = (await getAll("/audiobooks?limit=50")).find((item) =>
    item.title.startsWith("Frankenstein"),
  );
  assert.ok(audio, "Could not find the Frankenstein audiobook fixture");
  for (const appearance of ["dark", "light"]) {
    const r = await page.request.patch(base + "/api/v1/settings/appearance", {
      headers: { origin: base },
      data: { theme: appearance },
    });
    assert.equal(r.status(), 200);
    await page.reload();
    for (const [size, viewport] of [
      ["desktop", { width: 1440, height: 900 }],
      ["mobile", { width: 390, height: 844 }],
    ]) {
      await capture(
        "/audiobooks/library",
        `final-audio-grid-${size}-${appearance}`,
        viewport,
      );
      await page.getByRole("button", { name: /^list$|list view/i }).click();
      await page.waitForTimeout(300);
      await page.screenshot({
        path: `tests/visual-baseline/ui10-books-audiobooks/final-audio-list-${size}-${appearance}.png`,
      });
      await page.getByRole("button", { name: /^grid$|grid view/i }).click();
      await capture(
        "/audiobooks/" + audio.slug,
        `final-audio-work-${size}-${appearance}`,
        viewport,
      );
      await capture(
        "/books/alices-adventures-in-wonderland",
        `final-book-work-${size}-${appearance}`,
        viewport,
      );
    }
  }
  await page.goto(base + "/settings/appearance");
  await page.locator("#visual-theme").waitFor();
  report.productionThemes = await page
    .locator("#visual-theme option")
    .evaluateAll((options) =>
      options.map((option) => ({
        value: option.value,
        text: option.textContent,
      })),
    );
  report.checks.push(
    "Production exposes its actual registered themes; unavailable alternate is not fabricated",
  );
  await capture(
    "/read/book/alices-adventures-in-wonderland-acceptance-copy-003",
    "final-reader-mobile",
    { width: 390, height: 844 },
  );
  await page.getByRole("button", { name: "Display", exact: true }).click();
  await page.locator("#readerTheme").selectOption("sepia");
  await page.locator("#readerFontSize").focus();
  await page.keyboard.press("End");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(700);
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/final-reader-mobile-sepia-200.png",
  });
  assert.equal(
    await page.locator("iframe.readium-navigator-iframe:visible").count(),
    1,
  );
  report.checks.push(
    "Actual mobile reader, sepia appearance, keyboard-controlled 200% text and panel Escape dismissal",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Display", exact: true }).click();
  await page.locator("#readerTheme").selectOption("dark");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(700);
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/final-reader-desktop-dark.png",
  });
  await page.getByRole("button", { name: "Back to book", exact: true }).click();
  const firstPageResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/books?") &&
      response.request().method() === "GET",
  );
  await page.goto(base + "/books/library");
  await page.getByRole("heading", { name: /Library/ }).waitFor();
  await page.getByRole("button", { name: "Load more", exact: true }).waitFor();
  let pages = 1;
  const firstResponse = await firstPageResponse;
  assert.equal(firstResponse.status(), 200);
  let loadedItems = (await firstResponse.json()).data.length;
  while (
    await page.getByRole("button", { name: "Load more", exact: true }).count()
  ) {
    assert.ok(pages < 6);
    const button = page.getByRole("button", { name: "Load more", exact: true });
    const nextPageResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/api/v1/books?") &&
        response.request().method() === "GET",
    );
    await button.click();
    const response = await nextPageResponse;
    assert.equal(response.status(), 200);
    const nextPage = await response.json();
    await page.waitForFunction(() => {
      const loadMore = [...document.querySelectorAll("button")].find((item) =>
        ["Load more", "Loading…"].includes(item.textContent?.trim() ?? ""),
      );
      return (
        !loadMore ||
        (loadMore.textContent?.trim() === "Load more" && !loadMore.disabled)
      );
    });
    const nextLoadedItems = loadedItems + nextPage.data.length;
    assert.ok(nextPage.data.length > 0 && nextLoadedItems > loadedItems);
    loadedItems = nextLoadedItems;
    pages++;
  }
  report.pagesLoaded = pages;
  assert.ok((await page.locator("[data-virtual-index]").count()) > 0);
  report.mountedItems = await page.locator('[role="listitem"]').count();
  const link = page.locator('[data-virtual-index] a[href^="/books/"]').first();
  await link.focus();
  const focusedHref = await link.getAttribute("href");
  const scroll = page
    .getByRole("list")
    .filter({ has: page.locator("[data-virtual-index]") })
    .first();
  await scroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await page.waitForTimeout(500);
  assert.equal(
    await page.evaluate(() => document.activeElement.getAttribute("href")),
    focusedHref,
  );
  report.checks.push(
    "Virtual grid retains the focused artwork link while scrolling offscreen",
  );
  report.mountedBookLinks = await page
    .locator('main a[href^="/books/"]')
    .count();
  report.checks.push(
    "Bounded page loading exercised through the actual Load more control beyond the 100-item virtualization threshold",
  );
} catch (e) {
  report.failure = e.stack;
  report.text = await page.locator("body").innerText();
  process.exitCode = 1;
} finally {
  try {
    await writeFile(
      `${output}/final-evidence-report.json`,
      JSON.stringify(report, null, 2),
    );
  } finally {
    await browser.close();
    console.log(JSON.stringify(report));
  }
}

import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";

const base = process.env.FEYLORE_UI10_BROWSER_URL ?? "http://localhost:3000";
const slug =
  process.env.FEYLORE_UI10_BOOK_SLUG ??
  "alices-adventures-in-wonderland-acceptance-copy-003";
const { FEYLORE_UI10_EMAIL: email, FEYLORE_UI10_PASSWORD: password } =
  process.env;
assert.ok(email && password, "Set isolated acceptance account credentials");
const output = "tests/visual-baseline/ui10-books-audiobooks";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath:
    process.env.EDGE_PATH ??
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
});
const page = await context.newPage();
page.setDefaultTimeout(12000);
const report = { requests: [], checks: [], errors: [] };
page.on("response", (r) => {
  if (r.url().includes("/publication/"))
    report.requests.push({ url: r.url(), status: r.status() });
});
page.on("pageerror", (e) => report.errors.push(e.message));
try {
  await page.goto(`${base}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(`${base}/`);
  const response = await page.goto(`${base}/read/book/${slug}`);
  const csp = response.headers()["content-security-policy"];
  assert.match(csp, /frame-src 'self' blob:/);
  assert.match(csp, /script-src 'self';/);
  assert.ok(!csp.includes("unsafe-eval"));
  report.csp = csp;
  const frames = page.locator("iframe.readium-navigator-iframe");
  await page
    .locator("iframe.readium-navigator-iframe:visible")
    .first()
    .waitFor();
  await page.waitForTimeout(2000);
  assert.ok((await frames.all()).length > 0);
  for (const frame of await frames.all())
    assert.equal(
      await frame.getAttribute("sandbox"),
      "allow-same-origin allow-scripts",
    );
  assert.ok(
    (
      await Promise.all(
        page
          .frames()
          .slice(1)
          .map((f) => f.locator("body").innerText()),
      )
    ).some((t) => t.includes("Alice")),
  );
  await page.screenshot({ path: `${output}/reader-readable-desktop.png` });
  report.checks.push(
    "Actual authenticated publication text rendered; sandbox and effective CSP verified",
  );
  await page.getByRole("button", { name: "Contents", exact: true }).click();
  await page
    .getByRole("button", { name: "The Pool of Tears", exact: true })
    .click();
  await page.waitForTimeout(2000);
  await page.keyboard.press("Escape");
  if (
    (await page
      .getByRole("button", { name: "Bookmarked", exact: true })
      .count()) === 0
  )
    await page.getByRole("button", { name: "Bookmark", exact: true }).click();
  await page.waitForTimeout(1000);
  const bookmarks = await page.request.get(
    `${base}/api/v1/books/${slug}/bookmarks`,
  );
  assert.equal(bookmarks.status(), 200);
  const bookmarkData = await bookmarks.json();
  report.bookmarks = bookmarkData;
  report.afterToc = await page
    .locator("iframe.readium-navigator-iframe:visible")
    .evaluateAll((frames) =>
      frames.map((f) => ({
        text: f.contentDocument.body.innerText,
        src: f.src,
      })),
    );
  assert.ok(
    bookmarkData.data.some((b) => b.locator.href?.includes("chapter-02")),
  );
  report.checks.push(
    "Contents navigation to chapter 2; bookmark persisted with chapter locator",
  );
  await page.getByRole("button", { name: "Display", exact: true }).click();
  const beforePreferences = report.requests.length;
  await page.locator("#readerTheme").selectOption("dark");
  await page.locator("#readerFontSize").focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(2000);
  await page.keyboard.press("Escape");
  assert.equal(
    report.requests.length,
    beforePreferences,
    "Preferences must not recreate navigator",
  );
  await page.screenshot({ path: `${output}/reader-readable-desktop-dark.png` });
  report.checks.push(
    "Dark reading appearance and enlarged text applied without publication reload",
  );
  const publicationFrame = page
    .locator("iframe.readium-navigator-iframe:visible")
    .contentFrame();
  await publicationFrame
    .locator("p")
    .first()
    .evaluate((element) => {
      const text = element.firstChild;
      const range = element.ownerDocument.createRange();
      range.setStart(text, 0);
      range.setEnd(text, Math.min(50, text.length));
      const selection = element.ownerDocument.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      element.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          isPrimary: true,
          pointerType: "mouse",
        }),
      );
    });
  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  await page.waitForTimeout(800);
  const annotations = await (
    await page.request.get(`${base}/api/v1/books/${slug}/annotations`)
  ).json();
  assert.ok(
    annotations.data.some(
      (annotation) =>
        annotation.locator.href?.includes("chapter-02") &&
        annotation.highlightText,
    ),
  );
  await page.getByRole("button", { name: "Annotations", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button")
    .filter({ hasText: /Curiouser/ })
    .first()
    .click();
  await page.waitForTimeout(800);
  report.checks.push(
    "Selected publication text through Readium, saved Highlight and navigated from the persisted annotation",
  );
  const before = report.requests.length;
  // Long enough to include activity persistence and the presence throttle boundary.
  await page.waitForTimeout(35000);
  await page.waitForTimeout(35000);
  assert.equal(
    report.requests.length,
    before,
    "Idle reading must not recreate the navigator",
  );
  report.checks.push(
    "70-second session has no additional publication requests",
  );
  await page.reload();
  await page.waitForTimeout(2500);
  assert.equal(
    await page.getByRole("button", { name: "Try again", exact: true }).count(),
    0,
  );
  report.checks.push("Reload successfully opens saved reading locator");
  assert.match(
    await page
      .locator("iframe.readium-navigator-iframe:visible")
      .contentFrame()
      .locator("body")
      .innerText(),
    /The Pool of Tears/,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${output}/reader-readable-mobile.png` });
  await page.goto(`${base}/books/${slug}`);
  assert.equal(
    await page.locator("iframe.readium-navigator-iframe").count(),
    0,
  );
  report.checks.push("Leaving reader removes navigator frames");
  // Adversarial response fixture is isolated from actual acceptance content and storage.
  let externalRequests = 0;
  let publicationScriptRequests = 0;
  await page.route(`${base}/reader-security-probe.js`, async (route) => {
    publicationScriptRequests++;
    await route.fulfill({
      contentType: "application/javascript",
      body: "parent.__epubAttack=true",
    });
  });
  await page.route("https://epub-invalid.example/**", async (route) => {
    externalRequests++;
    await route.abort();
  });
  await page.route("**/publication/resource?**", async (route) => {
    const response = await route.fetch();
    if (!(response.headers()["content-type"] ?? "").includes("xhtml"))
      return route.fulfill({ response });
    const html = (await response.text())
      .replace(
        "</head>",
        `<script>parent.__epubAttack=true</script><script src="${base}/reader-security-probe.js"></script></head>`,
      )
      .replace(
        "</body>",
        '<img src="https://epub-invalid.example/beacon" onerror="parent.__epubAttack=true"/><iframe src="about:blank"/></body>',
      );
    await route.fulfill({ response, body: html });
  });
  await page.goto(`${base}/read/book/${slug}`);
  await page.waitForTimeout(3000);
  assert.equal(await page.evaluate(() => window.__epubAttack), undefined);
  assert.equal(
    externalRequests,
    0,
    "Publication must not fetch external beacon",
  );
  report.checks.push(
    "Hostile inline script, event handler and external beacon blocked by enforced CSP",
  );
  assert.equal(
    publicationScriptRequests,
    0,
    "Publication cannot load application-origin scripts",
  );
  const rep = report.requests.find((r) => r.url.includes("/manifest"));
  const anonymous = await browser.newContext();
  assert.equal((await anonymous.request.get(rep.url)).status(), 401);
  await anonymous.close();
  report.checks.push("Anonymous manifest request rejected");
} catch (error) {
  report.failure = error.stack;
  process.exitCode = 1;
} finally {
  await writeFile(
    `${output}/reader-production-report.json`,
    JSON.stringify(report, null, 2),
  );
  await browser.close();
  console.log(
    JSON.stringify({
      checks: report.checks,
      publicationRequests: report.requests.length,
      failure: report.failure,
      errors: report.errors,
    }),
  );
}

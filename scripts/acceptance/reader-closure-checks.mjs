import assert from "node:assert/strict";
import { chromium } from "playwright";
import { readFile, writeFile, mkdir } from "node:fs/promises";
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
const report = { checks: [], appearances: [], errors: [] };
page.on("pageerror", (error) => report.errors.push(error.message));
await page.addInitScript(() => {
  window.__acceptanceAudio = [];
  const NativeAudio = window.Audio;
  window.Audio = new Proxy(NativeAudio, {
    construct(target, args) {
      const audio = Reflect.construct(target, args);
      window.__acceptanceAudio.push(audio);
      return audio;
    },
  });
});
const frame = () =>
  page.locator("iframe.readium-navigator-iframe:visible").contentFrame();
const highlights = () =>
  frame()
    .locator("body")
    .evaluate((body) =>
      [...body.ownerDocument.defaultView.CSS.highlights].flatMap(
        ([name, highlight]) =>
          [...highlight].map((range) => ({
            name,
            text: range.toString(),
            passage: [...body.querySelectorAll("p[id]")].find(
              (paragraph) => paragraph.textContent === range.toString(),
            )?.id,
          })),
      ),
    );
const endPosition = () =>
  frame()
    .locator("#p2")
    .evaluate((paragraph) => {
      const range = paragraph.ownerDocument.createRange();
      const last = paragraph.lastChild;
      range.setStart(last, last.textContent.length - 1);
      range.setEnd(last, last.textContent.length);
      const rect = range.getBoundingClientRect(),
        view = paragraph.ownerDocument.defaultView;
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        viewportWidth: view.innerWidth,
        viewportHeight: view.innerHeight,
        zoom: getComputedStyle(paragraph.ownerDocument.body).zoom,
        visible:
          rect.x >= -1 &&
          rect.right <= view.innerWidth + 1 &&
          rect.y >= -1 &&
          rect.bottom <= view.innerHeight + 1,
      };
    });
try {
  await page.goto(base + "/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(base + "/");
  const prefs = await page.request.put(
    base + "/api/v1/settings/reader/typography",
    {
      headers: { origin: base },
      data: {
        typography: {
          v: 1,
          fontMode: "default",
          fontFamilyId: null,
          fontSize: 100,
          lineHeight: 1.5,
          margins: 20,
          theme: "light",
        },
      },
    },
  );
  assert.equal(prefs.status(), 200);
  let books = (
    await (
      await page.request.get(base + "/api/v1/books?q=synchronized&limit=10")
    ).json()
  ).data;
  if (
    !books.some(
      (book) => book.title === "Frankenstein — synchronized complete passages",
    ) &&
    !process.env.FEYLORE_READER_OVERLAY_TITLE
  ) {
    const libraries = (
      await (await page.request.get(base + "/api/v1/libraries")).json()
    ).data;
    const library = libraries.find((item) => item.contentType === "book");
    assert.ok(library);
    const uploaded = await page.request.post(
      base + "/api/v1/ingest/upload?targetLibraryId=" + library.id,
      {
        headers: { origin: base },
        multipart: {
          files: {
            name: "synchronized-complete-passages.epub",
            mimeType: "application/epub+zip",
            buffer: await readFile(
              ".acceptance/books-audiobooks/synchronized-complete-passages.epub",
            ),
          },
        },
      },
    );
    assert.equal(uploaded.status(), 202);
    const itemId = (await uploaded.json()).data.ingestItemIds[0];
    for (let attempt = 0; attempt < 40; attempt++) {
      const item = (
        await (
          await page.request.get(base + "/api/v1/ingest/items/" + itemId)
        ).json()
      ).data;
      if (item.status === "completed") break;
      assert.ok(!item.terminalState, JSON.stringify(item));
      await page.waitForTimeout(1000);
    }
    books = (
      await (
        await page.request.get(base + "/api/v1/books?q=synchronized&limit=10")
      ).json()
    ).data;
    report.fixtureIngestItemId = itemId;
  }
  const work = books.find(
    (book) =>
      book.title ===
      (process.env.FEYLORE_READER_OVERLAY_TITLE ??
        "Frankenstein — synchronized complete passages"),
  );
  assert.ok(work);
  await page.goto(base + "/read/book/" + work.slug);
  await frame().locator("#p1").waitFor();
  await page.waitForTimeout(1200);
  const previousPage = page.getByRole("button", {
    name: "Previous page",
    exact: true,
  });
  for (
    let attempt = 0;
    attempt < 20 && !(await previousPage.isDisabled());
    attempt++
  ) {
    await previousPage.click();
  }
  report.defaultEnd = await endPosition();
  assert.ok(report.defaultEnd.visible);
  assert.equal(report.defaultEnd.zoom, "1");
  assert.ok(
    await page
      .getByRole("button", { name: "Previous page", exact: true })
      .isDisabled(),
  );
  assert.ok(
    await page
      .getByRole("button", { name: "Next page", exact: true })
      .isEnabled(),
  );
  await page.screenshot({
    path: output + "/closure-reader-default-desktop.png",
  });
  await page
    .getByRole("button", { name: "Play read-along", exact: true })
    .click();
  await page.waitForFunction(() =>
    window.__acceptanceAudio.some(
      (audio) =>
        audio.src.startsWith("blob:") && !audio.paused && audio.currentTime > 0,
    ),
  );
  await page.waitForTimeout(400);
  report.firstHighlight = await highlights();
  assert.ok(
    report.firstHighlight.some(
      (entry) => entry.passage === "p1" && entry.text.length > 20,
    ),
  );
  await page.screenshot({
    path: output + "/closure-reader-highlight-desktop.png",
  });
  await page
    .getByRole("button", { name: "Pause read-along", exact: true })
    .click();
  const pausedTime = await page.evaluate(
    () =>
      window.__acceptanceAudio.find((audio) => audio.src.startsWith("blob:"))
        .currentTime,
  );
  assert.ok((await highlights()).some((entry) => entry.passage === "p1"));
  await page
    .getByRole("button", { name: "Play read-along", exact: true })
    .click();
  await page.waitForTimeout(400);
  const resumed = await page.evaluate(() =>
    window.__acceptanceAudio
      .filter((audio) => audio.src.startsWith("blob:"))
      .map((audio) => audio.currentTime),
  );
  assert.equal(resumed.length, 1);
  assert.equal(await page.evaluate(() => window.__acceptanceAudio.length), 1);
  assert.ok(resumed[0] > pausedTime);
  await page.getByRole("button", { name: "Next segment", exact: true }).click();
  await page.waitForTimeout(600);
  report.secondHighlight = await highlights();
  assert.ok(report.secondHighlight.some((entry) => entry.passage === "p2"));
  await page
    .getByRole("button", { name: "Previous segment", exact: true })
    .click();
  await page.waitForTimeout(600);
  assert.ok((await highlights()).some((entry) => entry.passage === "p1"));
  await page
    .getByRole("button", { name: "Pause read-along", exact: true })
    .click();
  report.checks.push(
    "Visible passage highlight follows playback, remains paused, resumes without a new Audio or restart, and follows next/previous segment",
  );
  const luminance = (color) => {
    const channels = color
      .match(/[\d.]+/g)
      .slice(0, 3)
      .map((channel) => {
        const s = Number(channel) / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  for (const appearance of ["dark", "light", "sepia"]) {
    const settings = page.getByRole("button", { name: "Display", exact: true });
    await settings.focus();
    await page.keyboard.press("Enter");
    await page.locator("#readerTheme").selectOption(appearance);
    await page.waitForTimeout(900);
    const icon = await settings
      .locator("svg")
      .evaluate((element) => getComputedStyle(element).color);
    const background = await page
      .getByRole("toolbar")
      .evaluate(
        (element) => getComputedStyle(element.parentElement).backgroundColor,
      );
    const ratio =
      (Math.max(luminance(icon), luminance(background)) + 0.05) /
      (Math.min(luminance(icon), luminance(background)) + 0.05);
    assert.ok(ratio >= 4.5, `${appearance}: ${ratio}`);
    assert.equal(await settings.getAttribute("aria-pressed"), "true");
    await settings.focus();
    await page.keyboard.press("ArrowRight");
    const focus = await settings.evaluate((element) => ({
      style: getComputedStyle(element).outlineStyle,
      width: getComputedStyle(element).outlineWidth,
    }));
    assert.equal(focus.style, "solid");
    assert.ok(parseFloat(focus.width) >= 2);
    report.appearances.push({
      appearance,
      icon,
      background,
      contrast: ratio,
      focus,
    });
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Display", exact: true }).click();
  await page.locator("#readerFontSize").focus();
  await page.keyboard.press("End");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1200);
  report.enlargedStart = await endPosition();
  for (let index = 0; index < 12 && !(await endPosition()).visible; index++) {
    await page.getByRole("button", { name: "Next page", exact: true }).click();
    await page.waitForTimeout(300);
  }
  report.enlargedEnd = await endPosition();
  assert.ok(
    report.enlargedEnd.visible,
    "Final publication character must be reachable without vertical clipping",
  );
  await page.screenshot({
    path: output + "/closure-reader-final-line-mobile.png",
  });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  report.checks.push(
    "Reader icon contrast passes in all three independent appearances; selected settings and keyboard activation verified; final passage character reachable at 200% on mobile",
  );
} catch (error) {
  report.failure = error.stack;
  report.text = await page.locator("body").innerText();
  await page.screenshot({ path: output + "/closure-reader-failure.png" });
  process.exitCode = 1;
} finally {
  try {
    await writeFile(
      output + "/closure-reader-report.json",
      JSON.stringify(report, null, 2),
    );
  } finally {
    console.log(JSON.stringify(report));
    await browser.close();
  }
}

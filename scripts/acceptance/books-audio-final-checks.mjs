import assert from "node:assert/strict";
import { chromium } from "playwright";
import { readFile, writeFile, mkdir } from "node:fs/promises";
const base = process.env.FEYLORE_UI10_BROWSER_URL ?? "http://localhost:3000",
  email = process.env.FEYLORE_UI10_EMAIL,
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
const report = { checks: [], errors: [] };
page.on("pageerror", (e) => report.errors.push(e.message));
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
const get = async (route) => {
  const r = await page.request.get(`${base}/api/v1${route}`);
  assert.equal(r.status(), 200, route);
  return (await r.json()).data;
};
const getAll = async (route) => {
  const results = [];
  let cursor;
  do {
    const url = new URL(`${base}/api/v1${route}`);
    if (cursor) url.searchParams.set("cursor", cursor);
    const response = await page.request.get(url.toString());
    assert.equal(response.status(), 200, route);
    const payload = await response.json();
    results.push(...payload.data);
    cursor = payload.page?.nextCursor ?? null;
  } while (cursor);
  return results;
};
try {
  await page.goto(`${base}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(`${base}/`);
  if (!process.argv.includes("--overlay-only")) {
    const audio = await getAll("/audiobooks?limit=50");
    assert.ok(audio.length >= 11);
    report.audioCount = audio.length;
    const work = audio.find((item) => item.title.startsWith("Frankenstein"));
    const detail = await get(`/audiobooks/${work.slug}`);
    for (const representation of detail.representations)
      for (const file of representation.files) {
        assert.ok(!("relativePath" in file) && !("storageLocationId" in file));
      }
    report.checks.push(
      "Actual audiobook detail omits internal storage paths and identifiers",
    );
    const rep = detail.representations.find((rep) =>
      rep.files.some((file) => file.role === "content"),
    );
    const manifest = await get(`/representations/${rep.id}/playback`);
    report.audioManifest = manifest;
    await page.goto(`${base}/audiobooks/${work.slug}`);
    await page
      .getByRole("button", {
        name: /^(Play|Continue Listening|Resume|Listen again)$/,
      })
      .first()
      .click();
    await page.waitForTimeout(1200);
    await page.getByRole("button", { name: "Expand", exact: true }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Chapters", exact: true })
      .click();
    const chapters = page.getByRole("combobox", {
      name: "Chapters",
      exact: true,
    });
    if ((await chapters.count()) === 0) {
      report.embeddedChapterGap =
        "Imported MP4 chapter track was not exposed by metadata extraction; testing the existing device chapter editor separately.";
      const fixture = JSON.parse(
        await readFile(
          ".acceptance/books-audiobooks/curated-audio/manifest.json",
          "utf8",
        ),
      ).find((item) => item.id === 84);
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Pause", exact: true })
        .click();
      await page
        .getByText("Edit chapters on this device", { exact: true })
        .click();
      for (const [seconds, title] of [
        [0, "Excerpt 1"],
        [fixture.chapterBoundaryMs / 1000, "Excerpt 2"],
      ]) {
        await page.evaluate((seconds) => {
          window.__acceptanceAudio.find((audio) => audio.src).currentTime =
            seconds;
        }, seconds);
        await page.waitForTimeout(500);
        await page.getByLabel("Chapter title", { exact: true }).fill(title);
        await page.getByRole("button", { name: /^Add at / }).click();
      }
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Play", exact: true })
        .click();
      report.checks.push(
        "Created two personal chapter stops through the existing device editor; source metadata gap retained",
      );
    }
    assert.equal(await chapters.locator("option").count(), 2);
    await chapters.selectOption("1");
    await page.waitForTimeout(500);
    report.secondChapterTime = await page.evaluate(
      () => window.__acceptanceAudio.find((audio) => audio.src).currentTime,
    );
    assert.ok(report.secondChapterTime > 5);
    report.checks.push("Chapter selector seeks to second chapter");
    await page
      .getByRole("button", { name: "Previous chapter", exact: true })
      .click();
    await page.waitForTimeout(500);
    assert.equal(await chapters.inputValue(), "0");
    await page
      .getByRole("button", { name: "Next chapter", exact: true })
      .click();
    await page.waitForTimeout(500);
    assert.equal(await chapters.inputValue(), "1");
    report.checks.push(
      "Previous/next chapter controls maintain active chapter",
    );
    const chapterEditor = page.getByText("Edit chapters on this device", {
      exact: true,
    });
    if (await chapterEditor.evaluate((element) => element.parentElement.open))
      await chapterEditor.click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("dialog").evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.screenshot({
      path: "tests/visual-baseline/ui10-books-audiobooks/final-player-expanded-mobile.png",
    });
    await page.getByRole("button", { name: "Collapse", exact: true }).click();
    await page.screenshot({
      path: "tests/visual-baseline/ui10-books-audiobooks/final-player-persistent-mobile.png",
    });
    await page.getByRole("button", { name: "Expand", exact: true }).click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => {
      const audio = window.__acceptanceAudio.find((a) => a.src);
      audio.currentTime = audio.duration - 0.25;
    });
    await page.waitForTimeout(2500);
    report.completed = await get(`/audiobooks/${work.slug}`);
    assert.equal(report.completed.userState.progress.completed, true);
    assert.ok(report.completed.userState.progress.durationSeconds > 0);
    report.checks.push(
      "Natural end persists completion flag and duration; the domain resets position for replay",
    );
    if (
      await page.getByRole("button", { name: "Collapse", exact: true }).count()
    )
      await page.getByRole("button", { name: "Collapse", exact: true }).click();
    await page.goto(`${base}/audiobooks/library`);
    await page.screenshot({
      path: "tests/visual-baseline/ui10-books-audiobooks/final-audiobooks-desktop.png",
    });
  }
  const books = await get("/books?q=synchronized&limit=10");
  const overlay = books.find(
    (book) => book.title === "Frankenstein — synchronized excerpt",
  );
  assert.ok(overlay);
  await page.goto(`${base}/read/book/${overlay.slug}`);
  await page
    .getByRole("button", { name: "Play read-along", exact: true })
    .click();
  await page.waitForTimeout(2500);
  report.overlayText = await page.locator("body").innerText();
  report.overlayAudio = await page.evaluate(() =>
    window.__acceptanceAudio.map((audio) => ({
      src: audio.src.startsWith("blob:") ? "blob" : audio.src,
      paused: audio.paused,
      time: audio.currentTime,
      error: audio.error?.message,
    })),
  );
  assert.ok(
    report.overlayAudio.some(
      (audio) => audio.src === "blob" && !audio.paused && audio.time > 0,
    ),
  );
  report.checks.push(
    "Actual synchronized EPUB audio plays through authenticated resources",
  );
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/final-overlay-playing.png",
  });
  await page
    .getByRole("button", { name: "Pause read-along", exact: true })
    .click();
  assert.ok(
    await page.evaluate(() =>
      window.__acceptanceAudio
        .filter((audio) => audio.src.startsWith("blob:"))
        .every((audio) => audio.paused),
    ),
  );
  await page.getByRole("button", { name: "Next segment", exact: true }).click();
  await page.waitForTimeout(1000);
  assert.ok(
    await page.evaluate(() =>
      window.__acceptanceAudio.some(
        (audio) =>
          audio.src.startsWith("blob:") &&
          !audio.paused &&
          audio.currentTime > 5,
      ),
    ),
  );
  await page.getByRole("button", { name: "Back to book", exact: true }).click();
  // Route effects release the navigator/audio after the press completes.
  await page.waitForFunction(
    () =>
      !document.querySelector("iframe.readium-navigator-iframe") &&
      window.__acceptanceAudio.every((audio) => audio.paused),
    undefined,
    { timeout: 3000 },
  );
  assert.ok(
    await page.evaluate(() =>
      window.__acceptanceAudio.every((audio) => audio.paused),
    ),
  );
  report.checks.push(
    "Media Overlay pause, next segment and stop-on-exit verified against native audio",
  );
} catch (e) {
  report.failureText = await page.locator("body").innerText();
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/final-check-failure.png",
  });
  report.failure = e.stack;
  process.exitCode = 1;
} finally {
  try {
    await writeFile(
      `${output}/final-functional-report.json`,
      JSON.stringify(report, null, 2),
    );
  } finally {
    await browser.close();
    console.log(
      JSON.stringify({
        checks: report.checks,
        failure: report.failure,
        failureText: report.failureText,
        errors: report.errors,
        overlayText: report.overlayText,
        overlayAudio: report.overlayAudio,
      }),
    );
  }
}

import { chromium } from "playwright";
import { readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const account = {
  email: process.env.FEYLORE_UI10_EMAIL,
  password: process.env.FEYLORE_UI10_PASSWORD,
};
assert.ok(
  account.email && account.password,
  "Set isolated acceptance credentials",
);
const browser = await chromium.launch({
  executablePath:
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(15000);
const report = { checks: [] };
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
try {
  await page.goto("http://localhost:3000/login");
  await page.locator("#email").fill(account.email);
  await page.locator("#password").fill(account.password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL("http://localhost:3000/");
  const library = await page.request.get(
    "http://localhost:3000/api/v1/audiobooks?q=Alice&limit=100",
  );
  assert.equal(library.status(), 200, "load the uploaded audiobook");
  const works = (await library.json()).data;
  const audiobook = works.find((work) =>
    /alice/i.test(`${work.title} ${work.slug}`),
  );
  assert.ok(
    audiobook?.slug,
    "find an Alice acceptance audiobook by API record",
  );
  await page.goto(
    `http://localhost:3000/audiobooks/${encodeURIComponent(audiobook.slug)}`,
  );
  await page.waitForTimeout(1000);
  await page
    .getByRole("button", { name: /^(Play|Resume|Continue Listening)$/ })
    .first()
    .click();
  await page.waitForTimeout(2000);
  report.playing = await page.evaluate(() => {
    const audio = window.__acceptanceAudio.find((a) => a.src);
    return {
      paused: audio.paused,
      time: audio.currentTime,
      duration: audio.duration,
    };
  });
  assert.equal(report.playing.paused, false);
  await page.evaluate(() => {
    const audio = window.__acceptanceAudio.find((a) => a.src);
    return (audio.currentTime = 45);
  });
  await page.waitForTimeout(6000);
  await page
    .getByRole("button", { name: "Pause", exact: true })
    .first()
    .click();
  await page.waitForTimeout(2000);
  report.beforeReload = await page.evaluate(() => {
    const audio = window.__acceptanceAudio.find((a) => a.src);
    return audio.currentTime;
  });
  await page.reload();
  await page.waitForTimeout(1000);
  await page
    .getByRole("button", { name: /^(Play|Resume|Continue Listening)$/ })
    .first()
    .click();
  await page.waitForTimeout(2000);
  report.afterReload = await page.evaluate(() => {
    const audio = window.__acceptanceAudio.find((a) => a.src);
    return audio.currentTime;
  });
  assert.ok(report.afterReload > 40);
  report.checks.push(
    "Successful local audiobook playback, seek and persisted resume after full reload",
  );
  await page.getByRole("button", { name: "Expand", exact: true }).click();
  await page.waitForTimeout(500);
  report.expandedText = await page.locator("body").innerText();
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/audio-resume-expanded.png",
  });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Playback options", exact: true })
    .click();
  await page.getByLabel("Playback speed", { exact: true }).selectOption("1.25");
  report.speed = await page.evaluate(
    () => window.__acceptanceAudio.find((a) => a.src).playbackRate,
  );
  assert.equal(report.speed, 1.25);
  await page.getByRole("button", { name: "Collapse", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  const mini = page.getByRole("region", { name: /now playing/i });
  report.mobileBounds = await mini.boundingBox();
  assert.ok(Math.abs(report.mobileBounds.width - 390) < 1);
  assert.ok(report.mobileBounds.y + report.mobileBounds.height <= 844 - 60);
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/audio-resume-mobile.png",
  });
  report.checks.push(
    "Expanded player opens; speed changes native playback rate; mobile persistent player captured",
  );
  console.log(JSON.stringify(report));
} catch (e) {
  report.failure = e.stack;
  console.log(JSON.stringify(report));
  process.exitCode = 1;
} finally {
  await writeFile(
    "tests/visual-baseline/ui10-books-audiobooks/audio-resume-report.json",
    JSON.stringify(report, null, 2),
  );
  await browser.close();
}

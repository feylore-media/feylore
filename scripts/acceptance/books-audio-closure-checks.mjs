import assert from "node:assert/strict";
import { chromium } from "playwright";
import { readFile, writeFile, mkdir } from "node:fs/promises";

const base = process.env.FEYLORE_UI10_BROWSER_URL ?? "http://localhost:3000";
const email = process.env.FEYLORE_UI10_EMAIL,
  password = process.env.FEYLORE_UI10_PASSWORD;
assert.ok(email && password);
const output = "tests/visual-baseline/ui10-books-audiobooks";
await mkdir(output, { recursive: true });
const appearance = process.env.FEYLORE_UI10_APPEARANCE;
assert.ok(!appearance || ["light", "dark"].includes(appearance));
const suffix = appearance ? `-${appearance}` : "";
const report = { checks: [], reprocessing: [], errors: [] };
const browser = await chromium.launch({
  executablePath:
    process.env.EDGE_PATH ??
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(15000);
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
const get = async (route) => {
  const response = await page.request.get(`${base}/api/v1${route}`);
  assert.equal(response.status(), 200, route);
  return (await response.json()).data;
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
const reprocess = async (id) => {
  const response = await page.request.post(
    `${base}/api/v1/ingest/items/${id}/reprocess`,
    { headers: { origin: base }, data: { operation: "metadata" } },
  );
  assert.equal(response.status(), 202);
  const { runId } = (await response.json()).data;
  for (let attempt = 0; attempt < 30; attempt++) {
    const job = await get(`/jobs/${runId}`);
    if (job.status === "completed") return runId;
    assert.ok(
      !["failed", "cancelled", "blocked"].includes(job.status),
      JSON.stringify(job),
    );
    await page.waitForTimeout(1000);
  }
  throw new Error(`Metadata reprocessing did not finish within 30s: ${runId}`);
};
try {
  await page.goto(`${base}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(`${base}/`);
  if (appearance) {
    const changed = await page.request.patch(
      base + "/api/v1/settings/appearance",
      { headers: { origin: base }, data: { theme: appearance } },
    );
    assert.equal(changed.status(), 200);
    await page.reload();
    await page.waitForLoadState("networkidle");
  }
  const uploads = JSON.parse(
    await readFile(
      ".acceptance/books-audiobooks/curated-audio/upload-report.json",
      "utf8",
    ),
  );
  const audioLibrary = await getAll("/audiobooks?limit=50");
  // Upgrade retained technical data through the existing owned reprocess API.
  for (const entry of process.argv.includes("--player-only")
    ? []
    : uploads.batches) {
    const itemId = entry.response.data.ingestItemIds[0];
    const before = await get(`/ingest/items/${itemId}`);
    assert.ok(before.workId);
    const subject = audioLibrary.find((work) => work.id === before.workId);
    assert.ok(subject);
    const beforeDetail = await get(`/audiobooks/${subject.slug}`);
    const beforeFiles = beforeDetail.representations
      .flatMap((rep) => rep.files.map((file) => file.id))
      .sort();
    const runId = await reprocess(itemId);
    const after = await get(`/ingest/items/${itemId}`);
    assert.equal(after.workId, before.workId);
    const afterDetail = await get(`/audiobooks/${subject.slug}`);
    const afterFiles = afterDetail.representations
      .flatMap((rep) => rep.files.map((file) => file.id))
      .sort();
    assert.deepEqual(afterFiles, beforeFiles);
    report.reprocessing.push({
      itemId,
      runId,
      files: afterFiles,
      workId: after.workId,
    });
  }
  const work = audioLibrary.find((item) =>
    item.title.startsWith("Frankenstein"),
  );
  const detail = await get(`/audiobooks/${work.slug}`);
  const rep = detail.representations.find((rep) =>
    rep.files.some((file) => file.role === "content"),
  );
  const manifest = await get(`/representations/${rep.id}/playback`);
  assert.equal(manifest.sources[0].chapters.length, 2);
  assert.ok(manifest.creators.includes("Mary Wollstonecraft Shelley"));
  assert.ok(manifest.narrators.length > 0);
  report.manifest = manifest;
  report.checks.push(
    report.reprocessing.length
      ? "Retained M4Bs reprocessed through authorized ingestion; Work/File identities and two embedded chapters retained"
      : "Existing authorized playback manifest exposes two embedded chapters independently of personal overrides",
  );
  await page.goto(`${base}/audiobooks/${work.slug}`);
  await page
    .getByRole("button", {
      name: /^(Play|Continue Listening|Resume|Listen again)$/,
    })
    .first()
    .click();
  await page.getByRole("button", { name: "Expand", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Now playing", exact: true });
  await dialog.getByRole("button", { name: "Pause", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Next chapter", exact: true })
    .click();
  assert.ok(
    await page.evaluate(() =>
      window.__acceptanceAudio.some((audio) => audio.currentTime > 11),
    ),
  );
  assert.ok(
    await dialog
      .getByRole("button", { name: "Next chapter", exact: true })
      .isDisabled(),
  );
  await dialog
    .getByRole("button", { name: "Previous chapter", exact: true })
    .click();
  assert.ok(
    await dialog
      .getByRole("button", { name: "Previous chapter", exact: true })
      .isDisabled(),
  );
  await dialog.getByRole("button", { name: "Chapters", exact: true }).click();
  await dialog
    .getByText("Edit chapters on this device", { exact: true })
    .click();
  await dialog
    .getByLabel("Chapter title", { exact: true })
    .fill("My opening chapter");
  await dialog
    .getByRole("button", { name: "Rename current chapter", exact: true })
    .click();
  const chapterList = dialog.getByRole("combobox", {
    name: "Chapters",
    exact: true,
  });
  assert.match(
    await chapterList.locator("option").first().innerText(),
    /My opening chapter/,
  );
  const overrides = await page.evaluate(() =>
    Object.fromEntries(
      Object.entries(localStorage).filter(([key]) =>
        key.startsWith("feylore.chapters."),
      ),
    ),
  );
  await reprocess(uploads.batches[0].response.data.ingestItemIds[0]);
  assert.deepEqual(
    await page.evaluate(() =>
      Object.fromEntries(
        Object.entries(localStorage).filter(([key]) =>
          key.startsWith("feylore.chapters."),
        ),
      ),
    ),
    overrides,
  );
  const refreshed = await get(`/representations/${rep.id}/playback`);
  assert.equal(refreshed.sources[0].chapters[0].title, "Excerpt 1");
  await dialog
    .getByText("Edit chapters on this device", { exact: true })
    .click();
  await dialog.getByRole("button", { name: "Chapters", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Playback options", exact: true })
    .click();
  await dialog
    .getByLabel("Playback speed", { exact: true })
    .selectOption("1.25");
  assert.ok(
    await page.evaluate(() =>
      window.__acceptanceAudio.some((audio) => audio.playbackRate === 1.25),
    ),
  );
  await dialog
    .getByRole("button", { name: "Playback options", exact: true })
    .click();
  await page.screenshot({
    path: `${output}/closure-player-expanded-desktop${suffix}.png`,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: `${output}/closure-player-expanded-mobile${suffix}.png`,
  });
  await dialog.getByRole("button", { name: "Collapse", exact: true }).click();
  const mini = page.getByRole("region", { name: "Now playing", exact: true });
  const miniBox = await mini.boundingBox();
  report.mobilePlayer = {
    ...miniBox,
    viewport: await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    })),
  };
  assert.ok(miniBox.height <= 80 && miniBox.width === 390);
  assert.equal(
    report.mobilePlayer.viewport.client,
    report.mobilePlayer.viewport.scroll,
  );
  await mini.getByRole("button", { name: "Play", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    window.__acceptanceAudio.some(
      (audio) => !audio.paused && audio.currentTime > 0,
    ),
  );
  await page.screenshot({
    path: `${output}/closure-player-persistent-mobile${suffix}.png`,
  });
  await mini.getByRole("button", { name: "Expand", exact: true }).focus();
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  assert.ok(
    await dialog.evaluate((element) =>
      element.contains(document.activeElement),
    ),
  );
  for (let index = 0; index < 12; index++) {
    await page.keyboard.press("Tab");
    assert.ok(
      await dialog.evaluate((element) =>
        element.contains(document.activeElement),
      ),
    );
  }
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("dialog").count(), 0);
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label") === "Expand",
    undefined,
    { timeout: 2000 },
  );
  assert.ok(
    await mini
      .getByRole("button", { name: "Expand", exact: true })
      .evaluate((element) => element === document.activeElement),
  );
  report.checks.push(
    "Embedded chapter seek/navigation, personal override preservation, native speed, keyboard modal focus/return and compact mobile containment pass",
  );
} catch (error) {
  report.failure = error.stack;
  report.text = await page.locator("body").innerText();
  await page.screenshot({ path: `${output}/closure-audio-failure.png` });
  process.exitCode = 1;
} finally {
  try {
    await writeFile(
      `${output}/closure-audio-report${suffix}.json`,
      JSON.stringify(report, null, 2),
    );
  } finally {
    console.log(JSON.stringify(report));
    await browser.close();
  }
}

import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

const root = process.cwd();
const out = path.join(root, "tests", "visual-baseline", "wave-b");
await mkdir(out, { recursive: true });
let startupPhase = "Vite server initialization";
const startupWatchdog = setTimeout(() => {
  console.error(
    `Audio Wave B browser capture timed out after 45s during ${startupPhase}. ` +
      "Check Vite startup/optimizer diagnostics and confirm no process owns port 5198.",
  );
  process.exit(1);
}, 45_000);
const server = await createServer({
  configFile: false,
  root,
  resolve: { alias: { "@shared": path.join(root, "src/shared") } },
  optimizeDeps: { entries: ["tests/fixtures/visual-audio.html"] },
  plugins: [react()],
  publicDir: path.join(root, "src/web/public"),
  server: { host: "127.0.0.1", port: 5198, strictPort: true },
});
let browser;
try {
  startupPhase = "Vite listener readiness on 127.0.0.1:5198";
  await server.listen();
  console.log("Vite fixture server ready on http://127.0.0.1:5198");
  browser = await chromium.launch({
    executablePath:
      process.env.EDGE_PATH ??
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    headless: true,
    timeout: 15_000,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.setDefaultTimeout(10_000);
  const errors = [];
  const pendingRequests = new Set();
  page.on("request", (request) => pendingRequests.add(request.url()));
  page.on("requestfinished", (request) =>
    pendingRequests.delete(request.url()),
  );
  page.on("console", (message) => {
    if (message.type() === "error")
      console.error(`Browser console: ${message.text()}`);
  });
  page.on("requestfailed", (request) => {
    pendingRequests.delete(request.url());
    console.error(
      `Browser request failed: ${request.url()} (${request.failure()?.errorText})`,
    );
  });
  page.on("pageerror", (error) => errors.push(error.message));
  startupPhase =
    "fixture navigation/readiness at /tests/fixtures/visual-audio.html";
  try {
    await page.goto("http://127.0.0.1:5198/tests/fixtures/visual-audio.html", {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
  } catch (error) {
    console.error(
      `Pending requests at browser navigation failure: ${[...pendingRequests].join(", ") || "none"}`,
    );
    throw error;
  }
  console.log("fixture loaded");
  await page.getByRole("heading", { name: "Artists" }).waitFor();
  clearTimeout(startupWatchdog);
  const search = page.getByRole("searchbox");
  await search.fill("Artist 12");
  console.log("search input accepted");
  await page.waitForFunction(
    () => document.querySelectorAll("a[href*='/artist-']").length === 6,
  );
  await page.locator("select").nth(0).selectOption("addedAt");
  await page.locator("select").nth(1).selectOption("desc");
  if (
    !(await page.locator("a[href*='/artist-']").first().textContent()).includes(
      "125",
    )
  )
    throw new Error("Artist sorting did not place the newest artist first");
  await search.fill("");
  await page.waitForFunction(
    () => document.querySelectorAll("a[href*='/artist-']").length === 50,
  );
  await page.getByRole("button", { name: "Load more" }).click();
  console.log("page two loaded");
  await page.waitForFunction(
    () => document.querySelectorAll("a[href*='/artist-']").length === 100,
  );
  await page.getByRole("button", { name: "Load more" }).click();
  console.log("page three loaded");
  await page.waitForFunction(
    () => document.querySelectorAll("a[href^='/music/artists/']").length < 100,
  );
  const rowCount = await page.locator("[data-virtual-index]").count();
  if (rowCount >= 100)
    throw new Error(`Expected bounded DOM, got ${rowCount} rows`);
  const scroll = page.locator("div[class*='scroll']");
  const focusedRow = page.locator("li[data-virtual-index]").first();
  const focusedIndex = await focusedRow.getAttribute("data-virtual-index");
  await focusedRow.locator("a").focus();
  await scroll.evaluate((element) => (element.scrollTop = 1800));
  if (!(await page.locator(`li[data-virtual-index='${focusedIndex}']`).count()))
    throw new Error("Focused virtual row was unmounted while scrolling");
  await scroll.evaluate((element) => (element.scrollTop = 0));

  for (const theme of ["dark", "light", "alternate"]) {
    await page.evaluate((name) => {
      const root = document.documentElement;
      root.dataset.theme = name === "light" ? "light" : "dark";
      if (name === "alternate")
        root.dataset.visualTheme = "feylore-dev:monochrome";
      else delete root.dataset.visualTheme;
    }, theme);
    await page.screenshot({
      path: path.join(out, `music-artists-desktop-${theme}.png`),
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: path.join(out, `music-artists-mobile-${theme}.png`),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  if (errors.length) throw new Error(errors.join("\n"));
  const requests = await page.evaluate(() => window.visualAudioRequests);
  console.log(
    JSON.stringify({
      screenshots: 6,
      loadedArtists: 125,
      mountedRows: rowCount,
      requests,
      errors,
    }),
  );
} finally {
  await browser?.close();
  await server.close();
}

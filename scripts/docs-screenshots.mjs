import { chromium } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const manifestPath = new URL("./docs-screenshots.json", import.meta.url);
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const baseUrl = process.env.FEYLORE_DOCS_SCREENSHOT_BASE_URL;
const output = path.resolve(
  process.env.FEYLORE_DOCS_SCREENSHOT_DIR ?? "docs-screenshots",
);
const requestedId = process.env.FEYLORE_DOCS_SCREENSHOT_ID;
const requestedGroup = process.env.FEYLORE_DOCS_SCREENSHOT_GROUP;
const requestedTheme = process.env.FEYLORE_DOCS_SCREENSHOT_THEME;
const all = process.env.FEYLORE_DOCS_SCREENSHOT_ALL === "true";

if (!baseUrl) throw new Error("FEYLORE_DOCS_SCREENSHOT_BASE_URL is required");
if (!all && !requestedId && !requestedGroup) {
  throw new Error(
    "Select captures with FEYLORE_DOCS_SCREENSHOT_ID, FEYLORE_DOCS_SCREENSHOT_GROUP, or FEYLORE_DOCS_SCREENSHOT_ALL=true",
  );
}

const selected = manifest.entries.filter((entry) => {
  if (requestedId && entry.id !== requestedId) return false;
  if (requestedGroup && entry.group !== requestedGroup) return false;
  if (requestedTheme && entry.theme !== requestedTheme) return false;
  return true;
});
if (!selected.length)
  throw new Error("No documentation screenshot entries matched");

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const metadata = [];

try {
  for (const entry of selected) {
    const context = await browser.newContext({
      viewport: entry.viewport,
      colorScheme: entry.theme,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.addInitScript(
      ({ theme }) => {
        localStorage.setItem("feylore-docs-screenshot", "true");
        document.documentElement.dataset.theme = theme;
      },
      { theme: entry.theme },
    );
    await page.goto(new URL(entry.path, baseUrl).toString(), {
      waitUntil: "networkidle",
    });

    if (entry.auth) {
      const email = process.env.FEYLORE_DOCS_SCREENSHOT_EMAIL;
      const password = process.env.FEYLORE_DOCS_SCREENSHOT_PASSWORD;
      if (!email || !password) {
        throw new Error(
          `Credentials are required for authenticated capture ${entry.id}`,
        );
      }
      await page.getByLabel(/email/i).fill(email);
      await page.getByLabel(/password/i).fill(password);
      await page.getByRole("button", { name: /sign in/i }).click();
      await page.waitForLoadState("networkidle");
    }

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => document.fonts?.ready);
    await page.waitForFunction(() =>
      [...document.images].every((image) => image.complete),
    );
    await page.screenshot({
      path: path.join(output, `${entry.id}.png`),
      fullPage: true,
    });
    metadata.push({
      ...entry,
      source: {
        url: baseUrl,
        version: process.env.FEYLORE_DOCS_SCREENSHOT_VERSION ?? "unknown",
        commit: process.env.FEYLORE_DOCS_SCREENSHOT_COMMIT ?? "unknown",
      },
      file: `${entry.id}.png`,
    });
    await context.close();
  }
} finally {
  await browser.close();
}

await writeFile(
  path.join(output, "manifest.json"),
  `${JSON.stringify({ version: manifest.version, captures: metadata }, null, 2)}\n`,
);
console.log(
  `Captured ${metadata.length} documentation screenshot(s) to ${output}`,
);

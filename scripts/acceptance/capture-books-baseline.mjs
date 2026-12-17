import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const PORT = Number(process.env.FEYLORE_ACCEPT_PORT ?? "3131");
const BASE = `http://localhost:${PORT}`;
const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://feylore:feylore@127.0.0.1:55432/feylore_books_accept";
const STORAGE_ROOT = path.resolve(
  process.env.STORAGE_ROOT ?? ".acceptance/books-module-storage",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "docs/completed/books-module-acceptance/baseline",
);
const EDGE_PATH =
  process.env.EDGE_PATH ??
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const EMAIL = process.env.FEYLORE_ACCEPT_EMAIL ?? "admin@feylore.local";
const PASSWORD = process.env.FEYLORE_ACCEPT_PASSWORD ?? "FeyloreAccept!2026";

async function waitForReady(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health/ready`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Server at ${url} did not become ready in ${timeoutMs}ms`);
}

async function setTheme(page, mode) {
  const res = await page.evaluate(async (theme) => {
    const r = await fetch("/api/v1/settings/appearance", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ theme }),
    });
    return { status: r.status, body: await r.text() };
  }, mode);
  if (res.status >= 400) {
    throw new Error(`Failed to set theme ${mode}: ${res.status} ${res.body}`);
  }
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(350);
}

async function spaNavigate(page, route) {
  await page.evaluate((target) => {
    window.history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, route);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(450);
}

async function runBatch(browser, batchName, theme, vp, items, manifest) {
  const port = PORT;
  const base = `http://localhost:${port}`;
  const server = spawn(process.execPath, ["dist/server/server/index.js"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOST: "127.0.0.1",
      APP_URL: base,
      DATABASE_URL,
      STORAGE_ROOT,
      SESSION_SECRET: "acceptance-session-secret-books-module-2026",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  server.stdout.on("data", (d) => (logs += d.toString()));
  server.stderr.on("data", (d) => (logs += d.toString()));

  try {
    await waitForReady(base);
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (err) =>
      manifest.errors.push({ batch: batchName, message: err.message }),
    );
    page.on("response", async (res) => {
      if (res.url().includes("/api/v1/") && res.status() >= 400) {
        const text = await res.text().catch(() => "");
        manifest.errors.push({
          batch: batchName,
          url: res.url(),
          status: res.status(),
          body: text.slice(0, 200),
        });
      }
    });

    await page.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
    await page.locator("#email").waitFor({ state: "visible" });
    await page.locator("#email").fill(EMAIL);
    await page.locator("#password").fill(PASSWORD);
    const [loginRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/v1/auth/login")),
      page.locator('button[type="submit"]').click(),
    ]);
    if (!loginRes.ok()) {
      throw new Error(
        `Login failed (${loginRes.status()}): ${await loginRes.text()}`,
      );
    }
    await page.waitForURL(`${base}/`, { timeout: 20000 });
    await page.waitForTimeout(250);

    await setTheme(page, theme);

    for (const item of items) {
      await spaNavigate(page, item.route);
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      const fileName = `${item.id}-${vp.label}-${theme}.png`;
      await page.screenshot({
        path: path.join(OUT_DIR, fileName),
        fullPage: false,
      });
      manifest.screenshots.push({
        id: item.id,
        file: fileName,
        viewport: `${vp.width}x${vp.height}`,
        viewportLabel: vp.label,
        theme,
        density: "default",
        route: item.route,
        scenario: item.scenario,
        horizontalOverflow: overflow,
      });
    }
    await context.close();
  } catch (err) {
    console.error(`Batch ${batchName} failed:`, err);
    console.error("Server logs (tail):\n", logs.slice(-2000));
    throw err;
  } finally {
    server.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 400));
  }
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const manifest = {
    phase: "baseline",
    capturedAt: new Date().toISOString(),
    baseUrl: BASE,
    screenshots: [],
    errors: [],
  };

  const captures = [
    {
      id: "books-landing",
      route: "/books",
      scenario: "curated-24-books-landing",
    },
    {
      id: "books-library-grid",
      route: "/books/library",
      scenario: "curated-library-grid",
    },
    {
      id: "books-series",
      route: "/books/series",
      scenario: "curated-5-series-index",
    },
    {
      id: "books-authors",
      route: "/books/authors",
      scenario: "curated-5-authors-index",
    },
    {
      id: "author-detail",
      route: "/people/clara-vance",
      scenario: "canonical-author-detail",
    },
    {
      id: "work-detail-overview",
      route: "/books/the-lantern-of-veren",
      scenario: "conventional-epub-and-audiobook",
    },
    {
      id: "work-detail-metadata-manifestations",
      route: "/books/the-winter-harbour/metadata",
      scenario: "multiple-editions-baseline-manifestations",
    },
    {
      id: "work-detail-metadata-editor",
      route: "/books/the-lantern-of-veren/edit",
      scenario: "metadata-matrix-editor",
    },
    {
      id: "work-detail-journal",
      route: "/books/the-lantern-of-veren/journal",
      scenario: "bookmarks-annotations-journal",
    },
    {
      id: "work-detail-history",
      route: "/books/the-lantern-of-veren/history",
      scenario: "reading-occurrences-and-sessions",
    },
    {
      id: "work-detail-physical-only",
      route: "/books/the-soundings-of-skagerrak",
      scenario: "physical-only-book",
    },
  ];

  const browser = await chromium.launch({
    executablePath: EDGE_PATH,
    headless: true,
  });

  try {
    await runBatch(
      browser,
      "desktop-dark",
      "dark",
      { label: "desktop", width: 1440, height: 900 },
      captures,
      manifest,
    );
    await runBatch(
      browser,
      "mobile-dark",
      "dark",
      { label: "mobile", width: 390, height: 844 },
      captures,
      manifest,
    );
    await runBatch(
      browser,
      "desktop-light",
      "light",
      { label: "desktop", width: 1440, height: 900 },
      [captures[0], captures[1], captures[5]],
      manifest,
    );

    await fs.writeFile(
      path.join(OUT_DIR, "manifest.json"),
      JSON.stringify(manifest, null, 2),
      "utf8",
    );
    console.log(
      `Captured ${manifest.screenshots.length} baseline screenshots in ${OUT_DIR} (${manifest.errors.length} errors)`,
    );
  } finally {
    await browser.close();
  }
}

main();

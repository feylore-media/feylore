import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const PORT = Number(process.env.FEYLORE_ACCEPT_PORT ?? "3131");
const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://feylore:feylore@127.0.0.1:55432/feylore_books_accept";
const STORAGE_ROOT = path.resolve(
  process.env.STORAGE_ROOT ?? ".acceptance/books-module-storage",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "docs/completed/books-module-acceptance/final",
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

async function setAppearance(page, { theme, density }) {
  const payload = {};
  if (theme) payload.theme = theme;
  if (density) payload.density = density;
  const res = await page.evaluate(async (body) => {
    const r = await fetch("/api/v1/settings/appearance", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.text() };
  }, payload);
  if (res.status >= 400) {
    throw new Error(`Failed to set appearance: ${res.status} ${res.body}`);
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

async function waitForImages(page) {
  await page
    .evaluate(async () => {
      const imgs = Array.from(document.querySelectorAll("img"));
      await Promise.all(
        imgs.map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise((res) => {
            img.addEventListener("load", res, { once: true });
            img.addEventListener("error", res, { once: true });
            setTimeout(res, 2500);
          });
        }),
      );
    })
    .catch(() => {});
}

async function runBatch(browser, batch) {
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

  const results = [];
  try {
    await waitForReady(base);
    const context = await browser.newContext({
      viewport: { width: batch.vp.width, height: batch.vp.height },
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);

    let currentErrors = { console: [], page: [], failedRequests: [] };
    page.on("pageerror", (err) => currentErrors.page.push(String(err)));
    page.on("console", (msg) => {
      if (msg.type() === "error") currentErrors.console.push(msg.text());
    });
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("/favicon")) {
        currentErrors.failedRequests.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(`${base}/login`, { waitUntil: "networkidle" });
    await page.fill('input[type="email"], input[name="email"]', EMAIL);
    await page.fill('input[type="password"], input[name="password"]', PASSWORD);
    await Promise.all([
      page.waitForURL((u) => !u.pathname.includes("/login"), {
        timeout: 15000,
      }),
      page.click('button[type="submit"]'),
    ]);
    await page.waitForLoadState("networkidle").catch(() => {});

    await setAppearance(page, {
      theme: batch.theme,
      density: batch.density ?? "comfortable",
    });

    for (const item of batch.items) {
      currentErrors = { console: [], page: [], failedRequests: [] };
      await spaNavigate(page, item.route);
      if (item.afterNav) {
        await item.afterNav(page);
        await page.waitForTimeout(400);
      }
      await waitForImages(page);

      const metrics = await page.evaluate(() => {
        const overflow =
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth + 2;
        const imgs = Array.from(document.querySelectorAll("img"));
        const brokenImages = imgs
          .filter((img) => img.complete && img.naturalWidth === 0)
          .map((img) => img.getAttribute("src") ?? "(empty)");
        const h1 =
          document.querySelector("h1")?.textContent?.trim() ?? "(no h1)";
        return {
          overflow,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          brokenImages,
          imageCount: imgs.length,
          h1,
        };
      });

      const fileName = `${item.id}.png`;
      const outPath = path.join(OUT_DIR, fileName);
      await page.screenshot({
        path: outPath,
        fullPage: item.fullPage ?? true,
      });

      if (item.afterShot) {
        await item.afterShot(page);
      }

      const record = {
        id: item.id,
        file: fileName,
        route: item.route,
        scenario: item.scenario,
        viewport: `${batch.vp.width}x${batch.vp.height}`,
        theme: batch.theme,
        density: batch.density ?? "comfortable",
        h1: metrics.h1,
        horizontalOverflow: metrics.overflow,
        imageCount: metrics.imageCount,
        brokenImages: metrics.brokenImages,
        consoleErrors: currentErrors.console,
        pageErrors: currentErrors.page,
        failedRequests: currentErrors.failedRequests,
      };
      results.push(record);

      const status =
        record.consoleErrors.length === 0 &&
        record.pageErrors.length === 0 &&
        record.failedRequests.length === 0 &&
        record.brokenImages.length === 0 &&
        !record.horizontalOverflow
          ? "OK"
          : "WARN";
      console.log(
        `[${status}] ${item.id} (${record.viewport} ${record.theme}/${record.density}) h1="${record.h1}" imgs=${record.imageCount} overflow=${record.horizontalOverflow} errs=${record.consoleErrors.length + record.pageErrors.length + record.failedRequests.length + record.brokenImages.length}`,
      );
      if (status !== "OK") {
        console.log(
          "   details:",
          JSON.stringify({
            brokenImages: record.brokenImages,
            consoleErrors: record.consoleErrors,
            pageErrors: record.pageErrors,
            failedRequests: record.failedRequests,
          }),
        );
      }
    }

    await context.close();
  } catch (err) {
    console.error(`Batch ${batch.name} failed:`, err);
    console.error("Server logs tail:", logs.slice(-1200));
    throw err;
  } finally {
    server.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 700));
  }
  return results;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    executablePath: EDGE_PATH,
  });

  const SERIES_LANTERN = "11111111-1111-4111-8111-111111111101";

  const batches = [
    {
      name: "desktop-dark-browse",
      theme: "dark",
      density: "comfortable",
      vp: { width: 1440, height: 900 },
      items: [
        {
          id: "01-books-home-desktop-dark",
          route: "/books",
          scenario: "Books landing page (dark desktop)",
        },
        {
          id: "02-library-grid-desktop-dark",
          route: "/books/library",
          scenario: "Library grid view (dark desktop)",
        },
        {
          id: "03-library-list-desktop-dark",
          route: "/books/library?layout=list",
          scenario: "Library list view (dark desktop)",
        },
        {
          id: "04-library-paginated-filtered-desktop-dark",
          route: "/books/library?sort=author&limit=12&page=2",
          scenario: "Paginated & sorted library page 2 (dark desktop)",
        },
        {
          id: "05-series-browse-desktop-dark",
          route: "/books/series",
          scenario:
            "Series browsing with CoverStack, progress, favorites & tracking",
        },
        {
          id: "06-series-detail-desktop-dark",
          route: `/books/series/${SERIES_LANTERN}`,
          scenario:
            "Series detail with authoritative aggregates & ordered books",
        },
        {
          id: "07-genres-browse-desktop-dark",
          route: "/books/genres",
          scenario: "Genres browsing with CoverStack",
        },
        {
          id: "08-author-detail-desktop-dark",
          route: "/people/clara-vance",
          scenario:
            "Author detail with fixed /content images, Favorite & Track Releases",
        },
      ],
    },
    {
      name: "desktop-dark-work-details",
      theme: "dark",
      density: "comfortable",
      vp: { width: 1440, height: 900 },
      items: [
        {
          id: "09-work-epub-overview-desktop-dark",
          route: "/books/the-lantern-of-veren",
          scenario: "Conventional EPUB + linked audiobook (Overview)",
        },
        {
          id: "10-work-editions-tab-desktop-dark",
          route: "/books/the-winter-harbour/editions",
          scenario:
            "Files & Editions tab (multiple editions + inheritance + custom fields)",
        },
        {
          id: "11-work-multiformat-editions-desktop-dark",
          route: "/books/the-botanists-automaton/editions",
          scenario: "Multiple digital formats (EPUB + PDF + CBZ)",
        },
        {
          id: "12-work-metadata-editor-desktop-dark",
          route: "/books/the-lantern-of-veren/edit",
          scenario: "Metadata editor with Solar icons & UI 1.0 inputs",
        },
        {
          id: "13-work-journal-desktop-dark",
          route: "/books/the-lantern-of-veren/journal",
          scenario: "Journal tab with UI 1.0 Tabs & forms",
        },
        {
          id: "14-work-history-desktop-dark",
          route: "/books/the-lantern-of-veren/history",
          scenario: "History tab with KOInsight-inspired session analytics",
        },
        {
          id: "15-work-multiple-editions-desktop-dark",
          route: "/books/the-winter-harbour",
          scenario: "Work detail — multiple editions",
        },
        {
          id: "16-work-multiformat-desktop-dark",
          route: "/books/the-botanists-automaton",
          scenario: "Work detail — multiple digital formats",
        },
      ],
    },
    {
      name: "desktop-dark-scenarios-and-dialogs",
      theme: "dark",
      density: "comfortable",
      vp: { width: 1440, height: 900 },
      items: [
        {
          id: "17-work-audiobook-desktop-dark",
          route: "/audiobooks/the-lantern-of-veren-audiobook",
          scenario: "Linked Audiobook detail",
        },
        {
          id: "18-work-physical-only-desktop-dark",
          route: "/books/the-soundings-of-skagerrak",
          scenario: "Physical-only book with active loan",
        },
        {
          id: "19-work-incomplete-metadata-desktop-dark",
          route: "/books/untitled-field-notes-1928",
          scenario: "Work with incomplete metadata",
        },
        {
          id: "20-work-unavailable-rep-desktop-dark",
          route: "/books/chronicles-of-the-lost-press",
          scenario: "Work with unavailable & incompatible representation",
        },
        {
          id: "21-rep-replace-dialog-desktop-dark",
          route: "/books/the-botanists-automaton/editions",
          scenario:
            "Representation replacement dialog with locator preservation notice",
          fullPage: false,
          afterNav: async (page) => {
            await page.locator('button:has-text("Replace")').first().click();
            await page.waitForSelector('[role="dialog"]', { timeout: 8000 });
            await page.waitForTimeout(500);
          },
          afterShot: async (page) => {
            await page.keyboard.press("Escape");
            await page.waitForTimeout(250);
          },
        },
        {
          id: "22-rep-remove-dialog-desktop-dark",
          route: "/books/the-botanists-automaton/editions",
          scenario: "Representation removal dialog with live impact preview",
          fullPage: false,
          afterNav: async (page) => {
            await page.locator('button:has-text("Remove")').first().click();
            await page.waitForSelector('[role="dialog"]', { timeout: 8000 });
            await page.waitForTimeout(500);
          },
          afterShot: async (page) => {
            await page.keyboard.press("Escape");
            await page.waitForTimeout(250);
          },
        },
      ],
    },
    {
      name: "desktop-light-and-compact",
      theme: "light",
      density: "comfortable",
      vp: { width: 1440, height: 900 },
      items: [
        {
          id: "24-books-home-desktop-light",
          route: "/books",
          scenario: "Books landing page (light theme)",
        },
        {
          id: "25-library-grid-desktop-light",
          route: "/books/library",
          scenario: "Library grid view (light theme)",
        },
        {
          id: "26-series-browse-desktop-light",
          route: "/books/series",
          scenario: "Series browsing (light theme)",
        },
        {
          id: "27-series-detail-desktop-light",
          route: `/books/series/${SERIES_LANTERN}`,
          scenario: "Series detail (light theme)",
        },
        {
          id: "28-work-detail-desktop-light",
          route: "/books/the-lantern-of-veren",
          scenario: "Work detail (light theme)",
        },
        {
          id: "29-files-editions-desktop-light",
          route: "/books/the-winter-harbour/editions",
          scenario: "Files & Editions (light theme)",
        },
      ],
    },
    {
      name: "desktop-compact-density",
      theme: "dark",
      density: "compact",
      vp: { width: 1440, height: 900 },
      items: [
        {
          id: "30-library-grid-compact-desktop-dark",
          route: "/books/library",
          scenario: "Library grid view (compact density)",
        },
        {
          id: "31-series-browse-compact-desktop-dark",
          route: "/books/series",
          scenario: "Series browsing (compact density)",
        },
      ],
    },
    {
      name: "mobile-dark-core",
      theme: "dark",
      density: "comfortable",
      vp: { width: 390, height: 844 },
      items: [
        {
          id: "32-books-home-mobile-dark",
          route: "/books",
          scenario: "Books landing page (mobile)",
        },
        {
          id: "33-library-grid-mobile-dark",
          route: "/books/library",
          scenario: "Library grid view (mobile)",
        },
        {
          id: "34-library-list-mobile-dark",
          route: "/books/library?layout=list",
          scenario: "Library list view (mobile)",
        },
        {
          id: "35-library-paginated-mobile-dark",
          route: "/books/library?sort=author&limit=12&page=2",
          scenario: "Paginated & sorted library (mobile)",
        },
        {
          id: "36-series-browse-mobile-dark",
          route: "/books/series",
          scenario: "Series browsing (mobile)",
        },
        {
          id: "37-series-detail-mobile-dark",
          route: `/books/series/${SERIES_LANTERN}`,
          scenario: "Series detail (mobile)",
        },
      ],
    },
    {
      name: "mobile-dark-details",
      theme: "dark",
      density: "comfortable",
      vp: { width: 390, height: 844 },
      items: [
        {
          id: "38-work-detail-mobile-dark",
          route: "/books/the-lantern-of-veren",
          scenario: "Work detail (mobile)",
        },
        {
          id: "39-files-editions-mobile-dark",
          route: "/books/the-winter-harbour/editions",
          scenario: "Files & Editions (mobile)",
        },
        {
          id: "40-metadata-editor-mobile-dark",
          route: "/books/the-lantern-of-veren/edit",
          scenario: "Metadata editor (mobile)",
        },
        {
          id: "41-author-detail-mobile-dark",
          route: "/people/clara-vance",
          scenario: "Author detail (mobile)",
        },
        {
          id: "42-rep-remove-dialog-mobile-dark",
          route: "/books/the-botanists-automaton/editions",
          scenario: "Representation removal dialog (mobile)",
          fullPage: false,
          afterNav: async (page) => {
            await page.locator('button:has-text("Remove")').first().click();
            await page.waitForSelector('[role="dialog"]', { timeout: 8000 });
            await page.waitForTimeout(500);
          },
        },
      ],
    },
    {
      name: "reader-regression",
      theme: "dark",
      density: "comfortable",
      vp: { width: 1440, height: 900 },
      items: [
        {
          id: "23-reader-regression-desktop-dark",
          route: "/read/book/the-lantern-of-veren",
          scenario: "EPUB Reader regression check",
          fullPage: false,
          afterNav: async (page) => {
            await page.waitForTimeout(1500);
          },
        },
      ],
    },
  ];

  const allRecords = [];
  try {
    for (const batch of batches) {
      console.log(`\n=== Running batch: ${batch.name} ===`);
      const records = await runBatch(browser, batch);
      allRecords.push(...records);
    }
  } finally {
    await browser.close();
  }

  const manifest = {
    capturedAt: new Date().toISOString(),
    phase: "final",
    totalScreenshots: allRecords.length,
    errorCount: allRecords.reduce(
      (sum, r) =>
        sum +
        r.consoleErrors.length +
        r.pageErrors.length +
        r.failedRequests.length +
        r.brokenImages.length,
      0,
    ),
    overflowCount: allRecords.filter((r) => r.horizontalOverflow).length,
    screenshots: allRecords,
  };

  await fs.writeFile(
    path.join(OUT_DIR, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf8",
  );
  console.log(
    `\nCaptured ${manifest.totalScreenshots} final screenshots. Errors=${manifest.errorCount}, Overflows=${manifest.overflowCount}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

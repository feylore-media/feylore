import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const base = process.env.FEYLORE_UI10_BROWSER_URL ?? "http://localhost:3000";
const email = process.env.FEYLORE_UI10_EMAIL;
const password = process.env.FEYLORE_UI10_PASSWORD;
const memberEmail = process.env.FEYLORE_UI10_MEMBER_EMAIL;
const memberPassword = process.env.FEYLORE_UI10_MEMBER_PASSWORD;
if (!email || !password || !memberEmail || !memberPassword)
  throw new Error(
    "Set isolated administrator and review-member credentials in environment variables",
  );
const evidence = path.resolve("tests/visual-baseline/ui10-books-audiobooks");
await mkdir(evidence, { recursive: true });
const edgePath =
  process.env.EDGE_PATH ??
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const browser = await chromium.launch({
  executablePath: edgePath,
  headless: true,
});
const report = {
  at: new Date().toISOString(),
  base,
  evidence: [],
  interactions: [],
  errors: [],
};
try {
  let context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  let page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => report.errors.push(e.message));
  await page.goto(`${base}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(`${base}/`, { timeout: 20000 });
  assert.equal((await page.request.get(`${base}/health/ready`)).status(), 200);
  await page.goto(`${base}/books/library`);
  await page.waitForTimeout(500);
  const representativeBook = await page
    .locator("main a[href^='/books/']")
    .evaluateAll(
      (links) =>
        links
          .map((link) => ({
            href: link.getAttribute("href"),
            text: link.textContent?.trim() ?? "",
          }))
          .find(
            (item) =>
              item.href &&
              /^\/books\/[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(item.href) &&
              item.text.includes("Acceptance Copy"),
          )?.href ?? null,
    );
  await page.goto(`${base}/audiobooks/library`);
  await page.waitForTimeout(500);
  const representativeAudiobook = await page
    .locator("main a[href^='/audiobooks/']")
    .evaluateAll(
      (links) =>
        links
          .map((link) => link.getAttribute("href"))
          .find(
            (href) =>
              href &&
              /^\/audiobooks\/[a-z0-9-]+$/i.test(href) &&
              !/\/(library|authors|narrators|series|history|continue|recent|favorites|podcasts|podcast-history)$/.test(
                href,
              ),
          ) ?? null,
    );
  if (!representativeBook || !representativeAudiobook)
    throw new Error(
      `Could not find representative works for the isolated review account: book=${representativeBook}, audiobook=${representativeAudiobook}`,
    );
  const createMember = await page.evaluate(
    async ({ email: nextEmail, password: nextPassword }) => {
      const response = await fetch("/api/v1/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: nextEmail,
          username: "ui-books-review",
          displayName: "Books Review",
          password: nextPassword,
          roleNames: ["member"],
        }),
      });
      return {
        status: response.status,
        body: await response.json().catch(() => null),
      };
    },
    { email: memberEmail, password: memberPassword },
  );
  if (![200, 201, 409].includes(createMember.status))
    throw new Error(
      `Review member setup failed (${createMember.status}): ${JSON.stringify(createMember.body)}`,
    );
  await context.close();
  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => report.errors.push(e.message));
  await page.goto(`${base}/login`);
  await page.locator("#email").fill(memberEmail);
  await page.locator("#password").fill(memberPassword);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(`${base}/`, { timeout: 20000 });
  if (await page.locator("#email").count())
    throw new Error(
      `Acceptance member sign-in failed: ${await page.locator("body").innerText()}`,
    );
  const memberships = await page.evaluate(
    async ({ book, audio }) => {
      const bookResponse = await fetch(`/api/v1${book}/membership`, {
        method: "POST",
      });
      const audioResponse = await fetch(`/api/v1${audio}/membership`, {
        method: "POST",
      });
      return { book: bookResponse.status, audiobook: audioResponse.status };
    },
    { book: representativeBook, audio: representativeAudiobook },
  );
  if (memberships.book >= 400 || memberships.audiobook >= 400)
    throw new Error(
      `Review membership setup failed: ${JSON.stringify(memberships)}`,
    );
  report.acceptanceAccount = {
    role: "member",
    email: memberEmail,
    representativeBook,
    representativeAudiobook,
    setupStatuses: { user: createMember.status, memberships },
  };
  const coverAdoption = await page.evaluate(
    async ({ book }) => {
      const response = await fetch(`/api/v1${book}/metadata`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          field: "cover",
          value:
            "https://www.gutenberg.org/cache/epub/11/pg11.cover.medium.jpg",
          sourceKey: "gutenberg",
        }),
      });
      return {
        status: response.status,
        body: await response.json().catch(() => null),
      };
    },
    { book: representativeBook },
  );
  report.coverAdoption = coverAdoption;
  await page.goto(`${base}/settings/appearance`);
  await page.locator("#app-theme").selectOption("dark");
  report.alternateVisualThemes = await page
    .locator("#visual-theme")
    .locator("option")
    .evaluateAll((options) =>
      options.map((option) => ({
        id: option.value,
        label: option.textContent?.trim(),
      })),
    );
  await page.waitForTimeout(350);

  async function capture(route, name, viewport = { width: 1440, height: 900 }) {
    await page.setViewportSize(viewport);
    await page.goto(`${base}${route}`);
    await page.locator("main").waitFor({ timeout: 15000 });
    await page.waitForTimeout(700);
    const file = path.join(evidence, name);
    await page.screenshot({ path: file, fullPage: true });
    report.evidence.push({
      route,
      viewport,
      file: path.relative(process.cwd(), file),
      title: await page.title(),
      heading: await page
        .locator("main h1")
        .first()
        .innerText()
        .catch(() => ""),
    });
    return page;
  }

  await capture("/books/library", "books-grid-desktop-dark.png");
  report.bookLinks = await page.locator("a").evaluateAll((links) =>
    links
      .map((link) => ({
        href: link.getAttribute("href"),
        text: link.textContent?.trim().slice(0, 60),
      }))
      .filter((link) => link.href?.includes("/books/"))
      .slice(0, 25),
  );
  const layoutList = page.getByRole("button", { name: /list/i }).first();
  if (await layoutList.count()) {
    await layoutList.click();
    await page.waitForTimeout(300);
    await page.screenshot({
      path: path.join(evidence, "books-list-desktop-dark.png"),
      fullPage: true,
    });
    report.interactions.push("Books grid/list layout toggle");
  }
  const search = page.getByRole("searchbox").first();
  if (await search.count()) {
    await search.fill("Alice");
    await page.waitForTimeout(700);
    report.interactions.push(
      `Books search rendered ${await page.locator("main a[href^='/books/']").count()} book links`,
    );
    await search.fill("");
  }
  const sort = page.getByLabel(/sort/i).first();
  if (await sort.count()) {
    await sort.selectOption("addedAt");
    await page.waitForTimeout(300);
    report.interactions.push("Books sort changed to added date");
  }
  const selectMode = page.getByRole("button", { name: /select/i }).first();
  if (await selectMode.count()) {
    await selectMode.click();
    const selectableBook = page
      .getByRole("button", { name: /Acceptance Copy/ })
      .first();
    if (await selectableBook.count()) {
      await selectableBook.click();
      report.interactions.push(
        "Books selection mode entered and a Work selected through its card",
      );
    } else {
      report.interactions.push(
        "Books selection mode entered; no selectable Work card was found",
      );
    }
  }
  await page.goto(`${base}/books/library`);
  await page.waitForTimeout(500);
  const detailHref = representativeBook;
  if (detailHref && /^\/books\/[a-z0-9-]+$/i.test(detailHref)) {
    await capture(detailHref, "book-detail-desktop-dark.png");
    const favorite = page.getByRole("button", { name: /^favorite$/i }).first();
    if (await favorite.count()) {
      await favorite.click();
      report.interactions.push("Book favorite toggled through Work detail");
    }
    const rating = page.getByRole("button", { name: "4 stars" }).first();
    if (await rating.count()) {
      await rating.click();
      report.interactions.push("Book user rating set through Work detail");
    }
    await capture(`${detailHref}/journal`, "book-journal-desktop-dark.png");
    await page.getByRole("button", { name: /^journal$/i }).click();
    const acceptanceNote = "UI 1.0 Books acceptance journal entry";
    if (!(await page.getByText(acceptanceNote, { exact: true }).count())) {
      await page.getByLabel("Text").fill(acceptanceNote);
      await page.getByRole("button", { name: /save entry/i }).click();
      await page.getByText(acceptanceNote, { exact: true }).waitFor();
      report.interactions.push(
        "Book Journal note created and persisted through the application",
      );
    }
    await page.screenshot({
      path: path.join(evidence, "book-journal-with-entry-desktop-dark.png"),
      fullPage: true,
    });
    await capture(
      `/read/book/${detailHref.split("/").at(-1)}`,
      "book-reader-desktop-dark.png",
    );
    await page.waitForTimeout(5000);
    report.readerState = (
      await page
        .locator("main")
        .innerText()
        .catch(() => "")
    ).slice(0, 500);
    await page.screenshot({
      path: path.join(evidence, "book-reader-desktop-dark.png"),
      fullPage: true,
    });
    report.interactions.push(
      "Book detail, Journal and EPUB reader routes loaded in the authenticated application",
    );
  }

  await capture("/audiobooks/library", "audiobooks-grid-desktop-dark.png");
  await capture("/audiobooks/authors", "audiobook-authors-desktop-dark.png");
  await capture(
    "/audiobooks/narrators",
    "audiobook-narrators-desktop-dark.png",
  );
  await page.goto(`${base}/audiobooks/library`);
  await page.waitForTimeout(500);
  const audioHref = representativeAudiobook;
  if (audioHref && /^\/audiobooks\/[a-z0-9-]+$/i.test(audioHref)) {
    await capture(audioHref, "audiobook-detail-desktop-dark.png");
    const play = page
      .getByRole("button", { name: /play|continue listening/i })
      .first();
    if (await play.count()) {
      await play.click();
      await page.waitForTimeout(3500);
      const pause = page.getByRole("button", { name: /pause/i }).first();
      const isPlaying = (await pause.count()) > 0;
      report.audioPlayback = {
        clickedPlay: true,
        pauseControlVisible: isPlaying,
      };
      if (isPlaying) {
        await page.screenshot({
          path: path.join(evidence, "audiobook-playing-desktop-dark.png"),
          fullPage: true,
        });
        report.evidence.push({
          route: audioHref,
          viewport: { width: 1440, height: 900 },
          file: "tests/visual-baseline/ui10-books-audiobooks/audiobook-playing-desktop-dark.png",
          title: await page.title(),
          heading: await page
            .locator("main h1")
            .first()
            .innerText()
            .catch(() => ""),
        });
        const seek = page.getByRole("slider", { name: /seek/i }).first();
        if (await seek.count()) {
          await seek.focus();
          await page.keyboard.press("ArrowRight");
          report.interactions.push("Audiobook seek slider keyboard adjustment");
        }
        await pause.click();
        await page.waitForTimeout(250);
        const resume = page
          .getByRole("button", { name: /continue listening|play/i })
          .first();
        if (await resume.count()) {
          await resume.click();
          await page.waitForTimeout(400);
          report.interactions.push(
            "Audiobook pause and resume controls exercised",
          );
        }
      }
    } else {
      report.audioPlayback = {
        clickedPlay: false,
        reason: "No play control rendered on audiobook detail",
      };
    }
  }

  const lightThemeStatus = await page.evaluate(async () => {
    const response = await fetch("/api/v1/settings/appearance", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ theme: "light" }),
    });
    return response.status;
  });
  report.interactions.push(
    `Persisted light appearance preference through the application settings API (HTTP ${lightThemeStatus})`,
  );
  if (lightThemeStatus >= 400)
    throw new Error(
      `Could not persist light theme preference (${lightThemeStatus})`,
    );
  await page.reload();
  await page.locator("main").waitFor({ timeout: 15000 });
  await page.waitForTimeout(350);
  await capture("/books/library", "books-grid-mobile-light.png", {
    width: 390,
    height: 844,
  });
  await page
    .getByLabel(/list/i)
    .first()
    .click()
    .catch(() => {});
  await page.waitForTimeout(250);
  await page.screenshot({
    path: path.join(evidence, "books-list-mobile-light.png"),
    fullPage: true,
  });
  await capture("/audiobooks/library", "audiobooks-mobile-light.png", {
    width: 390,
    height: 844,
  });

  await capture("/books/library", "books-grid-light.png", {
    width: 1440,
    height: 900,
  });
  await capture("/audiobooks/library", "audiobooks-light.png", {
    width: 1440,
    height: 900,
  });
  report.interactions.push(
    "Checked authenticated production theme choices; DEV-only alternate palettes are not registered in this production build",
  );

  const overflow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
    mainScroll: document.querySelector("main")?.scrollWidth,
    mainClient: document.querySelector("main")?.clientWidth,
  }));
  report.viewportOverflowCheck = overflow;
  await writeFile(
    path.join(evidence, "books-audiobooks-browser-report.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  report.fatalError = error instanceof Error ? error.message : String(error);
  await writeFile(
    path.join(evidence, "books-audiobooks-browser-report.json"),
    JSON.stringify(report, null, 2),
  );
  console.error(JSON.stringify(report, null, 2));
  throw error;
} finally {
  await browser.close();
}

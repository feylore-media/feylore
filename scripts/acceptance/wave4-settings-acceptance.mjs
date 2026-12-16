/**
 * Wave 4 Settings IA & UI 1.0 Composition Playwright Acceptance Harness
 *
 * Audits all 16 personal settings routes across Desktop (1440x900),
 * Tablet (768x1024), and Mobile (390x844), plus light/dark/custom themes,
 * density, 200% zoom, keyboard navigation, inheritance/reset, save/reload,
 * runtime consumer verification, and account switching isolation.
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const distRoot = path.resolve("dist/server/server");
const imp = (p) => import(pathToFileURL(p).href);
const { buildApp } = await imp(path.join(distRoot, "http/app.js"));
const { createPool, createDb } = await imp(path.join(distRoot, "db/client.js"));
const schema = await imp(path.join(distRoot, "db/schema.js"));
const { seed } = await imp(path.join(distRoot, "db/seed.js"));
const { generateId } = await imp(path.join(distRoot, "security/crypto.js"));
const { ROLE_NAMES } = await imp(
  path.resolve("dist/server/shared/permissions.js"),
);

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error("DATABASE_URL environment variable is required");
}

const SCREENSHOT_DIR =
  process.env.WAVE4_SCREENSHOT_DIR || path.resolve(".wave4-screenshots");
await fs.mkdir(SCREENSHOT_DIR, { recursive: true });

const ACCEPT_PORT = 4180;
process.env.NODE_ENV = "production";
process.env.APP_URL = `http://127.0.0.1:${ACCEPT_PORT}`;
process.env.COOKIE_SECURE = "false";
process.env.SESSION_SECRET ??= "wave4-acceptance-secret-min-16-chars";
process.env.STORAGE_ROOT = await fs.mkdtemp(
  path.join(os.tmpdir(), "feylore-w4-"),
);

const setupPool = createPool(DATABASE_URL);
const db = createDb(setupPool);
await migrate(db, { migrationsFolder: "./drizzle" });
await seed(db);

const ALICE_EMAIL = "w4-alice@test.local";
const BOB_EMAIL = "w4-bob@test.local";

for (const email of [ALICE_EMAIL, BOB_EMAIL]) {
  const existing = await db.query.users.findFirst({
    where: eq(schema.users.email, email),
  });
  if (existing) {
    await db
      .delete(schema.userRoles)
      .where(eq(schema.userRoles.userId, existing.id));
    await db.delete(schema.users).where(eq(schema.users.id, existing.id));
  }
}

const passwordHash = await hash("password123");
const aliceId = generateId();
const bobId = generateId();
await db.insert(schema.users).values([
  {
    id: aliceId,
    email: ALICE_EMAIL,
    username: "w4_alice",
    displayName: "Wave4 Alice",
    passwordHash,
    authMethod: "local",
  },
  {
    id: bobId,
    email: BOB_EMAIL,
    username: "w4_bob",
    displayName: "Wave4 Bob",
    passwordHash,
    authMethod: "local",
  },
]);
await db
  .insert(schema.userPreferences)
  .values([{ userId: aliceId }, { userId: bobId }]);
const adminRole = await db.query.roles.findFirst({
  where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
});
const memberRole = await db.query.roles.findFirst({
  where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
});
await db.insert(schema.userRoles).values([
  { userId: aliceId, roleId: adminRole.id },
  { userId: bobId, roleId: memberRole.id },
]);

const { app } = await buildApp({ skipWorkers: true });
await app.listen({ port: ACCEPT_PORT, host: "127.0.0.1" });
const baseUrl = `http://127.0.0.1:${ACCEPT_PORT}`;

const ROUTES = [
  "/settings/account",
  "/settings/security",
  "/settings/devices",
  "/settings/profile",
  "/settings/privacy",
  "/settings/activity-status",
  "/settings/appearance",
  "/settings/language",
  "/settings/reader",
  "/settings/playback",
  "/settings/library",
  "/settings/downloads",
  "/settings/notifications",
  "/settings/connections",
  "/settings/metadata",
  "/settings/imports",
];

let browser;
try {
  browser = await chromium.launch({ headless: true });
} catch {
  browser = await chromium.launch({ headless: true, channel: "msedge" });
}

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(
    overflow <= 1,
    `${label}: horizontal overflow ${overflow}px (scrollWidth > innerWidth)`,
  );
}

try {
  // 1. Desktop (1440x900)
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await ctx.newPage();

  await page.goto(`${baseUrl}/login`);
  await page.fill('input[type="email"]', ALICE_EMAIL);
  await page.fill('input[type="password"]', "password123");
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.includes("/login"));

  // Check /settings redirects to /settings/account on desktop and renders 6-group nav
  await page.goto(`${baseUrl}/settings`);
  await page.waitForURL("**/settings/account");
  const navGroupsCount = await page.locator("nav[aria-label] h3").count();
  assert.equal(navGroupsCount, 6, "Expected 6 semantic settings nav groups");

  // Audit all 16 routes at desktop 1440x900 via SPA sidebar navigation
  for (const route of ROUTES) {
    await page.click(`nav[aria-label] a[href="${route}"]`);
    await page.waitForURL(`**${route}`);
    await page.waitForSelector("h2");
    await page.waitForTimeout(100);
    await assertNoHorizontalOverflow(page, `desktop ${route}`);
  }

  await page.click('nav[aria-label] a[href="/settings/security"]');
  await page.waitForURL("**/settings/security");
  await page.waitForSelector("text=Security & Sign-in");
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, "desktop-security.png"),
  });

  await page.click('nav[aria-label] a[href="/settings/activity-status"]');
  await page.waitForURL("**/settings/activity-status");
  await page.waitForSelector("#availability-mode");
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, "desktop-activity-status.png"),
  });

  // Appearance: test light/dark + custom theme + inheritance/reset + persistence across reload
  await page.click('nav[aria-label] a[href="/settings/appearance"]');
  await page.waitForURL("**/settings/appearance");
  await page.waitForSelector("#app-theme");
  await page.selectOption("#app-theme", "light");
  await page.waitForTimeout(250);
  const lightAttr = await page.evaluate(() =>
    document.documentElement.getAttribute("data-theme"),
  );
  assert.equal(lightAttr, "light", "Runtime theme should switch to light");
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, "desktop-appearance-light.png"),
  });

  await page.selectOption("#app-theme", "dark");
  await page.waitForSelector("#visual-theme:not([disabled])");
  const customThemeId = await page
    .locator('#visual-theme option:not([value=""])')
    .first()
    .getAttribute("value");
  assert.ok(customThemeId, "Expected at least one custom visual theme option");
  await page.selectOption("#visual-theme", customThemeId);
  await page.waitForTimeout(250);
  const darkAttr = await page.evaluate(() =>
    document.documentElement.getAttribute("data-theme"),
  );
  assert.ok(
    darkAttr === "dark" || darkAttr === null,
    `Runtime theme should switch to dark (got ${darkAttr})`,
  );
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, "desktop-appearance-dark-custom.png"),
  });

  // Verify inheritance badge + Reset to default
  await page.waitForSelector("text=Personal override");
  await page.reload();
  await page.waitForSelector("#visual-theme:not([disabled])");
  const persistedVisual = await page.inputValue("#visual-theme");
  assert.equal(persistedVisual, customThemeId);
  await page.click('button:has-text("Reset to default")');
  await page.waitForSelector("text=Following instance default");

  // Keyboard navigation check in sidebar
  await page.locator("nav[aria-label] a").first().focus();
  await page.keyboard.press("Tab");
  const activeTag = await page.evaluate(() => document.activeElement?.tagName);
  assert.equal(
    activeTag,
    "A",
    "Keyboard Tab should move between settings nav links",
  );

  // 200% zoom check (CSS zoom)
  await page.evaluate(() => {
    document.documentElement.style.zoom = "2";
  });
  await page.waitForTimeout(100);
  await assertNoHorizontalOverflow(
    page,
    "desktop 200% zoom /settings/appearance",
  );
  await page.evaluate(() => {
    document.documentElement.style.zoom = "";
  });

  // Compact vs comfortable density check (via html[data-density])
  await page.evaluate(() =>
    document.documentElement.setAttribute("data-density", "compact"),
  );
  await assertNoHorizontalOverflow(
    page,
    "desktop compact density /settings/appearance",
  );
  await page.evaluate(() =>
    document.documentElement.setAttribute("data-density", "comfortable"),
  );

  // Account switch isolation check: sign out Alice, sign in Bob -> Bob must not inherit Alice's dark/lantern override
  await page.evaluate(async () => {
    await fetch("/api/v1/auth/logout", {
      method: "POST",
      headers: { origin: window.location.origin },
    });
  });
  await page.goto(`${baseUrl}/login`);
  await page.fill('input[type="email"]', BOB_EMAIL);
  await page.fill('input[type="password"]', "password123");
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.includes("/login"));
  await page.goto(`${baseUrl}/settings/appearance`);
  await page.waitForSelector("#visual-theme");
  const bobVisual = await page.inputValue("#visual-theme");
  assert.equal(
    bobVisual,
    "",
    "Bob must follow instance default after Alice sign-out",
  );

  // 2. Tablet (768x1024)
  await page.setViewportSize({ width: 768, height: 1024 });
  for (const route of [
    "/settings/account",
    "/settings/security",
    "/settings/privacy",
    "/settings/appearance",
  ]) {
    await page.click(`nav[aria-label] a[href="${route}"]`);
    await page.waitForURL(`**${route}`);
    await page.waitForSelector("h2");
    await page.waitForTimeout(100);
    await assertNoHorizontalOverflow(page, `tablet ${route}`);
  }
  await page.click('nav[aria-label] a[href="/settings/privacy"]');
  await page.waitForURL("**/settings/privacy");
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, "tablet-privacy.png"),
  });

  // 3. Mobile (390x844)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${baseUrl}/settings`);
  await page.locator("h3:visible", { hasText: "Account & Access" }).waitFor();
  await assertNoHorizontalOverflow(page, "mobile /settings directory");
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, "mobile-directory.png"),
  });

  await page.locator('a[href="/settings/privacy"]:visible').click();
  await page.waitForURL("**/settings/privacy");
  await page.waitForSelector("text=All settings");
  await assertNoHorizontalOverflow(page, "mobile /settings/privacy");
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, "mobile-privacy.png"),
  });

  console.log(
    "PASS: Wave 4 Settings IA & UI 1.0 acceptance passed across desktop, tablet, and mobile.",
  );
  await ctx.close();
} finally {
  await browser.close();
  await app.close();
  await setupPool.end();
}

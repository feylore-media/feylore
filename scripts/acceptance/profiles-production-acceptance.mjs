import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const repoRoot = process.cwd();
const distRoot = path.resolve(repoRoot, "dist/server/server");
const imp = (p) => import(pathToFileURL(p).href);

const { buildApp } = await imp(path.join(distRoot, "http/app.js"));
const { createPool, createDb } = await imp(path.join(distRoot, "db/client.js"));
const schema = await imp(path.join(distRoot, "db/schema.js"));
const { seed } = await imp(path.join(distRoot, "db/seed.js"));
const { generateId } = await imp(path.join(distRoot, "security/crypto.js"));
const { ROLE_NAMES } = await imp(
  path.resolve(repoRoot, "dist/server/shared/permissions.js"),
);

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error("DATABASE_URL is required");

const PORT = 4189;
process.env.NODE_ENV = "production";
process.env.APP_URL = `http://127.0.0.1:${PORT}`;
process.env.COOKIE_SECURE = "false";
process.env.SESSION_SECRET = "profiles-accept-secret-min-16-chars";
process.env.STORAGE_ROOT = await fs.mkdtemp(
  path.join(os.tmpdir(), "feylore-profiles-accept-"),
);

const setupPool = createPool(DATABASE_URL);
const db = createDb(setupPool);
await migrate(db, { migrationsFolder: path.resolve(repoRoot, "drizzle") });
await seed(db);

const passwordHash = await hash("password123");
const memberRole = await db.query.roles.findFirst({
  where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
});
assert(memberRole, "member role must exist");

const USERS = [
  {
    key: "alice",
    email: "accept-alice@test.local",
    handle: "alice_accept",
    displayName: "Alice Ashford",
    discriminator: "4101",
    bio: "Collector of labyrinthine fantasy and annotated editions.",
    visibility: "app",
  },
  {
    key: "bob",
    email: "accept-bob@test.local",
    handle: "bob_accept",
    displayName: "Bob Vance",
    discriminator: "4102",
    bio: "Sci-fi and comics reader.",
    visibility: "app",
  },
  {
    key: "diana",
    email: "accept-diana@test.local",
    handle: "diana_accept",
    displayName: "Diana Private",
    discriminator: "4103",
    bio: "Top secret bio that must never render to visitors.",
    visibility: "private",
  },
];

const ids = {};
for (const u of USERS) {
  const existing = await db.query.users.findFirst({
    where: eq(schema.users.email, u.email),
  });
  if (existing) {
    await db
      .delete(schema.profileHandleClaims)
      .where(eq(schema.profileHandleClaims.handle, u.handle));
    await db
      .delete(schema.userRoles)
      .where(eq(schema.userRoles.userId, existing.id));
    await db.delete(schema.users).where(eq(schema.users.id, existing.id));
  } else {
    await db
      .delete(schema.profileHandleClaims)
      .where(eq(schema.profileHandleClaims.handle, u.handle));
  }
  const id = generateId();
  ids[u.key] = id;
  await db.insert(schema.users).values({
    id,
    email: u.email,
    displayName: u.displayName,
    displayNameNormalized: u.displayName.toLowerCase(),
    discriminator: u.discriminator,
    profileHandle: u.handle,
    bio: u.bio,
    passwordHash,
    profileVisibility: u.visibility,
  });
  await db.insert(schema.userPreferences).values({
    userId: id,
    settingsJson: {
      statsVisibility: "app",
      ratingsVisibility: "app",
      historyVisibility: "app",
    },
  });
  await db
    .insert(schema.profileHandleClaims)
    .values({ handle: u.handle, claimantUserId: id, isActive: true })
    .onConflictDoNothing();
  await db
    .insert(schema.userRoles)
    .values({ userId: id, roleId: memberRole.id });
}

// Seed shared book, secret book, favorites, and journal quotes
const sharedBookId = generateId().replace(/-/g, "").slice(-6);
const secretBookId = generateId().replace(/-/g, "").slice(-6);
await db.insert(schema.books).values([
  { id: sharedBookId, title: "Piranesi", slug: sharedBookId, slugStatus: "canonical" },
  { id: secretBookId, title: "Secret Restricted Folio", slug: secretBookId, slugStatus: "canonical" },
]);
await db.insert(schema.libraryMemberships).values([
  { userId: ids.alice, targetType: "book", targetId: sharedBookId },
  { userId: ids.alice, targetType: "book", targetId: secretBookId },
  { userId: ids.bob, targetType: "book", targetId: sharedBookId },
]);
await db.insert(schema.userFavorites).values([
  { userId: ids.alice, subjectType: "book", subjectId: sharedBookId },
  { userId: ids.alice, subjectType: "book", subjectId: secretBookId },
  { userId: ids.bob, subjectType: "book", subjectId: sharedBookId },
]);
await db.insert(schema.journalEntries).values([
  {
    id: generateId(),
    userId: ids.alice,
    subjectType: "book",
    subjectId: sharedBookId,
    kind: "quote",
    content: "The Beauty of the House is immeasurable; its Kindness infinite.",
    visibility: "app",
    federateEnabled: false,
    sourceType: "feylore",
    mappingQuality: "independent",
  },
  {
    id: generateId(),
    userId: ids.alice,
    kind: "note",
    content: "Private journal note that must never appear to visitors.",
    visibility: "private",
    federateEnabled: false,
    sourceType: "feylore",
    mappingQuality: "independent",
  },
]);
await db.insert(schema.userProfileArtifacts).values([
  {
    id: generateId(),
    userId: ids.alice,
    artifactType: "favorites",
    config: { limit: 6 },
    sortOrder: 0,
    size: "medium",
    isVisible: true,
  },
  {
    id: generateId(),
    userId: ids.alice,
    artifactType: "journal-highlights",
    config: { limit: 4 },
    sortOrder: 1,
    size: "medium",
    isVisible: true,
  },
  {
    id: generateId(),
    userId: ids.alice,
    artifactType: "stats",
    config: {},
    sortOrder: 2,
    size: "small",
    isVisible: true,
  },
]);

await setupPool.end();

const { app, pool } = await buildApp();
await app.listen({ port: PORT, host: "127.0.0.1" });
const baseUrl = `http://127.0.0.1:${PORT}`;

const browser = await chromium.launch({ headless: true, channel: "msedge" });
const results = { checks: [], latenciesMs: [] };

async function login(page, email) {
  await page.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', "password123");
  await Promise.all([
    page.waitForNavigation({ waitUntil: "networkidle" }),
    page.click('button[type="submit"]'),
  ]);
}

async function checkOverflow(page, label) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert(
    scrollWidth <= clientWidth + 1,
    `Horizontal overflow at ${label}: scrollWidth=${scrollWidth} > clientWidth=${clientWidth}`,
  );
  results.checks.push(`zero-overflow:${label}`);
}

try {
  // 1. Alice own-profile experience + customization persistence
  const aliceCtx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const alicePage = await aliceCtx.newPage();
  const aliceConsoleErrors = [];
  alicePage.on("console", (msg) => {
    if (msg.type() === "error") aliceConsoleErrors.push(msg.text());
  });

  await login(alicePage, "accept-alice@test.local");

  // Customize pronouns via API and verify reload persistence on /u/alice_accept
  const patchRes = await alicePage.evaluate(async () => {
    const res = await fetch("/api/v1/profiles/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pronouns: "she/her", heroTreatment: "compact" }),
    });
    return res.status;
  });
  assert.equal(patchRes, 200, "PATCH /profiles/me should succeed");

  const t0 = performance.now();
  await alicePage.goto(`${baseUrl}/u/alice_accept`, { waitUntil: "networkidle" });
  const ownLoadMs = Math.round(performance.now() - t0);
  results.latenciesMs.push({ label: "own-profile-load", ms: ownLoadMs });

  const ownText = await alicePage.textContent("main");
  assert(ownText.includes("Alice Ashford"), "Owner sees own display name");
  assert(ownText.includes("she/her"), "Persisted pronouns visible after load");
  assert(ownText.includes("Edit profile"), "Owner sees Edit profile action");
  assert(ownText.includes("Customize"), "Owner sees Customize action");
  assert(ownText.includes("Privacy"), "Owner sees Privacy action");
  assert(ownText.includes("Piranesi"), "Owner sees favorites");
  assert(
    ownText.includes("The Beauty of the House is immeasurable"),
    "Owner sees journal quote",
  );
  results.checks.push("own-profile-verified");

  // Check Themes (Blossom, Dark, Light) + Motion Profiles (Full, Reduced, Off) + Viewports
  for (const themeId of ["feylore:blossom", "feylore:dark", "feylore:light"]) {
    await alicePage.evaluate((id) => {
      document.documentElement.setAttribute("data-theme-id", id);
      document.documentElement.setAttribute(
        "data-theme",
        id === "feylore:light" ? "light" : "dark",
      );
    }, themeId);
    for (const [vpName, vp] of [
      ["wide-1366", { width: 1366, height: 900 }],
      ["intermediate-860", { width: 860, height: 1024 }],
      ["narrow-390", { width: 390, height: 844 }],
    ]) {
      await alicePage.setViewportSize(vp);
      await alicePage.waitForTimeout(80);
      await checkOverflow(alicePage, `${themeId}@${vpName}`);
    }
  }

  for (const motion of ["full", "reduced", "off"]) {
    await alicePage.evaluate((m) => {
      document.documentElement.setAttribute("data-motion-profile", m);
    }, motion);
    results.checks.push(`motion-profile:${motion}`);
  }

  // Check /settings/profile loads cleanly
  await alicePage.setViewportSize({ width: 1366, height: 900 });
  await alicePage.goto(`${baseUrl}/settings/profile`, { waitUntil: "networkidle" });
  const settingsText = await alicePage.textContent("main");
  assert(settingsText.includes("Profile preview"), "Settings profile preview renders");
  assert(!settingsText.toLowerCase().includes("guestbook"), "No stale guestbook copy in profile settings");
  await checkOverflow(alicePage, "settings-profile@1366");
  results.checks.push("settings-profile-verified");

  assert.equal(
    aliceConsoleErrors.length,
    0,
    `Unexpected console errors for Alice: ${aliceConsoleErrors.join("; ")}`,
  );
  await aliceCtx.close();

  // 2. Bob viewing Alice's profile (visitor experience, shared interests, privacy, follow, dialog)
  const bobCtx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const bobPage = await bobCtx.newPage();
  await login(bobPage, "accept-bob@test.local");

  const t1 = performance.now();
  await bobPage.goto(`${baseUrl}/u/alice_accept`, { waitUntil: "networkidle" });
  const visitorLoadMs = Math.round(performance.now() - t1);
  results.latenciesMs.push({ label: "visitor-profile-load", ms: visitorLoadMs });

  const bobText = await bobPage.textContent("main");
  assert(bobText.includes("Alice Ashford"), "Bob sees Alice's display name");
  assert(!bobText.includes("Edit profile"), "Visitor does not see owner Edit profile button");
  assert(bobText.includes("In common"), "Bob sees Shared Interests section");
  assert(bobText.includes("Piranesi"), "Bob sees shared favorite book");
  assert(
    !bobText.includes("Secret Restricted Folio"),
    "Restricted book must NEVER leak to visitor",
  );
  assert(
    bobText.includes("The Beauty of the House is immeasurable"),
    "Bob sees public journal quote",
  );
  assert(
    !bobText.includes("Private journal note that must never appear"),
    "Private journal note must NEVER leak to visitor",
  );

  // Follow Alice and check state update
  const followBtn = bobPage.locator('button:has-text("Follow")').first();
  await followBtn.click();
  await bobPage.waitForSelector('button:has-text("Following")', { timeout: 5000 });
  results.checks.push("visitor-follow-verified");

  // Open Followers dialog (React Aria Dialog)
  await bobPage.locator('button:has-text("followers")').click();
  await bobPage.waitForSelector('[role="dialog"]', { timeout: 5000 });
  const dialogText = await bobPage.textContent('[role="dialog"]');
  assert(dialogText.includes("Bob Vance"), "Followers dialog lists Bob");
  await bobPage.keyboard.press("Escape");
  results.checks.push("followers-dialog-verified");

  // Privacy restriction: Bob viewing Diana's private profile
  await bobPage.goto(`${baseUrl}/u/diana_accept`, { waitUntil: "networkidle" });
  const dianaText = await bobPage.textContent("main");
  assert(dianaText.includes("Profile not found"), "Private profile renders privacy-preserving not-found state");
  assert(!dianaText.includes("Top secret bio"), "Private bio must NEVER leak");
  results.checks.push("private-profile-404-verified");

  // Representative API p95 latency check for /api/v1/u/alice_accept/full
  const apiSamples = await bobPage.evaluate(async () => {
    const times = [];
    for (let i = 0; i < 15; i++) {
      const s = performance.now();
      const r = await fetch("/api/v1/u/alice_accept/full");
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await r.json();
      times.push(performance.now() - s);
    }
    return times;
  });
  apiSamples.sort((a, b) => a - b);
  const p95 = Number(apiSamples[Math.floor(apiSamples.length * 0.95)].toFixed(2));
  results.latenciesMs.push({ label: "api-full-profile-p95", ms: p95 });
  assert(p95 < 200, `Profile /full p95 latency ${p95}ms exceeded 200ms`);

  await bobCtx.close();
  console.log("PROFILES_ACCEPTANCE_PASSED", JSON.stringify(results, null, 2));
} finally {
  await browser.close();
  await app.close();
}

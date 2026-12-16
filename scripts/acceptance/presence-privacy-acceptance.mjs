/**
 * Repeatable multi-user Playwright acceptance harness for:
 *  - Wave 2: Rich activity presence, custom status, invisibility, SSE live updates & revocation
 *  - Wave 3: Privacy disclosure controls (statsVisibility, ratingsVisibility, historyVisibility, profileVisibility)
 *
 * Usage:
 *   $env:DATABASE_URL="postgres://..." ; node scripts/acceptance/presence-privacy-acceptance.mjs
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

const ACCEPT_PORT = 4179;
process.env.NODE_ENV = "production";
process.env.APP_URL = `http://127.0.0.1:${ACCEPT_PORT}`;
process.env.COOKIE_SECURE = "false";
process.env.SESSION_SECRET ??= "acceptance-session-secret-min-16-chars";
process.env.STORAGE_ROOT = await fs.mkdtemp(
  path.join(os.tmpdir(), "feylore-accept-"),
);

const setupPool = createPool(DATABASE_URL);
const db = createDb(setupPool);
await migrate(db, { migrationsFolder: "./drizzle" });
await seed(db);

const ALICE_EMAIL = "accept-alice@test.local";
const BOB_EMAIL = "accept-bob@test.local";

for (const email of [ALICE_EMAIL, BOB_EMAIL]) {
  const existing = await db.query.users.findFirst({
    where: eq(schema.users.email, email),
  });
  if (existing) {
    await db
      .delete(schema.userStatFacts)
      .where(eq(schema.userStatFacts.userId, existing.id));
    await db
      .delete(schema.userRatings)
      .where(eq(schema.userRatings.userId, existing.id));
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
    username: "accept_alice",
    displayName: "Accept Alice",
    passwordHash,
    authMethod: "local",
  },
  {
    id: bobId,
    email: BOB_EMAIL,
    username: "accept_bob",
    displayName: "Accept Bob",
    passwordHash,
    authMethod: "local",
  },
]);

await db
  .insert(schema.userPreferences)
  .values([{ userId: aliceId }, { userId: bobId }]);

const memberRole = await db.query.roles.findFirst({
  where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
});
await db.insert(schema.userRoles).values([
  { userId: aliceId, roleId: memberRole.id },
  { userId: bobId, roleId: memberRole.id },
]);

const { app, ctx, pool } = await buildApp({ skipWorkers: true });
const address = await app.listen({ port: ACCEPT_PORT, host: "127.0.0.1" });
const baseUrl =
  typeof address === "string" ? address : `http://127.0.0.1:${address.port}`;

async function apiLogin(email) {
  const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseUrl },
    body: JSON.stringify({ email, password: "password123" }),
  });
  assert.equal(res.status, 200);
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie, "expected session cookie");
  return setCookie.split(";")[0];
}

const aliceCookie = await apiLogin(ALICE_EMAIL);

// Seed a shared book, rating, stat fact, and profile artifacts for Alice.
const bookRes = await fetch(`${baseUrl}/api/v1/books`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    origin: baseUrl,
    cookie: aliceCookie,
  },
  body: JSON.stringify({ title: "Acceptance Shared Novel" }),
});
assert.equal(bookRes.status, 201);
const bookId = (await bookRes.json()).data.id;
await ctx.libraryMembership.add(aliceId, "book", bookId);
await ctx.libraryMembership.add(bobId, "book", bookId);

await db.insert(schema.userRatings).values({
  id: generateId(),
  userId: aliceId,
  subjectType: "book",
  subjectId: bookId,
  rating: 10,
});
await db.insert(schema.userStatFacts).values({
  id: generateId(),
  userId: aliceId,
  kind: "rated",
  mediaType: "books",
  subjectType: "book",
  subjectId: bookId,
  value: 10,
  ratingScale: 5,
  visibility: "public",
  source: "user_rating",
  sourceKey: `book:${bookId}:rated`,
  occurredAt: new Date(),
});
for (const artifact of [
  { artifactType: "recent-five-star", config: {} },
  { artifactType: "stats", config: {} },
]) {
  const artRes = await fetch(`${baseUrl}/api/v1/profiles/me/artifacts`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: baseUrl,
      cookie: aliceCookie,
    },
    body: JSON.stringify({ ...artifact, isVisible: true }),
  });
  assert.equal(artRes.status, 201);
}

let browser;
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
      : {}),
  });
} catch {
  browser = await chromium.launch({ headless: true, channel: "msedge" });
}

try {
  const aliceCtx = await browser.newContext();
  const bobCtx = await browser.newContext();
  const alicePage = await aliceCtx.newPage();
  const bobPage = await bobCtx.newPage();

  // Sign in Alice and Bob via UI
  for (const [page, email] of [
    [alicePage, ALICE_EMAIL],
    [bobPage, BOB_EMAIL],
  ]) {
    await page.goto(`${baseUrl}/login`);
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', "password123");
    await page.click('button[type="submit"]');
    await page.waitForURL((url) => !url.pathname.includes("/login"));
  }

  // Alice visits /settings/privacy and sets presence=public, stats=public, ratings=private, history=private
  await alicePage.goto(`${baseUrl}/settings/privacy`);
  await alicePage.waitForSelector("#stats-visibility");
  await alicePage.selectOption("#presence-visibility", "public");
  await alicePage.selectOption("#stats-visibility", "public");
  await alicePage.selectOption("#ratings-visibility", "private");
  await alicePage.selectOption("#history-visibility", "private");

  // Bob opens Alice's profile
  await bobPage.goto(`${baseUrl}/users/accept_alice`);
  await bobPage.waitForSelector("text=Accept Alice");

  // Wave 2: Alice sets custom status via API and Bob receives live SSE update without reload
  await alicePage.evaluate(async () => {
    await fetch("/api/v1/presence/status", {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: window.location.origin,
      },
      body: JSON.stringify({
        availabilityMode: "dnd",
        customStatus: { text: "Reading live", emoji: "📖" },
      }),
    });
  });
  await bobPage.waitForSelector("text=Reading live", { timeout: 10000 });

  // Alice switches to invisible -> Bob sees live removal of custom status
  await alicePage.evaluate(async () => {
    await fetch("/api/v1/presence/status", {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: window.location.origin,
      },
      body: JSON.stringify({ availabilityMode: "invisible" }),
    });
  });
  await bobPage.waitForFunction(
    () => !document.body.innerText.includes("Reading live"),
    undefined,
    { timeout: 10000 },
  );

  // Wave 3: Verify Bob sees aggregate stats count (statsVisibility=public) but NOT highlights/ratings (ratingsVisibility=private)
  const statsPrivate = await bobPage.evaluate(async () => {
    const res = await fetch(
      "/api/v1/profiles/accept_alice/stats?from=2000-01-01&to=2100-12-31",
    );
    return res.json();
  });
  assert.equal(statsPrivate.data.rating.count, 1);
  assert.equal(statsPrivate.data.highlights.length, 0);

  // Alice changes ratingsVisibility -> public in UI; Bob checks without logging out
  await alicePage.selectOption("#ratings-visibility", "public");
  await alicePage.waitForTimeout(300);
  const statsPublic = await bobPage.evaluate(async () => {
    const res = await fetch(
      "/api/v1/profiles/accept_alice/stats?from=2000-01-01&to=2100-12-31",
    );
    return res.json();
  });
  assert.equal(statsPublic.data.highlights.length, 1);

  // Alice changes profileVisibility -> private; Bob sees 404/unavailable
  await alicePage.selectOption("#profile-visibility-authoritative", "private");
  await alicePage.waitForTimeout(300);
  const bobProfileAfterPrivate = await bobPage.evaluate(async () => {
    const res = await fetch("/api/v1/profiles/accept_alice/full");
    return res.status;
  });
  assert.equal(bobProfileAfterPrivate, 404);

  console.log("PASS: Wave 2 SSE & Wave 3 Privacy browser acceptance passed.");
  await aliceCtx.close();
  await bobCtx.close();
} finally {
  await browser.close();
  await app.close();
  await setupPool.end();
}

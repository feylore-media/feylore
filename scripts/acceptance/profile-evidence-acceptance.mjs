/**
 * Visitor-Facing Profile & Editor Evidence Playwright Acceptance Harness
 *
 * Seeds realistic populated, customized, minimal, and privacy-restricted
 * profiles with real uploaded artwork, links, shelves, and artifacts, then
 * captures desktop (1440x900) and mobile (390x844) screenshots of actual
 * visitor-facing `/users/:username` pages plus the `/settings/profile` editor.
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
  process.env.PROFILE_SCREENSHOT_DIR || path.resolve(".profile-screenshots");
await fs.mkdir(SCREENSHOT_DIR, { recursive: true });

const ACCEPT_PORT = 4181;
process.env.NODE_ENV = "production";
process.env.APP_URL = `http://127.0.0.1:${ACCEPT_PORT}`;
process.env.COOKIE_SECURE = "false";
process.env.SESSION_SECRET ??= "profile-evidence-secret-min-16-chars";
process.env.STORAGE_ROOT = await fs.mkdtemp(
  path.join(os.tmpdir(), "feylore-prof-"),
);

const setupPool = createPool(DATABASE_URL);
const db = createDb(setupPool);
await migrate(db, { migrationsFolder: "./drizzle" });
await seed(db);

const USERS = [
  {
    key: "alice",
    email: "prof-alice@test.local",
    username: "alice_default",
    displayName: "Alice Ashford",
    bio: "Collector of labyrinthine fantasy, annotated paperbacks, and late-night reading sessions.",
    pronouns: "she/her",
    visibility: "public",
  },
  {
    key: "clara",
    email: "prof-clara@test.local",
    username: "clara_custom",
    displayName: "Clara Vance",
    bio: "Cataloguing speculative fiction, tabletop campaigns, and quiet soundtracks.",
    pronouns: "they/them",
    visibility: "public",
  },
  {
    key: "marcus",
    email: "prof-marcus@test.local",
    username: "marcus_minimal",
    displayName: "Marcus Reid",
    bio: null,
    pronouns: null,
    visibility: "public",
  },
  {
    key: "diana",
    email: "prof-diana@test.local",
    username: "diana_private",
    displayName: "Diana Sterling",
    bio: "Private reading journal and archive.",
    pronouns: "she/her",
    visibility: "private",
  },
];

const passwordHash = await hash("password123");
const adminRole = await db.query.roles.findFirst({
  where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
});
const memberRole = await db.query.roles.findFirst({
  where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
});
const ids = {};

for (const u of USERS) {
  const existing = await db.query.users.findFirst({
    where: eq(schema.users.email, u.email),
  });
  if (existing) {
    await db
      .delete(schema.userRoles)
      .where(eq(schema.userRoles.userId, existing.id));
    await db.delete(schema.users).where(eq(schema.users.id, existing.id));
  }
  const id = generateId();
  ids[u.key] = id;
  await db.insert(schema.users).values({
    id,
    email: u.email,
    username: u.username,
    displayName: u.displayName,
    bio: u.bio,
    passwordHash,
    authMethod: "local",
  });
  await db.insert(schema.userPreferences).values({
    userId: id,
    profileVisibility: u.visibility,
  });
  await db.insert(schema.userRoles).values({
    userId: id,
    roleId: u.key === "alice" ? adminRole.id : memberRole.id,
  });
}

const { app } = await buildApp({ skipWorkers: true });
await app.listen({ port: ACCEPT_PORT, host: "127.0.0.1" });
const baseUrl = `http://127.0.0.1:${ACCEPT_PORT}`;

async function loginApi(email) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { "content-type": "application/json", origin: baseUrl },
    payload: { email, password: "password123" },
  });
  assert.equal(res.statusCode, 200, `Login failed for ${email}`);
  const setCookie = res.headers["set-cookie"];
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return raw.split(";")[0];
}

// Create real books via the Books API and attach them to public shelves
const aliceCookie = await loginApi("prof-alice@test.local");
async function createBook(title) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/books",
    headers: {
      cookie: aliceCookie,
      "content-type": "application/json",
      origin: baseUrl,
    },
    payload: { title },
  });
  assert.equal(res.statusCode, 201, `Create book failed: ${res.body}`);
  return res.json().data.id;
}
const piranesiId = await createBook("Piranesi");
const earthseaId = await createBook("A Wizard of Earthsea");

const aliceShelfId = generateId();
const claraShelfId = generateId();
await db.insert(schema.shelves).values([
  {
    id: aliceShelfId,
    ownerUserId: ids.alice,
    name: "Autumn Favorites",
    visibility: "shared",
  },
  {
    id: claraShelfId,
    ownerUserId: ids.clara,
    name: "Labyrinthine Worlds",
    visibility: "shared",
  },
]);
await db.insert(schema.shelfItems).values([
  {
    shelfId: aliceShelfId,
    subjectType: "book",
    subjectId: piranesiId,
    sortOrder: 0,
  },
  {
    shelfId: aliceShelfId,
    subjectType: "book",
    subjectId: earthseaId,
    sortOrder: 1,
  },
  {
    shelfId: claraShelfId,
    subjectType: "book",
    subjectId: piranesiId,
    sortOrder: 0,
  },
]);
await db
  .insert(schema.libraryMemberships)
  .values([
    { userId: ids.clara, targetType: "book", targetId: piranesiId },
    { userId: ids.clara, targetType: "book", targetId: earthseaId },
  ])
  .onConflictDoNothing();

// Generate a colorful valid PNG buffer for banner/avatar artwork (solid indigo/amber)
const SAMPLE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAALUlEQVQoU2NkYGD4z4AHMP7//x+XIgYGRkYGxv///2MqwKkAXRVOBeiqcCoAAK3wC/1W4g4fAAAAAElFTkSuQmCC",
  "base64",
);

function buildMultipart(filename, buf) {
  const boundary = "----FeyloreEvidenceBoundary";
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`,
    "utf8",
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    boundary,
    payload: Buffer.concat([head, buf, tail]),
  };
}

// Configure Alice (populated default)
await app.inject({
  method: "PATCH",
  url: "/api/v1/profiles/me",
  headers: {
    cookie: aliceCookie,
    "content-type": "application/json",
    origin: baseUrl,
  },
  payload: {
    pronouns: "she/her",
  },
});
await app.inject({
  method: "POST",
  url: "/api/v1/profiles/me/links",
  headers: {
    cookie: aliceCookie,
    "content-type": "application/json",
    origin: baseUrl,
  },
  payload: { label: "Reading Journal", url: "https://example.org/alice" },
});
await app.inject({
  method: "POST",
  url: "/api/v1/profiles/me/artifacts",
  headers: {
    cookie: aliceCookie,
    "content-type": "application/json",
    origin: baseUrl,
  },
  payload: {
    artifactType: "favorite-quote",
    size: "medium",
    isVisible: true,
    config: {
      quote: "The Beauty of the House is immeasurable; its Kindness infinite.",
      attribution: "Susanna Clarke, Piranesi",
    },
  },
});
await app.inject({
  method: "POST",
  url: "/api/v1/profiles/me/artifacts",
  headers: {
    cookie: aliceCookie,
    "content-type": "application/json",
    origin: baseUrl,
  },
  payload: {
    artifactType: "shelf",
    size: "wide",
    isVisible: true,
    config: { shelfId: aliceShelfId },
  },
});

// Configure Clara (customized: banner, avatar, accent, paper surface, bordered cards, artifacts)
const claraCookie = await loginApi("prof-clara@test.local");
const mpAvatar = buildMultipart("avatar.png", SAMPLE_PNG);
await app.inject({
  method: "POST",
  url: "/api/v1/auth/me/avatar",
  headers: {
    cookie: claraCookie,
    origin: baseUrl,
    "content-type": `multipart/form-data; boundary=${mpAvatar.boundary}`,
  },
  payload: mpAvatar.payload,
});
const mpBanner = buildMultipart("banner.png", SAMPLE_PNG);
await app.inject({
  method: "POST",
  url: "/api/v1/profiles/me/banner",
  headers: {
    cookie: claraCookie,
    origin: baseUrl,
    "content-type": `multipart/form-data; boundary=${mpBanner.boundary}`,
  },
  payload: mpBanner.payload,
});
const claraAppearanceRes = await app.inject({
  method: "PATCH",
  url: "/api/v1/profiles/me",
  headers: {
    cookie: claraCookie,
    "content-type": "application/json",
    origin: baseUrl,
  },
  payload: {
    pronouns: "they/them",
    accent: "#8b5cf6",
    surfaceTreatment: "paper",
    cardStyle: "outlined",
    heroTreatment: "banner",
  },
});
assert.equal(
  claraAppearanceRes.statusCode,
  200,
  `Clara appearance update failed: ${claraAppearanceRes.body}`,
);
await app.inject({
  method: "POST",
  url: "/api/v1/profiles/me/links",
  headers: {
    cookie: claraCookie,
    "content-type": "application/json",
    origin: baseUrl,
  },
  payload: { label: "Hardcover", url: "https://hardcover.app/@clara" },
});
await app.inject({
  method: "POST",
  url: "/api/v1/profiles/me/links",
  headers: {
    cookie: claraCookie,
    "content-type": "application/json",
    origin: baseUrl,
  },
  payload: { label: "Campaign Notes", url: "https://example.org/clara" },
});
await app.inject({
  method: "POST",
  url: "/api/v1/profiles/me/artifacts",
  headers: {
    cookie: claraCookie,
    "content-type": "application/json",
    origin: baseUrl,
  },
  payload: {
    artifactType: "favorite-quote",
    size: "medium",
    isVisible: true,
    config: {
      quote: "To light a candle is to cast a shadow.",
      attribution: "Ursula K. Le Guin",
    },
  },
});
await app.inject({
  method: "POST",
  url: "/api/v1/profiles/me/artifacts",
  headers: {
    cookie: claraCookie,
    "content-type": "application/json",
    origin: baseUrl,
  },
  payload: {
    artifactType: "shelf",
    size: "wide",
    isVisible: true,
    config: { shelfId: claraShelfId },
  },
});

let browser;
try {
  browser = await chromium.launch({ headless: true });
} catch {
  browser = await chromium.launch({ headless: true, channel: "msedge" });
}
try {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await ctx.newPage();

  // Sign in as Alice to view visitor-facing profiles
  await page.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
  await page.fill('input[type="email"]', "prof-alice@test.local");
  await page.fill('input[type="password"]', "password123");
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.includes("/login"), {
    timeout: 15000,
  });

  async function capture(urlPath, name, width = 1440, height = 900) {
    await page.setViewportSize({ width, height });
    await page.goto(`${baseUrl}${urlPath}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(450);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `${name}.png`),
      fullPage: true,
    });
  }

  // 1. Populated default profile (desktop & mobile)
  await capture(
    "/users/alice_default",
    "profile-populated-default-desktop",
    1440,
    900,
  );
  await capture(
    "/users/alice_default",
    "profile-populated-default-mobile",
    390,
    844,
  );

  // 2. Customized profile viewed by Alice (visitor perspective, desktop & mobile)
  await capture("/users/clara_custom", "profile-customized-desktop", 1440, 900);
  await capture("/users/clara_custom", "profile-customized-mobile", 390, 844);

  // 3. Minimal profile viewed by Alice (verifies no blank banner hole)
  await capture("/users/marcus_minimal", "profile-minimal-desktop", 1440, 900);

  // 4. Privacy-restricted profile: set Diana to private via authoritative privacy API and view as non-admin Marcus
  const dianaCookie = await loginApi("prof-diana@test.local");
  const dianaPrivRes = await app.inject({
    method: "PATCH",
    url: "/api/v1/settings/privacy",
    headers: {
      cookie: dianaCookie,
      "content-type": "application/json",
      origin: baseUrl,
    },
    payload: { profileVisibility: "private" },
  });
  assert.equal(dianaPrivRes.statusCode, 200);

  const marcusCtx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const marcusPage = await marcusCtx.newPage();
  await marcusPage.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
  await marcusPage.fill('input[type="email"]', "prof-marcus@test.local");
  await marcusPage.fill('input[type="password"]', "password123");
  await marcusPage.click('button[type="submit"]');
  await marcusPage.waitForURL((u) => !u.pathname.includes("/login"), {
    timeout: 15000,
  });
  await marcusPage.goto(`${baseUrl}/users/diana_private`, {
    waitUntil: "networkidle",
  });
  await marcusPage.waitForTimeout(450);
  await marcusPage.screenshot({
    path: path.join(SCREENSHOT_DIR, "profile-privacy-restricted-desktop.png"),
    fullPage: true,
  });
  const restrictedText = await marcusPage.locator("main").innerText();
  assert.match(
    restrictedText,
    /not found/i,
    "Private profile must show privacy-preserving not-found state",
  );
  await marcusCtx.close();

  // 5. Switch to Clara and capture Settings -> Profile editor with shared ProfileHeader live preview
  const claraCtx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const claraPage = await claraCtx.newPage();
  await claraPage.goto(`${baseUrl}/login`, { waitUntil: "networkidle" });
  await claraPage.fill('input[type="email"]', "prof-clara@test.local");
  await claraPage.fill('input[type="password"]', "password123");
  await claraPage.click('button[type="submit"]');
  await claraPage.waitForURL((u) => !u.pathname.includes("/login"), {
    timeout: 15000,
  });
  await claraPage.goto(`${baseUrl}/settings/profile`, {
    waitUntil: "networkidle",
  });
  await claraPage.waitForTimeout(450);
  await claraPage.screenshot({
    path: path.join(SCREENSHOT_DIR, "profile-editor-desktop.png"),
    fullPage: true,
  });
  await claraCtx.close();
  await ctx.close();
  console.log("Profile evidence screenshots captured in", SCREENSHOT_DIR);
} finally {
  await browser.close();
  await app.close();
  await setupPool.end();
}

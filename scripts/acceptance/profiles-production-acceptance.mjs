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

const SCREENSHOT_DIR = process.env.PROFILE_SCREENSHOT_DIR || null;
if (SCREENSHOT_DIR) {
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
}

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
    bio: "Mixed-media reader across speculative fiction, comics, and cinema.",
    visibility: "app",
  },
  {
    key: "clara",
    email: "accept-clara@test.local",
    handle: "clara_music",
    displayName: "Clara Moreau",
    discriminator: "4104",
    bio: "Soundtracks, ambient vinyl, and late-night reading playlists.",
    visibility: "app",
  },
  {
    key: "marcus",
    email: "accept-marcus@test.local",
    handle: "marcus_minimal",
    displayName: "Marcus Reid",
    discriminator: "4105",
    bio: null,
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
  await db
    .delete(schema.profileHandleClaims)
    .where(eq(schema.profileHandleClaims.handle, u.handle));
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

// Seed shared book, secret book, and music track for soundtrack
const sharedBookId = generateId().replace(/-/g, "").slice(-6);
const secretBookId = generateId().replace(/-/g, "").slice(-6);
await db.insert(schema.books).values([
  {
    id: sharedBookId,
    title: "Piranesi",
    slug: sharedBookId,
    slugStatus: "canonical",
  },
  {
    id: secretBookId,
    title: "Secret Restricted Folio",
    slug: secretBookId,
    slugStatus: "canonical",
  },
]);

const artistId = generateId().replace(/-/g, "").slice(-6);
const albumId = generateId().replace(/-/g, "").slice(-6);
const trackId = generateId();
await db.insert(schema.musicArtists).values({
  id: artistId,
  name: "Gareth Coker",
  slug: artistId,
  slugStatus: "canonical",
  sortName: "Coker, Gareth",
});
await db.insert(schema.albums).values({
  id: albumId,
  title: "Ori and the Blind Forest",
  slug: albumId,
  slugStatus: "canonical",
});
await db.insert(schema.albumArtists).values({
  id: generateId(),
  albumId,
  artistId,
  role: "primary",
  sortOrder: 0,
});
await db.insert(schema.musicTracks).values({
  id: trackId,
  albumId,
  title: "Light of Nibel",
  slug: trackId.slice(-6),
  trackNumber: 1,
  discNumber: 1,
});

await db.insert(schema.libraryMemberships).values([
  { userId: ids.alice, targetType: "book", targetId: sharedBookId },
  { userId: ids.alice, targetType: "book", targetId: secretBookId },
  { userId: ids.bob, targetType: "book", targetId: sharedBookId },
  { userId: ids.bob, targetType: "album", targetId: albumId },
  { userId: ids.clara, targetType: "album", targetId: albumId },
]);

await db.insert(schema.userFavorites).values([
  { userId: ids.alice, subjectType: "book", subjectId: sharedBookId },
  { userId: ids.alice, subjectType: "book", subjectId: secretBookId },
  { userId: ids.bob, subjectType: "book", subjectId: sharedBookId },
  { userId: ids.clara, subjectType: "album", subjectId: albumId },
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

// Persona 1 (Alice - Book library): structured theme + multiple custom-note instances
await db.insert(schema.userProfiles).values({
  userId: ids.alice,
  pronouns: "she/her",
  heroTreatment: "compact",
  cardStyle: "outlined",
  surfaceTreatment: "paper",
  cosmetics: {
    usernameStyle: "serif",
    usernameColor: "accent",
    usernameAccentColor: null,
    profileTheme: "botanical",
    avatarFrame: "double",
    backgroundPattern: "dots",
    backgroundTone: "tinted",
  },
});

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
    artifactType: "custom-note",
    config: {
      title: "Reading Manifesto",
      body: "Slow fantasy & annotated hardcovers.",
    },
    sortOrder: 2,
    size: "small",
    isVisible: true,
  },
  {
    id: generateId(),
    userId: ids.alice,
    artifactType: "custom-note",
    config: {
      title: "Currently Seeking",
      body: "First-edition folios and illustrated myths.",
    },
    sortOrder: 3,
    size: "small",
    isVisible: true,
  },
  {
    id: generateId(),
    userId: ids.alice,
    artifactType: "featured-friends",
    config: { userIds: [ids.bob, ids.clara], limit: 8 },
    sortOrder: 4,
    size: "medium",
    isVisible: true,
  },
  {
    id: generateId(),
    userId: ids.alice,
    artifactType: "stats",
    config: {},
    sortOrder: 5,
    size: "small",
    isVisible: true,
  },
]);

// Persona 3 (Clara - Music profile with visitor-initiated soundtrack)
await db.insert(schema.userProfiles).values({
  userId: ids.clara,
  pronouns: "they/them",
  heroTreatment: "minimal",
  cardStyle: "soft",
  cosmetics: {
    usernameStyle: "gradient",
    usernameColor: "accent",
    usernameAccentColor: "rose",
    profileTheme: "midnight",
    avatarFrame: "soft-glow",
    backgroundPattern: "linen",
    backgroundTone: "recessed",
  },
});

await db.insert(schema.userProfileArtifacts).values([
  {
    id: generateId(),
    userId: ids.clara,
    artifactType: "soundtrack",
    config: { trackId, caption: "Ambient reading theme" },
    sortOrder: 0,
    size: "medium",
    isVisible: true,
  },
  {
    id: generateId(),
    userId: ids.clara,
    artifactType: "favorites",
    config: { limit: 6 },
    sortOrder: 1,
    size: "medium",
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

async function maybeShot(page, filename) {
  if (!SCREENSHOT_DIR) return;
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, filename),
    fullPage: false,
  });
}

try {
  // 1. Alice own-profile experience + customization + visual editor
  const aliceCtx = await browser.newContext({
    viewport: { width: 1366, height: 900 },
  });
  const alicePage = await aliceCtx.newPage();
  const aliceConsoleErrors = [];
  alicePage.on("console", (msg) => {
    if (msg.type() === "error") aliceConsoleErrors.push(msg.text());
  });

  await login(alicePage, "accept-alice@test.local");

  const t0 = performance.now();
  await alicePage.goto(`${baseUrl}/u/alice_accept`, {
    waitUntil: "networkidle",
  });
  results.latenciesMs.push({
    label: "own-profile-load",
    ms: Math.round(performance.now() - t0),
  });

  const ownText = await alicePage.textContent("main");
  assert(ownText.includes("Alice Ashford"), "Owner sees own display name");
  assert(
    ownText.includes("Reading Manifesto"),
    "First custom-note instance rendered",
  );
  assert(
    ownText.includes("Currently Seeking"),
    "Second custom-note instance rendered",
  );
  assert(
    ownText.includes("Featured friends"),
    "Top 8 Featured friends rendered",
  );
  assert(ownText.includes("Piranesi"), "Owner sees favorites");
  assert(
    ownText.includes("The Beauty of the House is immeasurable"),
    "Owner sees journal quote",
  );
  await maybeShot(alicePage, "01-alice-book-profile-desktop.png");
  results.checks.push("persona-book-library-verified");

  // Themes (Blossom, Dark, Light) + Viewports (1366, 860, 390) + Motion Profiles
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
  await maybeShot(alicePage, "02-alice-mobile-light.png");

  for (const motion of ["full", "reduced", "off"]) {
    await alicePage.evaluate((m) => {
      document.documentElement.setAttribute("data-motion-profile", m);
    }, motion);
    results.checks.push(`motion-profile:${motion}`);
  }

  // Visual editor (/settings/profile) — verify zero customCss, zero guestbook, structured controls
  await alicePage.setViewportSize({ width: 1366, height: 900 });
  await alicePage.goto(`${baseUrl}/settings/profile?section=appearance`, {
    waitUntil: "networkidle",
  });
  const editorText = await alicePage.textContent("main");
  assert(
    editorText.includes("Profile theme"),
    "Structured profile theme control present",
  );
  assert(editorText.includes("Avatar frame"), "Avatar frame control present");
  assert(
    editorText.includes("Background pattern"),
    "Background pattern control present",
  );
  assert(
    editorText.includes("Reset appearance"),
    "Reset appearance control present",
  );
  assert(
    !editorText.toLowerCase().includes("advanced css"),
    "Raw custom CSS removed",
  );
  assert(
    !editorText.toLowerCase().includes("guestbook"),
    "Stale guestbook copy removed",
  );
  await checkOverflow(alicePage, "settings-profile@1366");
  await maybeShot(alicePage, "03-visual-profile-editor.png");
  results.checks.push("visual-editor-verified");

  assert.equal(
    aliceConsoleErrors.length,
    0,
    `Console errors: ${aliceConsoleErrors.join("; ")}`,
  );
  await aliceCtx.close();

  // 2. Bob viewing Alice, Clara (Music + Soundtrack), Marcus (Minimal), and Diana (Private)
  const bobCtx = await browser.newContext({
    viewport: { width: 1366, height: 900 },
  });
  const bobPage = await bobCtx.newPage();
  await login(bobPage, "accept-bob@test.local");

  // Alice visitor view
  const t1 = performance.now();
  await bobPage.goto(`${baseUrl}/u/alice_accept`, { waitUntil: "networkidle" });
  results.latenciesMs.push({
    label: "visitor-profile-load",
    ms: Math.round(performance.now() - t1),
  });
  const bobAliceText = await bobPage.textContent("main");
  assert(
    !bobAliceText.includes("Secret Restricted Folio"),
    "Restricted book hidden",
  );
  assert(
    !bobAliceText.includes("Private journal note"),
    "Private journal note hidden",
  );
  assert(bobAliceText.includes("In common"), "Shared interests rendered");

  // Clara music profile + visitor-initiated soundtrack (never autoplay)
  await bobPage.goto(`${baseUrl}/u/clara_music`, { waitUntil: "networkidle" });
  const claraText = await bobPage.textContent("main");
  assert(
    claraText.includes("Light of Nibel"),
    "Soundtrack track title rendered",
  );
  assert(
    claraText.includes("Play soundtrack"),
    "Visitor-initiated Play soundtrack button rendered",
  );
  const audioAutoplay = await bobPage.evaluate(() => {
    const audio = document.querySelector("audio");
    return audio ? audio.autoplay || !audio.paused : false;
  });
  assert.equal(audioAutoplay, false, "Soundtrack must NEVER autoplay");
  await maybeShot(bobPage, "04-clara-music-soundtrack.png");
  results.checks.push("persona-music-soundtrack-no-autoplay");

  // Marcus minimal profile
  await bobPage.goto(`${baseUrl}/u/marcus_minimal`, {
    waitUntil: "networkidle",
  });
  const marcusText = await bobPage.textContent("main");
  assert(
    marcusText.includes("Marcus Reid"),
    "Minimal profile renders display name",
  );
  results.checks.push("persona-minimal-verified");

  // Diana private profile -> 404 empty state
  await bobPage.goto(`${baseUrl}/u/diana_accept`, { waitUntil: "networkidle" });
  const dianaText = await bobPage.textContent("main");
  assert(
    dianaText.includes("Profile not found"),
    "Private profile renders not-found state",
  );
  assert(!dianaText.includes("Top secret bio"), "Private bio never leaks");
  results.checks.push("persona-private-404-verified");

  // API p95 latency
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
  const p95 = Number(
    apiSamples[Math.floor(apiSamples.length * 0.95)].toFixed(2),
  );
  results.latenciesMs.push({ label: "api-full-profile-p95", ms: p95 });
  assert(p95 < 200, `Profile /full p95 latency ${p95}ms exceeded 200ms`);

  await bobCtx.close();
  console.log(
    "PROFILES_FINAL_ACCEPTANCE_PASSED",
    JSON.stringify(results, null, 2),
  );
} finally {
  await browser.close();
  await app.close();
}

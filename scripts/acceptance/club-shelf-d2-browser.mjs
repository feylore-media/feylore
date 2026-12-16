import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const apiBase = process.env.SHELF_BROWSER_API_URL ?? "http://localhost:3000";
const webBase = process.env.SHELF_BROWSER_URL ?? "http://localhost:5173";
const email = process.env.SHELF_BROWSER_EMAIL;
const password = process.env.SHELF_BROWSER_PASSWORD;
assert.ok(
  email && password,
  "Set SHELF_BROWSER_EMAIL and SHELF_BROWSER_PASSWORD",
);

let login = await fetch(`${apiBase}/api/v1/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: webBase },
  body: JSON.stringify({ email, password }),
});
if (login.status !== 200 && process.env.SHELF_BROWSER_SETUP === "true") {
  login = await fetch(`${apiBase}/api/v1/auth/setup`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: webBase },
    body: JSON.stringify({
      email,
      username: "shelfd2browser",
      displayName: "Shelf D2 Browser",
      password,
    }),
  });
}
assert.equal(
  login.status,
  200,
  "Disposable browser account authentication should succeed",
);
const cookie = login.headers.get("set-cookie")?.split(";")[0];
assert.ok(cookie, "Login should return a session cookie");

async function request(method, route, body) {
  const response = await fetch(`${apiBase}/api/v1${route}`, {
    method,
    headers: {
      cookie,
      origin: webBase,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok)
    throw new Error(
      `${method} ${route}: ${response.status} ${await response.text()}`,
    );
  return response.json();
}

const suffix = Date.now();
const club = await request("POST", "/clubs", {
  name: `D2 browser club ${suffix}`,
  visibility: "private",
  context: "general",
});
const clubId = club.data.id;
let clubShelfId;
let universeId;
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const createdClubShelf = await request("POST", `/clubs/${clubId}/shelves`, {
    name: `D2 governed shelf ${suffix}`,
    scope: "global",
  });
  clubShelfId = createdClubShelf.data.id;
  const universe = await request("POST", "/shelves", {
    kind: "universe",
    name: `D2 independent Universe ${suffix}`,
    visibility: "private",
  });
  universeId = universe.data.id;

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const [cookieName, cookieValue] = cookie.split("=");
  await context.addCookies([
    {
      name: cookieName,
      value: cookieValue,
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`${webBase}/clubs/${clubId}/library`);
  await page
    .getByRole("heading", { name: "Club shelves and Universes" })
    .waitFor();
  await page
    .locator("p")
    .filter({ hasText: "membership grants viewing access" })
    .waitFor();
  await page
    .getByText("Linked Shelves keep their own sharing and access rules.")
    .waitFor();
  await page
    .getByLabel("Link an independently governed Shelf or Universe")
    .selectOption(universeId);
  await page.getByRole("button", { name: "Link Shelf" }).click();
  await page.getByText("D2 independent Universe", { exact: false }).waitFor();
  await page
    .locator("p")
    .filter({ hasText: "does not grant Shelf access" })
    .waitFor();

  await page.setViewportSize({ width: 390, height: 844 });
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  assert.ok(
    dimensions.content <= dimensions.viewport,
    `Mobile overflow: ${JSON.stringify(dimensions)}`,
  );
  assert.deepEqual(
    errors,
    [],
    "Club Shelf pages should not produce runtime errors",
  );
  await mkdir(".acceptance/wave-d2", { recursive: true });
  await page.screenshot({
    path: ".acceptance/wave-d2/club-library-mobile.png",
    fullPage: true,
  });
  await context.close();
  console.log(
    "Club Shelf D2 browser smoke passed: governed Shelf, independent Universe link, visibility labels and mobile layout",
  );
} finally {
  await browser.close();
  if (clubShelfId) await request("DELETE", `/shelves/${clubShelfId}`);
  if (universeId) await request("DELETE", `/shelves/${universeId}`);
  await request("DELETE", `/clubs/${clubId}`);
}

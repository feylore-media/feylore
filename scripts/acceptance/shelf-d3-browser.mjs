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

const headers = { "content-type": "application/json", origin: webBase };
let login = await fetch(`${apiBase}/api/v1/auth/login`, {
  method: "POST",
  headers,
  body: JSON.stringify({ email, password }),
});
if (login.status !== 200 && process.env.SHELF_BROWSER_SETUP === "true") {
  login = await fetch(`${apiBase}/api/v1/auth/setup`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      email,
      username: "shelfd3browser",
      displayName: "Shelf D3 Browser",
      password,
    }),
  });
}
assert.equal(
  login.status,
  200,
  "Disposable browser authentication should succeed",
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
  if (!response.ok) {
    throw new Error(
      `${method} ${route}: ${response.status} ${await response.text()}`,
    );
  }
  return response.json();
}

const suffix = Date.now();
const basic = await request("POST", "/shelves", {
  name: `D3 regular source ${suffix}`,
  description: "Independent Shelf clone smoke",
  scope: "global",
  visibility: "private",
});
const universe = await request("POST", "/shelves", {
  name: `D3 Universe source ${suffix}`,
  description: "Independent Universe clone smoke",
  kind: "universe",
  scope: "global",
  visibility: "private",
});
const sourceIds = [basic.data.id, universe.data.id];
const cloneIds = [];
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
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

  await page.goto(`${webBase}/shelves/${basic.data.id}`);
  await page.getByRole("button", { name: "Clone" }).click();
  await page.getByRole("heading", { name: "Clone Shelf" }).waitFor();
  await page.getByLabel("Name").fill(`D3 regular clone ${suffix}`);
  await page.getByLabel("Include accessible child Shelves").check();
  await page.getByLabel("Copy associated Orders independently").check();
  assert.equal(
    await page.getByLabel("Keep the current icon").isChecked(),
    true,
  );
  await page.getByText("0 child Shelves", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Create private copy" }).click();
  await page
    .getByRole("heading", { name: `D3 regular clone ${suffix}` })
    .waitFor();
  const basicCloneId = new URL(page.url()).pathname.split("/").at(-1);
  cloneIds.push(basicCloneId);
  const basicClone = await request("GET", `/shelves/${basicCloneId}`);
  assert.equal(basicClone.data.shelf.visibility, "private");
  assert.equal(basicClone.data.shelf.kind, "basic");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${webBase}/universes/${universe.data.id}`);
  await page.getByRole("button", { name: "Clone" }).click();
  await page.getByRole("heading", { name: "Clone Shelf" }).waitFor();
  await page.getByLabel("Name").fill(`D3 Universe clone ${suffix}`);
  assert.equal(
    await page.getByLabel("Keep the current icon").isChecked(),
    true,
  );
  await page.getByText("0 child Shelves", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Create private copy" }).click();
  await page
    .getByRole("heading", { name: `D3 Universe clone ${suffix}` })
    .waitFor();
  const universeCloneId = new URL(page.url()).pathname.split("/").at(-1);
  cloneIds.push(universeCloneId);
  const universeClone = await request("GET", `/shelves/${universeCloneId}`);
  assert.equal(universeClone.data.shelf.visibility, "private");
  assert.equal(universeClone.data.shelf.kind, "universe");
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
    "Shelf clone pages should not produce runtime errors",
  );
  await mkdir(".acceptance/wave-d3", { recursive: true });
  await page.screenshot({
    path: ".acceptance/wave-d3/universe-clone-mobile.png",
    fullPage: true,
  });
  await context.close();
  console.log(
    "Shelf D3 browser smoke passed: regular and Universe clone dialogs, preview, private independent result, desktop and mobile layout",
  );
} finally {
  await browser.close();
  for (const id of cloneIds) await request("DELETE", `/shelves/${id}`);
  for (const id of sourceIds) await request("DELETE", `/shelves/${id}`);
}

import assert from "node:assert/strict";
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
      username: "shelfd4browser",
      displayName: "Shelf D4 Browser",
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
const shelf = await request("POST", "/shelves", {
  name: `D4 artwork ${suffix}`,
  description: "A Shelf with viewer-aware custom artwork.",
  visibility: "private",
});
const shelfId = shelf.data.id;
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5yQAAAAASUVORK5CYII=",
  "base64",
);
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
      domain: new URL(webBase).hostname,
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`${webBase}/shelves/${shelfId}`);
  await page.getByText("A Shelf with viewer-aware custom artwork.").waitFor();
  await page.getByRole("button", { name: "Edit artwork" }).click();
  await page.getByRole("heading", { name: "Shelf artwork" }).waitFor();
  await page.getByLabel("Presentation").selectOption("upload");
  await page.getByLabel("Choose JPEG, PNG, or WebP up to 10 MB").setInputFiles({
    name: "cover.png",
    mimeType: "image/png",
    buffer: png,
  });
  await page.getByRole("button", { name: "Save artwork" }).click();
  await page.getByRole("heading", { name: "Shelf artwork" }).waitFor({
    state: "hidden",
  });
  let detail = await request("GET", `/shelves/${shelfId}`);
  assert.equal(detail.data.shelf.artworkMode, "upload");
  assert.ok(detail.data.shelf.artworkFileId);
  const asset = await fetch(
    `${apiBase}/api/v1/files/${detail.data.shelf.artworkFileId}/content`,
    { headers: { cookie } },
  );
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("content-type") ?? "", /image\/png/);

  await page.getByRole("button", { name: "Edit artwork" }).click();
  await page.getByLabel("Presentation").selectOption("icon");
  await page.getByRole("button", { name: "Save artwork" }).click();
  await page.getByRole("heading", { name: "Shelf artwork" }).waitFor({
    state: "hidden",
  });
  detail = await request("GET", `/shelves/${shelfId}`);
  assert.equal(detail.data.shelf.artworkMode, "icon");
  assert.equal(detail.data.shelf.artworkFileId, null);

  await page.getByRole("button", { name: "Edit artwork" }).click();
  await page.getByLabel("Presentation").selectOption("automatic");
  await page.getByRole("button", { name: "Save artwork" }).click();
  await page.getByRole("heading", { name: "Shelf artwork" }).waitFor({
    state: "hidden",
  });
  detail = await request("GET", `/shelves/${shelfId}`);
  assert.equal(detail.data.shelf.artworkMode, "automatic");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Edit artwork" }).click();
  await page.getByRole("heading", { name: "Shelf artwork" }).waitFor();
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  assert.ok(
    dimensions.content <= dimensions.viewport,
    `Mobile overflow: ${JSON.stringify(dimensions)}`,
  );
  await page.getByLabel("Presentation").selectOption("icon");
  await page.getByRole("button", { name: "Save artwork" }).click();
  await page.getByRole("heading", { name: "Shelf artwork" }).waitFor({
    state: "hidden",
  });
  detail = await request("GET", `/shelves/${shelfId}`);
  assert.equal(detail.data.shelf.artworkMode, "icon");
  assert.deepEqual(
    errors,
    [],
    "Shelf artwork UI should not produce runtime errors",
  );
  await context.close();
  console.log(
    "Shelf D4 artwork browser smoke passed: description, upload/delivery, reset, automatic fallback and mobile dialog layout",
  );
} finally {
  await browser.close();
  await request("DELETE", `/shelves/${shelfId}`);
}

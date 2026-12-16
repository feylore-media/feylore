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

const title = `D1 Bulk Browser Book ${Date.now()}`;
const login = await fetch(`${apiBase}/api/v1/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: webBase },
  body: JSON.stringify({ email, password }),
});
assert.equal(
  login.status,
  200,
  "Disposable browser account login should succeed",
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
  return response.status === 204 ? undefined : response.json();
}

const book = await request("POST", "/books", {
  title,
  authors: ["D1 Acceptance"],
});
const staticName = `D1 static ${Date.now()}`;
const dynamicName = `D1 dynamic ${Date.now()}`;
const staticShelf = await request("POST", "/shelves", {
  name: staticName,
  scope: "books",
  visibility: "private",
});
const dynamicShelf = await request("POST", "/shelves", {
  name: dynamicName,
  scope: "books",
  visibility: "private",
  membershipExpression: {
    type: "rule",
    field: "title",
    operator: "eq",
    value: title,
  },
});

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

  await page.goto(
    `${webBase}/books/library?q=${encodeURIComponent(title)}&availability=all`,
  );
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: title, exact: true }).click();
  const staticAddResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/shelves/${staticShelf.data.id}/items/bulk`) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: staticName, exact: true }).click();
  assert.equal((await staticAddResponse).status(), 200);
  const staticMembers = await request(
    "GET",
    `/shelves/${staticShelf.data.id}/items?limit=50`,
  );
  assert.ok(
    staticMembers.data.items.some((item) => item.subjectId === book.data.id),
  );

  await page.goto(`${webBase}/shelves/${staticShelf.data.id}`);
  await page.getByRole("heading", { name: staticName }).waitFor();
  await page.getByRole("button", { name: "Edit shelf" }).click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Description").fill("D1 desktop description smoke");
  await editor.getByRole("button", { name: "Save shelf" }).click();
  await page.getByText("D1 desktop description smoke").waitFor();

  await page.goto(`${webBase}/shelves/${dynamicShelf.data.id}`);
  await page.getByRole("heading", { name: dynamicName }).waitFor();
  await page.getByRole("checkbox", { name: `Select ${title}` }).check();
  const desktopExcludeResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/shelves/${dynamicShelf.data.id}/items/bulk`) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Exclude selected" }).click();
  assert.equal((await desktopExcludeResponse).status(), 200);
  let dynamicDetail = await request(
    "GET",
    `/shelves/${dynamicShelf.data.id}?limit=50`,
  );
  assert.equal(
    dynamicDetail.data.items.some((item) => item.subjectId === book.data.id),
    false,
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${webBase}/books/library?q=${encodeURIComponent(title)}&availability=all`,
  );
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: title, exact: true }).click();
  const readdResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/shelves/${dynamicShelf.data.id}/items/bulk`) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: dynamicName, exact: true }).click();
  assert.equal((await readdResponse).status(), 200);
  dynamicDetail = await request(
    "GET",
    `/shelves/${dynamicShelf.data.id}?limit=50`,
  );
  assert.ok(
    dynamicDetail.data.items.some((item) => item.subjectId === book.data.id),
  );
  await page.goto(`${webBase}/shelves/${dynamicShelf.data.id}`);
  await page.getByRole("heading", { name: dynamicName }).waitFor();
  await page.getByRole("checkbox", { name: `Select ${title}` }).check();
  const mobileExcludeResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/shelves/${dynamicShelf.data.id}/items/bulk`) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Exclude selected" }).click();
  assert.equal((await mobileExcludeResponse).status(), 200);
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
    "Browser pages should not produce runtime errors",
  );
  await mkdir(".acceptance/wave-d1", { recursive: true });
  await page.screenshot({
    path: ".acceptance/wave-d1/shelf-detail-mobile.png",
    fullPage: true,
  });
  console.log(
    "Shelf D1 browser smoke passed: desktop selection/add/description, dynamic exclusion/re-add and mobile selection/exclusion without horizontal overflow",
  );
  await context.close();
} finally {
  await browser.close();
}

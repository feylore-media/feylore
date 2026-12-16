import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SHELF_BROWSER_URL ?? "http://localhost:3000";
const email = process.env.SHELF_BROWSER_EMAIL;
const password = process.env.SHELF_BROWSER_PASSWORD;
assert.ok(
  email && password,
  "Set SHELF_BROWSER_EMAIL and SHELF_BROWSER_PASSWORD",
);

const login = await fetch(`${base}/api/v1/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: base },
  body: JSON.stringify({ email, password }),
});
assert.equal(
  login.status,
  200,
  "Disposable browser account login should succeed",
);
const cookie = login.headers.get("set-cookie")?.split(";")[0];
assert.ok(cookie, "Login should return the application session cookie");
const [cookieName, cookieValue] = cookie.split("=");

const browser = await chromium.launch({
  headless: true,
  channel: "msedge",
});
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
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
    `${base}/books/library?q=Wave%20C%20Browser&availability=all`,
  );
  await page.getByRole("button", { name: "Save view as shelf" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Shelf name").fill("Wave C desktop dynamic view");
  await dialog.getByLabel("Membership").selectOption("dynamic");
  await dialog.getByText("1 accessible matches").waitFor();
  await dialog.getByRole("button", { name: "Save shelf" }).click();
  await page
    .getByRole("heading", { name: "Wave C desktop dynamic view" })
    .waitFor();
  await page.getByText("Wave C Browser Fixture").waitFor();
  await page.getByRole("button", { name: "Edit shelf" }).click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Description").fill("Desktop Wave C dynamic view");
  await editor.getByLabel("Field").first().selectOption("addedAt");
  await editor.getByLabel("Operator").first().selectOption("gte");
  await editor.getByRole("button", { name: "Use relative date" }).click();
  await editor.getByLabel("Value").first().fill("7");
  await editor.getByLabel("Relative date unit").selectOption("day");
  await editor.getByRole("button", { name: "Save shelf" }).click();
  await page.getByText("Desktop Wave C dynamic view").waitFor();
  await page.getByText("Wave C Browser Fixture").waitFor();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${base}/books/library?q=Wave%20C%20Browser&availability=all`,
  );
  await page.getByRole("button", { name: "Save view as shelf" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Shelf name").fill("Wave C mobile snapshot view");
  await dialog.getByLabel("Membership").selectOption("snapshot");
  await dialog.getByText("1 accessible matches").waitFor();
  await dialog.getByRole("button", { name: "Save shelf" }).click();
  await page
    .getByRole("heading", { name: "Wave C mobile snapshot view" })
    .waitFor();
  await page.getByText("Wave C Browser Fixture").waitFor();
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  assert.ok(
    dimensions.content <= dimensions.viewport,
    `Mobile content overflowed: ${JSON.stringify(dimensions)}`,
  );
  assert.deepEqual(
    errors,
    [],
    "Browser pages should not produce runtime errors",
  );
  console.log(
    "Wave C authenticated browser smoke passed: desktop dynamic view editing, description and relative dates; mobile static snapshot, previews and bounded layout",
  );
  await context.close();
} finally {
  await browser.close();
}

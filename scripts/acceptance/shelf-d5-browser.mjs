import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = process.env.SHELF_D5_BROWSER_URL ?? "http://localhost:3000";
const email = process.env.SHELF_D5_BROWSER_EMAIL;
const password = process.env.SHELF_D5_BROWSER_PASSWORD;
assert.ok(
  email && password,
  "Set SHELF_D5_BROWSER_EMAIL and SHELF_D5_BROWSER_PASSWORD",
);
const headers = { "content-type": "application/json", origin: baseUrl };
let login = await fetch(`${baseUrl}/api/v1/auth/login`, {
  method: "POST",
  headers,
  body: JSON.stringify({ email, password }),
});
if (login.status !== 200 && process.env.SHELF_D5_BROWSER_SETUP === "true") {
  login = await fetch(`${baseUrl}/api/v1/auth/setup`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      email,
      username: "shelfd5browser",
      displayName: "Shelf D5 Browser",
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
assert.ok(cookie);

async function request(method, path, body) {
  const response = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: { ...headers, cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok)
    throw new Error(
      `${method} ${path}: ${response.status} ${await response.text()}`,
    );
  return response.json();
}

const stamp = Date.now();
const universeName = `D5 Universe ${stamp}`;
const childName = `D5 Dynamic Shelf ${stamp}`;
const orderName = `D5 Context Order ${stamp}`;
const universe = (
  await request("POST", "/shelves", {
    name: universeName,
    kind: "universe",
    scope: "books",
    visibility: "private",
  })
).data;
const child = (
  await request("POST", "/shelves", {
    name: childName,
    scope: "books",
    visibility: "private",
    membershipExpression: {
      type: "rule",
      field: "title",
      operator: "eq",
      value: `D5 Work ${stamp}`,
    },
  })
).data;
await request("POST", `/shelves/${universe.id}/children`, {
  childShelfId: child.id,
});
const workTitle = `D5 Work ${stamp}`;
const work = (
  await request("POST", "/books", { title: workTitle, authors: [] })
).data;
const order = (
  await request("POST", "/orders", {
    name: orderName,
    type: "custom",
    shelfId: universe.id,
    entries: [{ title: workTitle, domain: "book" }],
  })
).data;
const orderDetail = (await request("GET", `/orders/${order.id}`)).data;
await request(
  "POST",
  `/orders/${order.id}/entries/${orderDetail.entries[0].id}/resolve`,
  {
    expectedRevision: 1,
    subjectType: "book",
    subjectId: work.id,
  },
);

const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const context = await browser.newContext({ viewport });
    const [cookieName, cookieValue] = cookie.split("=");
    await context.addCookies([
      {
        name: cookieName,
        value: cookieValue,
        domain: new URL(baseUrl).hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${baseUrl}/books/${work.slug}`);
    await page.waitForTimeout(1500);
    const workText = await page.locator("body").innerText();
    assert.ok(
      workText.includes(universeName),
      `Universe missing from Work page: ${work.slug} | ${workText}`,
    );
    assert.ok(workText.includes(childName));
    assert.ok(workText.toLowerCase().includes("orders featuring this work"));
    assert.ok(workText.includes(orderName));
    await page.goto(`${baseUrl}/universes`);
    await page
      .getByRole("searchbox", { name: "Search Universes" })
      .fill(universeName);
    await page.waitForTimeout(1000);
    assert.ok((await page.locator("body").innerText()).includes(universeName));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    assert.equal(
      overflow,
      false,
      `Universe directory overflowed at ${viewport.width}px`,
    );
    assert.deepEqual(errors, [], `Browser errors at ${viewport.width}px`);
    await context.close();
  }
} finally {
  await browser.close();
}
console.log(
  "D5 authenticated desktop/mobile Universe discovery and Work/Order context passed.",
);

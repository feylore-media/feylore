import assert from "node:assert/strict";
import { chromium } from "playwright";
import { readFile, writeFile, mkdir } from "node:fs/promises";
const base = process.env.FEYLORE_UI10_BROWSER_URL ?? "http://localhost:3000";
const email = process.env.FEYLORE_UI10_EMAIL,
  password = process.env.FEYLORE_UI10_PASSWORD;
assert.ok(email && password);
const output = "tests/visual-baseline/ui10-books-audiobooks";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath:
    process.env.EDGE_PATH ??
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  headless: true,
});
const context = await browser.newContext();
let page = await context.newPage();
page.setDefaultTimeout(15000);
const report = { checks: [], cases: [] };
await context.addInitScript(() => {
  window.__authCalls = [];
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (...args) => {
    if (String(args[0]).endsWith("/auth/me"))
      window.__authCalls.push({ at: Date.now(), stack: new Error().stack });
    return nativeFetch(...args);
  };
});
const fail = (route, status, retryAfter) =>
  route.fulfill({
    status,
    headers: {
      "content-type": "application/json",
      ...(retryAfter ? { "retry-after": retryAfter } : {}),
    },
    body: JSON.stringify({
      error: { message: "Deterministic bootstrap transport failure" },
    }),
  });
try {
  await page.goto(base + "/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(base + "/");
  await page.waitForLoadState("networkidle");
  const times = [],
    counts = { setup: 0, instance: 0 };
  await page.route("**/api/v1/auth/me", (route) => {
    times.push(Date.now());
    return times.length === 1 ? fail(route, 429, "1") : route.continue();
  });
  await page.route("**/api/v1/auth/setup-required", (route) =>
    ++counts.setup === 1 ? fail(route, 503) : route.continue(),
  );
  await page.route("**/api/v1/instance", (route) =>
    ++counts.instance === 1 ? route.abort("failed") : route.continue(),
  );
  await page.goto(base + "/books/library");
  await page.getByRole("heading", { name: /^Library/ }).waitFor();
  await page.waitForLoadState("networkidle");
  report.recoveredRequests = { auth: times, ...counts };
  // ThemeSync deliberately verifies the cookie account before and after loading
  // private appearance settings. Those two checks are separate from auth retry.
  assert.equal(times.length, 4);
  assert.ok(times[1] - times[0] >= 950);
  assert.equal(counts.setup, 3);
  assert.equal(counts.instance, 2);
  report.cases.push({
    kind: "recover",
    authRequests: times.length,
    authDelay: times[1] - times[0],
    ...counts,
  });
  await page.screenshot({
    path: "tests/visual-baseline/ui10-books-audiobooks/closure-bootstrap-recovered.png",
  });
  await page.unrouteAll({ behavior: "wait" });
  await page.close();
  for (const [status, message, expected] of [
    [403, "Your account cannot access this resource.", 1],
    [503, "Feylore is temporarily unavailable. Please try again.", 3],
    [
      "network",
      "Cannot connect to Feylore. Check your connection and try again.",
      3,
    ],
    [429, "Too many requests. Please wait before trying again.", 1],
  ]) {
    // Each failure owns its document, so prior appearance-verification calls
    // cannot enter the next case's transport counters during navigation.
    page = await context.newPage();
    page.setDefaultTimeout(15000);
    let requests = 0;
    await page.route("**/api/v1/auth/me", (route) => {
      requests++;
      return status === "network"
        ? route.abort("failed")
        : fail(route, status, status === 429 ? "120" : undefined);
    });
    await page.goto(base + "/books/library");
    await page.getByRole("alert").getByText(message, { exact: true }).waitFor();
    report.activeCase = {
      status,
      requests,
      calls: await page.evaluate(() => window.__authCalls),
    };
    assert.equal(requests, expected);
    assert.ok(page.url().endsWith("/books/library"));
    assert.equal(await page.locator("#password").count(), 0);
    if (status === 429) {
      for (let i = 0; i < 3; i++)
        await page
          .getByRole("button", { name: "Try again", exact: true })
          .click();
      assert.equal(
        requests,
        1,
        "Manual retries must respect the retained Retry-After cooldown",
      );
    }
    report.cases.push({
      kind: status,
      requests,
      fetches: report.activeCase.calls.length,
    });
    await page.unrouteAll({ behavior: "wait" });
    if (status === 503) {
      await page
        .getByRole("button", { name: "Try again", exact: true })
        .click();
      await page.getByRole("heading", { name: /^Library/ }).waitFor();
      await page.waitForLoadState("networkidle");
    }
    await page.close();
  }
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  let expired = 0;
  await page.route("**/api/v1/auth/me", (route) => {
    expired++;
    return fail(route, 401);
  });
  await page.goto(base + "/books/library");
  await page.waitForURL(base + "/login");
  await page.locator("#password").waitFor();
  assert.equal(expired, 1);
  report.cases.push({ kind: "expired", requests: expired });
  if (
    process.env.FEYLORE_UI10_MEMBER_EMAIL &&
    process.env.FEYLORE_UI10_MEMBER_PASSWORD
  ) {
    await page.unrouteAll({ behavior: "wait" });
    await page.locator("#email").fill(process.env.FEYLORE_UI10_MEMBER_EMAIL);
    await page
      .locator("#password")
      .fill(process.env.FEYLORE_UI10_MEMBER_PASSWORD);
    await page.locator("button[type=submit]").click();
    await page.waitForURL(base + "/");
    await page.waitForLoadState("networkidle");
    const member = (
      await (await page.request.get(base + "/api/v1/auth/me")).json()
    ).data;
    assert.equal(member.user.email, process.env.FEYLORE_UI10_MEMBER_EMAIL);
    assert.equal(member.profile.email, process.env.FEYLORE_UI10_MEMBER_EMAIL);
    const marker = await page.evaluate(() =>
      localStorage.getItem("feylore.downloads.account"),
    );
    assert.ok(marker.startsWith(member.user.id + "/"));
    const uploads = JSON.parse(
      await readFile(
        ".acceptance/books-audiobooks/curated-audio/upload-report.json",
        "utf8",
      ),
    );
    const foreign = await page.request.post(
      base +
        "/api/v1/ingest/items/" +
        uploads.batches[0].response.data.ingestItemIds[0] +
        "/reprocess",
      { headers: { origin: base }, data: { operation: "metadata" } },
    );
    assert.ok([403, 404].includes(foreign.status()));
    report.accountSwitch = {
      accountMarkerMatches: true,
      foreignReprocessingStatus: foreign.status(),
    };
    report.checks.push(
      "Real member sign-in after confirmed expiry replaces the account marker/profile and cannot reprocess the administrator's media",
    );
  }
  report.checks.push(
    "Production bootstrap distinguishes expiry, denial, rate limit, network and unavailable server; only confirmed expiry reaches sign-in",
  );
  report.checks.push(
    "One bounded retry flight per bootstrap resource, Retry-After observed, transient recovery returns to the protected route using real authenticated responses",
  );
} catch (error) {
  report.failure = error.stack;
  report.text = await page.locator("body").innerText();
  process.exitCode = 1;
} finally {
  try {
    await writeFile(
      `${output}/closure-bootstrap-report.json`,
      JSON.stringify(report, null, 2),
    );
  } finally {
    console.log(JSON.stringify(report));
    await browser.close();
  }
}

// Run against an isolated local API and Vite server with Edge remote debugging on port 9222.
// Set FEYLORE_SMOKE_EMAIL and FEYLORE_SMOKE_PASSWORD for an administrator test account.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const email = process.env.FEYLORE_SMOKE_EMAIL;
const password = process.env.FEYLORE_SMOKE_PASSWORD;
if (!email || !password)
  throw new Error("Administrator test credentials are required");

const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const target = targets.find((entry) => entry.type === "page");
if (!target) throw new Error("No browser page is available");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
let sequence = 0;
const pending = new Map();
socket.addEventListener("message", ({ data }) => {
  const message = JSON.parse(data);
  if (!message.id) return;
  const current = pending.get(message.id);
  if (!current) return;
  pending.delete(message.id);
  message.error
    ? current.reject(new Error(message.error.message))
    : current.resolve(message.result);
});
function command(method, params = {}) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await command("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}
async function waitFor(expression) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const value = await evaluate(expression);
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `Timed out: ${expression}; ${await evaluate("location.href + ': ' + document.body?.innerText.slice(0,300)")}`,
  );
}
async function login() {
  const status = await evaluate(
    `fetch('/api/v1/auth/login', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(${JSON.stringify({ email, password })})}).then(r => r.status)`,
  );
  assert.equal(status, 200, "administrator login");
  assert.equal(
    await evaluate("fetch('/api/v1/auth/me').then(r => r.status)"),
    200,
    "administrator session",
  );
}
async function navigate(path, label) {
  await evaluate(
    `history.pushState({}, '', ${JSON.stringify(path)}); window.dispatchEvent(new PopStateEvent('popstate'))`,
  );
  for (let attempt = 0; attempt < 50; attempt++) {
    const state = await evaluate(
      `({ready:document.body?.innerText.includes(${JSON.stringify(label)}),login:location.pathname==='/login'})`,
    );
    if (state.ready) return;
    if (state.login) {
      await login();
      await command("Page.navigate", { url: `http://localhost:5173${path}` });
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`${path} did not render`);
}

try {
  await command("Page.enable");
  await command("Runtime.enable");
  await command("Page.navigate", { url: "http://localhost:5173/login" });
  await waitFor(
    "location.origin==='http://localhost:5173' && document.readyState==='complete'",
  );
  await login();
  async function request(route, method = "GET", body) {
    return evaluate(
      "fetch('/api/v1" +
        route +
        "',{method:" +
        JSON.stringify(method) +
        ",headers:{'content-type':'application/json'},body:" +
        JSON.stringify(body === undefined ? undefined : JSON.stringify(body)) +
        "}).then(async r=>({status:r.status,body:await r.json()}))",
    );
  }
  const policies = await request("/processing/policies");
  const original = policies.body.data.find(
    (p) => p.moduleId === "books",
  ).policy;
  const installation = await request("/processing/ctc/status");
  if (process.env.FEYLORE_CTC_EXPECT_UNAVAILABLE === "true") {
    assert.equal(installation.body.data.installed, false);
    const unavailable = await request("/processing/ctc/test", "POST", {
      mode: "remote",
    });
    assert.equal(unavailable.body.data.outcome, "unavailable");
    for (const [width, height, theme] of [
      [1440, 900, "dark"],
      [1440, 900, "light"],
      [390, 844, "dark"],
      [390, 844, "light"],
    ]) {
      await command("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: width < 600,
      });
      await command("Page.navigate", {
        url: "http://localhost:5173/admin/ingestion/stages/enhancement?module=books&format=epub",
      });
      await waitFor(
        "document.body?.innerText.includes('Alignment processor unavailable')",
      );
      await evaluate(
        theme === "light"
          ? "document.documentElement.dataset.theme='light'"
          : "delete document.documentElement.dataset.theme",
      );
      assert.ok(
        await evaluate("document.documentElement.scrollWidth-innerWidth<=1"),
      );
      console.log(
        width + "x" + height + " " + theme + " unavailable processor passed",
      );
    }
    if (process.env.FEYLORE_SMOKE_SCREENSHOT_DIR) {
      await evaluate(
        "document.querySelector('fieldset').scrollIntoView({block:'start'})",
      );
      const capture = await command("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: false,
      });
      await fs.writeFile(
        path.join(
          process.env.FEYLORE_SMOKE_SCREENSHOT_DIR,
          "unavailable-controls-mobile.png",
        ),
        Buffer.from(capture.data, "base64"),
      );
    }
    socket.close();
    process.exit(0);
  }
  assert.equal(installation.body.data.installed, true);
  assert.equal(installation.body.data.serverUrl, "http://inference:8765");
  assert.equal(installation.body.data.credentialConfigured, true);
  assert.ok(!JSON.stringify(installation).includes("/fixture"));
  const remote = await request("/processing/ctc/test", "POST", {
    mode: "remote",
  });
  assert.equal(remote.body.data.outcome, "available");
  const missing = await request("/processing/ctc/test", "POST", {
    mode: "local",
  });
  assert.equal(missing.body.data.outcome, "missing-model");
  const unsupported = await request("/processing/policies/books", "PATCH", {
    readAlong: {
      enabled: true,
      ctc: { mode: "remote", model: "quartznet15x5", language: "nl" },
    },
  });
  assert.equal(unsupported.status, 400);
  for (const [width, height, theme] of [
    [1440, 900, "dark"],
    [1440, 900, "light"],
    [390, 844, "dark"],
    [390, 844, "light"],
  ]) {
    await command("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 600,
    });
    for (const mode of ["disabled", "remote", "precomputed", "local"]) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      const changed = await request("/processing/policies/books", "PATCH", {
        readAlong: { enabled: mode !== "disabled", ctc: { mode } },
      });
      assert.equal(changed.status, 200);
      await command("Page.navigate", {
        url: "http://localhost:5173/admin/ingestion/stages/enhancement?module=books&format=epub",
      });
      await waitFor(
        "document.body?.innerText.includes('Storyteller CTC alignment')",
      );
      await evaluate(
        theme === "light"
          ? "document.documentElement.dataset.theme='light'"
          : "delete document.documentElement.dataset.theme",
      );
      const state = await evaluate(
        "(()=>{let field=[...document.querySelectorAll('fieldset')].find(e=>e.innerText.includes('Storyteller CTC alignment'));return {text:field.innerText,mode:field.querySelector('select').value,automatic:[...field.querySelectorAll('input[type=checkbox]')][0].checked,overflow:document.documentElement.scrollWidth-innerWidth}})()",
      );
      assert.equal(state.mode, mode);
      assert.equal(state.automatic, false);
      assert.ok(state.overflow <= 1, JSON.stringify(state));
      assert.ok(state.text.includes("Alignment processor installed"));
      if (
        (mode === "remote" || mode === "local") &&
        width === 1440 &&
        theme === "dark"
      ) {
        await evaluate(
          "[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Test remote connection')).click()",
        );
        await waitFor(
          "document.body?.innerText.includes(" +
            JSON.stringify(
              mode === "remote"
                ? "Remote model available"
                : "Selected local model is missing",
            ) +
            ")",
        );
      }
      if (process.env.FEYLORE_SMOKE_SCREENSHOT_DIR) {
        await fs.mkdir(process.env.FEYLORE_SMOKE_SCREENSHOT_DIR, {
          recursive: true,
        });
        const capture = await command("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: false,
        });
        await fs.writeFile(
          path.join(
            process.env.FEYLORE_SMOKE_SCREENSHOT_DIR,
            mode + "-" + width + "-" + theme + ".png",
          ),
          Buffer.from(capture.data, "base64"),
        );
      }
    }
    console.log(
      width +
        "x" +
        height +
        " " +
        theme +
        " Stage 07 modes and defaults passed",
    );
  }
  const secret = await fs.readFile(
    process.env.FEYLORE_CTC_TEST_SECRET_FILE,
    "utf8",
  );
  for (const route of [
    "/processing/ctc/status",
    "/processing/profiles",
    "/processing/policies",
    "/admin/operations/resources",
  ]) {
    const exported = await request(route);
    assert.equal(exported.status, 200);
    assert.ok(!JSON.stringify(exported.body).includes(secret.trim()));
  }
  const restored = await request(
    "/processing/policies/books",
    "PATCH",
    original,
  );
  assert.equal(restored.status, 200);
  console.log(
    "Configured hostname, missing local model, unsupported language, protected credential status and policy restore passed",
  );
} finally {
  socket.close();
}

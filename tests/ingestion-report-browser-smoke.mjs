// Run against an isolated local API and Vite server with Edge remote debugging on port 9222.
// Set FEYLORE_SMOKE_EMAIL and FEYLORE_SMOKE_PASSWORD for an administrator test account.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const email = process.env.FEYLORE_SMOKE_EMAIL;
const password = process.env.FEYLORE_SMOKE_PASSWORD;
if (!email || !password)
  throw new Error("Administrator test credentials are required");

const targets = await (
  await fetch(
    `http://127.0.0.1:${process.env.FEYLORE_SMOKE_CDP_PORT ?? "9222"}/json`,
  )
).json();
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
  if (result.exceptionDetails)
    throw new Error(
      result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text,
    );
  return result.result.value;
}
async function waitFor(expression) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const value = await evaluate(expression);
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `Timed out: ${expression}; ${await evaluate("location.href + ': ' + document.body?.innerText.slice(-1300)")}`,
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

async function request(route, method = "GET", body) {
  return evaluate(
    `fetch('/api/v1'+${JSON.stringify(route)},{method:${JSON.stringify(method)},headers:{'content-type':'application/json'},${body ? `body:JSON.stringify(${JSON.stringify(body)}),` : ""}}).then(async r=>({status:r.status,body:await r.json()}))`,
  );
}
async function choose(label, value) {
  await evaluate(
    `(()=>{const select=[...document.querySelectorAll('label')].find(e=>[...e.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join(' ').includes(${JSON.stringify(label)}))?.querySelector('select');if(!select)throw Error('Missing select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,${JSON.stringify(value)});select.dispatchEvent(new Event('change',{bubbles:true}));})()`,
  );
}
try {
  await command("Page.enable");
  await command("Runtime.enable");
  await command("Network.enable");
  await command("Network.setBypassServiceWorker", { bypass: true });
  await command("Page.navigate", { url: "http://localhost:5173/login" });
  await waitFor("document.readyState==='complete'");
  await login();
  const batch = (await request("/ingest/reports")).body.data.items[0].id;
  for (const [width, height, theme] of [
    [1440, 900, "dark"],
    [390, 844, "light"],
  ]) {
    await command("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 600,
    });
    await navigate(`/activity/ingest?batch=${batch}`, "Batch reports");
    await evaluate(
      `document.documentElement.dataset.theme=${JSON.stringify(theme)}`,
    );
    await waitFor(
      `document.querySelector('section[aria-label="Batch reports"]')?.innerText.includes('53 / 53 settled')`,
    );
    const count = `document.querySelectorAll('section[aria-label="Batch reports"] ul[class*="activityList"] > li').length`;
    assert.equal(await evaluate(count), 50, "first report page is bounded");
    await evaluate(
      `document.querySelector('section[aria-label="Batch reports"] button[aria-label="Show exceptions with this reason: converter_unavailable (1)"]').click()`,
    );
    await waitFor(`${count}===1`);
    await evaluate(
      `[...document.querySelectorAll('button')].find(b=>b.textContent==='All exception reasons').click()`,
    );
    await waitFor(`${count}===1`);
    await evaluate(
      `document.querySelector('section[aria-label="Batch reports"] input[type="checkbox"]').click()`,
    );
    await waitFor(`${count}===50`);
    await evaluate(
      `[...document.querySelectorAll('section[aria-label="Batch reports"] button')].find(b=>b.textContent==='Next page').click()`,
    );
    await waitFor(`${count}===3`);
    await evaluate(
      `[...document.querySelectorAll('section[aria-label="Batch reports"] button')].find(b=>b.textContent==='Previous page').click()`,
    );
    await waitFor(`${count}===50`);
    await evaluate(
      `document.querySelector('section[aria-label="Batch reports"] details').open=true`,
    );
    assert.equal(
      await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),
      true,
      "no horizontal overflow",
    );
    const exported = await request(
      `/ingest/reports/${batch}/export?limit=50&format=json`,
    );
    assert.equal(exported.status, 200);
    assert.equal(exported.body.items.length, 50);
    assert.ok(exported.body.nextCursor);
    await fs.mkdir(path.resolve(".acceptance/ing18"), { recursive: true });
    const shot = await command("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await fs.writeFile(
      path.resolve(`.acceptance/ing18/report-${width}.png`),
      Buffer.from(shot.data, "base64"),
    );
    await navigate(
      "/admin/ingestion/stages/publication",
      "Publication reporting",
    );
    await waitFor(
      `[...document.querySelectorAll('input[type="checkbox"]')].length>=2`,
    );
    assert.equal(
      await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),
      true,
      "stage 10 fits viewport",
    );
    const policy = (await request("/processing/policies")).body.data.find(
      (r) => r.moduleId === "books",
    ).policy;
    try {
      await evaluate(
        `[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Notify when a batch settles')).querySelector('input').click()`,
      );
      await evaluate(
        `[...document.querySelectorAll('button')].find(b=>b.textContent==='Save defaults').click()`,
      );
      await waitFor(
        "document.body.innerText.includes('Module defaults saved')",
      );
      const saved = (await request("/processing/policies")).body.data.find(
        (r) => r.moduleId === "books",
      ).policy;
      assert.equal(saved.reporting.settledSummary, false);
    } finally {
      await request("/processing/policies/books", "PATCH", {
        reporting: policy.reporting ?? {
          settledSummary: true,
          interventionSummary: true,
          recipientUserIds: [],
        },
      });
    }
    console.log(
      `Report and Stage 10 browser checks passed at ${width}x${height}`,
    );
  }
  await navigate(`/activity/ingest?batch=${batch}`, "Batch reports");
  await waitFor(
    `document.querySelector('section[aria-label="Batch reports"]')?.innerText.includes('53 / 53 settled')`,
  );
  await evaluate(
    `document.querySelector('section[aria-label="Batch reports"] input[type="checkbox"]').click()`,
  );
  await waitFor(
    `document.querySelectorAll('section[aria-label="Batch reports"] ul[class*="activityList"] > li').length===1`,
  );
  await evaluate(
    `[...document.querySelectorAll('button')].find(b=>b.textContent==='Accept usable partial').click()`,
  );
  await waitFor(
    `document.querySelectorAll('section[aria-label="Batch reports"] ul[class*="activityList"] > li').length===0`,
  );
  const report = (await request(`/ingest/reports/${batch}`)).body.data;
  assert.equal(
    report.outcomes.partial,
    1,
    "acceptance retains the partial outcome",
  );
  console.log("Exception filter and partial acknowledgement passed");
} finally {
  socket.close();
}

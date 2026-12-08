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
async function click(text) {
  await evaluate(
    `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Missing button '+${JSON.stringify(text)});b.click()})()`,
  );
}
async function fill(label, value) {
  await evaluate(
    `(()=>{const e=[...document.querySelectorAll('label')].find(e=>e.textContent.includes(${JSON.stringify(label)}))?.querySelector('input,textarea');if(!e)throw Error('Missing field');Object.getOwnPropertyDescriptor(e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`,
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
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    await command("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 600,
    });
    await navigate("/admin/operations/tasks", "Registered tasks");
    await waitFor("document.body.innerText.includes('Maintenance policies')");
    await evaluate(
      "[...document.querySelectorAll('summary')].find(e=>e.textContent==='Maintenance policies').click()",
    );
    await waitFor(
      "document.body.innerText.includes('Managed backup destination')",
    );
    await fill("Files per integrity sample", width === 1440 ? "24" : "32");
    await evaluate(
      "(()=>{const d=[...document.querySelectorAll('details')].find(e=>e.querySelector('summary')?.textContent==='Maintenance policies');d.querySelector('form').requestSubmit()})()",
    );
    await waitFor("document.body.innerText.includes('Request acknowledged.')");
    const policy = await request("/task-platform/maintenance/policy");
    assert.equal(policy.status, 200);
    assert.equal(
      policy.body.data.policy.integrity.sampleSize,
      width === 1440 ? 24 : 32,
    );
    assert.equal(
      await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),
      true,
      "maintenance form fits viewport",
    );
    const screenshot = await command("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await fs.mkdir(".acceptance/maintenance", { recursive: true });
    await fs.writeFile(
      `.acceptance/maintenance/policies-${width}.png`,
      Buffer.from(screenshot.data, "base64"),
    );
    await navigate(
      "/admin/operations/history?task=maintenance.filesystem",
      "Execution history",
    );
    await waitFor("document.body.innerText.includes('Maintenance report')");
    await evaluate(
      "[...document.querySelectorAll('summary')].find(e=>e.textContent==='Maintenance report').click()",
    );
    await waitFor("document.body.innerText.includes('examined;')");
    const link = await evaluate(
      "[...document.querySelectorAll('a')].find(e=>e.textContent==='Export a bounded maintenance report')?.getAttribute('href')",
    );
    assert.ok(link);
    assert.equal(
      await evaluate(`fetch(${JSON.stringify(link)}).then(r=>r.status)`),
      200,
    );
    assert.equal(
      await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),
      true,
      "report fits viewport",
    );
    const reportShot = await command("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await fs.writeFile(
      `.acceptance/maintenance/report-${width}.png`,
      Buffer.from(reportShot.data, "base64"),
    );
  }
  console.log(
    "Maintenance administration passed at 1440x900 and 390x844: save/reload policies, authorized report export, viewport fit.",
  );
} finally {
  socket.close();
}

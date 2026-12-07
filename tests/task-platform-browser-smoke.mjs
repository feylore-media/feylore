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
    await navigate("/admin/operations/tasks", "Registered tasks");
    await waitFor("document.body.innerText.includes('metadata.cache.cleanup')");
    await evaluate(
      `document.documentElement.dataset.theme=${JSON.stringify(theme)}`,
    );
    assert.equal(
      await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),
      true,
      "catalog fits viewport",
    );
    await navigate("/admin/operations/schedules", "Schedules");
    await click("Create schedule");
    await fill("Name", `Browser cache ${width}`);
    await click("Preview next runs");
    await waitFor("document.querySelector('fieldset ul')?.children.length===5");
    await click("Save");
    await waitFor(
      `document.body.innerText.includes('Browser cache ${width}') && !document.querySelector('fieldset')`,
    );
    await click("Weekly maintenance preset");
    await waitFor(
      "document.body.innerText.includes('No implemented unattended task')",
    );
    if (width === 1440) {
      for (let n = 0; n < 2; n++) {
        const before = await evaluate(
          "document.querySelector('details summary')?.textContent",
        );
        await click("Save preset version");
        await waitFor(
          `document.querySelector('details summary')?.textContent!==${JSON.stringify(before)}`,
        );
      }
    }
    assert.equal(
      await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),
      true,
      "schedules fit viewport",
    );
    await fs.mkdir(".acceptance/tasks86", { recursive: true });
    const shot = await command("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await fs.writeFile(
      `.acceptance/tasks86/schedules-${width}.png`,
      Buffer.from(shot.data, "base64"),
    );
    for (const [route, label] of [
      ["history", "Execution history"],
      ["logs", "Task diagnostics"],
    ]) {
      await navigate("/admin/operations/" + route, label);
      await waitFor(
        `document.querySelector('h2')?.textContent===${JSON.stringify(label)}`,
      );
      await waitFor(
        "[...document.querySelectorAll('select option')].some(o=>o.value==='stats.backfill')",
      );
      await choose("Task", "stats.backfill");
      await waitFor(
        "new URLSearchParams(location.search).get('task')==='stats.backfill'",
      );
      const count =
        "document.querySelectorAll('ul[class*=taskList] > li').length";
      await waitFor(
        `${count}===50 && [...document.querySelectorAll('button')].some(b=>b.textContent==='Next page')`,
      );
      await click("Next page");
      await waitFor(`${count}===3`);
      await click("Previous page");
      await waitFor(`${count}===50`);
      const exported = await request(
        "/task-platform/export?task=stats.backfill&limit=50",
      );
      assert.equal(exported.status, 200);
      assert.equal(
        await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),
        true,
        route + " fits viewport",
      );
    }
  }
  console.log("Task administration desktop/mobile checks passed");
} finally {
  socket.close();
}

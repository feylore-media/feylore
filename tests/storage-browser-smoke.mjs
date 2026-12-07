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
      await command("Page.navigate", { url: `http://localhost:5174${path}` });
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
  await command("Page.navigate", { url: "http://localhost:5174/login" });
  await waitFor("document.readyState==='complete'");
  await login();
  const original = (await request("/processing/policies")).body.data.find(
    (row) => row.moduleId === "books",
  ).policy;
  try {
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
      for (const [route, label] of [
        ["/admin/ingestion/stages/storage", "Storage and source retention"],
        ["/admin/ingestion/stages/organization", "Destination preview"],
        ["/admin/library/storage", "Local storage"],
      ]) {
        await navigate(route, label);
        await evaluate(
          theme === "light"
            ? "document.documentElement.dataset.theme='light'"
            : "delete document.documentElement.dataset.theme",
        );
        if (route.endsWith("stages/storage")) {
          await choose("Start from a storage preset", "retention");
          await waitFor(
            "[...document.querySelectorAll('input')].some(input=>input.type==='number'&&input.value==='30')",
          );
          await choose("Storage operation", "reference");
          assert.equal(
            await evaluate(
              "[...document.querySelectorAll('label')].find(e=>e.textContent.includes('Original retention')).querySelector('select').disabled",
            ),
            true,
          );
          await choose("Start from a storage preset", "retention");
          await evaluate(
            `(()=>{const input=document.querySelector('input[type="number"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(width === 1440 ? "31" : "32")});input.dispatchEvent(new Event('input',{bubbles:true}));})()`,
          );
          await evaluate(
            "[...document.querySelectorAll('button')].find(e=>e.textContent==='Save defaults').click()",
          );
          await waitFor(
            "document.body.innerText.includes('Module defaults saved')",
          );
          assert.equal(
            (await request("/processing/policies")).body.data.find(
              (row) => row.moduleId === "books",
            ).policy.storage.retention.mode,
            "period",
          );
        }
        if (route.endsWith("stages/storage"))
          await evaluate(
            "[...document.querySelectorAll('fieldset')].find(e=>e.querySelector('legend')?.textContent==='Storage and source retention').scrollIntoView({block:'center'})",
          );
        if (route.endsWith("stages/organization")) {
          const mounts = (await request("/storage/locations")).body.data;
          const libraries = (await request("/libraries")).body.data;
          const library = libraries.find(
            (l) =>
              l.contentType === "book" &&
              mounts.some(
                (m) => m.id === l.storageLocationId && m.health.exists,
              ),
          );
          assert.ok(library, "available fixture library");
          await choose("Library", library.id);
          await evaluate(
            "[...document.querySelectorAll('button')].find(e=>e.textContent==='Preview destination').click()",
          );
          await waitFor(
            "[...document.querySelectorAll('pre')].some(e=>e.textContent.includes('relativePath')&&e.textContent.includes('provisional'))",
          );
          await evaluate(
            "document.querySelector('section[aria-label=\"Destination preview\"]').scrollIntoView({block:'center'})",
          );
        }
        if (route === "/admin/library/storage") {
          await waitFor(
            "[...document.querySelectorAll('button')].some(e=>e.textContent==='Edit')",
          );
          await evaluate(
            "[...document.querySelectorAll('button')].find(e=>e.textContent==='Edit').click()",
          );
          await waitFor(
            "document.body.innerText.includes('Opt in to source hardlinks')",
          );
          await evaluate(
            "[...document.querySelectorAll('fieldset')].find(e=>e.querySelector('legend')?.textContent==='Allowed storage operations').scrollIntoView({block:'center'})",
          );
        }
        const overflow = await evaluate(
          "document.documentElement.scrollWidth-innerWidth",
        );
        assert.ok(overflow <= 1, route + " overflow " + overflow);
        const screenshot = await command("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: false,
        });
        const directory =
          process.env.FEYLORE_SMOKE_SCREENSHOT_DIR ?? ".acceptance/storage";
        await fs.mkdir(directory, { recursive: true });
        await fs.writeFile(
          path.join(
            directory,
            `storage-${route.replaceAll("/", "-")}-${width}-${theme}.png`,
          ),
          Buffer.from(screenshot.data, "base64"),
        );
        console.log(`${width}x${height} ${theme} ${route} passed`);
      }
    }
  } finally {
    assert.equal(
      (await request("/processing/policies/books", "PATCH", original)).status,
      200,
    );
  }
} finally {
  socket.close();
}

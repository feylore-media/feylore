// Run against an isolated local API and Vite server with Edge remote debugging on port 9222.
// Set FEYLORE_SMOKE_EMAIL and FEYLORE_SMOKE_PASSWORD for an administrator test account.
import assert from "node:assert/strict";
import fs from "node:fs/promises";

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

let acceptDialog = true,
  dialogCount = 0;
socket.addEventListener("message", ({ data }) => {
  const message = JSON.parse(data);
  if (message.method === "Page.javascriptDialogOpening") {
    dialogCount++;
    void command("Page.handleJavaScriptDialog", { accept: acceptDialog });
  }
});
async function fits(label) {
  assert.equal(
    await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),
    true,
    label + " fits viewport",
  );
}
async function shot(name, width, theme) {
  const result = await command("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  await fs.mkdir(".acceptance/admin88", { recursive: true });
  await fs.writeFile(
    `.acceptance/admin88/${name}-${width}-${theme}.png`,
    Buffer.from(result.data, "base64"),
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
    [1440, 900, "light"],
    [390, 844, "dark"],
  ]) {
    await command("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 600,
    });
    await evaluate(
      `document.documentElement.dataset.theme=${JSON.stringify(theme)}`,
    );
    await navigate("/admin/system/configuration", "Configuration");
    await waitFor("document.body.innerText.includes('Instance timezone')");
    await fill("Instance timezone", "Europe/London");
    await evaluate(
      "[...document.querySelectorAll('section')].find(s=>s.querySelector('h3')?.textContent==='Instance timezone').querySelector('form').requestSubmit()",
    );
    await waitFor("document.body.innerText.includes('Configuration saved.')");
    assert.equal(
      (await request("/admin/system/timezone")).body.data.timezone,
      "Europe/London",
    );
    await fits("Configuration");
    await shot("configuration", width, theme);
    await navigate("/admin/library/storage", "Storage mounts");
    await waitFor(
      "!!document.querySelector('a[href^=\"/admin/library/storage/\"]')",
    );
    await fill("Search", "no-wave-a-matching-mount");
    await waitFor("document.body.innerText.includes('No matching records.')");
    await shot("storage-empty", width, theme);
    await fill("Search", "");
    await waitFor(
      "!!document.querySelector('a[href^=\"/admin/library/storage/\"]')",
    );
    const mount = await evaluate(
      "[...document.querySelectorAll('a')].find(a=>a.getAttribute('href')?.startsWith('/admin/library/storage/'))?.getAttribute('href')",
    );
    assert.ok(mount);
    await navigate(mount, "Mount configuration");
    await waitFor("document.body.innerText.includes('Identity hashing')");
    await fits("Mount detail");
    await shot("mount-detail", width, theme);
    await click("Preview impact");
    await waitFor(
      "document.body.innerText.includes('Disable processing instead')",
    );
    await navigate("/admin/library/modules", "Modules");
    await waitFor(
      "document.body.innerText.includes('Review changes before saving')",
    );
    await evaluate(
      "(()=>{const label=[...document.querySelectorAll('label')].find(e=>e.textContent.trim()==='Music');label.querySelector('input').click();})()",
    );
    await click("Preview impact");
    await waitFor("document.body.innerText.includes('Active operations')");
    await click("Cancel");
    await fits("Modules");
    await shot("modules", width, theme);
    await navigate(
      "/admin/ingestion/pipeline?module=books&format=pdf",
      "Pipeline overview",
    );
    await waitFor("document.body.innerText.includes('Selected profile:')");
    await choose("File type", "epub");
    await navigate(
      "/admin/ingestion/stages/extraction?module=books&format=epub",
      "03",
    );
    await waitFor(
      "document.body.innerText.includes('Implementation and hook selection')",
    );
    await fits("Stage extraction");
    await shot("stage-extraction", width, theme);
    await navigate(
      "/admin/ingestion/stages/discovery?module=books&format=epub",
      "01",
    );
    await waitFor(
      "document.body.innerText.includes('Browser upload file limit')",
    );
    await fill("Browser upload file limit", "15");
    await evaluate(
      "[...document.querySelectorAll('section')].find(s=>s.querySelector('h3')?.textContent==='Browser upload file limit').querySelector('form').requestSubmit()",
    );
    await waitFor("document.body.innerText.includes('Configuration saved.')");
    assert.equal(
      (await request("/ingest/upload-limits")).body.data.maxUploadFiles,
      15,
    );
    await navigate(
      "/admin/ingestion/policies?module=books&format=epub",
      "Import policies",
    );
    await waitFor("document.body.innerText.includes('Create')");
    await click("Create");
    await fill("Name", `Browser profile ${width} ${theme}`);
    await click("Save policies");
    await waitFor("document.body.innerText.includes('Import policies saved.')");
    await fill("Name", `Unsaved ${width} ${theme}`);
    const before = dialogCount;
    acceptDialog = false;
    await evaluate(
      "document.querySelector('a[href=\"/admin/metadata/general\"]').click()",
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.ok(dialogCount > before, "dirty navigation asks before leaving");
    assert.ok((await evaluate("location.pathname")).includes("policies"));
    acceptDialog = true;
    await click("Cancel");
    await fits("Profiles");
    await shot("profiles", width, theme);
  }
  console.log(
    "Wave A browser acceptance passed: desktop/mobile, light/dark, timezone, storage impact, module cancel, stage context, upload limit, profiles and unsaved navigation.",
  );
} finally {
  socket.close();
}

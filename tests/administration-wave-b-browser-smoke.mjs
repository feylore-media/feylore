// Uses an isolated API/Vite instance and a separate headless Edge profile.
// FEYLORE_SMOKE_EMAIL/PASSWORD are fixture credentials, never production accounts.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
const email = process.env.FEYLORE_SMOKE_EMAIL,
  password = process.env.FEYLORE_SMOKE_PASSWORD;
if (!email || !password) throw new Error("Fixture credentials required");
const origin = process.env.FEYLORE_SMOKE_ORIGIN ?? "http://127.0.0.1:5173";
const targets = await (
  await fetch(
    `http://127.0.0.1:${process.env.FEYLORE_SMOKE_CDP_PORT ?? 9223}/json`,
  )
).json();
const socket = new WebSocket(
  targets.find((t) => t.type === "page").webSocketDebuggerUrl,
);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
let sequence = 0;
const pending = new Map();
socket.addEventListener("message", ({ data }) => {
  const message = JSON.parse(data);
  if (!message.id) return;
  const task = pending.get(message.id);
  if (!task) return;
  pending.delete(message.id);
  message.error
    ? task.reject(new Error(message.error.message))
    : task.resolve(message.result);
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
  for (let i = 0; i < 80; i++) {
    if (await evaluate(expression)) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(
    `Timeout: ${expression}; ${await evaluate("document.body?.innerText.slice(-1800)")}`,
  );
}
async function request(path, method = "GET", body) {
  return evaluate(
    `fetch('/api/v1'+${JSON.stringify(path)},{method:${JSON.stringify(method)},${body === undefined ? "" : `headers:{'content-type':'application/json'},body:JSON.stringify(${JSON.stringify(body)}),`}}).then(async r=>({status:r.status,body:await r.json()}))`,
  );
}
async function navigate(path, text) {
  await evaluate(
    `history.pushState({},'',${JSON.stringify(path)});window.dispatchEvent(new PopStateEvent('popstate'))`,
  );
  await waitFor(`document.body?.innerText.includes(${JSON.stringify(text)})`);
}
async function choose(label, value) {
  await evaluate(
    `(()=>{const e=[...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith(${JSON.stringify(label)}))?.querySelector('select');if(!e)throw Error('Missing select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
  );
}
async function click(text) {
  await evaluate(
    `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled);if(!b)throw Error('Missing enabled button: '+${JSON.stringify(text)});b.click()})()`,
  );
}
async function screenshot(name, width, theme) {
  assert.equal(
    await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),
    true,
    `${name} fits ${width}`,
  );
  const shot = await command("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  await fs.mkdir(".acceptance/wave-b", { recursive: true });
  await fs.writeFile(
    `.acceptance/wave-b/${name}-${width}-${theme}.png`,
    Buffer.from(shot.data, "base64"),
  );
}
try {
  await command("Page.enable");
  await command("Runtime.enable");
  await command("Network.enable");
  await command("Network.setBypassServiceWorker", { bypass: true });
  await command("Page.navigate", { url: `${origin}/login` });
  await waitFor("document.readyState==='complete'");
  const setup = await request("/auth/setup-required");
  const auth = setup.body.data.required
    ? await request("/auth/setup", "POST", {
        email,
        password,
        username: "wave-b-fixture",
        displayName: "Metadata fixture",
      })
    : await request("/auth/login", "POST", { email, password });
  assert.equal(auth.status, 200);
  await command("Page.navigate", { url: `${origin}/admin/metadata/general` });
  await waitFor("document.body?.innerText.includes('Module acquisition')");
  const contexts = [
    [1440, 900, "dark"],
    [390, 844, "light"],
    [1440, 900, "light"],
    [390, 844, "dark"],
  ];
  for (const [width, height, theme] of process.env.FEYLORE_SMOKE_QUICK
    ? contexts.slice(0, 2)
    : contexts) {
    await command("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 600,
    });
    await evaluate(
      `document.documentElement.dataset.theme=${JSON.stringify(theme)}`,
    );
    await navigate("/admin/metadata/general", "Field update policy");
    await waitFor("!!document.querySelector('select[multiple]')");
    assert.ok((await evaluate("document.body?.innerText")).includes("31–150"));
    const currentMode = (await request("/metadata/enrichment")).body.data
      .settings.modules.books.mode;
    const nextMode =
      currentMode === "local-only" ? "embedded-only" : "local-only";
    await choose("Ordinary acquisition", nextMode);
    await click("Save");
    await waitFor(
      "document.body?.innerText.includes('Metadata settings saved.')",
    );
    assert.equal(
      (await request("/metadata/enrichment")).body.data.settings.modules.books
        .mode,
      nextMode,
    );
    await screenshot("general", width, theme);
    await evaluate(
      "[...document.querySelectorAll('h3')].find(e=>e.textContent==='Field update policy').scrollIntoView({block:'start'})",
    );
    await screenshot("update-controls", width, theme);
    await navigate(
      "/admin/metadata/aggregation/books",
      "Reconciliation strategy",
    );
    await choose("Reconciliation strategy", "weighted");
    await evaluate(
      "[...document.querySelectorAll('section')].find(s=>s.querySelector('#matching-rules')||s.getAttribute('aria-labelledby')==='matching-rules').querySelector('button').click()",
    );
    await waitFor(
      "document.body?.innerText.includes('Saved') || document.body?.innerText.includes('saved')",
    );
    assert.equal(
      (await request("/metadata/settings")).body.data.modules.find(
        (m) => m.moduleId === "books",
      ).matchingRules.strategy,
      "weighted",
    );
    await screenshot("aggregation", width, theme);
    const bookSettings = (
      await request("/metadata/settings")
    ).body.data.modules.find((module) => module.moduleId === "books");
    await waitFor(
      "document.querySelectorAll('a[href^=\"/admin/metadata/aggregation/\"]').length===6",
    );
    const labels = await evaluate(
      "[...document.querySelectorAll('a[href^=\"/admin/metadata/aggregation/\"]')].map(a=>a.textContent.trim())",
    );
    assert.deepEqual(labels, [
      "Books",
      "Comics",
      "Audiobooks",
      "Music",
      "Video",
      "People",
    ]);
    const originalOrder = bookSettings.fieldPriorities.find(
      (field) => field.fieldId === "title",
    ).providerSourceOrder;
    assert.ok(
      originalOrder.length > 1,
      "fixture offers editable title provider ordering",
    );
    await evaluate(
      "document.querySelector('button[aria-label=\"Edit source order for Title\"]').click()",
    );
    await waitFor(
      "!!document.querySelector('#source-order-editor-title select')",
    );
    await evaluate(
      "document.querySelector('#source-order-editor-title button[aria-label=\"Move down\"]').click()",
    );
    await evaluate(
      "[...document.querySelector('[aria-labelledby=\"source-order\"]').querySelectorAll('button')].find(b=>b.textContent.trim()==='Save').click()",
    );
    const reordered = [
      originalOrder[1],
      originalOrder[0],
      ...originalOrder.slice(2),
    ];
    await waitFor(
      `fetch('/api/v1/metadata/settings').then(r=>r.json()).then(r=>JSON.stringify(r.data.modules.find(m=>m.moduleId==='books').fieldPriorities.find(f=>f.fieldId==='title').providerSourceOrder)===${JSON.stringify(JSON.stringify(reordered))})`,
    );
    await evaluate(
      "document.querySelector('[aria-labelledby=\"matching-rules\"] details').open=true",
    );
    await choose("Title", "priority");
    await evaluate(
      "document.querySelector('[aria-labelledby=\"matching-rules\"] details details').open=true;(()=>{const label=[...document.querySelector('[aria-labelledby=\"matching-rules\"] details details').querySelectorAll('label')].find(l=>l.textContent.trim().startsWith('Open Library'));const input=label.querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'9');input.dispatchEvent(new Event('input',{bubbles:true}));})()",
    );
    await evaluate(
      "[...document.querySelector('[aria-labelledby=\"matching-rules\"]').querySelectorAll('button')].find(b=>b.textContent.trim()==='Save').click()",
    );
    await waitFor(
      "fetch('/api/v1/metadata/settings').then(r=>r.json()).then(r=>{const rules=r.data.modules.find(m=>m.moduleId==='books').matchingRules;return rules.fieldStrategies?.title==='priority'&&rules.fieldProviderWeights?.title?.['open-library']===9})",
    );
    await evaluate(
      "document.querySelector('button[aria-label=\"Inherit provider weight for Title from Open Library\"]').click()",
    );
    await evaluate(
      "[...document.querySelector('[aria-labelledby=\"matching-rules\"]').querySelectorAll('button')].find(b=>b.textContent.trim()==='Save').click()",
    );
    await waitFor(
      "fetch('/api/v1/metadata/settings').then(r=>r.json()).then(r=>!Object.hasOwn(r.data.modules.find(m=>m.moduleId==='books').matchingRules.fieldProviderWeights?.title??{},'open-library'))",
    );
    await choose("Title", "");
    await evaluate(
      "[...document.querySelector('[aria-labelledby=\"matching-rules\"]').querySelectorAll('button')].find(b=>b.textContent.trim()==='Save').click()",
    );
    await waitFor(
      "fetch('/api/v1/metadata/settings').then(r=>r.json()).then(r=>{const rules=r.data.modules.find(m=>m.moduleId==='books').matchingRules;return !Object.hasOwn(rules.fieldStrategies??{},'title')&&rules.strategy==='weighted'})",
    );
    assert.equal(
      (
        await request("/metadata/settings/books/priorities", "PATCH", {
          priorities: [
            { fieldId: "title", providerSourceOrder: originalOrder },
          ],
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await request("/metadata/settings/books/matching", "PATCH", {
          fieldStrategies: bookSettings.matchingRules.fieldStrategies ?? {},
          fieldProviderWeights:
            bookSettings.matchingRules.fieldProviderWeights ?? {},
        })
      ).status,
      200,
    );
    await evaluate(
      "document.querySelector('#matching-rules').scrollIntoView({block:'start'})",
    );
    await screenshot("reconciliation-controls", width, theme);
    await navigate("/admin/metadata/providers/books", "Metadata providers");
    await evaluate(
      "document.querySelectorAll('details').forEach(d=>d.open=true)",
    );
    await waitFor(
      "document.body?.innerText.includes('Provider acquisition ceiling')",
    );
    await screenshot("providers", width, theme);
    await navigate("/admin/metadata/datasets", "Datasets & mirrors");
    await waitFor(
      "document.body?.innerText.includes('Dataset update policy and resource limits')",
    );
    await evaluate(
      "document.querySelectorAll('details').forEach(d=>d.open=true)",
    );
    await screenshot("datasets", width, theme);
    await navigate("/admin/metadata/cache", "Request and cache policy");
    await waitFor(
      "document.body?.innerText.includes('Last meaningful provider failure')",
    );
    await screenshot("cache", width, theme);
    await navigate("/admin/metadata/formatting", "Language");
    await click("Genres");
    await waitFor(
      "document.body?.innerText.includes('Preview vocabulary impact and merge')",
    );
    await screenshot("formatting", width, theme);
    await navigate("/admin/metadata/ratings", "Rating mode");
    await waitFor(
      "document.body?.innerText.includes('Personal user ratings and reviews are separate')",
    );
    await screenshot("ratings", width, theme);
    console.log(
      `Metadata browser checks passed at ${width}px in ${theme} theme`,
    );
    await new Promise((resolve) => setTimeout(resolve, 20000));
  }
  console.log(
    "Wave B browser checks passed: metadata destinations, configured desktop/mobile themes, all module labels, source reordering, field weights and inheritance save/reload.",
  );
} finally {
  socket.close();
}

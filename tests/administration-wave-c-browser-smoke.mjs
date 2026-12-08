// Uses an isolated API/Vite instance and a separate headless Edge profile.
// FEYLORE_SMOKE_EMAIL/PASSWORD are fixture credentials, never production accounts.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
const email = process.env.FEYLORE_SMOKE_EMAIL,
  password = process.env.FEYLORE_SMOKE_PASSWORD;
if (!email || !password) throw new Error("Fixture credentials required");
const origin = process.env.FEYLORE_SMOKE_ORIGIN ?? "http://127.0.0.1:5173";
if (
  !["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname) ||
  !email.endsWith("@test.local")
)
  throw new Error(
    "Local isolated fixture origin and @test.local account required",
  );
const targets = await (
  await fetch(
    `http://127.0.0.1:${process.env.FEYLORE_SMOKE_CDP_PORT ?? 9225}/json`,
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
  await evaluate(
    "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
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
  await fs.mkdir(".acceptance/wave-c", { recursive: true });
  await fs.writeFile(
    `.acceptance/wave-c/${name}-${width}-${theme}.png`,
    Buffer.from(shot.data, "base64"),
  );
}
async function input(label, value) {
  await evaluate(
    `(()=>{const e=[...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith(${JSON.stringify(label)}))?.querySelector('input');if(!e)throw Error('Missing input '+${JSON.stringify(label)});e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));e.blur();})()`,
  );
}
socket.addEventListener("message", ({ data }) => {
  const m = JSON.parse(data);
  if (m.method === "Page.javascriptDialogOpening")
    void command("Page.handleJavaScriptDialog", { accept: true });
});
let originalIntegrationEnabled;
try {
  await command("Page.enable");
  await command("Runtime.enable");
  await command("Network.enable");
  await command("Network.setBypassServiceWorker", { bypass: true });
  await command("Page.navigate", { url: `${origin}/login` });
  await waitFor("document.readyState==='complete'");
  assert.equal(
    (await request("/auth/login", "POST", { email, password })).status,
    200,
  );
  originalIntegrationEnabled = (
    await request("/admin/integration-catalog")
  ).body.data.find((p) => p.key === "hardcover").enabled;
  assert.equal(
    (
      await request("/admin/integration-catalog/hardcover", "PUT", {
        enabled: true,
      })
    ).status,
    200,
  );
  await request("/reviews/external/credentials/hardcover", "DELETE");
  await command("Page.navigate", { url: `${origin}/admin/operations/tasks` });
  await waitFor(
    "document.body?.innerText.includes('Operational observations')",
  );
  for (const [width, height, theme] of process.env
    .FEYLORE_SMOKE_ACTIONS_ONLY === "true"
    ? []
    : [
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
    for (const [path, marker, name] of [
      ["/admin/jobs", "Operational observations", "jobs"],
      ["/admin/operations/tasks", "Operational observations", "tasks"],
      ["/admin/operations/schedules", "Schedules", "schedules"],
      ["/admin/operations/history", "Exception groups on this page", "history"],
      ["/admin/operations/logs", "fixture.operational.failure", "logs"],
      ["/admin/operations/resources", "Resource limits", "resources"],
      [
        "/admin/extensions/plugins?filter=feylore.storyteller",
        "feylore.storyteller.ctc",
        "plugins",
      ],
      [
        "/admin/extensions/plugins?view=discovery&filter=feylore.storyteller",
        "This catalog describes implementations shipped",
        "discovery",
      ],
      ["/admin/integrations", "Hardcover", "integrations"],
      ["/settings/connections", "Personal account token", "connections"],
    ]) {
      await navigate(path, marker);
      if (name === "tasks" || name === "resources")
        await waitFor("document.body?.innerText.includes('Observed ')");
      await waitFor("!document.body?.innerText.includes('Loading…')");
      assert.equal(
        await evaluate(
          "/waveC\\.[a-z]|tasks\\.[a-z]/.test(document.body.innerText)",
        ),
        false,
        `${name} translated labels`,
      );
      await screenshot(name, width, theme);
      console.log(`${name}: ${width} ${theme} passed`);
    }
  }
  await navigate(
    "/admin/extensions/plugins?filter=feylore.publication.filename",
    "feylore.publication.filename",
  );
  await click("Preview impact");
  await waitFor("document.body?.innerText.includes('Confirm disable')");
  await click("Confirm disable");
  await waitFor("document.body?.innerText.includes('Bundled but disabled')");
  let capabilities = (await request("/admin/plugins")).body.data;
  assert.equal(
    capabilities.find((c) => c.id === "feylore.publication.filename").enabled,
    false,
  );
  assert.equal(
    capabilities.find((c) => c.id === "feylore.convert.foliate").enabled,
    true,
  );
  await click("Preview impact");
  await waitFor("document.body?.innerText.includes('Confirm enable')");
  await click("Confirm enable");
  await waitFor("document.body?.innerText.includes('Bundled and available')");
  await evaluate(
    "[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Filter by plugin')).querySelector('input').focus()",
  );
  await command("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Tab",
    code: "Tab",
    windowsVirtualKeyCode: 9,
  });
  await command("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Tab",
    code: "Tab",
    windowsVirtualKeyCode: 9,
  });
  assert.equal(await evaluate("document.activeElement.tagName"), "SUMMARY");
  await command("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    text: "\r",
  });
  await command("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
  });
  await waitFor("document.activeElement.closest('details').open===true");
  await navigate("/admin/operations/logs", "fixture.operational.failure");
  await input("Component", "jobs");
  await click("Refresh");
  await waitFor("location.search.includes('component=jobs')");
  await choose("Severity", "error");
  await waitFor(
    "document.body?.innerText.includes('No operational events match')",
  );
  await click("Clear filters");
  await waitFor(
    "[...document.querySelectorAll('label')].find(l=>l.textContent.trim()==='Component').querySelector('input').value===''",
  );
  await waitFor(
    "document.body?.innerText.includes('fixture.operational.failure')",
  );
  const exported = await request(
    "/task-platform/operational-logs/export?limit=1",
  );
  assert.equal(exported.status, 200);
  assert.equal(exported.body.data.length, 1);
  assert.ok(exported.body.nextCursor);
  await navigate("/settings/connections", "Personal account token");
  await input("Personal account token", "wave-c-browser-token");
  await click("Save connection");
  await waitFor(
    "document.body?.innerText.includes('Authorized for this instance')",
  );
  assert.ok(
    !JSON.stringify((await request("/account/connections")).body).includes(
      "wave-c-browser-token",
    ),
  );
  await request("/admin/integration-catalog/hardcover", "PUT", {
    enabled: false,
  });
  await navigate("/admin/integrations", "Instance disabled");
  await navigate("/settings/connections", "Personal account connections");
  await waitFor(
    "document.body.innerText.includes('Instance disabled') && [...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Remove local credential'&&!b.disabled)",
  );
  await click("Remove local credential");
  await waitFor("document.body?.innerText.includes('No active authorization')");
  await request("/admin/integration-catalog/hardcover", "PUT", {
    enabled: true,
  });
  await navigate("/settings/connections", "Personal account token");
  assert.equal(
    (await request("/account/connections")).body.data.find(
      (p) => p.key === "hardcover",
    ).userAuthorized,
    false,
  );
  console.log(
    "Plugin enablement, independent capability safety, log filtering/pagination/export, personal connection and disabled-instance revocation passed",
  );
} finally {
  if (originalIntegrationEnabled !== undefined) {
    await request("/reviews/external/credentials/hardcover", "DELETE");
    await request("/admin/integration-catalog/hardcover", "PUT", {
      enabled: originalIntegrationEnabled,
    });
  }
  socket.close();
}

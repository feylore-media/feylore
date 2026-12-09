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
  (
    targets.find((t) => t.type === "page" && t.url === "about:blank") ??
    targets.find((t) => t.type === "page" && t.url.startsWith(origin)) ??
    targets.find((t) => t.type === "page")
  ).webSocketDebuggerUrl,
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
  await command("Page.bringToFront");
  await waitFor(`document.body?.innerText.includes(${JSON.stringify(text)})`);
}
async function click(text) {
  await waitFor(
    `[...document.querySelectorAll('button')].some(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.matches(':disabled'))`,
  );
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
  await fs.mkdir(".acceptance/wave-d", { recursive: true });
  await fs.writeFile(
    `.acceptance/wave-d/${name}-${width}-${theme}.png`,
    Buffer.from(shot.data, "base64"),
  );
}
socket.addEventListener("message", ({ data }) => {
  const m = JSON.parse(data);
  if (m.method === "Page.javascriptDialogOpening")
    void command("Page.handleJavaScriptDialog", { accept: acceptDialogs });
});
let acceptDialogs = true;
async function fill(id, value) {
  await waitFor(
    `!!document.getElementById(${JSON.stringify(id)})&&!document.getElementById(${JSON.stringify(id)}).matches(':disabled')`,
  );
  await evaluate(
    `(()=>{const e=document.getElementById(${JSON.stringify(id)});if(!e)throw Error('Missing input '+${JSON.stringify(id)});e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));e.blur();})()`,
  );
}
try {
  await command("Page.enable");
  await command("Runtime.enable");
  await command("Network.enable");
  await command("Network.setBypassServiceWorker", { bypass: true });
  await command("Page.navigate", { url: origin + "/login" });
  await command("Page.bringToFront");
  await waitFor(
    "document.readyState==='complete'&&!!document.querySelector('input[type=email]')",
  );
  assert.equal(
    (await request("/auth/login", "POST", { email, password })).status,
    200,
  );
  assert.ok((await request("/auth/me")).body.data.user);
  await command("Page.navigate", { url: origin + "/admin/system/update" });
  await waitFor("document.body?.innerText.includes('Installed application')");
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
      ["/admin/access/users", "Search username", "users"],
      ["/admin/access/roles", "Create custom role", "roles"],
      ["/admin/system/audit", "Export this filtered page", "audit"],
      ["/admin/system/update", "Installed application", "update"],
    ]) {
      await navigate(path, marker);
      await waitFor("!document.body?.innerText.includes('Loadingâ€¦')");
      assert.equal(
        await evaluate(
          "/waveD\\.[a-z]|navAudit|navUpdate/.test(document.body?.innerText)",
        ),
        false,
      );
      await screenshot(name, width, theme);
      console.log(`${name}: ${width} ${theme} passed`);
    }
  }
  if (process.env.FEYLORE_SMOKE_ACTIONS_ONLY !== "true") {
    console.log(
      "Layout checks complete; allowing the normal HTTP rate-limit window to expire before action checks.",
    );
    await new Promise((r) => setTimeout(r, 60000));
  }
  await command("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await navigate("/admin/system/update", "Installed application");
  await evaluate("document.querySelector('details summary').click()");
  assert.equal(await evaluate("globalThis.releaseInjected===true"), false);
  assert.ok(
    await evaluate(
      "document.body?.innerText.includes('<script>globalThis.releaseInjected=true</script>')",
    ),
  );
  await evaluate(
    "(()=>{const e=document.getElementById('release-channel');e.value='prerelease';e.dispatchEvent(new Event('change',{bubbles:true}));})()",
  );
  await click("Cancel");
  await waitFor("document.getElementById('release-channel').value==='stable'");
  await evaluate(
    "(()=>{const e=document.getElementById('updates-cron');e.focus();})()",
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
  assert.equal(await evaluate("document.activeElement.id"), "updates-timezone");
  await fill("updates-cron", "0 7 * * *");
  acceptDialogs = false;
  await evaluate(
    "[...document.querySelectorAll('a')].find(a=>a.textContent.trim()==='Manage shared schedules').click()",
  );
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await evaluate("location.pathname"), "/admin/system/update");
  acceptDialogs = true;
  await click("Cancel");
  const newCron =
    (await request("/admin/system/updates")).body.data.settings.cron ===
    "0 8 * * *"
      ? "0 9 * * *"
      : "0 8 * * *";
  await fill("updates-cron", newCron);
  await click("Save changes");
  await waitFor(
    "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Save changes'&&b.disabled)",
  );
  assert.equal(
    (await request("/admin/system/updates")).body.data.settings.cron,
    newCron,
  );
  const stamp = Date.now().toString(36),
    role = "browser-" + stamp;
  await navigate("/admin/access/roles", "Create custom role");
  await click("Create custom role");
  await fill("role-name", role);
  await fill("role-description", "Browser fixture role");
  await evaluate("document.getElementById('role-name').form.requestSubmit()");
  await waitFor(
    `document.body?.innerText.includes(${JSON.stringify(role)})&&!document.getElementById('role-name')`,
  );
  await evaluate(
    `[...document.querySelectorAll('tr')].find(r=>r.textContent.includes(${JSON.stringify(role)})).click()`,
  );
  await waitFor("document.body?.innerText.includes('Clone role')");
  await evaluate(
    "(()=>{const e=[...document.querySelectorAll('label')].find(l=>l.textContent.includes('users.read')).querySelector('input');e.click();})()",
  );
  await click("Save permissions");
  await waitFor("document.body?.innerText.includes('Role permissions saved')");
  assert.ok(
    (await request("/roles/" + role)).body.data.permissions.includes(
      "users.read",
    ),
  );
  await click("Clone role");
  await fill("role-name", role + "-copy");
  await evaluate("document.getElementById('role-name').form.requestSubmit()");
  await waitFor(
    `document.body?.innerText.includes(${JSON.stringify(role + "-copy")})&&!document.getElementById('role-name')`,
  );
  assert.deepEqual(
    (await request("/roles/" + role + "-copy")).body.data.permissions,
    ["users.read"],
  );
  await navigate("/admin/access/users", "Search username");
  await click("Create user");
  await fill("create-email", `browser-${stamp}@test.local`);
  await fill("create-username", "browser" + stamp);
  await fill("create-display", "Browser fixture account");
  await fill("create-password", "fixture-password-123");
  await evaluate(
    "document.getElementById('create-email').form.requestSubmit()",
  );
  await waitFor("document.body?.innerText.includes('User created')");
  await fill("user-search", "browser" + stamp);
  await evaluate("document.getElementById('user-search').form.requestSubmit()");
  await waitFor(
    `location.search.includes(${JSON.stringify("browser" + stamp)})`,
  );
  await waitFor(
    "document.querySelectorAll('tbody tr[role=button]').length===1",
  );
  if (
    !(await evaluate(
      "document.querySelector('input[id^=edit-password]')!==null",
    ))
  )
    await click("Manage");
  await waitFor(
    "document.body?.innerText.includes('Local password is set')||document.body?.innerText.includes('Password is set')||!!document.querySelector('input[id^=edit-password]')",
  );
  const user = (await request("/users?q=browser" + stamp)).body.data[0];
  await fill("edit-display-" + user.id, "Browser edited account");
  await evaluate(
    `document.getElementById('edit-user-${user.id}').requestSubmit()`,
  );
  await waitFor("document.body?.innerText.includes('User saved')");
  assert.equal(
    (await request("/users/" + user.id)).body.data.displayName,
    "Browser edited account",
  );
  await click("Disable");
  await waitFor("document.body?.innerText.includes('Enable')");
  assert.ok((await request("/users/" + user.id)).body.data.disabledAt);
  await click("Enable");
  await waitFor("document.body?.innerText.includes('Disable')");
  await fill("delete-confirm-" + user.id, user.username);
  await click("Delete user");
  await waitFor("document.body?.innerText.includes('User deleted')");
  assert.equal((await request("/users/" + user.id)).status, 404);
  await navigate("/admin/system/audit", "Export this filtered page");
  await fill("audit-action", "user.deleted");
  await evaluate(
    "document.getElementById('audit-action').form.requestSubmit()",
  );
  await waitFor("location.search.includes('action=user.deleted')");
  await waitFor(
    "document.querySelector('tbody')?.innerText.includes('user.deleted')",
  );
  assert.ok(
    (await request("/audit/export?action=user.deleted&limit=1")).body.data
      .length === 1,
  );
  console.log(
    "Account, role, update and audit actions passed; honoring the HTTP rate-limit window before cross-admin navigation.",
  );
  await new Promise((resolve) => setTimeout(resolve, 60000));
  for (const [path, marker] of [
    ["/admin/library/storage", "Storage"],
    ["/admin/ingestion/pipeline", "Pipeline"],
    ["/admin/metadata/providers", "Providers"],
    ["/admin/operations/tasks", "Operational observations"],
    ["/admin/extensions/plugins", "Bundled"],
    ["/admin/integrations", "Integrations"],
    ["/admin", "Dashboard"],
    ["/admin/status", "Status"],
  ])
    await navigate(path, marker);
  const readerRole = "reader-" + stamp;
  assert.equal(
    (
      await request("/roles", "POST", {
        name: readerRole,
        permissions: ["users.read"],
      })
    ).status,
    200,
  );
  await request("/users", "POST", {
    email: `reader-${stamp}@test.local`,
    username: "reader" + stamp,
    displayName: "Read-only fixture",
    password: "fixture-reader-123",
    roleNames: [readerRole],
  });
  await request("/auth/logout", "POST", {});
  assert.equal(
    (
      await request("/auth/login", "POST", {
        email: `reader-${stamp}@test.local`,
        password: "fixture-reader-123",
      })
    ).status,
    200,
  );
  await command("Page.navigate", { url: origin + "/admin/system/audit" });
  await waitFor(
    "location.pathname==='/admin'&&document.body?.innerText.includes('Administration overview')",
  );
  assert.equal((await request("/audit")).status, 403);
  assert.equal((await request("/audit/export")).status, 403);
  assert.equal((await request("/admin/system/updates")).status, 403);
  await command("Page.navigate", { url: origin + "/admin/system/update" });
  await waitFor(
    "location.pathname==='/admin'&&document.body?.innerText.includes('Administration overview')",
  );
  assert.equal(
    await evaluate(
      "!!document.querySelector('a[href=\"/admin/system/audit\"]')",
    ),
    false,
  );
  await navigate("/admin/access/users", "Search username");
  assert.equal(
    await evaluate(
      "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Create user')",
    ),
    false,
  );
  console.log(
    "Wave D browser actions, plain-text notes, save/cancel, unsaved navigation, keyboard, cross-admin links and direct authorization passed",
  );
} finally {
  await command("Browser.close").catch(() => {});
  socket.close();
}

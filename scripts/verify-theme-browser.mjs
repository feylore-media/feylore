// Run only against a freshly initialized, disposable local application/database.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const base = process.env.FEYLORE_THEME_BROWSER_URL;
if (base !== "http://localhost:5173")
  throw new Error(
    "Set FEYLORE_THEME_BROWSER_URL=http://localhost:5173 for an isolated local instance",
  );
const profile = await mkdtemp(path.join(os.tmpdir(), "feylore-theme-browser-"));
const browser = spawn(
  process.env.EDGE_PATH ??
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { windowsHide: true, stdio: "ignore" },
);
let socket;
try {
  const waitFor = async (fn, label) => {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      try {
        const value = await fn();
        if (value) return value;
      } catch {
        /* loading */
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Timed out: ${label}`);
  };
  const port = await waitFor(
    async () =>
      (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split(
        "\n",
      )[0],
    "browser startup",
  );
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  socket = new WebSocket(
    targets.find((target) => target.type === "page").webSocketDebuggerUrl,
  );
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let sequence = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const handler = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) handler?.reject(message.error);
    else handler?.resolve(message.result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  const navigate = async (route, selector) => {
    await send("Page.navigate", { url: `${base}${route}` });
    await waitFor(
      () => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`),
      route,
    );
  };
  const choose = async (selector, value) => {
    await evaluate(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`,
    );
  };
  await send("Page.enable");
  await navigate("/setup", "body");
  const required = await evaluate(
    `fetch('/api/v1/auth/setup-required').then(r => r.json()).then(r => r.data.required)`,
  );
  assert.equal(required, true, "Use a clean disposable database");
  const setup = await evaluate(
    `fetch('/api/v1/auth/setup', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({email:'ui-browser@example.invalid',username:'uibrowser',displayName:'UI Browser',password:'isolated-password'})}).then(r => r.status)`,
  );
  assert.equal(setup, 200);
  await navigate("/settings/appearance", "#visual-theme");
  await waitFor(
    () => evaluate(`!document.querySelector('#visual-theme').disabled`),
    "appearance settings",
  );
  await choose("#visual-theme", "feylore-dev:monochrome");
  await waitFor(
    () =>
      evaluate(
        `document.documentElement.dataset.visualTheme === 'feylore-dev:monochrome' && !document.querySelector('#visual-theme').disabled`,
      ),
    "user theme saved",
  );
  await choose("#app-theme", "light");
  await waitFor(
    () =>
      evaluate(
        `document.documentElement.dataset.theme === 'light' && !document.querySelector('#app-theme').disabled`,
      ),
    "appearance saved",
  );
  await send("Page.reload");
  await waitFor(
    () =>
      evaluate(
        `document.querySelector('#visual-theme')?.value === 'feylore-dev:monochrome' && document.documentElement.dataset.theme === 'light'`,
      ),
    "reload persistence",
  );
  await evaluate(`fetch('/api/v1/auth/logout',{method:'POST'})`);
  const login = await evaluate(
    `fetch('/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'ui-browser@example.invalid',password:'isolated-password'})}).then(r=>r.status)`,
  );
  assert.equal(login, 200);
  await navigate("/settings/appearance", "#visual-theme");
  await waitFor(
    () =>
      evaluate(
        `document.querySelector('#visual-theme').value === 'feylore-dev:monochrome' && document.documentElement.dataset.theme === 'light'`,
      ),
    "new session persistence",
  );
  await navigate("/admin/system/configuration", "#defaultThemeId");
  await choose("#defaultThemeId", "feylore-dev:monochrome");
  await evaluate(
    `document.querySelector('#defaultThemeId').closest('section').querySelector('button').click()`,
  );
  await waitFor(
    () =>
      evaluate(`document.body.textContent.includes('Configuration saved.')`),
    "instance default saved",
  );
  await navigate("/settings/appearance", "#visual-theme");
  await waitFor(
    () => evaluate(`!document.querySelector('#visual-theme').disabled`),
    "settings ready",
  );
  await choose("#visual-theme", "");
  await waitFor(
    () =>
      evaluate(
        `document.querySelector('#visual-theme').value === '' && document.documentElement.dataset.visualTheme === 'feylore-dev:monochrome' && !document.querySelector('#visual-theme').disabled`,
      ),
    "follow instance default",
  );
  await choose("#visual-theme", "feylore:default");
  await waitFor(
    () =>
      evaluate(
        `document.documentElement.dataset.visualTheme === 'feylore:default' && !document.querySelector('#visual-theme').disabled`,
      ),
    "user override",
  );
  await choose("#app-theme", "system");
  await waitFor(
    () =>
      evaluate(
        `!document.querySelector('#app-theme').disabled && localStorage.getItem('feylore-theme') === 'system'`,
      ),
    "system appearance",
  );
  await evaluate(
    `localStorage.setItem('feylore-visual-theme','unavailable:theme')`,
  );
  await send("Page.reload");
  await waitFor(
    () =>
      evaluate(
        `document.querySelector('#visual-theme')?.value === 'feylore:default' && document.documentElement.dataset.visualTheme === 'feylore:default'`,
      ),
    "unavailable cache recovery",
  );
  console.log(
    "Theme browser checks passed: user override, appearance, reload, new session, instance default and unavailable cache recovery.",
  );
} finally {
  socket?.close();
  browser.kill();
  await new Promise((resolve) => browser.once("exit", resolve));
  await rm(profile, { recursive: true, force: true });
}

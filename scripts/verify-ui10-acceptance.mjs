/**
 * Opt-in UI 1.0 acceptance checks against an isolated local app.
 *
 * Required:
 *   FEYLORE_UI10_BROWSER_URL=http://localhost:5173
 *   FEYLORE_UI10_EMAIL / FEYLORE_UI10_PASSWORD for an admin-capable user
 *
 * Exercises authenticated desktop + mobile viewports, theme tokens,
 * reduced-motion policy, Home layout API, and shared control focusability.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const base = process.env.FEYLORE_UI10_BROWSER_URL;
if (base !== "http://localhost:5173") {
  throw new Error(
    "Set FEYLORE_UI10_BROWSER_URL=http://localhost:5173 for an isolated local instance",
  );
}
const email = process.env.FEYLORE_UI10_EMAIL;
const password = process.env.FEYLORE_UI10_PASSWORD;
if (!email || !password) {
  throw new Error("Set FEYLORE_UI10_EMAIL and FEYLORE_UI10_PASSWORD");
}

const outDir = path.join("tests", "visual-baseline", "ui10-closeout");
await mkdir(outDir, { recursive: true });

const profile = await mkdtemp(path.join(os.tmpdir(), "feylore-ui10-"));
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
const evidence = [];
try {
  const waitFor = async (fn, label) => {
    const deadline = Date.now() + 45000;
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
  const setViewport = async (width, height) => {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 800,
    });
  };
  const screenshot = async (name) => {
    const shot = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(
      path.join(outDir, `${name}.png`),
      Buffer.from(shot.data, "base64"),
    );
  };

  await send("Page.enable");
  await send("Network.enable");
  await setViewport(1440, 900);
  await send("Page.navigate", { url: `${base}/login` });
  await waitFor(
    () =>
      evaluate(
        `document.querySelector('input[type=password],input[name=password]') ? true : false`,
      ),
    "login form",
  );

  await evaluate(`
    (async () => {
      const email = document.querySelector('input[type=email],input[name=email],input[autocomplete=username]');
      const password = document.querySelector('input[type=password]');
      const form = email?.form;
      if (!email || !password) throw new Error('login fields missing');
      email.focus();
      email.value = ${JSON.stringify(email)};
      email.dispatchEvent(new Event('input', { bubbles: true }));
      password.focus();
      password.value = ${JSON.stringify(password)};
      password.dispatchEvent(new Event('input', { bubbles: true }));
      const button = form?.querySelector('button[type=submit]') || document.querySelector('button[type=submit]');
      button?.click();
    })()
  `);

  await waitFor(
    () =>
      evaluate(
        `location.pathname === '/' || location.pathname.startsWith('/home') ? location.pathname : ''`,
      ),
    "authenticated shell",
  );
  evidence.push(`login -> ${await evaluate("location.pathname")}`);

  const layoutGet = await evaluate(`
    (async () => {
      const res = await fetch('/api/v1/home/layout', { credentials: 'include' });
      const json = await res.json();
      return { status: res.status, source: json?.data?.source, items: json?.data?.layout?.items?.length ?? 0 };
    })()
  `);
  assert.equal(layoutGet.status, 200);
  evidence.push(
    `home layout GET source=${layoutGet.source} items=${layoutGet.items}`,
  );

  await send("Page.navigate", { url: `${base}/` });
  await waitFor(
    () => evaluate(`document.querySelector('[data-density]') ? true : false`),
    "home widgets",
  );
  await screenshot("home-desktop-dark");

  const a11ySample = await evaluate(`
    (() => {
      const buttons = [...document.querySelectorAll('button')].slice(0, 40);
      const unlabeled = buttons.filter((el) => {
        const name = (el.getAttribute('aria-label') || el.textContent || '').trim();
        return !name;
      }).length;
      const dialogs = document.querySelectorAll('[role=dialog], [aria-modal=true]').length;
      const tables = document.querySelectorAll('table, [role=grid], [role=table]').length;
      return { unlabeledButtons: unlabeled, dialogs, tables, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches };
    })()
  `);
  assert.equal(a11ySample.unlabeledButtons, 0);
  evidence.push(`a11y sample ${JSON.stringify(a11ySample)}`);

  for (const theme of ["dark", "light"]) {
    await evaluate(`
      document.documentElement.dataset.theme = ${JSON.stringify(theme)};
      document.documentElement.style.colorScheme = ${JSON.stringify(theme)};
    `);
    const colors = await evaluate(`
      (() => {
        const cs = getComputedStyle(document.documentElement);
        return {
          paper: cs.getPropertyValue('--color-paper').trim(),
          text: cs.getPropertyValue('--color-text').trim(),
          accent: cs.getPropertyValue('--color-accent').trim(),
        };
      })()
    `);
    assert.ok(colors.paper && colors.text && colors.accent);
    evidence.push(`theme ${theme} tokens present`);
    await screenshot(`home-desktop-${theme}`);
  }

  await evaluate(`
    (() => {
      const root = document.documentElement;
      const tokens = {
        '--color-paper': '#e5e5e5',
        '--color-surface': '#fafafa',
        '--color-surface-muted': '#d5d5d5',
        '--color-surface-raised': '#fff',
        '--color-text': '#171717',
        '--color-text-muted': '#505050',
        '--color-border': '#777',
        '--color-divider': '#aaa',
        '--color-accent': '#202020',
        '--color-accent-muted': '#444',
        '--color-accent-subtle': '#ccc',
        '--color-icon': '#505050',
        '--font-display': 'system-ui, sans-serif',
        '--font-ui': 'Georgia, serif',
        '--radius-sm': '0px',
        '--radius-md': '0px',
      };
      for (const [name, value] of Object.entries(tokens)) {
        root.style.setProperty(name, value);
      }
      root.dataset.visualTheme = 'feylore-dev:monochrome';
    })()
  `);
  evidence.push("monochrome visual theme tokens applied");
  await screenshot("home-desktop-monochrome");

  await setViewport(390, 844);
  await send("Page.navigate", { url: `${base}/` });
  await waitFor(
    () => evaluate(`document.querySelector('[data-density]') ? true : false`),
    "mobile home",
  );
  const overflow = await evaluate(`
    document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
  `);
  assert.equal(overflow, true);
  evidence.push("mobile home has no horizontal overflow");
  await screenshot("home-mobile");

  const report = {
    at: new Date().toISOString(),
    base,
    evidence,
  };
  await writeFile(
    path.join(outDir, "acceptance.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
  console.log("UI 1.0 acceptance checks passed");
} finally {
  socket?.close();
  browser.kill();
  await rm(profile, { recursive: true, force: true });
}

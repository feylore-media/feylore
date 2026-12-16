/**
 * Bounded production-built application shell/Home smoke.
 *
 * This is not the consolidated UI 1.0 route, accessibility or interaction
 * acceptance suite. It requires the built frontend and authenticated API to
 * be served by the same local Feylore application.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const base = process.env.FEYLORE_UI10_BROWSER_URL;
if (base !== "http://localhost:3000") {
  throw new Error(
    "Set FEYLORE_UI10_BROWSER_URL=http://localhost:3000 for the built local application",
  );
}
const email = process.env.FEYLORE_UI10_EMAIL;
const password = process.env.FEYLORE_UI10_PASSWORD;
const username =
  process.env.FEYLORE_UI10_USERNAME ?? email?.split("@")[0] ?? "uiacceptance";
const displayName =
  process.env.FEYLORE_UI10_DISPLAY_NAME ?? "UI Acceptance Admin";
if (!email || !password) {
  throw new Error("Set FEYLORE_UI10_EMAIL and FEYLORE_UI10_PASSWORD");
}

const outDir = path.join("tests", "visual-baseline", "ui10-closeout");
const timeoutMs = 15000;
const waitUntil = async (check, label, timeout = timeoutMs) => {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    `Timed out after ${timeout}ms waiting for ${label}${lastError ? `: ${lastError.message}` : ""}`,
  );
};

const health = await fetch(`${base}/health/ready`, {
  signal: AbortSignal.timeout(3000),
}).catch((error) => {
  throw new Error(
    `Application readiness request failed at ${base}/health/ready: ${error.message}`,
  );
});
if (!health.ok) {
  throw new Error(
    `Application is not ready: /health/ready returned HTTP ${health.status}`,
  );
}
const setupResponse = await fetch(`${base}/api/v1/auth/setup-required`, {
  signal: AbortSignal.timeout(3000),
});
if (!setupResponse.ok)
  throw new Error(
    `Authentication readiness check failed: /api/v1/auth/setup-required returned HTTP ${setupResponse.status}`,
  );
const setupRequired = (await setupResponse.json()).data?.required === true;
const root = await fetch(base, { signal: AbortSignal.timeout(3000) });
if (!root.ok || !(await root.text()).includes("/assets/")) {
  throw new Error(
    "Built frontend is unavailable; run pnpm build and serve it with pnpm start",
  );
}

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
let browserExited;
let browserStartError;
const evidence = ["built frontend and /health/ready responded successfully"];
try {
  browser.once("error", (error) => {
    browserStartError = error;
  });
  browserExited = new Promise((resolve) => browser.once("exit", resolve));
  const port = await waitUntil(async () => {
    if (browserStartError)
      throw new Error(
        `Could not start Edge (${browserStartError.message}); set EDGE_PATH`,
      );
    if (browser.exitCode !== null)
      throw new Error(`Edge exited with code ${browser.exitCode}`);
    const candidate = (
      await readFile(path.join(profile, "DevToolsActivePort"), "utf8")
    )
      .split("\n")[0]
      .trim();
    if (!/^\d{1,5}$/.test(candidate)) {
      throw new Error("Edge wrote an invalid DevTools port");
    }
    const numericPort = Number(candidate);
    if (numericPort < 1 || numericPort > 65535) {
      throw new Error("Edge wrote an out-of-range DevTools port");
    }
    return String(numericPort);
  }, "Edge DevTools startup");
  const targetsResponse = await fetch(`http://127.0.0.1:${port}/json`, {
    signal: AbortSignal.timeout(3000),
  });
  const targets = await targetsResponse.json();
  const target = targets.find((item) => item.type === "page");
  if (!target) throw new Error("Edge started without a page target");
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await Promise.race([
    new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = () =>
        reject(new Error("Edge DevTools websocket failed to open"));
    }),
    new Promise((_, reject) =>
      setTimeout(
        () => reject(new Error("Edge DevTools websocket timed out")),
        10000,
      ),
    ),
    browserExited.then((code) =>
      Promise.reject(new Error(`Edge exited during startup (${code})`)),
    ),
  ]);

  let sequence = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const handler = pending.get(message.id);
    pending.delete(message.id);
    clearTimeout(handler?.timer);
    if (message.error)
      handler?.reject(new Error(JSON.stringify(message.error)));
    else handler?.resolve(message.result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Edge DevTools command timed out: ${method}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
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
  const setViewport = (width, height) =>
    send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 800,
    });
  const screenshot = async (name) => {
    const shot = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(
      path.join(outDir, `${name}.png`),
      Buffer.from(shot.data, "base64"),
    );
  };

  await send("Page.enable");
  await setViewport(1440, 900);
  if (setupRequired) {
    await send("Page.navigate", { url: `${base}/setup` });
    await waitUntil(
      () =>
        evaluate("Boolean(document.querySelector('input[name=displayName]'))"),
      "first-admin setup form",
    );
    await evaluate(`
      (() => {
        const fields = {
          email: ${JSON.stringify(email)},
          username: ${JSON.stringify(username)},
          displayName: ${JSON.stringify(displayName)},
          password: ${JSON.stringify(password)},
        };
        const form = document.querySelector('form');
        if (!form) throw new Error('setup form missing');
        for (const [name, value] of Object.entries(fields)) {
          const field = form.elements.namedItem(name);
          if (!field) throw new Error('setup field missing: ' + name);
          field.value = value;
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
        form.requestSubmit();
      })()
    `);
  } else {
    await send("Page.navigate", { url: `${base}/login` });
    await waitUntil(
      () =>
        evaluate(
          "Boolean(document.querySelector('input[type=password],input[name=password]'))",
        ),
      "login form",
    );
    await evaluate(`
      (() => {
        const emailField = document.querySelector('input[type=email],input[name=email],input[autocomplete=username]');
        const passwordField = document.querySelector('input[type=password]');
        const form = emailField?.form;
        if (!emailField || !passwordField) throw new Error('login fields missing');
        emailField.value = ${JSON.stringify(email)};
        emailField.dispatchEvent(new Event('input', { bubbles: true }));
        passwordField.value = ${JSON.stringify(password)};
        passwordField.dispatchEvent(new Event('input', { bubbles: true }));
        form?.requestSubmit();
      })()
    `);
  }
  await waitUntil(
    () =>
      evaluate(
        "location.pathname === '/' || location.pathname.startsWith('/home')",
      ),
    "authenticated Home route",
  );
  evidence.push(
    `${setupRequired ? "first-admin setup" : "login"} authenticated and Home route loaded`,
  );

  const layoutGet = await evaluate(`
    (async () => {
      const response = await fetch('/api/v1/home/layout', { credentials: 'include' });
      const json = await response.json();
      return { status: response.status, source: json?.data?.source, items: json?.data?.layout?.items?.length ?? 0 };
    })()
  `);
  assert.equal(layoutGet.status, 200, "authenticated Home layout request");
  evidence.push(
    `Home layout GET source=${layoutGet.source} items=${layoutGet.items}`,
  );

  await send("Page.navigate", { url: `${base}/` });
  await waitUntil(
    () =>
      evaluate(
        "Boolean(document.querySelector('[aria-label=\"Widget layout\"]'))",
      ),
    "Home content",
  );
  const desktopOverflow = await evaluate(
    `(() => {
      const nodes = [document.documentElement, document.body, ...document.querySelectorAll('main')];
      return nodes.flatMap((node) => {
        if (!node || node.scrollWidth <= node.clientWidth + 1) return [];
        const rect = node.getBoundingClientRect();
        const overflowingChildren = [...node.querySelectorAll('*')]
          .map((child) => ({ child, bounds: child.getBoundingClientRect() }))
          .filter(({ bounds }) => bounds.width > 0 && bounds.right > rect.right + 1)
          .sort((a, b) => b.bounds.right - a.bounds.right)
          .slice(0, 5)
          .map(({ child, bounds }) => ({
            tag: child.tagName.toLowerCase(),
            className: typeof child.className === 'string' ? child.className : '',
            left: Math.round(bounds.left),
            right: Math.round(bounds.right),
            width: Math.round(bounds.width),
          }));
        const layoutMeasurements = [
          ".homePage",
          '[aria-label="Widget layout"]',
          ".gridRoot",
          ".react-grid-layout",
          ".react-grid-item",
        ].flatMap((selector) => {
          const element = document.querySelector(selector);
          if (!element) return [];
          const bounds = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return [{
            selector,
            left: Math.round(bounds.left),
            right: Math.round(bounds.right),
            width: Math.round(bounds.width),
            clientWidth: element.clientWidth,
            scrollWidth: element.scrollWidth,
            cssWidth: style.width,
            minWidth: style.minWidth,
            display: style.display,
            overflowX: style.overflowX,
          }];
        });
        return [{
          node: node.tagName.toLowerCase(),
          className: typeof node.className === 'string' ? node.className : '',
          clientWidth: node.clientWidth,
          scrollWidth: node.scrollWidth,
          overflowingChildren,
          layoutMeasurements,
        }];
      });
    })()`,
  );
  await screenshot("home-desktop-current-theme");

  await setViewport(390, 844);
  await send("Page.navigate", { url: `${base}/` });
  await waitUntil(
    () =>
      evaluate(
        "Boolean(document.querySelector('[aria-label=\"Widget layout\"]'))",
      ),
    "mobile Home content",
  );
  const mobileOverflow = await evaluate(
    `(() => {
      const nodes = [document.documentElement, document.body, ...document.querySelectorAll('main')];
      return nodes.flatMap((node) => {
        if (!node || node.scrollWidth <= node.clientWidth + 1) return [];
        const rect = node.getBoundingClientRect();
        const overflowingChildren = [...node.querySelectorAll('*')]
          .map((child) => ({ child, bounds: child.getBoundingClientRect() }))
          .filter(({ bounds }) => bounds.width > 0 && bounds.right > rect.right + 1)
          .sort((a, b) => b.bounds.right - a.bounds.right)
          .slice(0, 5)
          .map(({ child, bounds }) => ({
            tag: child.tagName.toLowerCase(),
            className: typeof child.className === 'string' ? child.className : '',
            left: Math.round(bounds.left),
            right: Math.round(bounds.right),
            width: Math.round(bounds.width),
          }));
        const layoutMeasurements = [
          ".homePage",
          '[aria-label="Widget layout"]',
          ".gridRoot",
          ".react-grid-layout",
          ".react-grid-item",
        ].flatMap((selector) => {
          const element = document.querySelector(selector);
          if (!element) return [];
          const bounds = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return [{
            selector,
            left: Math.round(bounds.left),
            right: Math.round(bounds.right),
            width: Math.round(bounds.width),
            clientWidth: element.clientWidth,
            scrollWidth: element.scrollWidth,
            cssWidth: style.width,
            minWidth: style.minWidth,
            display: style.display,
            overflowX: style.overflowX,
          }];
        });
        return [{
          node: node.tagName.toLowerCase(),
          className: typeof node.className === 'string' ? node.className : '',
          clientWidth: node.clientWidth,
          scrollWidth: node.scrollWidth,
          overflowingChildren,
          layoutMeasurements,
        }];
      });
    })()`,
  );
  await screenshot("home-mobile-current-theme");
  evidence.push("Home rendered at desktop and mobile");

  const responsiveOverflow = [];
  for (const width of [390, 768, 1024, 1280, 1440]) {
    await setViewport(width, width < 800 ? 844 : 900);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const measurements = await evaluate(`
      (() => {
        const nodes = [document.documentElement, document.body, ...document.querySelectorAll('main')];
        return nodes.flatMap((node) => !node || node.scrollWidth <= node.clientWidth + 1 ? [] : [{
          tag: node.tagName.toLowerCase(),
          className: typeof node.className === 'string' ? node.className : '',
          clientWidth: node.clientWidth,
          scrollWidth: node.scrollWidth,
        }]);
      })()
    `);
    if (measurements.length) responsiveOverflow.push({ width, measurements });
  }

  const passed =
    desktopOverflow.length === 0 &&
    mobileOverflow.length === 0 &&
    responsiveOverflow.length === 0;
  const report = {
    at: new Date().toISOString(),
    base,
    scope:
      "authenticated shell/Home smoke only; no domain-route or UI 1.0 acceptance",
    status: passed ? "passed" : "failed",
    evidence: [
      ...evidence,
      "responsive viewport transitions checked at 390, 768, 1024, 1280 and 1440 px",
    ],
    horizontalOverflow: {
      desktop: desktopOverflow,
      mobile: mobileOverflow,
      responsiveWidthsChecked: [390, 768, 1024, 1280, 1440],
      responsiveWidths: responsiveOverflow,
    },
  };
  await writeFile(
    path.join(outDir, "smoke.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
  if (!passed)
    throw new Error(
      "Home shell horizontal overflow detected; see smoke.json diagnostics",
    );
  console.log(
    "Production shell/Home smoke passed; consolidated UI 1.0 acceptance was not performed.",
  );
} finally {
  socket?.close();
  browser.kill();
  await Promise.race([
    browserExited ?? Promise.resolve(),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
  await rm(profile, { recursive: true, force: true });
}

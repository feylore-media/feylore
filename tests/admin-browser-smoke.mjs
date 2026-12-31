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
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}
async function waitFor(expression) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const value = await evaluate(expression);
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `Timed out: ${expression}; ${await evaluate("location.href + ': ' + document.body?.innerText.slice(0,300)")}`,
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

try {
  await command("Page.enable");
  await command("Runtime.enable");
  await command("Page.navigate", { url: "http://localhost:5173/login" });
  await waitFor("document.readyState === 'complete'");
  await login();
  await command("Page.navigate", {
    url: "http://localhost:5173/admin/ingestion/pipeline",
  });
  await waitFor(
    "document.body?.innerText.includes('Pipeline overview') && document.body?.innerText.includes('Effective policy')",
  );

  for (const [width, height, theme] of [
    [1440, 900, "dark"],
    [1440, 900, "light"],
    [390, 844, "dark"],
    [390, 844, "light"],
  ]) {
    await command("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 600,
    });
    // The signed-in preference is synchronized from the API; switch only the visual tokens here.
    await evaluate(
      theme === "light"
        ? "document.documentElement.dataset.theme='light'"
        : "delete document.documentElement.dataset.theme",
    );
    const layout = await evaluate(
      "({overflow:document.documentElement.scrollWidth-innerWidth,theme:document.documentElement.dataset.theme||'dark',stages:[...document.querySelectorAll('h3')].filter(e=>/^\\d\\d/.test(e.textContent)).length,drawer:!!document.querySelector('button[aria-controls=\"admin-navigation\"]')})",
    );
    assert.equal(layout.theme, theme);
    assert.ok(
      layout.overflow <= 1,
      `${width}px ${theme}: horizontal overflow ${layout.overflow}px`,
    );
    assert.equal(layout.stages, 10);
    assert.ok(layout.drawer);
    if (process.env.FEYLORE_SMOKE_SCREENSHOT_DIR) {
      await fs.mkdir(process.env.FEYLORE_SMOKE_SCREENSHOT_DIR, {
        recursive: true,
      });
      const screenshot = await command("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: false,
      });
      await fs.writeFile(
        path.join(
          process.env.FEYLORE_SMOKE_SCREENSHOT_DIR,
          `pipeline-${width}-${theme}.png`,
        ),
        Buffer.from(screenshot.data, "base64"),
      );
    }
    if (width < 600) {
      await evaluate(
        "(() => { const button=document.querySelector('button[aria-controls=\"admin-navigation\"]'); if(button.getAttribute('aria-expanded')==='true') button.click(); })()",
      );
      await evaluate(
        "document.querySelector('button[aria-controls=\"admin-navigation\"]').focus()",
      );
      await command("Input.dispatchKeyEvent", {
        type: "rawKeyDown",
        key: " ",
        code: "Space",
        windowsVirtualKeyCode: 32,
        nativeVirtualKeyCode: 32,
      });
      await command("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: " ",
        code: "Space",
        windowsVirtualKeyCode: 32,
        nativeVirtualKeyCode: 32,
      });
      assert.equal(
        await evaluate(
          "document.querySelector('button[aria-controls=\"admin-navigation\"]').getAttribute('aria-expanded')",
        ),
        "true",
      );
    }
    console.log(
      `${width}x${height} ${theme}: pipeline, ten stages, layout${width < 600 ? ", keyboard drawer" : ""} passed`,
    );
  }
  await command("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  for (const [path, label] of [
    ["/admin/ingestion/policies", "Import policies"],
    ["/admin/ingestion/stages/discovery", "Automatic grouping"],
    ["/admin/ingestion/stages/identification", "Duplicate handling"],
    ["/admin/ingestion/stages/organization", "Destination path pattern"],
    ["/admin/ingestion/stages/conversion", "Conversion defaults"],
    ["/admin/operations/resources", "Resource limits"],
    ["/admin/system/configuration", "Instance presets"],
    ["/admin/metadata/general", "Metadata general"],
    ["/admin/metadata/cache", "Cache & API limits"],
    ["/admin/metadata/datasets", "Datasets & mirrors"],
  ]) {
    await navigate(path, label);
    assert.ok(
      await evaluate("document.documentElement.scrollWidth-innerWidth <= 1"),
      `${path}: horizontal overflow`,
    );
    console.log(`${path}: rendered without horizontal overflow`);
    if (path === "/admin/operations/resources") {
      const originalLimit = await evaluate(
        "document.querySelector('input[type=number]').value",
      );
      const changedLimit = originalLimit === "3" ? "4" : "3";
      const setLimit = (value) =>
        evaluate(
          `(() => { const input=document.querySelector('input[type=number]'); const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; setter.call(input,${JSON.stringify(value)}); input.dispatchEvent(new Event('input',{bubbles:true})); })()`,
        );
      await setLimit(changedLimit);
      await waitFor(
        "[...document.querySelectorAll('button')].some(button=>button.textContent.includes('Save resource limits')&&!button.disabled)",
      );
      await evaluate(
        "[...document.querySelectorAll('button')].find(button=>button.textContent==='Cancel').click()",
      );
      await waitFor(
        `document.querySelector('input[type=number]').value===${JSON.stringify(originalLimit)}`,
      );
      console.log(
        "/admin/operations/resources: edit and cancel restored the saved value",
      );
      await setLimit(changedLimit);
      await waitFor(
        "[...document.querySelectorAll('button')].some(button=>button.textContent.includes('Save resource limits')&&!button.disabled)",
      );
      await evaluate(
        "[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Save resource limits')).click()",
      );
      await waitFor(
        "document.body.innerText.includes('Resource settings saved')",
      );
      assert.equal(
        await evaluate(
          "fetch('/api/v1/admin/operations/resources').then(r=>r.json()).then(r=>String(r.data.globalConcurrency))",
        ),
        changedLimit,
      );
      await setLimit(originalLimit);
      await waitFor(
        "[...document.querySelectorAll('button')].some(button=>button.textContent.includes('Save resource limits')&&!button.disabled)",
      );
      await evaluate(
        "[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Save resource limits')).click()",
      );
      await waitFor(
        `fetch('/api/v1/admin/operations/resources').then(r=>r.json()).then(r=>String(r.data.globalConcurrency)===${JSON.stringify(originalLimit)})`,
      );
      console.log(
        "/admin/operations/resources: saved limit reached API and was restored",
      );
    }
  }
  await navigate(
    "/admin/ingestion/stages/conversion?module=books&format=mobi",
    "Conversion defaults",
  );
  const mobiChoices = await waitFor(
    "(() => { const label=[...document.querySelectorAll('label')].find(e=>e.textContent.includes('Primary converter')); return label?.querySelector('select') && [...label.querySelectorAll('option')].map(e=>e.value); })()",
  );
  assert.deepEqual(mobiChoices, ["feylore.convert.foliate"]);
  assert.ok(
    await evaluate(
      "document.body.innerText.includes('feylore.validate.epubcheck-standalone')",
    ),
  );
  console.log(
    "MOBI conversion settings: compatible Foliate converter and EPUB validator passed",
  );
} finally {
  socket.close();
}

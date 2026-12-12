// Build the PWA first. No account, API, user profile or external media required.
import assert from "node:assert/strict";
import { preview } from "vite";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

if (!process.env.CHROMIUM_PATH)
  throw Error("Set CHROMIUM_PATH to a Chromium executable");
const server = await preview({
  configFile: false,
  build: { outDir: "dist/web" },
  preview: { host: "127.0.0.1", port: 0 },
});
const profile = await mkdtemp(join(tmpdir(), "feylore-offline-"));
const browser = spawn(
  process.env.CHROMIUM_PATH,
  [
    "--headless",
    "--no-first-run",
    "--disable-gpu",
    "--remote-debugging-port=0",
    "--lang=en-US",
    "--user-data-dir=" + profile,
    "about:blank",
  ],
  { stdio: "ignore" },
);
let socket;
try {
  await once(browser, "spawn");
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await delay(100);
    port = await readFile(join(profile, "DevToolsActivePort"), "utf8").then(
      (s) => Number(s.split("\n")[0]),
      () => null,
    );
    if (browser.exitCode !== null) throw Error("Chromium exited at startup");
  }
  assert.ok(port, "Chromium did not start");
  const targets = await (
    await fetch("http://127.0.0.1:" + port + "/json")
  ).json();
  const target = targets.find((entry) => entry.type === "page");
  if (!target) throw new Error("No browser page is available");
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener("close", () => {
    for (const request of pending.values())
      request.reject(new Error("Browser disconnected"));
    pending.clear();
  });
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
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Browser timed out running " + method));
      }, 20000);
      pending.set(id, {
        resolve(value) {
          clearTimeout(timeout);
          resolve(value);
        },
        reject(error) {
          clearTimeout(timeout);
          reject(error);
        },
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await command("Runtime.evaluate", {
      userGesture: true,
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
    for (let attempt = 0; attempt < 100; attempt++) {
      const value = await evaluate(expression).catch((e) => {
        if (/context.*destroyed|Cannot find context/i.test(e.message))
          return false;
        throw e;
      });
      if (value) return value;
      await delay(200);
    }
    throw new Error(
      `Timed out: ${expression}; ${await evaluate("location.href + ': ' + document.body?.innerText.slice(-1300)")}`,
    );
  }
  await command("Emulation.setDeviceMetricsOverride", {
    width: 320,
    height: 720,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await command("Network.enable");
  await command("Page.enable");
  await command("Page.addScriptToEvaluateOnNewDocument", {
    source:
      "window.playingMedia = new Set(); const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function(){window.playingMedia.add(this);return play.call(this)}",
  });
  const url = server.resolvedUrls.local[0];
  await command("Page.navigate", { url });
  await waitFor(
    "navigator.serviceWorker?.getRegistration().then(r=>r?.active?.state==='activated')",
  );
  await command("Page.reload");
  await waitFor(
    "!!navigator.serviceWorker?.controller && document.body?.innerText.includes('Sign in')",
  );
  // Seed a local session and six seconds of silent PCM using only the temporary origin.
  await evaluate("(" + seed.toString() + ")()");
  await evaluate("(" + restoreAudio.toString() + ")()");
  await command("Network.emulateNetworkConditions", {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
  });
  await command("Page.reload");
  const button =
    "[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='Play download')";
  const advancing =
    "[...window.playingMedia].some(m=>!m.paused && m.currentTime>0.25)";
  await waitFor("!navigator.onLine && !!" + button);
  await evaluate(button + ".click()");
  await waitFor(advancing);
  await evaluate(
    "caches.open('feylore-downloads').then(c=>c.delete('/api/v1/files/one/content'))",
  );
  await command("Page.reload");
  await waitFor(
    "document.body?.innerText.includes('Incomplete on this device')",
  );
  assert.equal(await evaluate("!!" + button), false);
  assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth"));
  await evaluate("(" + restoreAudio.toString() + ")()");
  await evaluate("window.dispatchEvent(new Event('focus'))");
  await waitFor("!!" + button);
  await evaluate(button + ".click()");
  await waitFor(advancing);
  // A separate same-origin frame produces the native storage event.
  await evaluate(
    "(()=>{const frame=document.createElement('iframe');document.body.append(frame);frame.contentWindow.localStorage.removeItem('feylore.downloads.account')})()",
  );
  await waitFor(
    "!document.body.innerText.includes('Offline audio test') && [...window.playingMedia].every(m=>m.paused && !m.ended)",
  );
  console.log("Offline reload, audio, eviction, recovery and sign-out passed");
} finally {
  socket?.close();
  if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
    const exit = once(browser, "exit");
    browser.kill();
    await exit;
  }
  await server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}

async function restoreAudio() {
  const length = 8000 * 6;
  const wave = new Uint8Array(44 + length).fill(128);
  const view = new DataView(wave.buffer);
  const label = (offset, text) =>
    wave.set(new TextEncoder().encode(text), offset);
  label(0, "RIFF");
  view.setUint32(4, length + 36, true);
  label(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  label(36, "data");
  view.setUint32(40, length, true);
  const cache = await caches.open("feylore-downloads");
  await cache.put(
    "/api/v1/files/one/content",
    new Response(wave, { headers: { "Content-Type": "audio/wav" } }),
  );
}
async function seed() {
  const id = crypto.randomUUID(),
    fileId = "one",
    representationId = crypto.randomUUID(),
    path = "/api/v1/representations/" + representationId + "/playback",
    url = "/api/v1/files/one/content",
    urls = [path, url];
  const data = {
    subject: { type: "audiobook", id: "book" },
    title: "Offline audio test",
    representationId,
    mediaKind: "audio",
    sessionMode: "ephemeral",
    sources: [{ fileId, url, durationSeconds: 6 }],
  };
  const cache = await caches.open("feylore-downloads");
  await cache.put(path, Response.json({ data }));
  await new Promise((ok, fail) => {
    let req = indexedDB.open("feylore-downloads-registry", 2);
    req.onupgradeneeded = () => req.result.createObjectStore("downloads");
    req.onsuccess = () => {
      let tx = req.result.transaction("downloads", "readwrite");
      tx.objectStore("downloads").put(
        { id, fileId, urls: urls.map((u) => location.origin + u) },
        id,
      );
      tx.oncomplete = () => ok();
      tx.onerror = fail;
    };
  });
  const marker = "demo/" + crypto.randomUUID();
  localStorage.setItem("feylore.downloads.account", marker);
  sessionStorage.setItem(
    "feylore.downloads.tab",
    JSON.stringify({
      marker,
      items: [
        {
          id,
          fileId,
          status: "available",
          title: data.title,
          preparePayload: { representationId, urls },
        },
      ],
    }),
  );
}

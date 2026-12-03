// Uses the project's existing Vite + Edge DevTools approach; no browser framework.
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const root = process.cwd();
const profile = await mkdtemp(path.join(os.tmpdir(), "feylore-visual-"));
const output = path.join(
  root,
  "tests",
  "visual-baseline",
  process.env.VISUAL_CAPTURE ?? "shell-home-before",
);
const server = await createServer({
  configFile: false,
  root,
  resolve: { alias: { "@shared": path.join(root, "src/shared") } },
  optimizeDeps: { entries: ["tests/fixtures/visual-home.html"] },
  plugins: [
    react(),
    {
      name: "visual-artwork",
      configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          const match = req.url?.match(
            /^\/api\/v1\/files\/cover-(\d+)\/content$/,
          );
          if (!match) return next();
          const colors = [
            "#385760",
            "#76605a",
            "#4c4059",
            "#7a6651",
            "#4a6658",
            "#76575d",
            "#485771",
          ];
          const index = Number(match[1]) - 1;
          res.setHeader("Content-Type", "image/svg+xml");
          res.end(
            `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 360"><rect width="240" height="360" fill="${colors[index % colors.length]}"/><circle cx="120" cy="135" r="76" fill="none" stroke="#e6d9c8" stroke-width="3"/><path d="M30 290 Q120 180 210 290" fill="none" stroke="#e6d9c8" stroke-width="3"/><text x="120" y="322" text-anchor="middle" fill="#fff8ed" font-family="serif" font-size="18">FEYLORE ${index + 1}</text></svg>`,
          );
        });
      },
    },
  ],
  publicDir: path.join(root, "src/web/public"),
  server: { host: "127.0.0.1", port: 5199, strictPort: true },
});
let browser;
let socket;
try {
  await server.listen();
  browser = spawn(
    process.env.EDGE_PATH ??
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  const waitFor = async (fn, label) => {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      try {
        const result = await fn();
        if (result) return result;
      } catch {
        /* startup */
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
    "Edge",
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
  await mkdir(output, { recursive: true });
  await send("Page.enable");
  for (const viewport of [
    { name: "desktop", width: 1440, height: 900 },
    { name: "mobile", width: 390, height: 844 },
  ]) {
    await send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    for (const scenario of process.env.VISUAL_LOADING
      ? ["loading"]
      : process.env.VISUAL_ERROR
        ? ["error"]
        : [
              "detail",
              "audiobooks",
              "movies",
              "tv",
              "tv-detail",
              "movie-detail",
              "audio-detail",
            ].includes(process.env.VISUAL_PAGE)
          ? ["populated"]
          : ["populated", "empty"]) {
      const params = new URLSearchParams();
      if (process.env.VISUAL_PAGE === "books") params.set("page", "books");
      if (process.env.VISUAL_PAGE === "detail") params.set("page", "detail");
      if (process.env.VISUAL_PAGE === "audiobooks")
        params.set("page", "audiobooks");
      if (
        ["movies", "tv", "tv-detail", "movie-detail", "audio-detail"].includes(
          process.env.VISUAL_PAGE,
        )
      )
        params.set("page", process.env.VISUAL_PAGE);
      if (scenario === "empty") params.set("empty", "1");
      if (scenario === "error") params.set("error", "1");
      if (scenario === "loading") params.set("pending", "1");
      if (process.env.VISUAL_WRITE) params.set("write", "1");
      if (process.env.VISUAL_PLAYBACK_FAILURE)
        params.set("playback-failure", "1");
      if (process.env.VISUAL_APPEARANCE)
        params.set("appearance", process.env.VISUAL_APPEARANCE);
      const query = params.size ? `?${params}` : "";
      await send("Page.navigate", {
        url: `http://127.0.0.1:5199/tests/fixtures/visual-home.html${query}`,
      });
      const expected =
        scenario === "loading"
          ? "Library"
          : scenario === "error"
            ? "Could not load books"
            : ["movies", "movie-detail"].includes(process.env.VISUAL_PAGE)
              ? "A Quiet Evening"
              : ["tv", "tv-detail"].includes(process.env.VISUAL_PAGE)
                ? "A Quiet Series"
                : ["audiobooks", "audio-detail"].includes(
                      process.env.VISUAL_PAGE,
                    )
                  ? "The Listening Room"
                  : process.env.VISUAL_PAGE === "detail"
                    ? "The Long Way Through"
                    : process.env.VISUAL_PAGE === "books"
                      ? scenario === "empty"
                        ? "No books"
                        : "The Long Way Through"
                      : scenario === "empty"
                        ? "Welcome to your library"
                        : "The Long Way Through";
      await waitFor(
        () =>
          evaluate(
            `document.body.textContent.includes(${JSON.stringify(expected)})`,
          ),
        scenario,
      );
      if (scenario === "loading")
        await waitFor(
          () => evaluate(`!!document.querySelector('[class*="skeletonGrid"]')`),
          "loading skeleton",
        );
      await evaluate(
        "document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 250)))))",
      );
      const { data } = await send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: false,
      });
      await writeFile(
        path.join(output, `${scenario}-${viewport.name}.png`),
        Buffer.from(data, "base64"),
      );
      if (process.env.VISUAL_PAGE === "books" && scenario === "empty") {
        const visible = await evaluate(
          `!!Array.from(document.querySelectorAll('a')).find((a) => a.textContent.trim() === 'Import')`,
        );
        if (visible !== Boolean(process.env.VISUAL_WRITE))
          throw new Error("Empty-library action permission mismatch");
      }
      if (
        scenario === "error" &&
        (await evaluate(
          `document.body.textContent.includes('No books yet') || document.body.textContent.includes('No books match your filters')`,
        ))
      )
        throw new Error("Error must not appear as an empty library");
      if (
        !process.env.VISUAL_PAGE &&
        scenario === "populated" &&
        viewport.name === "desktop"
      ) {
        await evaluate(
          `document.querySelector('button[aria-label="Toggle sidebar"]').click()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('button[aria-label="Toggle sidebar"]').getAttribute('aria-expanded') === 'false'`,
            ),
          "sidebar collapsed",
        );
        await evaluate(
          `document.querySelector('button[aria-label="Toggle sidebar"]').click()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('button[aria-label="Toggle sidebar"]').getAttribute('aria-expanded') === 'true'`,
            ),
          "sidebar expanded",
        );
        await evaluate(
          `document.querySelector('[role="region"][tabindex="0"]').focus()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.activeElement?.matches('[role="region"][tabindex="0"]')`,
            ),
          "rail keyboard focus",
        );
      }
      if (process.env.VISUAL_PAGE === "audiobooks") {
        await evaluate(
          `document.querySelector('button[aria-label="List"]').click()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('button[aria-label="List"]').getAttribute('aria-pressed') === 'true'`,
            ),
          "audiobook list",
        );
        await evaluate(
          `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'More filters').click()`,
        );
        await waitFor(
          () =>
            evaluate(
              `!!document.querySelector('input[aria-label="Narrator"]')`,
            ),
          "narrator filter",
        );
        await evaluate(
          `(() => { const input = document.querySelector('input[aria-label="Narrator"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'Taylor'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('input[aria-label="Narrator"]').value === 'Taylor'`,
            ),
          "narrator entered",
        );
        await evaluate(
          `(() => { const input = document.querySelector('input[aria-label="Narrator"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('input[aria-label="Narrator"]').value === ''`,
            ),
          "narrator cleared",
        );
        await evaluate(
          `Array.from(document.querySelectorAll('[role="dialog"] button')).find((button) => button.textContent.trim() === 'Done').click()`,
        );
        await waitFor(
          () => evaluate(`!document.querySelector('[role="dialog"]')`),
          "audiobook filters closed",
        );
        await waitFor(
          () =>
            evaluate(
              `document.activeElement?.textContent.trim() === 'More filters'`,
            ),
          "audiobook filter focus restored",
        );
      }
      if (["movies", "tv"].includes(process.env.VISUAL_PAGE)) {
        await evaluate(
          `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Filters').click()`,
        );
        await waitFor(
          () =>
            evaluate(
              `!!document.querySelector('[role="dialog"] input[aria-label="Genre"]')`,
            ),
          "genre dialog",
        );
        await evaluate(
          `(() => { const input = document.querySelector('[role="dialog"] input[aria-label="Genre"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'Drama'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('[role="dialog"] input[aria-label="Genre"]').value === 'Drama'`,
            ),
          "genre applied",
        );
        await evaluate(
          `(() => { const input = document.querySelector('[role="dialog"] input[aria-label="Genre"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('[role="dialog"] input[aria-label="Genre"]').value === ''`,
            ),
          "genre cleared",
        );
        await send("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "Escape",
          code: "Escape",
          windowsVirtualKeyCode: 27,
        });
        await send("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: "Escape",
          code: "Escape",
          windowsVirtualKeyCode: 27,
        });
        await waitFor(
          () => evaluate(`!document.querySelector('[role="dialog"]')`),
          "genre dialog dismissed",
        );
        await waitFor(
          () =>
            evaluate(
              `document.activeElement?.textContent.trim() === 'Filters'`,
            ),
          "filter trigger focus restored",
        );
      }
      if (["audiobooks", "movies", "tv"].includes(process.env.VISUAL_PAGE)) {
        await evaluate(
          `(() => { const select = document.querySelector('select[aria-label="Order"]'); select.value = 'desc'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('select[aria-label="Order"]').value === 'desc'`,
            ),
          "media sort direction",
        );
      }
      if (process.env.VISUAL_PAGE === "detail") {
        await evaluate(
          `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Add to Shelf').click()`,
        );
        await waitFor(
          () => evaluate(`document.body.textContent.includes('Fixture shelf')`),
          "detail shelf menu",
        );
        await send("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "Escape",
          code: "Escape",
          windowsVirtualKeyCode: 27,
        });
        await send("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: "Escape",
          code: "Escape",
          windowsVirtualKeyCode: 27,
        });
        await waitFor(
          () =>
            evaluate(`!document.body.textContent.includes('Fixture shelf')`),
          "detail shelf menu dismissed",
        );
      }
      if (
        ["audio-detail", "movie-detail", "tv-detail"].includes(
          process.env.VISUAL_PAGE,
        )
      ) {
        await evaluate(
          `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Favorite').click()`,
        );
        await waitFor(
          () =>
            evaluate(
              `Array.from(document.querySelectorAll('button')).some((button) => button.textContent.trim() === 'Unfavorite')`,
            ),
          "favorite updated",
        );
        if (
          process.env.VISUAL_PLAYBACK_FAILURE &&
          process.env.VISUAL_PAGE !== "tv-detail"
        ) {
          const label =
            process.env.VISUAL_PAGE === "audio-detail"
              ? "Continue Listening"
              : "Continue Watching";
          await evaluate(
            `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === ${JSON.stringify(label)}).click()`,
          );
          await waitFor(
            () =>
              evaluate(
                `document.querySelector('[role="alert"]')?.textContent.includes('Fixture playback unavailable')`,
              ),
            "playback failure handled",
          );
        }
        if (
          process.env.VISUAL_PLAYBACK_FAILURE &&
          process.env.VISUAL_PAGE === "tv-detail"
        ) {
          await evaluate(
            `Array.from(document.querySelectorAll('a')).find((link) => link.textContent.trim() === 'Continue Watching').click()`,
          );
          await waitFor(
            () =>
              evaluate(`document.body.textContent.includes('Fixture episode')`),
            "TV episode navigation",
          );
        }
      }
      if (process.env.VISUAL_PAGE === "books" && scenario === "populated") {
        await waitFor(
          () =>
            evaluate(
              `!!document.querySelector('[role="progressbar"][aria-valuenow="42"]')`,
            ),
          "accessible reading progress",
        );
        await evaluate(
          `(() => { const input = document.querySelector('input[type="search"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'Garden'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
        );
        await waitFor(
          () =>
            evaluate(
              `!!document.querySelector('button[aria-label="Clear search"]')`,
            ),
          "search entered",
        );
        await waitFor(
          () =>
            evaluate(
              `document.body.textContent.includes('The Paper Garden') && !document.body.textContent.includes('The Northern Shore')`,
            ),
          "search results",
        );
        await evaluate(
          `(() => { const input = document.querySelector('input[type="search"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'no matching title'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.body.textContent.includes('No books match your filters')`,
            ),
          "no search results",
        );
        await evaluate(
          `document.querySelector('button[aria-label="Clear search"]').click()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('input[type="search"]').value === ''`,
            ),
          "search cleared",
        );
        await waitFor(
          () =>
            evaluate(
              `document.body.textContent.includes('The Northern Shore')`,
            ),
          "unfiltered results restored",
        );
        await evaluate(
          `document.querySelector('input[type="search"]').focus()`,
        );
        await send("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "Tab",
          code: "Tab",
          windowsVirtualKeyCode: 9,
        });
        await send("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: "Tab",
          code: "Tab",
          windowsVirtualKeyCode: 9,
        });
        await waitFor(
          () =>
            evaluate(
              `document.activeElement?.getAttribute('aria-label') === 'Sort by' && document.activeElement.matches(':focus-visible')`,
            ),
          "keyboard focus on sort",
        );
        await evaluate(
          `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'More filters').click()`,
        );
        await waitFor(
          () =>
            evaluate(`!!document.querySelector('input[aria-label="Author"]')`),
          "advanced filters",
        );
        await evaluate(
          `(() => { const input = document.querySelector('input[aria-label="Author"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'Reader'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('input[aria-label="Author"]').value === 'Reader'`,
            ),
          "author filter applied",
        );
        await evaluate(
          `(() => { const input = document.querySelector('input[aria-label="Author"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('input[aria-label="Author"]').value === ''`,
            ),
          "author filter cleared",
        );
        await evaluate(
          `Array.from(document.querySelectorAll('[role="dialog"] button')).find((button) => button.textContent.trim() === 'Done').click()`,
        );
        await waitFor(
          () => evaluate(`!document.querySelector('[role="dialog"]')`),
          "book filters closed",
        );
        await waitFor(
          () =>
            evaluate(
              `document.activeElement?.textContent.trim() === 'More filters'`,
            ),
          "book filter focus restored",
        );
        await evaluate(
          `(() => { const select = document.querySelector('select[aria-label="Order"]'); select.value = 'desc'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('select[aria-label="Order"]').value === 'desc'`,
            ),
          "sort direction changed",
        );
        await waitFor(
          () =>
            evaluate(
              `document.body.textContent.indexOf('Stories from the Library, Volume 8') < document.body.textContent.indexOf('The Long Way Through')`,
            ),
          "sorted results",
        );
        await evaluate(
          `document.querySelector('button[aria-label="List"]').click()`,
        );
        await waitFor(
          () =>
            evaluate(
              `document.querySelector('button[aria-label="List"]').getAttribute('aria-pressed') === 'true'`,
            ),
          "list layout",
        );
        await evaluate(
          "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
        );
        const listImage = await send("Page.captureScreenshot", {
          format: "png",
        });
        await writeFile(
          path.join(output, `list-${viewport.name}.png`),
          Buffer.from(listImage.data, "base64"),
        );
        await evaluate(
          `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Select').click()`,
        );
        await waitFor(
          () =>
            evaluate(
              `!!Array.from(document.querySelectorAll('button[aria-pressed="false"]')).find((button) => button.textContent.includes('The Long Way'))`,
            ),
          "selection mode",
        );
        await evaluate(
          `Array.from(document.querySelectorAll('button[aria-pressed="false"]')).find((button) => button.textContent.includes('The Long Way')).click()`,
        );
        await waitFor(
          () =>
            evaluate(
              `!!document.querySelector('[aria-label="Selection actions"]')`,
            ),
          "selection actions",
        );
        await evaluate(
          "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
        );
        const selectionImage = await send("Page.captureScreenshot", {
          format: "png",
        });
        await writeFile(
          path.join(output, `selection-${viewport.name}.png`),
          Buffer.from(selectionImage.data, "base64"),
        );
        await evaluate(
          `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Cancel selection').click()`,
        );
        await waitFor(
          () =>
            evaluate(
              `!document.querySelector('[aria-label="Selection actions"]')`,
            ),
          "selection cancelled",
        );
      }
    }
  }
  console.log(`Screenshots: ${output}`);
} finally {
  socket?.close();
  if (browser) {
    browser.kill();
    await new Promise((resolve) => browser.once("exit", resolve));
  }
  await server.close();
  await rm(profile, { recursive: true, force: true });
}

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Browser } from "playwright";
import { preview } from "vite";
import { it } from "vitest";
import { buildMinimalEpub } from "../fixtures/epub/build-minimal-epub.js";
import { buildTaggedMp3 } from "../fixtures/audio/build-mp3.js";
import { createIngestTestContext } from "../helpers/ingest-setup.js";

const edgePath =
  process.env.FEYLORE_EDGE_PATH ??
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

it.runIf(process.env.FEYLORE_QUICK_IMPORT_BROWSER === "true")(
  "accepts a compatible mixed-media preset in desktop and mobile Edge and preserves intake after dismissal",
  async () => {
    const test = await createIngestTestContext(
        `quick-import-browser-${crypto.randomUUID()}@test.local`,
        true,
      ),
      screenshots = path.resolve("docs/completed/assets/add-media");
    let browser: Browser | undefined;
    let vite: Awaited<ReturnType<typeof preview>> | undefined;
    let apiListening = false;
    try {
      await fs.mkdir(screenshots, { recursive: true });
      const physicalSetting = await test.app.inject({
        method: "PATCH",
        url: "/api/v1/settings/library",
        headers: { cookie: test.cookie },
        payload: { physicalMediaManagementEnabled: true },
      });
      assert.equal(physicalSetting.statusCode, 200);
      const musicLibraryId = await test.ctx.libraries.create({
        name: "Music",
        contentType: "music",
        storageLocationId: test.libraryStorageId,
      });
      await test.ctx.libraries.create({
        name: "Audiobooks",
        contentType: "audiobook",
        storageLocationId: test.libraryStorageId,
      });
      const profileId = "browser-mixed-compatible";
      const profileDocument = await test.ctx.processing.getProfiles();
      await test.ctx.processing.putProfiles({
        ...profileDocument,
        profiles: [
          ...profileDocument.profiles,
          {
            id: profileId,
            version: 1,
            name: "Browser mixed-media preset",
            enabled: true,
            priority: 10000,
            formats: ["epub", "mp3"],
            modules: ["books", "music"],
            mountIds: [],
            overrides: { metadataProcessingEnabled: false },
          },
        ],
      });

      await test.app.listen({ host: "127.0.0.1", port: 0 });
      apiListening = true;
      const apiAddress = test.app.server.address();
      assert(apiAddress && typeof apiAddress !== "string");
      vite = await preview({
        configFile: false,
        root: process.cwd(),
        build: { outDir: "dist/web" },
        preview: {
          host: "127.0.0.1",
          port: 5173,
          strictPort: true,
          proxy: { "/api": `http://127.0.0.1:${apiAddress.port}` },
        },
      });

      browser = await chromium.launch({
        executablePath: edgePath,
        headless: true,
        args: ["--no-sandbox"],
      });
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        colorScheme: "dark",
      });
      const equals = test.cookie.indexOf("=");
      assert(equals > 0, "test session cookie exists");
      await context.addCookies([
        {
          name: test.cookie.slice(0, equals),
          value: test.cookie.slice(equals + 1),
          url: "http://localhost:5173",
        },
      ]);
      const page = await context.newPage();
      await page.goto("http://localhost:5173/", {
        waitUntil: "domcontentloaded",
      });
      const add = page.getByRole("button", { name: "Add", exact: true });
      await add.waitFor({ state: "visible" });
      await add.focus();
      await add.click();
      const dialog = page.getByRole("dialog", { name: /Add media/i });
      await dialog.waitFor({ state: "visible" });
      await dialog.evaluate(async (element) => {
        await Promise.all(
          element.parentElement
            ? element.parentElement
                .getAnimations()
                .map((animation) => animation.finished)
            : [],
        );
      });
      assert.match(await dialog.innerText(), /Drag and drop your files here/);
      assert.match(await dialog.innerText(), /Upload files/);
      assert.match(await dialog.innerText(), /Physical copy/);
      assert.doesNotMatch(await dialog.innerText(), /Scan code/);
      assert.doesNotMatch(await dialog.innerText(), /Done/);
      const dialogText = (await dialog.innerText()).toLowerCase();
      for (const forbidden of [
        "ingest folder",
        "batch processing overrides",
        "metadata acquisition",
        "storage settings",
      ])
        assert(!dialogText.includes(forbidden), `modal omits ${forbidden}`);
      const epub = await buildMinimalEpub({
        title: "Quick Import Browser Acceptance",
      });
      const track = buildTaggedMp3("Add Media mixed batch", {
        album: "Add Media mixed batch",
      });
      const sampleFile = {
        name: "quick-import-browser.epub",
        mimeType: "application/epub+zip",
        buffer: epub,
      };
      const firstChooser = page.waitForEvent("filechooser");
      await dialog.getByRole("button", { name: "Browse files" }).click();
      await (await firstChooser).setFiles(sampleFile);
      await dialog.getByText("quick-import-browser.epub").waitFor();
      await dialog
        .getByRole("combobox", { name: "Processing preset" })
        .waitFor();
      await page.waitForFunction(() => {
        const preset = document.getElementById(
          "quick-import-preset",
        ) as HTMLSelectElement | null;
        return !!preset && !preset.disabled;
      });
      const desktopDialogBounds = await dialog.boundingBox();
      assert(desktopDialogBounds);
      assert(
        desktopDialogBounds.width >= 720 && desktopDialogBounds.width <= 760,
        `desktop dialog width is ${desktopDialogBounds.width}px`,
      );
      await page.screenshot({
        path: path.join(screenshots, "add-media-desktop-dark.png"),
        fullPage: true,
      });
      const presetSelect = dialog.getByRole("combobox", {
        name: "Processing preset",
      });
      assert(
        await presetSelect
          .locator("option")
          .evaluateAll((options) =>
            options.some(
              (option) => option.textContent === "Browser mixed-media preset",
            ),
          ),
        "the authorized EPUB-compatible preset appears in the selector",
      );
      await dialog.getByRole("button", { name: "Remove file" }).click();

      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(
        await add.evaluate((element) => element === document.activeElement),
        true,
        "dismissal restores focus to Add",
      );
      await add.click();
      await dialog.waitFor({ state: "visible" });
      await page.getByRole("tab", { name: "Physical copy" }).click();
      await dialog
        .getByLabel("ISBN (optional for manual registration)")
        .waitFor({ state: "visible" });
      assert.equal(
        await page.getByRole("dialog").count(),
        1,
        "physical registration is embedded in the Add Media dialog",
      );
      const manualTitle = `Add Media physical ${crypto.randomUUID()}`;
      await dialog.getByLabel("Title").fill(manualTitle);
      await dialog.getByLabel("Author").fill("Acceptance Author");
      await dialog
        .getByRole("button", { name: "Register this title manually" })
        .click();
      await dialog.getByText(/Confirm the Work and edition/).waitFor();
      await dialog
        .getByRole("button", { name: "Register physical copy" })
        .click();
      await page.waitForURL(/\/books\//);
      await dialog.waitFor({ state: "hidden" });

      await page.emulateMedia({ colorScheme: "light" });
      await page.setViewportSize({ width: 390, height: 844 });
      await add.click();
      await dialog.waitFor({ state: "visible" });
      await dialog.evaluate(async (element) => {
        await Promise.all(
          element.parentElement
            ? element.parentElement
                .getAnimations()
                .map((animation) => animation.finished)
            : [],
        );
      });
      await page.getByRole("tab", { name: "Upload files" }).click();
      const mobileChooser = page.waitForEvent("filechooser");
      await dialog.getByRole("button", { name: "Browse files" }).click();
      await (
        await mobileChooser
      ).setFiles([
        sampleFile,
        {
          name: "quick-import-browser-track.mp3",
          mimeType: "audio/mpeg",
          buffer: track,
        },
      ]);
      await dialog.getByText("quick-import-browser.epub").waitFor();
      await dialog.getByText("quick-import-browser-track.mp3").waitFor();
      const trackDestination = dialog.getByRole("combobox", {
        name: "Destination for quick-import-browser-track.mp3",
      });
      await trackDestination.selectOption(musicLibraryId);
      await page.waitForFunction(() => {
        const preset = document.getElementById(
          "quick-import-preset",
        ) as HTMLSelectElement | null;
        return !!preset && !preset.disabled;
      });
      assert.match(await dialog.innerText(), /Add more files/);
      const fileList = dialog.locator("ul").first();
      assert.equal(
        await fileList.evaluate((element) =>
          ["auto", "scroll"].includes(getComputedStyle(element).overflowY),
        ),
        true,
        "mobile selected-file list remains independently scrollable",
      );
      const primaryActionBounds = await dialog
        .getByRole("button", { name: "Add to library" })
        .boundingBox();
      assert(primaryActionBounds);
      assert(
        primaryActionBounds.y + primaryActionBounds.height <= 844,
        "mobile primary action stays in the viewport",
      );
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        true,
        "mobile Add Media has no horizontal overflow",
      );
      await page.screenshot({
        path: path.join(screenshots, "add-media-mobile-light.png"),
        fullPage: true,
      });
      await dialog
        .getByRole("combobox", { name: "Processing preset" })
        .selectOption(`profile:${profileId}`);

      let acceptedAt: number | undefined;
      page.on("response", (response) => {
        if (
          response.url().includes("/api/v1/ingest/upload") &&
          response.status() === 202
        )
          acceptedAt = Date.now();
      });
      await page.route("**/api/v1/ingest/upload", async (route) => {
        const response = await route.fetch();
        await delay(300);
        await route.fulfill({ response });
      });
      await page.getByRole("button", { name: "Add to library" }).click();
      await page
        .getByRole("progressbar", { name: "File transfer progress" })
        .waitFor({ state: "visible" });
      await page
        .getByRole("link", { name: "Open", exact: true })
        .first()
        .waitFor({ state: "visible", timeout: 45_000 });

      let stored;
      const deadline = Date.now() + 30_000;
      do {
        stored = await test.pool.query(
          "SELECT id,original_filename,publication_state,target_library_id,policy_snapshot->'profile' AS profile FROM ingest_items WHERE submitted_by_user_id=$1 AND original_filename=ANY($2::text[]) ORDER BY created_at DESC LIMIT 2",
          [
            test.userId,
            ["quick-import-browser.epub", "quick-import-browser-track.mp3"],
          ],
        );
        if (
          stored.rows.length === 2 &&
          stored.rows.every((row) => row.publication_state === "published")
        )
          break;
        await delay(100);
      } while (Date.now() < deadline);
      assert.equal(
        stored.rows.length,
        2,
        "both mixed-format files are accepted",
      );
      assert(
        stored.rows.every((row) => row.publication_state === "published"),
        "each file publishes independently",
      );
      assert(
        stored.rows.every(
          (row) => row.profile?.id === profileId && row.profile?.version === 1,
        ),
        "the selected compatible preset is snapshotted for each file",
      );
      assert.equal(
        stored.rows.find((row) => row.original_filename.endsWith(".mp3"))
          ?.target_library_id,
        musicLibraryId,
      );
      const bookStored = stored.rows.find((row) =>
        row.original_filename.endsWith(".epub"),
      );
      assert(bookStored);
      const itemId = bookStored.id as string;
      assert(acceptedAt, "server accepted the Quick Import submission");
      const availabilityLatencyMs = Date.now() - acceptedAt;
      console.log(
        `Add Media acceptance-to-availability: ${availabilityLatencyMs}ms`,
      );
      assert(availabilityLatencyMs < 10_000);
      const epubActivity = dialog
        .locator("li")
        .filter({ hasText: "quick-import-browser.epub" });
      const open = epubActivity.getByRole("link", {
        name: "Open",
        exact: true,
      });
      await open.click();
      await page.waitForURL(/\/books\//);
      await dialog.waitFor({ state: "hidden" });
      await page.reload({ waitUntil: "domcontentloaded" });
      const activity = await context.request.get(
        "http://localhost:5173/api/v1/ingest/items/" + itemId + "/report",
      );
      assert.equal(activity.status(), 200);
      assert.equal((await activity.json()).data.mediaAvailable, true);
      await page.goto("http://localhost:5173/activity/ingest", {
        waitUntil: "domcontentloaded",
      });
      await page
        .getByText("quick-import-browser.epub", { exact: true })
        .waitFor();

      // Validate keyboard focus returns correctly when the wizard is dismissed.
      await add.focus();
      await add.click();
      await dialog.waitFor({ state: "visible" });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(
        await add.evaluate((element) => element === document.activeElement),
        true,
        "dismissal restores focus to Add",
      );
    } finally {
      const currentProfiles = await test.ctx.processing.getProfiles();
      await test.ctx.processing.putProfiles({
        ...currentProfiles,
        profiles: currentProfiles.profiles.filter(
          (profile) => profile.id !== "browser-mixed-compatible",
        ),
      });
      await browser?.close();
      if (vite)
        await new Promise<void>((resolve) =>
          vite!.httpServer.close(() => resolve()),
        );
      if (apiListening) await test.app.close();
      await fs.rm(test.ingestRoot, { recursive: true, force: true });
      await fs.rm(test.libraryRoot, { recursive: true, force: true });
    }
  },
  180_000,
);

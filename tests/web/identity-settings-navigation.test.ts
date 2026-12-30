import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { formatApiError, type ApiError } from "../../src/web/app/api";
import {
  clampCropState,
  computeSourceCropRect,
} from "../../src/web/components/users/avatar-crop-math";
import { isNavKeyEnabled } from "../../src/web/app/modules-context";
import { DEFAULT_ENABLED_MODULES } from "@shared/media-modules";
import { DEFAULT_ENABLED_FEATURE_MODULES } from "@shared/feature-modules";
import { getAdminSection } from "@shared/admin-sections";
import { readSpokenSpeed, saveSpokenSpeed } from "../../src/web/playback/speed";
import {
  readStoredVolume,
  writeStoredVolume,
} from "../../src/web/playback/volume";
import { SETTINGS_NAV_GROUPS } from "../../src/web/components/settings/settings-nav";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("formatApiError", () => {
  it("extracts readable field-level Zod validation details", () => {
    const err: ApiError = Object.assign(new Error("Invalid request"), {
      status: 400,
      code: "VALIDATION_ERROR",
      details: {
        fieldErrors: {
          displayName: ["String must contain at least 1 character(s)"],
          bio: ["String must contain at most 500 character(s)"],
        },
      },
    });
    const formatted = formatApiError(err, "Fallback");
    expect(formatted).toContain("Display Name:");
    expect(formatted).toContain("Bio:");
    expect(formatted).not.toBe("Invalid request");
  });

  it("extracts formErrors when fieldErrors are empty", () => {
    const err: ApiError = Object.assign(new Error("Invalid request"), {
      details: {
        formErrors: ["No fields to update"],
        fieldErrors: {},
      },
    });
    expect(formatApiError(err, "Fallback")).toBe("No fields to update");
  });

  it("falls back to error message or default string", () => {
    expect(
      formatApiError(new Error("Username is already taken"), "Fallback"),
    ).toBe("Username is already taken");
    expect(formatApiError("unexpected", "Fallback")).toBe("Fallback");
  });
});

describe("avatar crop geometry", () => {
  it("centers a landscape photo at zoom 1 with a square natural crop", () => {
    const rect = computeSourceCropRect({ width: 1600, height: 800 }, 280, {
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
    });
    expect(rect).toEqual({
      sx: 400,
      sy: 0,
      sWidth: 800,
      sHeight: 800,
    });
  });

  it("clamps zoom and pan offsets within image bounds", () => {
    const clamped = clampCropState({ width: 1000, height: 1000 }, 280, {
      zoom: 10,
      offsetX: 9999,
      offsetY: -9999,
    });
    expect(clamped.zoom).toBe(3);
    expect(clamped.offsetX).toBeCloseTo(280, 5);
    expect(clamped.offsetY).toBeCloseTo(-280, 5);
  });

  it("narrows crop region proportionally when zoomed in", () => {
    const rect = computeSourceCropRect({ width: 1000, height: 1000 }, 280, {
      zoom: 2,
      offsetX: 0,
      offsetY: 0,
    });
    expect(Math.round(rect.sWidth)).toBe(500);
    expect(Math.round(rect.sHeight)).toBe(500);
    expect(Math.round(rect.sx)).toBe(250);
    expect(Math.round(rect.sy)).toBe(250);
  });
});

describe("navigation module filtering", () => {
  it("hides Photos always and disables TTRPG by default", () => {
    expect(
      isNavKeyEnabled("photos", DEFAULT_ENABLED_MODULES, [
        ...DEFAULT_ENABLED_FEATURE_MODULES,
        "ttrpg",
      ]),
    ).toBe(false);
    expect(
      isNavKeyEnabled(
        "ttrpg",
        DEFAULT_ENABLED_MODULES,
        DEFAULT_ENABLED_FEATURE_MODULES,
      ),
    ).toBe(false);
  });

  it("shows TTRPG when opted in via feature modules", () => {
    expect(
      isNavKeyEnabled("ttrpg", DEFAULT_ENABLED_MODULES, [
        ...DEFAULT_ENABLED_FEATURE_MODULES,
        "ttrpg",
      ]),
    ).toBe(true);
  });

  it("always shows People in navigation as core platform infrastructure", () => {
    expect(
      isNavKeyEnabled(
        "people",
        DEFAULT_ENABLED_MODULES,
        DEFAULT_ENABLED_FEATURE_MODULES,
      ),
    ).toBe(true);
    expect(
      isNavKeyEnabled(
        "people",
        DEFAULT_ENABLED_MODULES.filter((m) => m !== "people"),
        DEFAULT_ENABLED_FEATURE_MODULES,
      ),
    ).toBe(true);
  });

  it("gates Movies and TV under the video media module", () => {
    const withoutVideo = DEFAULT_ENABLED_MODULES.filter((m) => m !== "video");
    expect(
      isNavKeyEnabled("movies", withoutVideo, DEFAULT_ENABLED_FEATURE_MODULES),
    ).toBe(false);
    expect(
      isNavKeyEnabled("tv", withoutVideo, DEFAULT_ENABLED_FEATURE_MODULES),
    ).toBe(false);
  });
});

describe("admin route guard section ids", () => {
  it("resolves metadataProviders, metadataFormatting, and processing with explicit permissions", () => {
    expect(getAdminSection("metadataProviders")?.permission).toBeTruthy();
    expect(getAdminSection("metadataFormatting")?.permission).toBeTruthy();
    expect(getAdminSection("processing")?.permission).toBeTruthy();
  });
});

describe("account-scoped playback local caches", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: createMemoryStorage(),
      configurable: true,
    });
  });

  it("isolates spoken speed and volume per user id", () => {
    saveSpokenSpeed(1.5, "user-a");
    saveSpokenSpeed(2, "user-b");
    expect(readSpokenSpeed("user-a")).toBe(1.5);
    expect(readSpokenSpeed("user-b")).toBe(2);

    writeStoredVolume(0.4, "user-a");
    writeStoredVolume(0.9, "user-b");
    expect(readStoredVolume("user-a")).toBeCloseTo(0.4);
    expect(readStoredVolume("user-b")).toBeCloseTo(0.9);
  });
});

describe("Grouped settings navigation (Wave 2 consolidated)", () => {
  it("defines 5 semantic groups with 16 unique routes including Ratings and Progress Sync and consolidates Language/Metadata", () => {
    expect(SETTINGS_NAV_GROUPS).toHaveLength(5);
    const routes = SETTINGS_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.to));
    expect(routes).toHaveLength(16);
    expect(routes).toContain("/settings/ratings");
    expect(new Set(routes).size).toBe(routes.length);
    expect(routes).toContain("/settings/security");
    expect(routes).toContain("/settings/progress-sync");
    expect(routes).toContain("/settings/activity-status");
    expect(routes).toContain("/settings/privacy");
    expect(routes).toContain("/settings/connections");
    expect(routes).not.toContain("/settings/language");
    expect(routes).not.toContain("/settings/metadata");
    const personalExperienceGroup = SETTINGS_NAV_GROUPS.find(
      (g) => g.key === "groupPersonalExperience",
    );
    expect(personalExperienceGroup?.items.map((i) => i.to)).toEqual([
      "/settings/appearance",
      "/settings/library",
      "/settings/ratings",
      "/settings/notifications",
    ]);

    const router = fs.readFileSync(
      path.resolve("src/web/app/router.tsx"),
      "utf8",
    );
    expect(router).toContain('to="/settings/appearance#localization"');
    expect(router).toContain('to="/settings/library#metadata"');
  });

  it("guards shared form CSS against styling checkboxes, radios, ranges, or file inputs as text fields", () => {
    const css = fs.readFileSync(
      path.resolve("src/web/app/pages/pages.module.css"),
      "utf8",
    );
    expect(css).toMatch(
      /\.settingsField\s+input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\):not\(\[type="range"\]\):not\(\s*\[type="file"\]\s*\)/,
    );
    expect(css).toMatch(
      /\.formField\s+input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\):not\(\[type="range"\]\):not\(\s*\[type="file"\]\s*\)/,
    );
  });

  it("isolates light and dark color-mode preview tokens independently of active mode", () => {
    const css = fs.readFileSync(
      path.resolve("src/web/components/settings/settings.module.css"),
      "utf8",
    );
    expect(css).toContain(".previewModeLight");
    expect(css).toContain(".previewModeDark");
    expect(css).toContain("background: #f4f2f6;");
    expect(css).toContain("background: #1a131b;");
  });

  it("exports shared Slider, FileTriggerButton, SegmentedControl, and TextArea primitives and adopts them across settings & gallery", () => {
    const uiIndex = fs.readFileSync(
      path.resolve("src/web/components/ui/index.ts"),
      "utf8",
    );
    expect(uiIndex).toContain('export { Slider } from "./Slider"');
    expect(uiIndex).toContain(
      'export { FileTriggerButton } from "./FileTriggerButton"',
    );
    expect(uiIndex).toContain(
      'export { SegmentedControl } from "./SegmentedControl"',
    );

    const primitives = fs.readFileSync(
      path.resolve("src/web/components/primitives.tsx"),
      "utf8",
    );
    expect(primitives).toContain("export function TextArea(");

    const reader = fs.readFileSync(
      path.resolve("src/web/app/pages/SettingsReaderPage.tsx"),
      "utf8",
    );
    expect(reader).toContain("<Slider");
    expect(reader).not.toContain('type="range"');

    const playback = fs.readFileSync(
      path.resolve("src/web/app/pages/SettingsPlaybackPage.tsx"),
      "utf8",
    );
    expect(playback).toContain("<Slider");
    expect(playback).not.toContain('type="range"');

    const imports = fs.readFileSync(
      path.resolve("src/web/app/pages/SettingsImportsPage.tsx"),
      "utf8",
    );
    expect(imports).toContain("<FileTriggerButton");
    expect(imports).not.toContain('type="file"');

    const settingsPages = fs.readFileSync(
      path.resolve("src/web/app/pages/SettingsPages.tsx"),
      "utf8",
    );
    expect(settingsPages).toContain("<FileTriggerButton");
    expect(settingsPages).toContain("<EmptyState");
    expect(settingsPages).not.toContain('type="file"');
    expect(settingsPages).not.toContain("<textarea");

    const publicIdentity = fs.readFileSync(
      path.resolve("src/web/components/profile/PublicIdentitySection.tsx"),
      "utf8",
    );
    expect(publicIdentity).toContain("<FileTriggerButton");
    expect(publicIdentity).toContain("<TextArea");
    expect(publicIdentity).not.toContain('type="file"');
    expect(publicIdentity).not.toContain("<textarea");

    const gallery = fs.readFileSync(
      path.resolve("src/web/app/pages/dev/UiPreviewPage.tsx"),
      "utf8",
    );
    expect(gallery).toContain("<Slider");
    expect(gallery).toContain("<FileTriggerButton");
    expect(gallery).toContain("<TextArea");
    expect(gallery).toContain("<SegmentedControl");
    expect(gallery).toContain("<EmptyState");
    expect(gallery).toContain("<ChoiceCardGroup");
    expect(gallery).toContain("<ColorSwatchPicker");
    expect(gallery).toContain("<ConfirmDialog");
    expect(gallery).toContain("<Notice");
    expect(gallery).toContain("<Tabs");
  });

  it("exports Wave 1 shared primitives and removes window.confirm() from settings pages", () => {
    const uiIndex = fs.readFileSync(
      path.resolve("src/web/components/ui/index.ts"),
      "utf8",
    );
    expect(uiIndex).toContain("ChoiceCardGroup");
    expect(uiIndex).toContain("ConfirmDialog");
    expect(uiIndex).toContain("Notice");
    expect(uiIndex).toContain("ColorSwatchPicker");
    expect(uiIndex).toContain("Tabs");

    for (const file of [
      "src/web/app/pages/SettingsPages.tsx",
      "src/web/app/pages/SettingsSecurityPage.tsx",
      "src/web/app/pages/SettingsDownloadsPage.tsx",
      "src/web/app/pages/SettingsConnectionsPage.tsx",
    ]) {
      const content = fs.readFileSync(path.resolve(file), "utf8");
      expect(content).not.toContain("window.confirm(");
      expect(content).toContain("<ConfirmDialog");
    }

    const avatarCrop = fs.readFileSync(
      path.resolve("src/web/components/users/AvatarCropDialog.tsx"),
      "utf8",
    );
    expect(avatarCrop).toContain("<Slider");
    expect(avatarCrop).not.toContain('type="range"');
  });
});

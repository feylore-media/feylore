import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createPool, createDb } from "../src/server/db/client.js";
import { SystemSettingsService } from "../src/server/modules/settings/system-service.js";
import { DEFAULT_ENABLED_MODULES } from "../src/shared/media-modules.js";
import { DEFAULT_ENABLED_FEATURE_MODULES } from "../src/shared/feature-modules.js";
import * as schema from "../src/server/db/schema.js";
import { eq } from "drizzle-orm";

describe("system module settings", () => {
  const pool = createPool(process.env.DATABASE_URL!);
  const db = createDb(pool);
  const systemSettings = new SystemSettingsService(db);

  let prior: Record<string, unknown> | undefined;
  beforeAll(async () => {
    prior = (
      await pool.query(
        "SELECT value FROM system_settings WHERE key='modules.enabled'",
      )
    ).rows[0]?.value;
    await db
      .delete(schema.systemSettings)
      .where(eq(schema.systemSettings.key, "modules.enabled"));
  });

  afterAll(async () => {
    if (prior)
      await pool.query(
        "UPDATE system_settings SET value=$1 WHERE key='modules.enabled'",
        [prior],
      );
    else
      await pool.query(
        "DELETE FROM system_settings WHERE key='modules.enabled'",
      );
    await pool.end();
  });

  it("returns default enabled modules when unset", async () => {
    const enabled = await systemSettings.getEnabledModules();
    expect(enabled).toEqual(DEFAULT_ENABLED_MODULES);
  });

  it("preserves an explicitly empty enabled-module list", async () => {
    await db.insert(schema.systemSettings).values({
      key: "modules.enabled",
      value: { enabled: [] },
    });
    const enabled = await systemSettings.getEnabledModules();
    expect(enabled).toEqual([]);
  });

  it("persists module enable/disable", async () => {
    await systemSettings.setEnabledModules(["books", "audiobooks"]);
    const enabled = await systemSettings.getEnabledModules();
    expect(enabled).toEqual(["books", "audiobooks"]);
    expect(enabled).not.toContain("video");
  });

  it("lists modules with enabled state", async () => {
    const list = await systemSettings.listModulesWithState();
    expect(list.find((m) => m.id === "books")?.enabled).toBe(true);
    expect(list.find((m) => m.id === "video")?.enabled).toBe(false);
  });

  it("registers feature modules alongside media modules", async () => {
    const list = await systemSettings.listModulesWithState();
    const achievements = list.find((m) => m.id === "achievements");
    const challenges = list.find((m) => m.id === "challenges");
    const ttrpg = list.find((m) => m.id === "ttrpg");
    const photos = list.find((m) => m.id === ("photos" as never));
    expect(achievements?.kind).toBe("feature");
    expect(challenges?.kind).toBe("feature");
    expect(ttrpg?.kind).toBe("feature");
    expect(photos).toBeUndefined();
    expect(list.filter((m) => m.kind === "media").length).toBeGreaterThan(0);
  });

  it("returns default enabled feature modules when unset (TTRPG disabled by default)", async () => {
    await db
      .delete(schema.systemSettings)
      .where(eq(schema.systemSettings.key, "feature_modules.enabled"));
    const enabled = await systemSettings.getEnabledFeatureModules();
    expect(enabled).toEqual(DEFAULT_ENABLED_FEATURE_MODULES);
    expect(enabled).not.toContain("ttrpg");
  });

  it("persists opt-in TTRPG and feature module toggles independently of media modules", async () => {
    await systemSettings.setEnabledFeatureModules(["challenges", "ttrpg"]);
    expect(await systemSettings.getEnabledFeatureModules()).toEqual([
      "challenges",
      "ttrpg",
    ]);
    // Media module state is untouched by the feature toggle.
    expect(await systemSettings.getEnabledModules()).toEqual([
      "books",
      "audiobooks",
    ]);

    const list = await systemSettings.listModulesWithState();
    expect(list.find((m) => m.id === "achievements")?.enabled).toBe(false);
    expect(list.find((m) => m.id === "challenges")?.enabled).toBe(true);
    expect(list.find((m) => m.id === "ttrpg")?.enabled).toBe(true);

    await systemSettings.setEnabledFeatureModules([
      "achievements",
      "challenges",
    ]);
    expect(await systemSettings.getEnabledFeatureModules()).toEqual([
      "achievements",
      "challenges",
    ]);
  });
});

import { z } from "zod";
import type { Database } from "../../db/client.js";
import {
  DEFAULT_INTAKE_PRESETS,
  intakeOptionsSchema,
  intakePresetSchema,
  type IntakeOptions,
  type IntakePreset,
} from "../../../shared/intake.js";
import {
  conversionSettingsSchema,
  type ConversionSettings,
} from "../../../shared/media-processing.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";

const INTAKE_PRESETS_KEY = "intake.presets";
const PROCESSING_SETTINGS_KEY = "media.processing.settings";

const presetListSchema = z.array(intakePresetSchema).max(64);

export class IntakeSettingsService {
  private presetsCache: { value: IntakePreset[]; expiresAt: number } | null =
    null;
  private processingCache: {
    value: ConversionSettings;
    expiresAt: number;
  } | null = null;
  private readonly ttlMs = 30_000;

  constructor(private readonly db: Database) {}

  invalidateCache(): void {
    this.presetsCache = null;
    this.processingCache = null;
  }

  async listPresets(): Promise<IntakePreset[]> {
    if (this.presetsCache && Date.now() < this.presetsCache.expiresAt) {
      return this.presetsCache.value;
    }
    const row = (
      await this.db.$client.query<{ value: unknown }>(
        "SELECT value FROM system_settings WHERE key = $1",
        [INTAKE_PRESETS_KEY],
      )
    ).rows[0];
    const custom = row
      ? (presetListSchema.safeParse(row.value).data ?? [])
      : [];
    const merged = [
      ...DEFAULT_INTAKE_PRESETS,
      ...custom
        .filter((p) => !DEFAULT_INTAKE_PRESETS.some((d) => d.id === p.id))
        .map((p) => ({ ...p, builtIn: false })),
    ];
    this.presetsCache = { value: merged, expiresAt: Date.now() + this.ttlMs };
    return merged;
  }

  async saveCustomPreset(
    preset: Omit<IntakePreset, "builtIn">,
  ): Promise<IntakePreset> {
    if (DEFAULT_INTAKE_PRESETS.some((d) => d.id === preset.id)) {
      throw new ValidationError("Cannot overwrite a built-in preset");
    }
    const parsed = intakePresetSchema.parse({ ...preset, builtIn: false });
    const all = await this.listPresets();
    const custom = all
      .filter((p) => !p.builtIn && p.id !== parsed.id)
      .concat(parsed);
    await this.db.$client.query(
      `INSERT INTO system_settings(key, value, updated_at)
       VALUES($1, $2::jsonb, now())
       ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [INTAKE_PRESETS_KEY, JSON.stringify(custom)],
    );
    this.presetsCache = null;
    return parsed;
  }

  async deleteCustomPreset(id: string): Promise<void> {
    if (DEFAULT_INTAKE_PRESETS.some((d) => d.id === id)) {
      throw new ValidationError("Cannot delete a built-in preset");
    }
    const all = await this.listPresets();
    const exists = all.some((p) => !p.builtIn && p.id === id);
    if (!exists) throw new NotFoundError("Preset not found");
    const remaining = all.filter((p) => !p.builtIn && p.id !== id);
    await this.db.$client.query(
      `INSERT INTO system_settings(key, value, updated_at)
       VALUES($1, $2::jsonb, now())
       ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [INTAKE_PRESETS_KEY, JSON.stringify(remaining)],
    );
    this.presetsCache = null;
  }

  async resolveOptions(
    presetId?: string | null,
    overrides?: Partial<IntakeOptions>,
  ): Promise<IntakeOptions> {
    let base: Partial<IntakeOptions> = {};
    if (presetId) {
      const presets = await this.listPresets();
      const found = presets.find((p) => p.id === presetId);
      if (!found) throw new NotFoundError(`Unknown intake preset: ${presetId}`);
      base = found.options;
    }
    return intakeOptionsSchema.parse({ ...base, ...overrides });
  }

  async getProcessingSettings(): Promise<ConversionSettings> {
    if (this.processingCache && Date.now() < this.processingCache.expiresAt) {
      return this.processingCache.value;
    }
    const row = (
      await this.db.$client.query<{ value: unknown }>(
        "SELECT value FROM system_settings WHERE key = $1",
        [PROCESSING_SETTINGS_KEY],
      )
    ).rows[0];
    const value = conversionSettingsSchema.parse(row?.value ?? {});
    this.processingCache = { value, expiresAt: Date.now() + this.ttlMs };
    return value;
  }

  async updateProcessingSettings(
    patch: Partial<ConversionSettings>,
  ): Promise<ConversionSettings> {
    const current = await this.getProcessingSettings();
    const next = conversionSettingsSchema.parse({
      ...current,
      ...patch,
      defaultDestinationTemplates: {
        ...current.defaultDestinationTemplates,
        ...patch.defaultDestinationTemplates,
      },
    });
    await this.db.$client.query(
      `INSERT INTO system_settings(key, value, updated_at)
       VALUES($1, $2::jsonb, now())
       ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [PROCESSING_SETTINGS_KEY, JSON.stringify(next)],
    );
    this.processingCache = null;
    return next;
  }
}

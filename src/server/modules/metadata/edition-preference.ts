import type { Database } from "../../db/client.js";
import {
  METADATA_SETTINGS_JSON_KEY,
  metadataSettingsSchema,
  type EditionFormatPreference,
  type MetadataSettings,
  type MetadataSettingsUpdate,
} from "../../../shared/metadata-edition-preference.js";
import {
  readUserPreferenceJsonKey,
  setUserPreferenceJsonKey,
} from "../settings/user-preference-json.js";

export async function readConfiguredEditionFormatPreference(
  db: Database,
  userId: string,
): Promise<EditionFormatPreference | null | undefined> {
  const metadata = await readUserPreferenceJsonKey(
    db,
    userId,
    METADATA_SETTINGS_JSON_KEY,
  );
  if (!metadata || typeof metadata !== "object") return undefined;
  const parsed = metadataSettingsSchema.safeParse(metadata);
  return parsed.success ? parsed.data.editionFormatPreference : undefined;
}

export async function readMetadataSettings(
  db: Database,
  userId: string,
): Promise<MetadataSettings> {
  const configured = await readConfiguredEditionFormatPreference(db, userId);
  return { editionFormatPreference: configured ?? null };
}

export async function writeMetadataSettings(
  db: Database,
  userId: string,
  update: MetadataSettingsUpdate,
): Promise<MetadataSettings> {
  const currentRaw = await readUserPreferenceJsonKey(
    db,
    userId,
    METADATA_SETTINGS_JSON_KEY,
  );
  const currentMetadata = metadataSettingsSchema.safeParse(currentRaw);
  const mergedMetadata: MetadataSettings = {
    editionFormatPreference:
      update.editionFormatPreference !== undefined
        ? update.editionFormatPreference
        : ((currentMetadata.success
            ? currentMetadata.data.editionFormatPreference
            : null) ?? null),
  };

  await setUserPreferenceJsonKey(
    db,
    userId,
    METADATA_SETTINGS_JSON_KEY,
    mergedMetadata,
  );

  return mergedMetadata;
}

import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { eq } from "drizzle-orm";
import { ValidationError } from "../../../shared/errors.js";
import type {
  AppearanceSettings,
  AppearanceSettingsUpdate,
  LanguageSettings,
  LanguageSettingsUpdate,
  PrivacySettings,
  PrivacySettingsUpdate,
  ReaderSettings,
  ReaderSettingsUpdate,
  PlaybackSettings,
  PlaybackSettingsUpdate,
  LibrarySettings,
  LibrarySettingsUpdate,
  SupportedLocale,
} from "../../../shared/settings.js";
import type {
  MetadataSettings,
  MetadataSettingsUpdate,
} from "../../../shared/metadata-edition-preference.js";
import {
  readMetadataSettings,
  writeMetadataSettings,
} from "../metadata/edition-preference.js";
import { setUserPreferenceJsonKey } from "./user-preference-json.js";

export class SettingsService {
  constructor(private readonly db: Database) {}

  async getReaderSettings(userId: string): Promise<ReaderSettings> {
    const row = await this.db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, userId),
    });
    return {
      progressSyncEnabled: row?.progressSyncEnabled ?? true,
    };
  }

  async updateReaderSettings(
    userId: string,
    update: ReaderSettingsUpdate,
  ): Promise<ReaderSettings> {
    const existing = await this.db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, userId),
    });
    if (!existing) {
      await this.db.insert(schema.userPreferences).values({
        userId,
        progressSyncEnabled: update.progressSyncEnabled ?? true,
      });
    } else if (update.progressSyncEnabled !== undefined) {
      await this.db
        .update(schema.userPreferences)
        .set({ progressSyncEnabled: update.progressSyncEnabled })
        .where(eq(schema.userPreferences.userId, userId));
    }
    return this.getReaderSettings(userId);
  }

  async getPlaybackSettings(userId: string): Promise<PlaybackSettings> {
    const row = await this.db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, userId),
    });
    const json = row?.settingsJson ?? {};
    const progressSyncEnabled =
      typeof json.playbackProgressSyncEnabled === "boolean"
        ? json.playbackProgressSyncEnabled
        : (row?.progressSyncEnabled ?? true);
    const defaultSpokenSpeed =
      typeof json.defaultSpokenSpeed === "number" &&
      json.defaultSpokenSpeed >= 0.5 &&
      json.defaultSpokenSpeed <= 3
        ? json.defaultSpokenSpeed
        : 1;
    const defaultVolume =
      typeof json.defaultVolume === "number" &&
      json.defaultVolume >= 0 &&
      json.defaultVolume <= 1
        ? json.defaultVolume
        : 1;
    const gaplessPlayback =
      typeof json.gaplessPlayback === "boolean" ? json.gaplessPlayback : true;
    const replayGainMode =
      json.replayGainMode === "track" || json.replayGainMode === "album"
        ? json.replayGainMode
        : "off";
    const replayGainPreampDb =
      typeof json.replayGainPreampDb === "number" &&
      json.replayGainPreampDb >= -12 &&
      json.replayGainPreampDb <= 12
        ? json.replayGainPreampDb
        : 0;
    const crossfadeSeconds =
      typeof json.crossfadeSeconds === "number" &&
      json.crossfadeSeconds >= 0 &&
      json.crossfadeSeconds <= 12
        ? json.crossfadeSeconds
        : 0;
    const skipBackwardSeconds =
      typeof json.skipBackwardSeconds === "number" &&
      json.skipBackwardSeconds >= 5 &&
      json.skipBackwardSeconds <= 60
        ? Math.round(json.skipBackwardSeconds)
        : 15;
    const skipForwardSeconds =
      typeof json.skipForwardSeconds === "number" &&
      json.skipForwardSeconds >= 5 &&
      json.skipForwardSeconds <= 120
        ? Math.round(json.skipForwardSeconds)
        : 30;
    const silenceSkippingEnabled =
      typeof json.silenceSkippingEnabled === "boolean"
        ? json.silenceSkippingEnabled
        : false;
    const autoplayNextEpisode =
      typeof json.autoplayNextEpisode === "boolean"
        ? json.autoplayNextEpisode
        : true;
    const captionsEnabledByDefault =
      typeof json.captionsEnabledByDefault === "boolean"
        ? json.captionsEnabledByDefault
        : false;
    const preferredCaptionLanguage =
      typeof json.preferredCaptionLanguage === "string" &&
      json.preferredCaptionLanguage.trim().length > 0
        ? json.preferredCaptionLanguage.trim()
        : null;

    return {
      progressSyncEnabled,
      defaultSpokenSpeed,
      skipBackwardSeconds,
      skipForwardSeconds,
      silenceSkippingEnabled,
      defaultVolume,
      gaplessPlayback,
      replayGainMode,
      replayGainPreampDb,
      crossfadeSeconds,
      autoplayNextEpisode,
      captionsEnabledByDefault,
      preferredCaptionLanguage,
    };
  }

  async updatePlaybackSettings(
    userId: string,
    update: PlaybackSettingsUpdate,
  ): Promise<PlaybackSettings> {
    if (update.progressSyncEnabled !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "playbackProgressSyncEnabled",
        update.progressSyncEnabled,
      );
    }
    if (update.defaultSpokenSpeed !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "defaultSpokenSpeed",
        update.defaultSpokenSpeed,
      );
    }
    if (update.replayGainMode !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "replayGainMode",
        update.replayGainMode,
      );
    }
    if (update.replayGainPreampDb !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "replayGainPreampDb",
        update.replayGainPreampDb,
      );
    }
    if (update.crossfadeSeconds !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "crossfadeSeconds",
        update.crossfadeSeconds,
      );
    }
    if (update.skipBackwardSeconds !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "skipBackwardSeconds",
        update.skipBackwardSeconds,
      );
    }
    if (update.skipForwardSeconds !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "skipForwardSeconds",
        update.skipForwardSeconds,
      );
    }
    if (update.silenceSkippingEnabled !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "silenceSkippingEnabled",
        update.silenceSkippingEnabled,
      );
    }
    if (update.defaultVolume !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "defaultVolume",
        update.defaultVolume,
      );
    }
    if (update.gaplessPlayback !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "gaplessPlayback",
        update.gaplessPlayback,
      );
    }
    if (update.autoplayNextEpisode !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "autoplayNextEpisode",
        update.autoplayNextEpisode,
      );
    }
    if (update.captionsEnabledByDefault !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "captionsEnabledByDefault",
        update.captionsEnabledByDefault,
      );
    }
    if (update.preferredCaptionLanguage !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "preferredCaptionLanguage",
        update.preferredCaptionLanguage?.trim() || null,
      );
    }
    return this.getPlaybackSettings(userId);
  }

  async getAppearanceSettings(userId: string): Promise<AppearanceSettings> {
    const row = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
    });
    const prefs = await this.db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, userId),
    });
    const value = prefs?.settingsJson?.visualThemeId;
    const themeId = typeof value === "string" ? value : null;
    const rawDarkThemeId = prefs?.settingsJson?.darkThemeId;
    const darkThemeId =
      typeof rawDarkThemeId === "string" ? rawDarkThemeId : null;
    const rawLightThemeId = prefs?.settingsJson?.lightThemeId;
    const lightThemeId =
      typeof rawLightThemeId === "string" ? rawLightThemeId : null;
    const storedAnimationPreference = prefs?.settingsJson?.animationPreference;
    const animationPreference =
      storedAnimationPreference === "reduced" ? "reduced" : "follow-instance";
    const storedMotionProfile = prefs?.settingsJson?.motionProfile;
    const motionProfile =
      storedMotionProfile === "full" ||
      storedMotionProfile === "reduced" ||
      storedMotionProfile === "off"
        ? storedMotionProfile
        : null;
    const storedAppFontId = prefs?.settingsJson?.applicationFontFamilyId;
    const applicationFontFamilyId =
      typeof storedAppFontId === "string" ? storedAppFontId : null;
    const theme = row?.theme ?? "system";
    if (theme === "light" || theme === "dark" || theme === "system") {
      return {
        theme,
        themeId,
        darkThemeId,
        lightThemeId,
        animationPreference,
        motionProfile,
        applicationFontFamilyId,
      };
    }
    return {
      theme: "system",
      themeId,
      darkThemeId,
      lightThemeId,
      animationPreference,
      motionProfile,
      applicationFontFamilyId,
    };
  }

  private assertValidThemeId(themeId: string | null) {
    if (themeId === null) return;
    const allowedBuiltIns = new Set([
      "feylore:default",
      "feylore:blossom",
      "feylore:dark",
      "feylore:light",
    ]);
    if (
      !allowedBuiltIns.has(themeId) &&
      !(
        themeId === "feylore-dev:monochrome" &&
        process.env.NODE_ENV !== "production"
      )
    ) {
      throw new ValidationError("Unknown theme");
    }
  }

  async updateAppearanceSettings(
    userId: string,
    update: AppearanceSettingsUpdate,
  ): Promise<AppearanceSettings> {
    if (update.themeId !== undefined) {
      this.assertValidThemeId(update.themeId);
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "visualThemeId",
        update.themeId,
      );
    }
    if (update.darkThemeId !== undefined) {
      this.assertValidThemeId(update.darkThemeId);
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "darkThemeId",
        update.darkThemeId,
      );
    }
    if (update.lightThemeId !== undefined) {
      this.assertValidThemeId(update.lightThemeId);
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "lightThemeId",
        update.lightThemeId,
      );
    }
    if (update.theme !== undefined) {
      await this.db
        .update(schema.users)
        .set({ theme: update.theme, updatedAt: new Date() })
        .where(eq(schema.users.id, userId));
    }
    if (update.motionProfile !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "motionProfile",
        update.motionProfile,
      );
      if (update.animationPreference === undefined) {
        await setUserPreferenceJsonKey(
          this.db,
          userId,
          "animationPreference",
          update.motionProfile === "reduced" || update.motionProfile === "off"
            ? "reduced"
            : "follow-instance",
        );
      }
    }
    if (update.animationPreference !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "animationPreference",
        update.animationPreference,
      );
    }
    if (update.applicationFontFamilyId !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "applicationFontFamilyId",
        update.applicationFontFamilyId,
      );
    }
    return this.getAppearanceSettings(userId);
  }

  private normalizeAudience(raw: unknown): "app" | "followers" | "private" {
    if (raw === "app" || raw === "public") return "app";
    if (raw === "followers" || raw === "members") return "followers";
    return "private";
  }

  async getPrivacySettings(userId: string): Promise<PrivacySettings> {
    const [prefs, user] = await Promise.all([
      this.db.query.userPreferences.findFirst({
        where: eq(schema.userPreferences.userId, userId),
      }),
      this.db.query.users.findFirst({
        where: eq(schema.users.id, userId),
      }),
    ]);
    const v = prefs?.privacyActivity ?? "private";
    const activityVisibility =
      v === "friends" || v === "public" ? v : "private";
    const visibility = user?.profileVisibility;
    const profileVisibility =
      visibility === "followers" || visibility === "private"
        ? visibility
        : "app";
    const json = prefs?.settingsJson ?? {};
    return {
      activityVisibility,
      profileVisibility,
      ratingsVisibility: this.normalizeAudience(json.ratingsVisibility),
      historyVisibility: this.normalizeAudience(json.historyVisibility),
      statsVisibility: this.normalizeAudience(json.statsVisibility),
    };
  }

  async updatePrivacySettings(
    userId: string,
    update: PrivacySettingsUpdate,
  ): Promise<PrivacySettings> {
    const existing = await this.db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, userId),
    });
    if (!existing) {
      await this.db.insert(schema.userPreferences).values({
        userId,
        privacyActivity: update.activityVisibility ?? "private",
      });
    } else if (update.activityVisibility !== undefined) {
      await this.db
        .update(schema.userPreferences)
        .set({ privacyActivity: update.activityVisibility })
        .where(eq(schema.userPreferences.userId, userId));
    }
    if (update.profileVisibility !== undefined) {
      await this.db
        .update(schema.users)
        .set({
          profileVisibility: update.profileVisibility,
          updatedAt: new Date(),
        })
        .where(eq(schema.users.id, userId));
    }
    if (update.ratingsVisibility !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "ratingsVisibility",
        update.ratingsVisibility,
      );
    }
    if (update.historyVisibility !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "historyVisibility",
        update.historyVisibility,
      );
    }
    if (update.statsVisibility !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "statsVisibility",
        update.statsVisibility,
      );
    }
    return this.getPrivacySettings(userId);
  }

  async getLanguageSettings(
    userId: string,
    instanceDefaultLocale: SupportedLocale,
  ): Promise<LanguageSettings> {
    const [prefs, user] = await Promise.all([
      this.db.query.userPreferences.findFirst({
        where: eq(schema.userPreferences.userId, userId),
      }),
      this.db.query.users.findFirst({
        where: eq(schema.users.id, userId),
      }),
    ]);
    const followInstance = prefs?.settingsJson?.followInstanceLocale === true;
    const rawLocale = user?.locale;
    const userLocale: SupportedLocale =
      rawLocale === "en-GB" || rawLocale === "fr" || rawLocale === "de"
        ? rawLocale
        : "en";
    if (followInstance) {
      return {
        locale: null,
        effectiveLocale: instanceDefaultLocale,
        instanceDefaultLocale,
      };
    }
    return {
      locale: userLocale,
      effectiveLocale: userLocale,
      instanceDefaultLocale,
    };
  }

  async updateLanguageSettings(
    userId: string,
    update: LanguageSettingsUpdate,
    instanceDefaultLocale: SupportedLocale,
  ): Promise<LanguageSettings> {
    if (update.locale === null) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "followInstanceLocale",
        true,
      );
    } else {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "followInstanceLocale",
        false,
      );
      await this.db
        .update(schema.users)
        .set({ locale: update.locale, updatedAt: new Date() })
        .where(eq(schema.users.id, userId));
    }
    return this.getLanguageSettings(userId, instanceDefaultLocale);
  }

  async getMetadataSettings(userId: string): Promise<MetadataSettings> {
    return readMetadataSettings(this.db, userId);
  }

  async updateMetadataSettings(
    userId: string,
    update: MetadataSettingsUpdate,
  ): Promise<MetadataSettings> {
    return writeMetadataSettings(this.db, userId, update);
  }

  async getLibrarySettings(userId: string): Promise<LibrarySettings> {
    const prefs = await this.db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, userId),
    });
    const settingsJson = prefs?.settingsJson ?? {};
    const physicalMediaManagementEnabled =
      settingsJson.physicalMediaManagementEnabled === true;
    const defaultMediaAvailability =
      settingsJson.defaultMediaAvailability ===
        "accessible-digital-and-physical" ||
      settingsJson.defaultMediaAvailability === "physical-only" ||
      settingsJson.defaultMediaAvailability === "all"
        ? settingsJson.defaultMediaAvailability
        : "accessible-digital";
    const libraryLayout = prefs?.libraryView === "list" ? "list" : "grid";
    const librarySort =
      prefs?.librarySort === "addedAt" || prefs?.librarySort === "updatedAt"
        ? prefs.librarySort
        : "title";
    return {
      physicalMediaManagementEnabled,
      defaultMediaAvailability,
      libraryLayout,
      librarySort,
    };
  }

  async updateLibrarySettings(
    userId: string,
    update: LibrarySettingsUpdate,
  ): Promise<LibrarySettings> {
    const preferenceUpdate: {
      libraryView?: string;
      librarySort?: string;
    } = {};
    if (update.libraryLayout !== undefined) {
      preferenceUpdate.libraryView = update.libraryLayout;
    }
    if (update.librarySort !== undefined) {
      preferenceUpdate.librarySort = update.librarySort;
    }
    if (Object.keys(preferenceUpdate).length > 0) {
      await this.db
        .insert(schema.userPreferences)
        .values({
          userId,
          libraryView: update.libraryLayout,
          librarySort: update.librarySort,
        })
        .onConflictDoUpdate({
          target: schema.userPreferences.userId,
          set: preferenceUpdate,
        });
    }
    if (update.physicalMediaManagementEnabled !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "physicalMediaManagementEnabled",
        update.physicalMediaManagementEnabled,
      );
    }
    if (update.defaultMediaAvailability !== undefined) {
      await setUserPreferenceJsonKey(
        this.db,
        userId,
        "defaultMediaAvailability",
        update.defaultMediaAvailability,
      );
    }
    return this.getLibrarySettings(userId);
  }
}

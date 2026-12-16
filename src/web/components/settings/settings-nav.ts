export type SettingsNavIconKey =
  | "account"
  | "security"
  | "devices"
  | "profile"
  | "privacy"
  | "activity"
  | "appearance"
  | "language"
  | "library"
  | "reader"
  | "playback"
  | "downloads"
  | "notifications"
  | "connections"
  | "metadata"
  | "imports";

export interface SettingsNavItem {
  key: string;
  to: string;
  icon: SettingsNavIconKey;
  defaultLabel: string;
  defaultDescription?: string;
}

export interface SettingsNavGroup {
  key: string;
  defaultLabel: string;
  items: readonly SettingsNavItem[];
}

export const SETTINGS_NAV_GROUPS: readonly SettingsNavGroup[] = [
  {
    key: "groupAccountAccess",
    defaultLabel: "Account & Access",
    items: [
      {
        key: "account",
        to: "/settings/account",
        icon: "account",
        defaultLabel: "Account",
        defaultDescription:
          "Identity, display name, handle, avatar, and roles.",
      },
      {
        key: "security",
        to: "/settings/security",
        icon: "security",
        defaultLabel: "Security & Sign-in",
        defaultDescription:
          "Password, linked sign-in providers, recovery, and active sessions.",
      },
      {
        key: "devices",
        to: "/settings/devices",
        icon: "devices",
        defaultLabel: "Devices",
        defaultDescription:
          "Registered devices for offline downloads and sync.",
      },
    ],
  },
  {
    key: "groupProfileSocial",
    defaultLabel: "Profile & Social",
    items: [
      {
        key: "profile",
        to: "/settings/profile",
        icon: "profile",
        defaultLabel: "Profile",
        defaultDescription:
          "Bio, pronouns, banner, featured shelves, and profile layout.",
      },
      {
        key: "privacy",
        to: "/settings/privacy",
        icon: "privacy",
        defaultLabel: "Privacy",
        defaultDescription:
          "Who can see your profile, statistics, ratings, and history.",
      },
      {
        key: "activityStatus",
        to: "/settings/activity-status",
        icon: "activity",
        defaultLabel: "Activity & Status",
        defaultDescription:
          "Availability, custom status, and live media activity.",
      },
    ],
  },
  {
    key: "groupAppearanceLocalization",
    defaultLabel: "Appearance & Localization",
    items: [
      {
        key: "appearance",
        to: "/settings/appearance",
        icon: "appearance",
        defaultLabel: "Appearance",
        defaultDescription:
          "Color mode, visual theme, application font, and motion.",
      },
      {
        key: "language",
        to: "/settings/language",
        icon: "language",
        defaultLabel: "Language",
        defaultDescription: "Interface language and regional fallback.",
      },
      {
        key: "libraryView",
        to: "/settings/library",
        icon: "library",
        defaultLabel: "Library View",
        defaultDescription:
          "Default layout, sorting, availability filter, and physical copies.",
      },
    ],
  },
  {
    key: "groupMediaSync",
    defaultLabel: "Media & Sync",
    items: [
      {
        key: "reader",
        to: "/settings/reader",
        icon: "reader",
        defaultLabel: "Reader",
        defaultDescription:
          "Reading progress sync and this browser's typography.",
      },
      {
        key: "playback",
        to: "/settings/playback",
        icon: "playback",
        defaultLabel: "Playback",
        defaultDescription:
          "Audio and video progress sync, speed, volume, and captions.",
      },
      {
        key: "downloads",
        to: "/settings/downloads",
        icon: "downloads",
        defaultLabel: "Downloads",
        defaultDescription:
          "Offline copies, cache usage, and storage management.",
      },
    ],
  },
  {
    key: "groupNotificationsConnections",
    defaultLabel: "Notifications & Connections",
    items: [
      {
        key: "notifications",
        to: "/settings/notifications",
        icon: "notifications",
        defaultLabel: "Notifications",
        defaultDescription:
          "In-app notification events and delivery preferences.",
      },
      {
        key: "connections",
        to: "/settings/connections",
        icon: "connections",
        defaultLabel: "Connections",
        defaultDescription: "External service tokens and integrations.",
      },
    ],
  },
  {
    key: "groupPersonalData",
    defaultLabel: "Personal Data",
    items: [
      {
        key: "metadata",
        to: "/settings/metadata",
        icon: "metadata",
        defaultLabel: "Metadata (Personal)",
        defaultDescription: "Preferred edition format when matching books.",
      },
      {
        key: "imports",
        to: "/settings/imports",
        icon: "imports",
        defaultLabel: "Imports",
        defaultDescription: "Import Goodreads CSV exports into your library.",
      },
    ],
  },
] as const;

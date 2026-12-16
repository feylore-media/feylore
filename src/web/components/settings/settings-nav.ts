export interface SettingsNavItem {
  key: string;
  to: string;
  defaultLabel: string;
  descriptionKey?: string;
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
        defaultLabel: "Account",
        defaultDescription:
          "Identity, display name, handle, avatar, and roles.",
      },
      {
        key: "security",
        to: "/settings/security",
        defaultLabel: "Security & Sign-in",
        defaultDescription:
          "Password, linked sign-in providers, recovery, and active sessions.",
      },
      {
        key: "devices",
        to: "/settings/devices",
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
        defaultLabel: "Profile",
        defaultDescription:
          "Bio, pronouns, banner, featured shelves, and profile layout.",
      },
      {
        key: "privacy",
        to: "/settings/privacy",
        defaultLabel: "Privacy",
        defaultDescription:
          "Audience controls for profile, statistics, ratings, and history.",
      },
      {
        key: "activityStatus",
        to: "/settings/activity-status",
        defaultLabel: "Activity & Status",
        defaultDescription:
          "Availability mode, custom status, and live media presence.",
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
        defaultLabel: "Appearance",
        defaultDescription:
          "Color mode, visual theme, application font, and motion.",
      },
      {
        key: "language",
        to: "/settings/language",
        defaultLabel: "Language",
        defaultDescription: "Interface language and regional fallback.",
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
        defaultLabel: "Reader",
        defaultDescription:
          "Reading progress sync and this browser's typography.",
      },
      {
        key: "playback",
        to: "/settings/playback",
        defaultLabel: "Playback",
        defaultDescription:
          "Audio/video progress sync, speed, volume, and captions.",
      },
      {
        key: "libraryView",
        to: "/settings/library",
        defaultLabel: "Library View",
        defaultDescription:
          "Default layout, sorting, availability filter, and physical copies.",
      },
      {
        key: "downloads",
        to: "/settings/downloads",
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
        defaultLabel: "Notifications",
        defaultDescription:
          "In-app notification events and delivery preferences.",
      },
      {
        key: "connections",
        to: "/settings/connections",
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
        defaultLabel: "Metadata (Personal)",
        defaultDescription: "Preferred edition format when matching books.",
      },
      {
        key: "imports",
        to: "/settings/imports",
        defaultLabel: "Imports",
        defaultDescription: "Import Goodreads CSV exports into your library.",
      },
    ],
  },
] as const;

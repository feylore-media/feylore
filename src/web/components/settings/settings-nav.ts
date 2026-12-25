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
  | "ratings"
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
        defaultDescription: "Email, username handle, roles, and permissions.",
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
          "Avatar, display name, bio, pronouns, banner, and profile layout.",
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
    key: "groupPersonalExperience",
    defaultLabel: "Personal Experience",
    items: [
      {
        key: "appearance",
        to: "/settings/appearance",
        icon: "appearance",
        defaultLabel: "Appearance",
        defaultDescription:
          "Color mode, visual theme, font, motion, and interface language.",
      },
      {
        key: "libraryPreferences",
        to: "/settings/library",
        icon: "library",
        defaultLabel: "Library Preferences",
        defaultDescription:
          "Default layout, sorting, availability, physical copies, and edition metadata.",
      },
      {
        key: "ratings",
        to: "/settings/ratings",
        icon: "ratings",
        defaultLabel: "Ratings",
        defaultDescription:
          "Personal rating scale, per-module overrides, and CAWPILE templates.",
      },
      {
        key: "notifications",
        to: "/settings/notifications",
        icon: "notifications",
        defaultLabel: "Notifications",
        defaultDescription:
          "In-app notification events and delivery preferences.",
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
          "Typography, page theme, margins, and reading presentation.",
      },
      {
        key: "playback",
        to: "/settings/playback",
        icon: "playback",
        defaultLabel: "Playback",
        defaultDescription:
          "Audio speed, volume, gapless playback, and video captions.",
      },
      {
        key: "downloads",
        to: "/settings/downloads",
        icon: "downloads",
        defaultLabel: "Downloads",
        defaultDescription:
          "Offline copies, cache usage, and storage management.",
      },
      {
        key: "progressSyncNav",
        to: "/settings/progress-sync",
        icon: "activity",
        defaultLabel: "Progress Sync",
        defaultDescription:
          "Native cross-device progress synchronization and sync policies.",
      },
    ],
  },
  {
    key: "groupIntegrationsData",
    defaultLabel: "Integrations & Data",
    items: [
      {
        key: "connections",
        to: "/settings/connections",
        icon: "connections",
        defaultLabel: "Connections",
        defaultDescription: "External service tokens and integrations.",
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

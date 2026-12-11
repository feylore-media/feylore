import { PERMISSIONS, type Permission } from "./permissions.js";

export type AdminNavIconName =
  | "dashboard"
  | "status"
  | "modules"
  | "storage"
  | "processing"
  | "jobs"
  | "metadataProviders"
  | "metadataAggregation"
  | "metadataFormatting"
  | "conversion"
  | "users"
  | "roles"
  | "integrations"
  | "appearance"
  | "fonts"
  | "configuration"
  | "ratings"
  | "audit";

export type AdminSection = {
  id: string;
  path: string;
  navKey: string;
  icon: AdminNavIconName;
  permission: Permission | null;
  searchKeywords?: string[];
};
export type AdminNavGroup = {
  id: string;
  labelKey: string;
  items: AdminSection[];
};

const item = (
  id: string,
  path: string,
  icon: AdminNavIconName,
  permission: Permission | null,
): AdminSection => ({ id, path, navKey: id, icon, permission });
const setting = PERMISSIONS.SYSTEM_SETTINGS_READ;
const metadata = PERMISSIONS.METADATA_PROVIDERS_READ;
const stages = [
  "discovery",
  "validation",
  "extraction",
  "identification",
  "metadata",
  "conversion",
  "enhancement",
  "organization",
  "storage",
  "publication",
];

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    id: "overview",
    labelKey: "navGroups.overview",
    items: [
      item("dashboard", "/admin", "dashboard", null),
      item(
        "configuration",
        "/admin/system/configuration",
        "configuration",
        setting,
      ),
      item("appearance", "/admin/system/appearance", "appearance", setting),
      item("fonts", "/admin/system/fonts", "fonts", PERMISSIONS.FONTS_MANAGE),
      item("status", "/admin/status", "status", null),
    ],
  },
  {
    id: "library",
    labelKey: "navGroups.library",
    items: [
      item("modules", "/admin/library/modules", "modules", setting),
      item(
        "storage",
        "/admin/library/storage",
        "storage",
        PERMISSIONS.STORAGE_READ,
      ),
    ],
  },
  {
    id: "ingestion",
    labelKey: "navGroups.ingestion",
    items: [
      item("pipeline", "/admin/ingestion/pipeline", "processing", setting),
      item(
        "importPolicies",
        "/admin/ingestion/policies",
        "processing",
        setting,
      ),
      ...stages.map((id, index) =>
        item(
          `stage${String(index + 1).padStart(2, "0")}`,
          `/admin/ingestion/stages/${id}`,
          index === 5 ? "conversion" : "processing",
          setting,
        ),
      ),
    ],
  },
  {
    id: "metadata",
    labelKey: "navGroups.metadata",
    items: [
      item(
        "metadataGeneral",
        "/admin/metadata/general",
        "metadataProviders",
        metadata,
      ),
      item(
        "metadataProviders",
        "/admin/metadata/providers",
        "metadataProviders",
        metadata,
      ),
      item(
        "metadataAggregation",
        "/admin/metadata/aggregation",
        "metadataAggregation",
        metadata,
      ),
      item(
        "metadataFormatting",
        "/admin/metadata/formatting",
        "metadataFormatting",
        PERMISSIONS.METADATA_FORMATTING_READ,
      ),
      item(
        "metadataDatasets",
        "/admin/metadata/datasets",
        "metadataProviders",
        metadata,
      ),
      item(
        "metadataCache",
        "/admin/metadata/cache",
        "metadataProviders",
        metadata,
      ),
      item(
        "ratings",
        "/admin/metadata/ratings",
        "ratings",
        PERMISSIONS.RATINGS_READ,
      ),
    ],
  },
  {
    id: "operations",
    labelKey: "navGroups.operations",
    items: [
      {
        ...item("jobs", "/admin/jobs", "jobs", PERMISSIONS.JOBS_READ),
        searchKeywords: [
          "scan",
          "task",
          "queue",
          "worker",
          "blocked",
          "retry",
          "monitoring",
        ],
      },
      item(
        "schedules",
        "/admin/operations/schedules",
        "jobs",
        PERMISSIONS.JOBS_READ,
      ),
      item(
        "history",
        "/admin/operations/history",
        "jobs",
        PERMISSIONS.JOBS_READ,
      ),
      item("logs", "/admin/operations/logs", "jobs", PERMISSIONS.JOBS_READ),
    ],
  },
  {
    id: "extensions",
    labelKey: "navGroups.extensions",
    items: [
      item(
        "plugins",
        "/admin/extensions/plugins",
        "integrations",
        PERMISSIONS.INTEGRATIONS_READ,
      ),
      item(
        "integrations",
        "/admin/integrations",
        "integrations",
        PERMISSIONS.INTEGRATIONS_READ,
      ),
    ],
  },
  {
    id: "access",
    labelKey: "navGroups.access",
    items: [
      item("users", "/admin/access/users", "users", PERMISSIONS.USERS_READ),
      item("roles", "/admin/access/roles", "roles", PERMISSIONS.ROLES_READ),
    ],
  },
  {
    id: "system",
    labelKey: "navGroups.system",
    items: [
      item("audit", "/admin/system/audit", "audit", PERMISSIONS.AUDIT_READ),
      item("update", "/admin/system/update", "status", setting),
    ],
  },
];

export const ADMIN_HIDDEN_SECTIONS: AdminSection[] = [
  item(
    "permissions",
    "/admin/access/permissions",
    "roles",
    PERMISSIONS.ROLES_READ,
  ),
  item("resources", "/admin/operations/resources", "jobs", setting),
];
export const ADMIN_SECTIONS = [
  ...ADMIN_NAV_GROUPS.flatMap((group) => group.items),
  ...ADMIN_HIDDEN_SECTIONS,
];
export function adminPath(segment: string): string {
  return `/admin/${segment}`;
}
export function filterAdminSections(
  permissions: readonly string[],
): AdminSection[] {
  return ADMIN_SECTIONS.filter(
    (section) =>
      section.permission === null || permissions.includes(section.permission),
  );
}
export function filterAdminNavGroups(
  permissions: readonly string[],
): AdminNavGroup[] {
  return ADMIN_NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (section) =>
        section.permission === null || permissions.includes(section.permission),
    ),
  })).filter((group) => group.items.length > 0);
}
export function getFirstAdminPath(_permissions?: readonly string[]): string {
  return "/admin";
}
export function getAdminSection(id: string): AdminSection | undefined {
  return ADMIN_SECTIONS.find((section) => section.id === id);
}

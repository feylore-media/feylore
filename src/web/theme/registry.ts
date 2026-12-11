/** Application-owned, declarative theme contract. Values are never CSS source. */
export const THEME_CONTRACT_VERSION = 1;
export const DEFAULT_THEME_ID = "feylore:default";

const tokenProperties = {
  "--color-paper": "color",
  "--color-surface": "color",
  "--color-surface-muted": "color",
  "--color-surface-raised": "color",
  "--color-text": "color",
  "--color-text-muted": "color",
  "--color-border": "color",
  "--color-divider": "color",
  "--color-accent": "color",
  "--color-accent-muted": "color",
  "--color-accent-subtle": "color",
  "--color-icon": "color",
  "--color-icon-identity": "color",
  "--color-icon-identity-secondary": "color",
  "--color-info": "color",
  "--color-info-subtle": "color",
  "--color-success": "color",
  "--color-success-subtle": "color",
  "--color-warning": "color",
  "--color-warning-subtle": "color",
  "--color-danger": "color",
  "--color-danger-subtle": "color",
  "--color-status-planned": "color",
  "--color-status-active": "color",
  "--color-status-paused": "color",
  "--color-status-completed": "color",
  "--color-status-abandoned": "color",
  "--font-display": "font-family",
  "--font-ui": "font-family",
  "--radius-sm": "border-radius",
  "--radius-md": "border-radius",
  "--motion-duration-fast": "time",
  "--motion-duration-normal": "time",
} as const;

type ThemeToken = keyof typeof tokenProperties;
interface ThemeDefinition {
  id: string;
  name: string;
  version: number;
  tokens: Partial<Record<ThemeToken, string>>;
}

const reference: ThemeDefinition = {
  id: DEFAULT_THEME_ID,
  name: "Feylore",
  version: 1,
  tokens: {},
};
const monochrome: ThemeDefinition = {
  id: "feylore-dev:monochrome",
  name: "Monochrome (development)",
  version: 1,
  tokens: {
    "--color-paper": "#e5e5e5",
    "--color-surface": "#fafafa",
    "--color-surface-muted": "#d5d5d5",
    "--color-surface-raised": "#fff",
    "--color-text": "#171717",
    "--color-text-muted": "#505050",
    "--color-border": "#777",
    "--color-divider": "#aaa",
    "--color-accent": "#202020",
    "--color-accent-muted": "#444",
    "--color-accent-subtle": "#ccc",
    "--color-icon": "#505050",
    "--color-danger": "#9b2c2c",
    "--color-danger-subtle": "#f3d6d6",
    "--color-info": "#334155",
    "--color-info-subtle": "#e2e8f0",
    "--color-success": "#166534",
    "--color-success-subtle": "#dcfce7",
    "--color-warning": "#854d0e",
    "--color-warning-subtle": "#fef3c7",
    "--color-status-planned": "#64748b",
    "--color-status-active": "#334155",
    "--color-status-paused": "#854d0e",
    "--color-status-completed": "#57534e",
    "--color-status-abandoned": "#78716c",
    "--color-icon-identity": "#333",
    "--color-icon-identity-secondary": "#555",
    "--font-display": "system-ui, sans-serif",
    "--font-ui": "Georgia, serif",
    "--radius-sm": "0px",
    "--radius-md": "0px",
  },
};

/** Expressive DEV fixture for motion and decorative customization. */
const blossomDev: ThemeDefinition = {
  id: "feylore-dev:blossom",
  name: "Blossom (development)",
  version: 1,
  tokens: {
    "--color-paper": "#140e16",
    "--color-surface": "#221528",
    "--color-surface-muted": "#3a2038",
    "--color-surface-raised": "#4a2846",
    "--color-text": "#ffe8f2",
    "--color-text-muted": "#d4a8bc",
    "--color-border": "#8a4f6e",
    "--color-divider": "rgb(255 232 242 / 14%)",
    "--color-accent": "#ffb3d1",
    "--color-accent-muted": "#e089ad",
    "--color-accent-subtle": "rgb(255 179 209 / 16%)",
    "--color-icon": "#d4a8bc",
    "--color-icon-identity": "#ffb3d1",
    "--color-icon-identity-secondary": "#e0c97c",
    "--color-status-completed": "#e0c97c",
    "--radius-sm": "6px",
    "--radius-md": "10px",
  },
};

export const themeRegistry: readonly ThemeDefinition[] = import.meta.env.DEV
  ? [reference, monochrome, blossomDev]
  : [reference];

/** An unavailable choice falls through to the next configured identity. */
export function resolveThemeIdentity(
  userId?: string | null,
  instanceId?: string | null,
): { id: string; diagnostics: string[] } {
  const diagnostics: string[] = [];
  for (const id of [userId, instanceId, DEFAULT_THEME_ID]) {
    if (!id) continue;
    if (
      themeRegistry.some(
        (theme) => theme.id === id && theme.version === THEME_CONTRACT_VERSION,
      )
    ) {
      return { id, diagnostics };
    }
    diagnostics.push(`Unavailable or incompatible theme: ${id}`);
  }
  return { id: DEFAULT_THEME_ID, diagnostics };
}

/** Invalid values are ignored so application CSS supplies the appearance fallback. */
export function applyVisualTheme(id: string): {
  id: string;
  diagnostics: string[];
} {
  const root = document.documentElement;
  for (const token of Object.keys(tokenProperties))
    root.style.removeProperty(token);
  const selected = themeRegistry.find(
    (theme) => theme.id === id && theme.version === THEME_CONTRACT_VERSION,
  );
  const theme = selected ?? reference;
  const diagnostics = selected
    ? []
    : [`Unavailable or incompatible theme: ${id}`];
  for (const [name, value] of Object.entries(theme.tokens)) {
    const token = name as ThemeToken;
    const property = tokenProperties[token];
    if (
      !property ||
      !value ||
      /[;{}]|url\s*\(/i.test(value) ||
      !CSS.supports(property, value)
    ) {
      diagnostics.push(`Invalid token: ${name}`);
      continue;
    }
    root.style.setProperty(name, value);
  }
  root.dataset.visualTheme = theme.id;
  return { id: theme.id, diagnostics };
}

export type { ThemeDefinition, ThemeToken };
export { tokenProperties };

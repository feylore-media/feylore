/**
 * Application-owned, declarative theme contract. Values are never CSS source.
 *
 * Themes register under an appearance classification (`dark` or `light`).
 * `feylore:default` remains a backward-compatible alias so persisted
 * preferences and existing instance configs continue resolving cleanly.
 * Future plugin themes register through the same open declarative structure.
 */
export const THEME_CONTRACT_VERSION = 1;
export const DEFAULT_THEME_ID = "feylore:default";
export const DEFAULT_DARK_THEME_ID = "feylore:blossom";
export const DEFAULT_LIGHT_THEME_ID = "feylore:light";

export type ThemeAppearanceCategory = "dark" | "light";

const tokenProperties = {
  "--color-paper": "color",
  "--color-canvas": "color",
  "--color-surface-recessed": "color",
  "--color-surface": "color",
  "--color-surface-muted": "color",
  "--color-surface-raised": "color",
  "--color-surface-floating": "color",
  "--color-text": "color",
  "--color-text-muted": "color",
  "--color-border": "color",
  "--color-border-subtle": "color",
  "--color-border-strong": "color",
  "--color-divider": "color",
  "--color-accent": "color",
  "--color-accent-hover": "color",
  "--color-accent-text": "color",
  "--color-accent-muted": "color",
  "--color-accent-subtle": "color",
  "--color-accent-rose": "color",
  "--color-tonal-bg": "color",
  "--color-tonal-hover": "color",
  "--color-tonal-border": "color",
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
  "--color-danger-solid": "color",
  "--color-danger-text": "color",
  "--color-danger-subtle": "color",
  "--color-status-planned": "color",
  "--color-status-active": "color",
  "--color-status-paused": "color",
  "--color-status-completed": "color",
  "--color-status-abandoned": "color",
  "--color-overlay": "color",
  "--surface-highlight": "box-shadow",
  "--surface-recessed-shadow": "box-shadow",
  "--shadow-control": "box-shadow",
  "--shadow-raised": "box-shadow",
  "--shadow-floating": "box-shadow",
  "--cover-shadow": "box-shadow",
  "--font-display": "font-family",
  "--font-ui": "font-family",
  "--radius-sm": "border-radius",
  "--radius-md": "border-radius",
  "--radius-lg": "border-radius",
  "--motion-duration-fast": "time",
  "--motion-duration-normal": "time",
} as const;

type ThemeToken = keyof typeof tokenProperties;

interface ThemeDefinition {
  id: string;
  name: string;
  description?: string;
  /** Appearance category under which the theme is registered. Legacy alias uses "adaptive". */
  appearance: ThemeAppearanceCategory | "adaptive";
  version: number;
  builtIn?: boolean;
  decorativeAtmosphere?: "botanical" | "none";
  tokens: Partial<Record<ThemeToken, string>>;
}

const reference: ThemeDefinition = {
  id: DEFAULT_THEME_ID,
  name: "Feylore (Default)",
  description: "Compatibility default following appearance preference.",
  appearance: "adaptive",
  version: 1,
  builtIn: true,
  decorativeAtmosphere: "botanical",
  tokens: {},
};

/** Factory-default dark theme: warm plum-obsidian surfaces, neutral-warm text, blush accent, restrained botanical atmosphere. */
export const blossomTheme: ThemeDefinition = {
  id: DEFAULT_DARK_THEME_ID,
  name: "Feylore Blossom",
  description:
    "Warm plum-obsidian surfaces, balanced neutral-warm typography, blush emphasis, and restrained botanical atmosphere.",
  appearance: "dark",
  version: 1,
  builtIn: true,
  decorativeAtmosphere: "botanical",
  tokens: {
    "--font-ui": '"Inter", "Source Sans 3", system-ui, sans-serif',
    "--color-paper": "#151018",
    "--color-canvas": "#151018",
    "--color-surface-recessed": "#1b151f",
    "--color-surface": "#221b26",
    "--color-surface-muted": "#2b2230",
    "--color-surface-raised": "#322738",
    "--color-surface-floating": "#3a2e40",
    "--color-text": "#f3eef1",
    "--color-text-muted": "#b4aab1",
    "--color-border": "rgb(243 234 239 / 12%)",
    "--color-border-subtle": "rgb(243 234 239 / 8%)",
    "--color-border-strong": "rgb(243 234 239 / 22%)",
    "--color-divider": "rgb(243 234 239 / 9%)",
    "--color-accent": "#eba6c6",
    "--color-accent-hover": "#f2b8d3",
    "--color-accent-text": "#191017",
    "--color-accent-muted": "#c58ea7",
    "--color-accent-subtle": "rgb(235 166 198 / 12%)",
    "--color-accent-rose": "#cf9cb4",
    "--color-tonal-bg": "rgb(235 166 198 / 13%)",
    "--color-tonal-hover": "rgb(235 166 198 / 21%)",
    "--color-tonal-border": "rgb(235 166 198 / 20%)",
    "--color-icon": "#ada3aa",
    "--color-icon-identity": "#eba6c6",
    "--color-icon-identity-secondary": "#d2b47c",
    "--color-info": "#96b7ff",
    "--color-info-subtle": "rgb(150 183 255 / 14%)",
    "--color-success": "#65d69d",
    "--color-success-subtle": "rgb(101 214 157 / 14%)",
    "--color-warning": "#f0b657",
    "--color-warning-subtle": "rgb(240 182 87 / 15%)",
    "--color-danger": "#e78293",
    "--color-danger-solid": "#b53950",
    "--color-danger-text": "#ffffff",
    "--color-danger-subtle": "rgb(231 130 147 / 14%)",
    "--color-status-planned": "#b6aeb7",
    "--color-status-active": "#96b7ff",
    "--color-status-paused": "#f0b657",
    "--color-status-completed": "#dfc387",
    "--color-status-abandoned": "#b89ca4",
    "--color-overlay": "rgb(10 6 12 / 64%)",
    "--surface-highlight": "inset 0 1px 0 rgb(255 244 249 / 5%)",
    "--surface-recessed-shadow": "inset 0 1px 2px rgb(0 0 0 / 28%)",
    "--shadow-control": "0 1px 2px rgb(0 0 0 / 24%)",
    "--shadow-raised": "0 3px 10px rgb(0 0 0 / 22%)",
    "--shadow-floating":
      "0 14px 36px rgb(0 0 0 / 50%), 0 2px 8px rgb(0 0 0 / 26%), inset 0 1px 0 rgb(255 244 249 / 7%)",
    "--cover-shadow": "0 6px 16px rgb(0 0 0 / 38%), 0 1px 2px rgb(0 0 0 / 26%)",
    "--radius-sm": "6px",
    "--radius-md": "9px",
    "--radius-lg": "14px",
  },
};

/** Neutral dark theme: understated neutral charcoal surfaces with calm accent and zero floral decoration. */
export const neutralDarkTheme: ThemeDefinition = {
  id: "feylore:dark",
  name: "Feylore Dark",
  description:
    "Neutral, cinematic charcoal surfaces focused entirely on media artwork.",
  appearance: "dark",
  version: 1,
  builtIn: true,
  decorativeAtmosphere: "none",
  tokens: {
    "--font-ui": '"Inter", "Source Sans 3", system-ui, sans-serif',
    "--color-paper": "#111214",
    "--color-canvas": "#111214",
    "--color-surface-recessed": "#16171a",
    "--color-surface": "#1c1d21",
    "--color-surface-muted": "#24252a",
    "--color-surface-raised": "#2b2c32",
    "--color-surface-floating": "#32343b",
    "--color-text": "#eef0f3",
    "--color-text-muted": "#a1a4ad",
    "--color-border": "rgb(255 255 255 / 11%)",
    "--color-border-subtle": "rgb(255 255 255 / 7%)",
    "--color-border-strong": "rgb(255 255 255 / 20%)",
    "--color-divider": "rgb(255 255 255 / 8%)",
    "--color-accent": "#98b3f5",
    "--color-accent-hover": "#adc4f8",
    "--color-accent-text": "#0f1420",
    "--color-accent-muted": "#7b92c9",
    "--color-accent-subtle": "rgb(152 179 245 / 12%)",
    "--color-accent-rose": "#98b3f5",
    "--color-tonal-bg": "rgb(152 179 245 / 13%)",
    "--color-tonal-hover": "rgb(152 179 245 / 21%)",
    "--color-tonal-border": "rgb(152 179 245 / 20%)",
    "--color-icon": "#9ca0a9",
    "--color-icon-identity": "#98b3f5",
    "--color-icon-identity-secondary": "#d1b379",
    "--color-info": "#98b3f5",
    "--color-info-subtle": "rgb(152 179 245 / 14%)",
    "--color-success": "#60d197",
    "--color-success-subtle": "rgb(96 209 151 / 14%)",
    "--color-warning": "#edb558",
    "--color-warning-subtle": "rgb(237 181 88 / 15%)",
    "--color-danger": "#eb8491",
    "--color-danger-solid": "#b6384b",
    "--color-danger-text": "#ffffff",
    "--color-danger-subtle": "rgb(235 132 145 / 14%)",
    "--color-status-planned": "#a7abb4",
    "--color-status-active": "#98b3f5",
    "--color-status-paused": "#edb558",
    "--color-status-completed": "#d9be83",
    "--color-status-abandoned": "#a39fa4",
    "--color-overlay": "rgb(6 7 10 / 66%)",
    "--surface-highlight": "inset 0 1px 0 rgb(255 255 255 / 5%)",
    "--surface-recessed-shadow": "inset 0 1px 2px rgb(0 0 0 / 32%)",
    "--shadow-control": "0 1px 2px rgb(0 0 0 / 28%)",
    "--shadow-raised": "0 3px 10px rgb(0 0 0 / 26%)",
    "--shadow-floating":
      "0 14px 36px rgb(0 0 0 / 54%), 0 2px 8px rgb(0 0 0 / 28%), inset 0 1px 0 rgb(255 255 255 / 6%)",
    "--cover-shadow": "0 6px 16px rgb(0 0 0 / 42%), 0 1px 2px rgb(0 0 0 / 28%)",
    "--radius-sm": "6px",
    "--radius-md": "9px",
    "--radius-lg": "14px",
  },
};

/** Built-in light theme: airy, warm-neutral editorial paper with refined contrast and quiet depth. */
export const editorialLightTheme: ThemeDefinition = {
  id: DEFAULT_LIGHT_THEME_ID,
  name: "Feylore Light",
  description:
    "Airy, warm-neutral editorial paper with calm contrast and crisp tactile depth.",
  appearance: "light",
  version: 1,
  builtIn: true,
  decorativeAtmosphere: "none",
  tokens: {
    "--font-ui": '"Inter", "Source Sans 3", system-ui, sans-serif',
    "--color-paper": "#f5f3ef",
    "--color-canvas": "#f5f3ef",
    "--color-surface-recessed": "#ebe7e0",
    "--color-surface": "#fbfaf7",
    "--color-surface-muted": "#efece5",
    "--color-surface-raised": "#ffffff",
    "--color-surface-floating": "#ffffff",
    "--color-text": "#1d1a18",
    "--color-text-muted": "#5c5650",
    "--color-border": "rgb(29 26 24 / 12%)",
    "--color-border-subtle": "rgb(29 26 24 / 8%)",
    "--color-border-strong": "rgb(29 26 24 / 21%)",
    "--color-divider": "rgb(29 26 24 / 8%)",
    "--color-accent": "#8c3b63",
    "--color-accent-hover": "#762f52",
    "--color-accent-text": "#ffffff",
    "--color-accent-muted": "#9c6881",
    "--color-accent-subtle": "rgb(140 59 99 / 9%)",
    "--color-accent-rose": "#a45e7f",
    "--color-tonal-bg": "rgb(140 59 99 / 10%)",
    "--color-tonal-hover": "rgb(140 59 99 / 16%)",
    "--color-tonal-border": "rgb(140 59 99 / 18%)",
    "--color-icon": "#5c5650",
    "--color-icon-identity": "#8c3b63",
    "--color-icon-identity-secondary": "#947a47",
    "--color-info": "#2c54a8",
    "--color-info-subtle": "rgb(44 84 168 / 10%)",
    "--color-success": "#1f7a4f",
    "--color-success-subtle": "rgb(31 122 79 / 10%)",
    "--color-warning": "#985808",
    "--color-warning-subtle": "rgb(152 88 8 / 11%)",
    "--color-danger": "#a92f3e",
    "--color-danger-solid": "#a82436",
    "--color-danger-text": "#ffffff",
    "--color-danger-subtle": "rgb(169 47 62 / 10%)",
    "--color-status-planned": "#625c58",
    "--color-status-active": "#2c54a8",
    "--color-status-paused": "#985808",
    "--color-status-completed": "#846419",
    "--color-status-abandoned": "#755a62",
    "--color-overlay": "rgb(29 26 24 / 36%)",
    "--surface-highlight": "inset 0 1px 0 rgb(255 255 255 / 72%)",
    "--surface-recessed-shadow": "inset 0 1px 2px rgb(29 26 24 / 7%)",
    "--shadow-control": "0 1px 2px rgb(29 26 24 / 7%)",
    "--shadow-raised":
      "0 3px 10px rgb(29 26 24 / 6%), 0 1px 2px rgb(29 26 24 / 4%)",
    "--shadow-floating":
      "0 14px 32px rgb(29 26 24 / 14%), 0 2px 6px rgb(29 26 24 / 7%)",
    "--cover-shadow":
      "0 5px 14px rgb(29 26 24 / 13%), 0 1px 3px rgb(29 26 24 / 8%)",
    "--radius-sm": "6px",
    "--radius-md": "9px",
    "--radius-lg": "14px",
  },
};

const monochrome: ThemeDefinition = {
  id: "feylore-dev:monochrome",
  name: "Monochrome (development)",
  appearance: "light",
  version: 1,
  builtIn: false,
  decorativeAtmosphere: "none",
  tokens: {
    "--color-paper": "#e5e5e5",
    "--color-canvas": "#e5e5e5",
    "--color-surface-recessed": "#d5d5d5",
    "--color-surface": "#fafafa",
    "--color-surface-muted": "#d5d5d5",
    "--color-surface-raised": "#fff",
    "--color-surface-floating": "#fff",
    "--color-text": "#171717",
    "--color-text-muted": "#505050",
    "--color-border": "#777",
    "--color-border-subtle": "#bbb",
    "--color-border-strong": "#444",
    "--color-divider": "#aaa",
    "--color-accent": "#202020",
    "--color-accent-text": "#ffffff",
    "--color-accent-muted": "#444",
    "--color-accent-subtle": "#ccc",
    "--color-tonal-bg": "#dcdcdc",
    "--color-tonal-hover": "#cccccc",
    "--color-icon": "#505050",
    "--color-danger": "#9b2c2c",
    "--color-danger-solid": "#9b2c2c",
    "--color-danger-text": "#ffffff",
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
    "--radius-lg": "0px",
  },
};

export const builtInThemes: readonly ThemeDefinition[] = [
  blossomTheme,
  neutralDarkTheme,
  editorialLightTheme,
];

export const themeRegistry: readonly ThemeDefinition[] = import.meta.env.DEV
  ? [reference, ...builtInThemes, monochrome]
  : [reference, ...builtInThemes];

/** Returns all registered themes under a given appearance category (`dark` or `light`). */
export function getThemesForAppearance(
  appearance: ThemeAppearanceCategory,
  registry: readonly ThemeDefinition[] = themeRegistry,
): ThemeDefinition[] {
  return registry.filter(
    (theme) =>
      theme.appearance === appearance &&
      theme.version === THEME_CONTRACT_VERSION,
  );
}

/**
 * Resolves the effective theme for a given appearance (`dark` or `light`).
 * Order: user category pick → instance category default → factory default for that category.
 */
export function resolveThemeForAppearance(options: {
  appearance: ThemeAppearanceCategory;
  preferredId?: string | null;
  instanceId?: string | null;
  registry?: readonly ThemeDefinition[];
}): { theme: ThemeDefinition; diagnostics: string[] } {
  const {
    appearance,
    preferredId,
    instanceId,
    registry = themeRegistry,
  } = options;
  const fallbackId =
    appearance === "dark" ? DEFAULT_DARK_THEME_ID : DEFAULT_LIGHT_THEME_ID;
  const diagnostics: string[] = [];

  for (const candidateId of [preferredId, instanceId, fallbackId]) {
    if (!candidateId || candidateId === DEFAULT_THEME_ID) continue;
    const match = registry.find(
      (entry) =>
        entry.id === candidateId &&
        entry.version === THEME_CONTRACT_VERSION &&
        entry.appearance === appearance,
    );
    if (match) return { theme: match, diagnostics };
    diagnostics.push(
      `Unavailable or incompatible ${appearance} theme: ${candidateId}`,
    );
  }

  const factory = appearance === "dark" ? blossomTheme : editorialLightTheme;
  return { theme: factory, diagnostics };
}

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

/** Validates a theme token value without injecting arbitrary CSS. */
export function isSafeThemeTokenValue(
  property: string,
  value: string,
): boolean {
  if (!value || /[;{}]|url\s*\(/i.test(value)) return false;
  if (typeof CSS === "undefined" || typeof CSS.supports !== "function") {
    return true;
  }
  return CSS.supports(property, value);
}

/** Returns sanitized inline CSS custom properties for a registered theme (used for isolated previews). */
export function getThemeTokenStyle(id: string): Record<string, string> {
  const theme = themeRegistry.find(
    (entry) => entry.id === id && entry.version === THEME_CONTRACT_VERSION,
  );
  if (!theme) return {};
  const style: Record<string, string> = {};
  for (const [name, value] of Object.entries(theme.tokens)) {
    const token = name as ThemeToken;
    const property = tokenProperties[token];
    if (!property || !value || !isSafeThemeTokenValue(property, value)) {
      continue;
    }
    style[name] = value;
  }
  return style;
}

/** Invalid values are ignored so application CSS supplies the appearance fallback. */
export function applyVisualTheme(id: string): {
  id: string;
  diagnostics: string[];
} {
  const root = document.documentElement;
  for (const token of Object.keys(tokenProperties)) {
    if (
      root.dataset.customFont === "true" &&
      (token === "--font-ui" || token === "--font-display")
    ) {
      continue;
    }
    root.style.removeProperty(token);
  }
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
    if (!property || !value || !isSafeThemeTokenValue(property, value)) {
      diagnostics.push(`Invalid token: ${name}`);
      continue;
    }
    if (
      root.dataset.customFont === "true" &&
      (name === "--font-ui" || name === "--font-display")
    ) {
      continue;
    }
    root.style.setProperty(name, value);
  }
  root.dataset.visualTheme = theme.id;
  return { id: theme.id, diagnostics };
}

export type { ThemeDefinition, ThemeToken };
export { tokenProperties };

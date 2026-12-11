import {
  THEME_CONTRACT_VERSION,
  themeRegistry,
  DEFAULT_THEME_ID,
} from "../theme/registry";
import { MOTION_CONTRACT_VERSION, MOTION_EFFECTS } from "../motion/registry";
import { HOME_LAYOUT_CONTRACT_VERSION } from "@shared/home-layout";
import {
  parseHomeLayout,
  cloneDefaultHomeLayout,
  type FeyloreSurfaceLayout,
} from "../widgets/layout";

export interface ContractStatus {
  id: "theme" | "motion" | "widget-layout";
  version: number;
  ok: boolean;
  diagnostics: string[];
}

/** Stable contract versions for theme, motion and widget layout. */
export const UI_CONTRACTS = {
  theme: THEME_CONTRACT_VERSION,
  motion: MOTION_CONTRACT_VERSION,
  widgetLayout: HOME_LAYOUT_CONTRACT_VERSION,
} as const;

export function validateThemeContract(): ContractStatus {
  const diagnostics: string[] = [];
  const defaultTheme = themeRegistry.find(
    (theme) => theme.id === DEFAULT_THEME_ID,
  );
  if (!defaultTheme) {
    diagnostics.push("Default theme is missing from the registry.");
  } else if (defaultTheme.version !== THEME_CONTRACT_VERSION) {
    diagnostics.push(
      `Default theme contract mismatch: ${defaultTheme.version} ≠ ${THEME_CONTRACT_VERSION}`,
    );
  }
  for (const theme of themeRegistry) {
    if (theme.version !== THEME_CONTRACT_VERSION) {
      diagnostics.push(
        `Incompatible theme version for ${theme.id}: ${theme.version}`,
      );
    }
  }
  return {
    id: "theme",
    version: THEME_CONTRACT_VERSION,
    ok: diagnostics.length === 0,
    diagnostics,
  };
}

export function validateMotionContract(): ContractStatus {
  const diagnostics: string[] = [];
  const effects = MOTION_EFFECTS as readonly string[];
  if (effects.length === 0) {
    diagnostics.push("Motion effect inventory is empty.");
  }
  const unique = new Set(effects);
  if (unique.size !== effects.length) {
    diagnostics.push("Duplicate motion effect identifiers.");
  }
  return {
    id: "motion",
    version: MOTION_CONTRACT_VERSION,
    ok: diagnostics.length === 0,
    diagnostics,
  };
}

export function validateWidgetLayoutContract(
  layout: unknown = cloneDefaultHomeLayout(),
): ContractStatus {
  const diagnostics: string[] = [];
  const parsed = parseHomeLayout(layout);
  if (!parsed) {
    diagnostics.push(
      `Widget layout failed contract ${HOME_LAYOUT_CONTRACT_VERSION} validation.`,
    );
  } else if (parsed.items.length === 0) {
    diagnostics.push("Home layout contains no widgets.");
  }
  return {
    id: "widget-layout",
    version: HOME_LAYOUT_CONTRACT_VERSION,
    ok: diagnostics.length === 0,
    diagnostics,
  };
}

export function validateUiContracts(layout?: FeyloreSurfaceLayout): {
  ok: boolean;
  contracts: ContractStatus[];
} {
  const contracts = [
    validateThemeContract(),
    validateMotionContract(),
    validateWidgetLayoutContract(layout),
  ];
  return {
    ok: contracts.every((entry) => entry.ok),
    contracts,
  };
}

import { describe, expect, it } from "vitest";
import {
  UI_CONTRACTS,
  validateMotionContract,
  validateThemeContract,
  validateUiContracts,
  validateWidgetLayoutContract,
} from "../../src/web/design-system/contracts";
import {
  HOME_LAYOUT_CONTRACT_VERSION,
  cloneDefaultHomeLayout,
} from "../../src/web/widgets/layout";
import { MOTION_CONTRACT_VERSION } from "../../src/web/motion/registry";
import { THEME_CONTRACT_VERSION } from "../../src/web/theme/registry";

describe("UI 1.0 contracts", () => {
  it("exposes aligned theme, motion and widget layout versions", () => {
    expect(UI_CONTRACTS.theme).toBe(THEME_CONTRACT_VERSION);
    expect(UI_CONTRACTS.motion).toBe(MOTION_CONTRACT_VERSION);
    expect(UI_CONTRACTS.widgetLayout).toBe(HOME_LAYOUT_CONTRACT_VERSION);
  });

  it("accepts the default theme and motion inventories", () => {
    expect(validateThemeContract().ok).toBe(true);
    expect(validateMotionContract().ok).toBe(true);
  });

  it("accepts the default Home layout and rejects incompatible versions", () => {
    expect(validateWidgetLayoutContract(cloneDefaultHomeLayout()).ok).toBe(
      true,
    );
    expect(
      validateWidgetLayoutContract({
        contractVersion: 999,
        surface: "home",
        items: [],
      }).ok,
    ).toBe(false);
  });

  it("reports overall contract health", () => {
    const result = validateUiContracts();
    expect(result.ok).toBe(true);
    expect(result.contracts).toHaveLength(3);
  });
});

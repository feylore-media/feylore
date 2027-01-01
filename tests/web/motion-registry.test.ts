import { describe, expect, it } from "vitest";
import {
  getMotionCapabilities,
  MOTION_EFFECTS,
  MOTION_PROFILES,
  resolveMotionProfile,
} from "../../src/web/motion/registry";
import {
  GRID_SCALE_DEFAULT,
  GRID_SCALE_MAX,
  GRID_SCALE_MIN,
  gridScaleToMinWidth,
} from "../../src/web/components/ui/grid-scale";

describe("motion registry profiles and capabilities", () => {
  it("defines full, reduced, and off motion profiles with distinct capabilities", () => {
    expect(MOTION_PROFILES).toEqual(["full", "reduced", "off"]);

    const full = getMotionCapabilities("full");
    expect(full.movingSelection).toBe("smooth");
    expect(full.continuousShelves).toBe(true);
    expect(full.artworkHoverLift).toBe(true);
    expect(full.animatedStats).toBe(true);

    const reduced = getMotionCapabilities("reduced");
    expect(reduced.movingSelection).toBe("brief");
    expect(reduced.dialogTransitions).toBe("fade");
    expect(reduced.continuousShelves).toBe(false);
    expect(reduced.artworkHoverLift).toBe(false);
    expect(reduced.decorativeBlossom).toBe(false);
    expect(reduced.loadingFeedback).toBe("simplified");

    const off = getMotionCapabilities("off");
    expect(off.movingSelection).toBe("instant");
    expect(off.animatedIcons).toBe("none");
    expect(off.dialogTransitions).toBe("instant");
    expect(off.loadingFeedback).toBe("static");
  });

  it("resolves user override, instance default, and OS reduced-motion preference safely", () => {
    expect(resolveMotionProfile({})).toBe("full");
    expect(
      resolveMotionProfile({ instanceDefault: "reduced", userProfile: null }),
    ).toBe("reduced");
    expect(
      resolveMotionProfile({ instanceDefault: "reduced", userProfile: "full" }),
    ).toBe("full");
    expect(
      resolveMotionProfile({
        userProfile: "full",
        prefersReducedMotion: true,
      }),
    ).toBe("reduced");
    expect(
      resolveMotionProfile({
        userProfile: "off",
        prefersReducedMotion: true,
      }),
    ).toBe("off");
  });

  it("registers the extended interaction patterns in the motion inventory", () => {
    expect(MOTION_EFFECTS).toContain("bubble");
    expect(MOTION_EFFECTS).toContain("icon-pop");
    expect(MOTION_EFFECTS).toContain("continuous-slider");
    expect(MOTION_EFFECTS).toContain("count-up");
  });

  it("clamps and maps grid scale steps cleanly for responsive and virtualized grids", () => {
    expect(gridScaleToMinWidth(GRID_SCALE_DEFAULT)).toBe("10rem");
    expect(gridScaleToMinWidth(GRID_SCALE_MIN - 2)).toBe(
      gridScaleToMinWidth(GRID_SCALE_MIN),
    );
    expect(gridScaleToMinWidth(GRID_SCALE_MAX + 3)).toBe(
      gridScaleToMinWidth(GRID_SCALE_MAX),
    );
  });
});

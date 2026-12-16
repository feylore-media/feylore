import { describe, expect, it } from "vitest";
import {
  cloneDefaultHomeLayoutDto,
  type FeyloreSurfaceLayoutDto,
} from "../../src/shared/home-layout.js";
import {
  fromResponsiveRglLayouts,
  getHomeBreakpoint,
  getHomeBreakpointItems,
  normalizeHomeLayoutItems,
  reflowHomeLayoutForContent,
} from "../../src/web/widgets/layout.js";

describe("responsive Home widget layouts", () => {
  it("selects the measured grid breakpoint before the first edit", () => {
    expect(getHomeBreakpoint(1440)).toBe("lg");
    expect(getHomeBreakpoint(1100)).toBe("md");
    expect(getHomeBreakpoint(800)).toBe("sm");
    expect(getHomeBreakpoint(600)).toBe("xs");
    expect(getHomeBreakpoint(390)).toBe("xxs");
  });

  it("stacks a derived small-screen layout without changing persisted desktop geometry", () => {
    const layout = cloneDefaultHomeLayoutDto();
    const mobile = getHomeBreakpointItems(layout, "xxs");

    expect(mobile).toHaveLength(layout.items.length);
    expect(mobile.every((item) => item.x === 0 && item.w === 1)).toBe(true);
    expect(mobile.map((item) => item.y)).toEqual(
      mobile.reduce<number[]>((ys, item, index) => {
        ys.push(index === 0 ? 0 : ys[index - 1]! + mobile[index - 1]!.h);
        return ys;
      }, []),
    );
    expect(layout.items.find((item) => item.id === "activity")).toMatchObject({
      x: 9,
      w: 3,
      y: 4,
    });
  });

  it("expands legacy media widget heights and moves colliding rows without mutating input", () => {
    const layout = cloneDefaultHomeLayoutDto();
    const legacy: FeyloreSurfaceLayoutDto["items"] = [
      {
        ...layout.items[0]!,
        definitionId: "feylore.continue-reading",
        h: 3,
        minH: 3,
      },
      {
        ...layout.items[1]!,
        definitionId: "feylore.recently-added",
        y: 3,
        h: 3,
        minH: 3,
      },
    ];

    const result = normalizeHomeLayoutItems(legacy);

    expect(result.map(({ y, h }) => ({ y, h }))).toEqual([
      { y: 0, h: 4 },
      { y: 4, h: 4 },
    ]);
    expect(legacy.map(({ y, h }) => ({ y, h }))).toEqual([
      { y: 0, h: 3 },
      { y: 3, h: 3 },
    ]);
  });

  it("stores independent responsive layouts after an edit", () => {
    const layout = cloneDefaultHomeLayoutDto();
    const desktop = layout.items.map((item) => ({
      i: item.id,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
    }));
    const mobile = getHomeBreakpointItems(layout, "xxs").map((item) => ({
      i: item.id,
      x: item.x,
      y: item.y + (item.id === "activity" ? 1 : 0),
      w: item.w,
      h: item.h,
    }));

    const updated = fromResponsiveRglLayouts(
      { lg: desktop, xxs: mobile },
      layout,
    );

    expect(updated.items.find((item) => item.id === "activity")?.y).toBe(4);
    expect(
      updated.breakpoints?.xxs?.find((item) => item.id === "activity")?.y,
    ).toBe(mobile.find((item) => item.i === "activity")?.y);
  });

  it("moves following rails with content-aware heights", () => {
    const layout = cloneDefaultHomeLayoutDto().items.slice(0, 2);
    const squareContent = layout.map((item) => ({ ...item, h: 4 }));
    const portraitContent = layout.map((item, index) => ({
      ...item,
      h: index === 0 ? 6 : item.h,
    }));

    expect(reflowHomeLayoutForContent(layout, squareContent)[1]?.y).toBe(4);
    expect(reflowHomeLayoutForContent(layout, portraitContent)[1]?.y).toBe(6);
  });

  it("applies content minimums to saved responsive geometry without changing its columns", () => {
    const layout = cloneDefaultHomeLayoutDto();
    const original = getHomeBreakpointItems(layout, "xs").map((item) => ({
      ...item,
      h: 4,
    }));
    const continueItem = original[0]!;
    const recentItem = original[1]!;
    layout.breakpoints = { xs: original };
    layout.items = [
      { ...continueItem, h: 6 },
      { ...recentItem, h: 6 },
    ];

    const sized = getHomeBreakpointItems(layout, "xs");

    expect(sized[0]).toMatchObject({
      x: continueItem.x,
      w: continueItem.w,
      h: 6,
    });
    expect(sized[1]).toMatchObject({ x: recentItem.x, w: recentItem.w, h: 6 });
    expect(sized[1]!.y).toBeGreaterThanOrEqual(sized[0]!.y + sized[0]!.h);
  });
});

import { describe, expect, it } from "vitest";
import {
  HOME_LAYOUT_CONTRACT_VERSION,
  cloneDefaultHomeLayoutDto,
  parseHomeLayoutDto,
} from "../src/shared/home-layout.js";

describe("home layout contract", () => {
  it("accepts the default layout", () => {
    const layout = cloneDefaultHomeLayoutDto();
    expect(parseHomeLayoutDto(layout)?.contractVersion).toBe(
      HOME_LAYOUT_CONTRACT_VERSION,
    );
  });

  it("rejects unknown widget definitions and oversized grids", () => {
    expect(
      parseHomeLayoutDto({
        contractVersion: HOME_LAYOUT_CONTRACT_VERSION,
        surface: "home",
        items: [
          {
            id: "bad",
            definitionId: "not-registered",
            x: 0,
            y: 0,
            w: 4,
            h: 4,
          },
        ],
      }),
    ).toBeNull();

    expect(
      parseHomeLayoutDto({
        contractVersion: 999,
        surface: "home",
        items: [],
      }),
    ).toBeNull();
  });
});

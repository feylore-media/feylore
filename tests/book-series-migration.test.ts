import { describe, it, expect } from "vitest";
import { parseCombinedSeriesValue } from "../src/shared/series-normalization.js";

describe("series normalization", () => {
  it("parses legacy combined series values", () => {
    expect(parseCombinedSeriesValue("The Wheel of Time #3")).toEqual({
      name: "The Wheel of Time",
      position: 3,
    });
  });

  it("returns name-only values without position", () => {
    expect(parseCombinedSeriesValue("The Wheel of Time")).toEqual({
      name: "The Wheel of Time",
      position: null,
    });
  });

  it("trims surrounding whitespace", () => {
    expect(parseCombinedSeriesValue("  Dune #1  ")).toEqual({
      name: "Dune",
      position: 1,
    });
  });
});

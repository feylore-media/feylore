import { describe, expect, it } from "vitest";
import {
  compareComicNumbers,
  parseComicNumber,
} from "../src/shared/comic-number.js";

describe("comic issue and chapter numbers", () => {
  it("keeps fractional, alphanumeric, and annual labels distinct", () => {
    expect(parseComicNumber("#0.5").display).toBe("#0.5");
    expect(parseComicNumber("1A").suffix).toBe("a");
    expect(parseComicNumber("Annual 1").kind).toBe("annual");
  });

  it("sorts ordinary and fractional numbers before suffixed issues", () => {
    expect(compareComicNumbers("0.5", "1")).toBeLessThan(0);
    expect(compareComicNumbers("1", "1.1")).toBeLessThan(0);
    expect(compareComicNumbers("1.1", "1A")).toBeLessThan(0);
    expect(compareComicNumbers("2", "Annual 1")).toBeLessThan(0);
  });

  it("sorts nonnumeric labels deterministically", () => {
    expect(compareComicNumbers("A side story", "B side story")).toBeLessThan(0);
  });
});

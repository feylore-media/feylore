import { describe, expect, it, vi } from "vitest";
import {
  resolveChangedFiles,
  resolveDiffRange,
} from "../scripts/ci/resolve-changed-files.mjs";

const shaA = "a".repeat(40);
const shaB = "b".repeat(40);

describe("CI changed-file range resolution", () => {
  it("uses the PR merge-base range for the full head, including all commits", () => {
    expect(
      resolveDiffRange({
        eventName: "pull_request",
        event: { pull_request: { base: { sha: shaA }, head: { sha: shaB } } },
      }),
    ).toEqual({ full: false, range: `${shaA}...${shaB}` });
  });

  it("compares push before and after trees to include a multi-commit push", () => {
    expect(
      resolveDiffRange({
        eventName: "push",
        event: { before: shaA, after: shaB, commits: [{}, {}, {}] },
      }),
    ).toEqual({ full: false, range: `${shaA}..${shaB}` });
  });

  it("falls back to full validation for first pushes and uncertain comparisons", () => {
    expect(
      resolveDiffRange({
        eventName: "push",
        event: { before: "0".repeat(40), after: shaB },
      }),
    ).toMatchObject({ full: true });
    expect(
      resolveDiffRange({
        eventName: "pull_request",
        event: { pull_request: { base: { sha: shaA }, head: {} } },
      }),
    ).toMatchObject({ full: true });
  });

  it("supports an explicit full-validation override and defaults other events to full", () => {
    expect(
      resolveDiffRange({
        eventName: "push",
        event: { before: shaA, after: shaB },
        forceFull: true,
      }),
    ).toMatchObject({ full: true, reason: "full validation requested" });
    expect(
      resolveDiffRange({ eventName: "workflow_dispatch", event: {} }),
    ).toMatchObject({ full: true });
    expect(
      resolveDiffRange({ eventName: "workflow_call", event: {} }),
    ).toMatchObject({ full: true });
  });

  it("uses the no-renames path list and falls back when git cannot produce it", () => {
    const runDiff = vi.fn(() => ["old/name.ts", "new/name.ts"]);
    expect(
      resolveChangedFiles(
        {
          eventName: "push",
          event: { before: shaA, after: shaB },
        },
        runDiff,
      ),
    ).toMatchObject({
      full: false,
      files: ["old/name.ts", "new/name.ts"],
    });
    expect(runDiff).toHaveBeenCalledWith(`${shaA}..${shaB}`);
    expect(
      resolveChangedFiles(
        {
          eventName: "push",
          event: { before: shaA, after: shaB },
        },
        () => ["unsafe\npath"],
      ),
    ).toMatchObject({ full: true, files: [] });
    expect(
      resolveChangedFiles(
        {
          eventName: "push",
          event: { before: shaA, after: shaB },
        },
        () => {
          throw new Error("unknown object");
        },
      ),
    ).toMatchObject({
      full: true,
      files: [],
    });
  });
});

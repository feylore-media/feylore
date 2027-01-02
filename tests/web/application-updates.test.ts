import { it, expect } from "vitest";
import {
  compareReleaseVersions,
  selectPublishedRelease,
} from "../../src/shared/application-updates.js";
import { safeAuditPayload } from "../../src/server/modules/audit/service.js";
import { groupPermissions } from "../../src/web/app/pages/admin/permission-groups.js";

it("keeps system and unclassified permissions in one stable group without duplicate headings", () => {
  const groups = groupPermissions([
    { key: "system.settings.read", description: null },
    { key: "custom.unclassified", description: null },
    { key: "audit.read", description: null },
  ]);
  expect(groups).toHaveLength(1);
  expect(groups[0].items.map((p) => p.key)).toEqual([
    "system.settings.read",
    "audit.read",
    "custom.unclassified",
  ]);
});
export const release = (tag: string, extra: Record<string, unknown> = {}) => ({
  id: tag,
  tag_name: tag,
  draft: false,
  prerelease: tag.includes("-"),
  html_url: `https://github.com/feylore-media/feylore/releases/tag/${tag}`,
  body: "<script>unsafe()</script> [notes](https://example.com)",
  published_at: "2026-12-01T00:00:00Z",
  ...extra,
});
it("compares semantic versions numerically, prereleases and build metadata", () => {
  for (const [a, b] of [
    ["0.10.0", "0.9.9"],
    ["v1.0.0", "1.0.0-rc.10"],
    ["1.0.0-rc.10", "1.0.0-rc.2"],
    ["1.0.0-beta", "1.0.0-alpha"],
    ["1.0.0-rc.1", "1.0.0-rc"],
  ]) {
    expect(compareReleaseVersions(a, b)).toBe(1);
    expect(compareReleaseVersions(b, a)).toBe(-1);
  }
  expect(compareReleaseVersions("1.2.3+sha.1", "v1.2.3+sha.2")).toBe(0);
  for (const invalid of ["development", "abcdef", "01.2.3", "1.0", "1.0.0-01"])
    expect(compareReleaseVersions(invalid, "1.0.0")).toBeNull();
});
it("selects only eligible published official releases for each channel", () => {
  const feed = [
    release("v1.0.0"),
    release("v1.1.0-rc.1"),
    release("v2.0.0", { draft: true }),
    release("v3.0.0", { published_at: null }),
    release("v4.0.0", { html_url: "https://evil.test/release" }),
  ];
  expect(selectPublishedRelease(feed, "stable")?.version).toBe("1.0.0");
  expect(selectPublishedRelease(feed, "prerelease")?.version).toBe(
    "1.1.0-rc.1",
  );
  expect(selectPublishedRelease([], "stable")).toBeNull();
  expect(
    selectPublishedRelease(
      [
        release("v5.0.0", {
          html_url:
            "https://user:pass@github.com/feylore-media/feylore/releases/tag/v5.0.0",
        }),
      ],
      "stable",
    ),
  ).toBeNull();
});
it("redacts arbitrary private strings, credentials, paths and nested legacy payloads", () => {
  const value = safeAuditPayload({
    password: "sensitive",
    nested: {
      token: "hidden",
      journal: "private",
      content: "private",
      changes: ["timezone"],
      channel: "stable",
    },
    filename: "C:\\private",
    requestId: "req-1",
    fields: ["enabled", "channel"],
    revision: 2,
  });
  expect(JSON.stringify(value)).not.toMatch(/sensitive|hidden|private/);
  expect(value).toMatchObject({
    requestId: "req-1",
    revision: 2,
    fields: ["enabled", "channel"],
    nested: { channel: "stable", changes: ["timezone"] },
  });
});

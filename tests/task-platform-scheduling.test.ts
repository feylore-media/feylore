import { it, expect, vi } from "vitest";
import {
  nextOccurrence,
  taskOverlapKey,
} from "../src/server/modules/jobs/scheduling.js";
import { temporaryAdmission } from "../src/server/modules/jobs/temporary-admission.js";
import { DEFAULT_RESOURCE_POLICY } from "../src/shared/resource-policy.js";
import type pg from "pg";
vi.mock("node:fs/promises", () => ({
  statfs: vi.fn(async () => ({ bavail: 1000000000, bsize: 4096 })),
}));
it("skips nonexistent DST times and runs repeated local wall times once", () => {
  const cron = {
    trigger: "cron" as const,
    cron: "30 2 * * *",
    timezone: "America/Los_Angeles",
  };
  expect(
    nextOccurrence(cron, new Date("2026-03-08T08:00:00Z")).toISOString(),
  ).toBe("2026-03-09T09:30:00.000Z");
  const first = nextOccurrence(
    { ...cron, cron: "30 1 * * *" },
    new Date("2026-11-01T07:00:00Z"),
  );
  expect(first.toISOString()).toBe("2026-11-01T08:30:00.000Z");
  expect(
    nextOccurrence({ ...cron, cron: "30 1 * * *" }, first).toISOString(),
  ).toBe("2026-11-02T09:30:00.000Z");
});
it("validates five-field cron and calculates elapsed intervals in UTC", () => {
  expect(() =>
    nextOccurrence(
      { trigger: "cron", cron: "* * * * * *", timezone: "UTC" },
      new Date(),
    ),
  ).toThrow("five-field");
  expect(() =>
    nextOccurrence(
      { trigger: "cron", cron: "99 1 * * *", timezone: "UTC" },
      new Date(),
    ),
  ).toThrow();
  expect(
    nextOccurrence(
      {
        trigger: "interval",
        intervalMinutes: 60,
        timezone: "America/Los_Angeles",
      },
      new Date("2026-03-08T09:30:00Z"),
    ).toISOString(),
  ).toBe("2026-03-08T10:30:00.000Z");
});
it("uses stable nested scope identities without collapsing different subjects", () => {
  expect(taskOverlapKey("test.scope", { a: { x: 1, y: 2 }, b: 2 })).toBe(
    taskOverlapKey("test.scope", { b: 2, a: { y: 2, x: 1 } }),
  );
  expect(taskOverlapKey("test.scope", { a: { x: 1 } })).not.toBe(
    taskOverlapKey("test.scope", { a: { x: 2 } }),
  );
});
it("blocks exhausted temporary budgets and insufficient free space", async () => {
  const client = {
    query: vi.fn(async () => ({
      rows: [
        { bytes: String(DEFAULT_RESOURCE_POLICY.temporaryStorage.maxBytes) },
      ],
    })),
  } as unknown as pg.PoolClient;
  expect(await temporaryAdmission(client, DEFAULT_RESOURCE_POLICY)).toBe(
    "temporary_storage_budget",
  );
  const { statfs } = await import("node:fs/promises");
  vi.mocked(statfs).mockResolvedValueOnce({ bavail: 1, bsize: 4096 } as Awaited<
    ReturnType<typeof statfs>
  >);
  client.query = vi.fn(async () => ({
    rows: [{ bytes: "0" }],
  })) as unknown as pg.PoolClient["query"];
  expect(await temporaryAdmission(client, DEFAULT_RESOURCE_POLICY)).toBe(
    "temporary_free_space",
  );
});

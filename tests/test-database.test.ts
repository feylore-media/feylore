import { it, expect, vi, afterEach } from "vitest";
import {
  testDatabaseUrl,
  validateTestDatabaseUrl,
} from "./helpers/test-database.js";
afterEach(() => vi.unstubAllEnvs());
it("requires the explicit test URL and never falls back to a development database", () => {
  vi.stubEnv("TEST_DATABASE_URL", "");
  vi.stubEnv("DATABASE_URL", "postgresql://user:secret@localhost/feylore");
  expect(() => testDatabaseUrl()).toThrow("Explicit TEST_DATABASE_URL");
});
it("accepts named disposable PostgreSQL databases and rejects unrelated databases or schemes", () => {
  for (const name of [
    "feylore_test",
    "feylore_test_closure",
    "feylore_wave_d_final_test",
  ])
    expect(validateTestDatabaseUrl("postgresql://localhost/" + name)).toBe(
      "postgresql://localhost/" + name,
    );
  for (const value of [
    "postgresql://localhost/feylore",
    "postgresql://localhost/contest",
    "https://localhost/feylore_test",
    "invalid",
  ])
    expect(() => validateTestDatabaseUrl(value)).toThrow();
});

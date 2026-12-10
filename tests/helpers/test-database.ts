/** Integration tests require an explicit test URL; development DATABASE_URL is never a fallback. */
export function validateTestDatabaseUrl(raw: unknown): string {
  if (typeof raw !== "string" || !raw)
    throw new Error(
      "Explicit TEST_DATABASE_URL is required for integration tests",
    );
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(
      "TEST_DATABASE_URL must be a valid PostgreSQL test database URL",
    );
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !/(?:^|_)test(?:_|$)/i.test(decodeURIComponent(url.pathname.slice(1)))
  )
    throw new Error(
      "TEST_DATABASE_URL must name an explicitly disposable test database",
    );
  return raw;
}
export function testDatabaseUrl() {
  return validateTestDatabaseUrl(process.env.TEST_DATABASE_URL);
}

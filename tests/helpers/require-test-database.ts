import { Pool } from "pg";

export default async function requireTestDatabase() {
  const raw = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!raw)
    throw new Error(
      "Integration tests require TEST_DATABASE_URL or DATABASE_URL",
    );
  const url = new URL(raw);
  if (!url.pathname.toLowerCase().includes("test")) {
    throw new Error(
      "Integration tests require an isolated database whose name contains 'test'",
    );
  }
  process.env.DATABASE_URL = raw;
  process.env.TEST_DATABASE_URL = raw;
  process.env.FEYLORE_TEST_DATABASE_URL = raw;
  process.env.FEYLORE_EXECUTION_TEST_URL = raw;
  const pool = new Pool({
    connectionString: raw,
    connectionTimeoutMillis: 3000,
  });
  try {
    await pool.query("SELECT 1");
  } finally {
    await pool.end();
  }
}

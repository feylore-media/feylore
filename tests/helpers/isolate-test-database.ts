import { randomUUID } from "node:crypto";
import { createPool } from "../../src/server/db/client.js";
import { validateTestDatabaseUrl } from "./test-database.js";

const raw = validateTestDatabaseUrl(process.env.FEYLORE_TEST_ADMIN_URL),
  template = new URL(
    validateTestDatabaseUrl(process.env.FEYLORE_TEST_TEMPLATE_URL),
  ),
  prefix = process.env.FEYLORE_TEST_DATABASE_PREFIX;
if (
  !prefix ||
  !/^feylore_test_[a-f0-9]{12}_$/.test(prefix) ||
  template.pathname !== "/" + prefix + "template"
)
  throw new Error("Run-owned test database template required");
const name = prefix + randomUUID().replaceAll("-", "").slice(0, 16),
  admin = createPool(raw);
try {
  await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${prefix}template"`);
} finally {
  await admin.end();
}
const fixture = new URL(raw);
fixture.pathname = "/" + name;
for (const key of [
  "DATABASE_URL",
  "TEST_DATABASE_URL",
  "FEYLORE_TEST_DATABASE_URL",
  "FEYLORE_EXECUTION_TEST_URL",
  "FEYLORE_THEME_TEST_DATABASE_URL",
])
  process.env[key] = fixture.toString();

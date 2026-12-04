import { readFile, readdir } from "node:fs/promises";
import { readMigrationFiles } from "drizzle-orm/migrator";

const folder = "drizzle";
const journal = JSON.parse(
  await readFile(`${folder}/meta/_journal.json`, "utf8"),
);
const files = (await readdir(folder)).filter((name) => name.endsWith(".sql"));
const entries = journal.entries;
if (!entries.length) throw new Error("Migration journal is empty");
for (const [index, entry] of entries.entries()) {
  if (!files.includes(`${entry.tag}.sql`)) {
    throw new Error(`Missing or out-of-order migration: ${entry.tag}`);
  }
  if (index && entry.idx <= entries[index - 1].idx) {
    throw new Error(`Migration indexes are not increasing: ${entry.tag}`);
  }
  if (index && entry.when <= entries[index - 1].when) {
    throw new Error(`Migration timestamps are not increasing: ${entry.tag}`);
  }
}
if (
  readMigrationFiles({ migrationsFolder: folder }).length !== entries.length
) {
  throw new Error("Drizzle could not read every committed migration");
}
const tracked = new Set(entries.map((entry) => `${entry.tag}.sql`));
const untracked = files.filter((file) => !tracked.has(file));
if (untracked.length)
  console.warn(
    `SQL files outside the migration journal: ${untracked.join(", ")}`,
  );
console.log(`Validated ${entries.length} migration journal entries`);

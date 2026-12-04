"""Parse committed migration SQL without connecting to PostgreSQL."""

from pathlib import Path
from pglast import parse_sql

files = sorted(Path("drizzle").glob("*.sql"))
if not files:
    raise SystemExit("No migration SQL files found")

for file in files:
    sql = file.read_text(encoding="utf-8")
    for index, statement in enumerate(sql.split("--> statement-breakpoint"), 1):
        if statement.strip():
            try:
                parse_sql(statement)
            except Exception as error:
                raise SystemExit(f"{file}:{index}: {error}") from error

print(f"Parsed {len(files)} PostgreSQL migration files")

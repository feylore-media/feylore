"""Parse committed PostgreSQL migration SQL and static TypeScript SQL without connecting to PostgreSQL."""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from pglast import parse_sql

SQL_START_RE = re.compile(
    r"^\s*(?:--[^\n]*\n\s*)*(?:/\*.*?\*/\s*)*"
    r"(SELECT|WITH|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|"
    r"BEGIN|COMMIT|ROLLBACK|SET|SHOW|EXPLAIN|DO|LOCK|LISTEN|NOTIFY|REFRESH)\b",
    re.IGNORECASE | re.DOTALL,
)

# Match static template literals in sql`...` or .query(`...`) without ${...} interpolation.
TS_SQL_TEMPLATE_RE = re.compile(
    r"(?:\bsql\s*`([^`$]*)`|\.query\s*(?:<[^>]*>)?\s*\(\s*`([^`$]*)`)",
    re.DOTALL,
)

# Match static double- or single-quoted string literals passed directly as first arg to .query("...").
TS_QUERY_STRING_RE = re.compile(
    r"""\.query\s*(?:<[^>]*>)?\s*\(\s*(?:"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)')""",
    re.DOTALL,
)


def parse_migrations() -> int:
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

    return len(files)


def unescape_js_string(raw: str) -> str:
    return (
        raw.replace("\\n", "\n")
        .replace("\\r", "\r")
        .replace("\\t", "\t")
        .replace('\\"', '"')
        .replace("\\'", "'")
        .replace("\\\\", "\\")
    )


def line_number_for_offset(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


def parse_static_ts_sql(roots: list[Path]) -> int:
    checked = 0
    errors: list[str] = []

    for root in roots:
        if not root.exists():
            continue
        for file in sorted(root.rglob("*.ts")):
            content = file.read_text(encoding="utf-8")

            for match in TS_SQL_TEMPLATE_RE.finditer(content):
                raw_sql = match.group(1) if match.group(1) is not None else match.group(2)
                if not raw_sql or "${" in raw_sql:
                    continue
                candidate = raw_sql.strip()
                if not SQL_START_RE.match(candidate):
                    continue
                checked += 1
                try:
                    parse_sql(candidate)
                except Exception as error:
                    line = line_number_for_offset(content, match.start())
                    errors.append(f"{file.as_posix()}:{line}: {error}")

            for match in TS_QUERY_STRING_RE.finditer(content):
                raw_sql = match.group(1) if match.group(1) is not None else match.group(2)
                if not raw_sql:
                    continue
                candidate = unescape_js_string(raw_sql).strip()
                if not SQL_START_RE.match(candidate):
                    continue
                checked += 1
                try:
                    parse_sql(candidate)
                except Exception as error:
                    line = line_number_for_offset(content, match.start())
                    errors.append(f"{file.as_posix()}:{line}: {error}")

    if errors:
        raise SystemExit(
            "Invalid static PostgreSQL SQL in TypeScript:\n" + "\n".join(errors)
        )

    return checked


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--skip-ts",
        action="store_true",
        help="Skip static TypeScript SQL extraction and parse only drizzle/*.sql",
    )
    args = parser.parse_args()

    migration_count = parse_migrations()
    if args.skip_ts:
        print(f"Parsed {migration_count} PostgreSQL migration files")
        return 0

    ts_count = parse_static_ts_sql([Path("src/server")])
    print(
        f"Parsed {migration_count} PostgreSQL migration files and {ts_count} static TypeScript SQL statements"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
